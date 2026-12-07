-- Human Payroll commands can confirm a section 22 interest-free wage advance
-- from the ordinary deduction form. Exact statutory evidence paths remain intact.
create function feedx_integrations.payroll_operator_advance_reason(
  p_reason text,p_amount numeric,p_entity uuid,p_employee uuid
) returns text language sql immutable set search_path=pg_catalog as $$
  select 'Payroll deduction '||jsonb_build_object(
    'legal_basis','interest_free_advance','confirmed',true,'reason',btrim(p_reason),
    'employer',p_entity,'limit',p_amount,
    'record','Operator-confirmed advance '||md5(p_entity::text||':'||p_employee::text),
    'verification_source','payroll_operator')::text;
$$;
revoke all on function feedx_integrations.payroll_operator_advance_reason(text,numeric,uuid,uuid)
  from public,anon,authenticated;

-- Supply a stable internal reference when no optional document number was given.
-- The canonical insert guard still validates the selected legal basis and proof.
create function feedx_integrations.payroll_deduction_internal_reference(
  p_reason text,p_entity uuid,p_employee uuid,p_component uuid
) returns text language sql immutable set search_path=pg_catalog as $$
  select case when jsonb_typeof(e)='object' and e ? 'legal_basis'
      and nullif(btrim(e->>'record'),'') is null
    then 'Payroll deduction '||(e||jsonb_build_object(
      'record','Payroll evidence '||md5(jsonb_build_array(p_entity,p_employee,p_component,
        e->>'legal_basis',e->>'overpaid_on',e->>'permission',e->>'request')::text),
      'reference_source','payroll_internal'))::text
    else p_reason end
  from (select feedx_integrations.payroll_deduction_evidence(p_reason) e) evidence;
$$;
revoke all on function feedx_integrations.payroll_deduction_internal_reference(text,uuid,uuid,uuid)
  from public,anon,authenticated;

do $migration$
declare d text:=pg_get_functiondef('public.payroll_draft_adjustment_save(uuid,uuid,uuid,text,uuid,uuid,numeric,text)'::regprocedure);
  anchor text:='  if p_action=''add'' then';
begin
  if strpos(d,anchor)=0 then raise exception 'Unexpected Payroll adjustment authority'; end if;
  execute replace(d,anchor,$patch$
  if p_action in ('add','edit') and exists(select 1 from public.payroll_component_definitions
    where id=p_component_id and code='salary_advance' and component_type='deduction')
    and left(btrim(coalesce(p_remark,'')),18)<>'Payroll deduction ' then
    if p_action='edit' and exists(select 1 from public.payroll_run_component_adjustments a
      where a.id=p_adjustment_id and a.run_id=p_run_id and a.employee_id=p_employee_id
        and a.component_id=p_component_id
        and feedx_integrations.payroll_deduction_evidence(a.reason)->>'verification_source' is distinct from 'payroll_operator'
        and feedx_integrations.payroll_deduction_evidence(a.reason) is not null) then
      raise exception using errcode='22023',message='Reuse the documented advance authorization or record updated support.';
    end if;
    if nullif(btrim(p_remark),'') is null then
      raise exception using errcode='22023',message='A reason is required to confirm an interest-free wage advance.';
    end if;
    v_reason:='Admin remark: '||feedx_integrations.payroll_operator_advance_reason(p_remark,p_amount,
      (select p.legal_entity_id from public.payroll_runs r join public.payroll_periods p on p.id=r.period_id where r.id=p_run_id),
      p_employee_id);
  elsif p_action in ('add','edit') and left(btrim(coalesce(p_remark,'')),18)='Payroll deduction ' then
    v_reason:='Admin remark: '||feedx_integrations.payroll_deduction_internal_reference(btrim(p_remark),
      (select p.legal_entity_id from public.payroll_runs r join public.payroll_periods p on p.id=r.period_id where r.id=p_run_id),
      p_employee_id,p_component_id);
  end if;
$patch$||anchor);
end
$migration$;

do $migration$
declare d text:=pg_get_functiondef('public.payroll_recurring_adjust(uuid,uuid,date,numeric,boolean,text)'::regprocedure);
  anchor text:='  perform set_config(''feedx.payroll_command'',''yes'',true);';
begin
  if strpos(d,anchor)=0 then raise exception 'Unexpected recurring Payroll authority'; end if;
  execute replace(d,anchor,$patch$
  if p_is_active and v_component.code='salary_advance' and v_component.component_type='deduction'
    and left(btrim(p_reason),18)<>'Payroll deduction ' then
    if v_previous.is_active and feedx_integrations.payroll_deduction_evidence(v_previous.reason) is not null
      and feedx_integrations.payroll_deduction_evidence(v_previous.reason)->>'verification_source' is distinct from 'payroll_operator' then
      raise exception using errcode='22023',message='Reuse the documented advance authorization or record updated support.';
    end if;
    p_reason:=feedx_integrations.payroll_operator_advance_reason(p_reason,p_amount,
      (public.employee_employment_assignment_at(v_profile.employee_id,p_effective_from)).legal_entity_id,
      v_profile.employee_id);
  elsif p_is_active and left(btrim(p_reason),18)='Payroll deduction ' then
    p_reason:=feedx_integrations.payroll_deduction_internal_reference(btrim(p_reason),
      (public.employee_employment_assignment_at(v_profile.employee_id,p_effective_from)).legal_entity_id,
      v_profile.employee_id,p_component_id);
  end if;
$patch$||anchor);
end
$migration$;

-- Record externally agreed full-day unpaid leave in the existing Leave system
-- and use the same approval, overlap, roster and Payroll projection authorities.
create function public.payroll_record_unpaid_leave(
  p_request_id uuid,p_run_id uuid,p_employee_id uuid,p_work_date date,p_reason text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.payroll_admin_actor();
  run payroll_runs%rowtype; period payroll_periods%rowtype;
  assignment employee_employment_assignment_revisions%rowtype;
  outlet uuid; outlet_matches integer; previous crew_leave_requests%rowtype;
  reason text:=btrim(coalesce(p_reason,''));
begin
  if p_request_id is null or p_work_date is null or char_length(reason) not between 3 and 1000 then
    raise exception using errcode='22023',message='Enter the unpaid leave date and confirmation reason.';
  end if;
  select * into run from payroll_runs where id=p_run_id for update;
  select * into period from payroll_periods where id=run.period_id;
  if run.id is null or not coalesce(public.payroll_can_access_run_employee(p_run_id,p_employee_id,'payroll.adjust'),false)
    or not coalesce(public.payroll_can_manage_entity(period.legal_entity_id,'payroll.adjust'),false)
    or not coalesce(public.current_user_has_permission('crew_leave.review'),false) then
    raise exception using errcode='42501',message='Payroll adjustment and Leave review permissions are required.';
  end if;
  if run.foundation_only or p_work_date not between period.period_start and period.period_end then
    raise exception using errcode='22023',message='Choose a date in this Payroll period.';
  end if;
  assignment:=public.employee_employment_assignment_at(p_employee_id,p_work_date);
  if assignment.legal_entity_id is distinct from period.legal_entity_id
    or assignment.employment_status is distinct from 'active'
    or assignment.employment_jurisdiction is distinct from 'peninsular_labuan'
    or p_work_date>assignment.employment_end_date
    or p_work_date<(select joined_date from employees where id=p_employee_id) then
    raise exception using errcode='22023',message='Confirm the employee’s employer, employment dates and jurisdiction for this leave date.';
  end if;
  select (array_agg(o.id order by o.id))[1],count(*) into outlet,outlet_matches from outlets o
  where lower(o.name)=lower(assignment.workplace) or lower(o.code)=lower(assignment.workplace);
  if outlet_matches<>1 or not coalesce(public.current_user_can_access_outlet(outlet),false) then
    raise exception using errcode='42501',message='The employee’s dated workplace is outside your Leave scope.';
  end if;
  perform pg_advisory_xact_lock(hashtext('crew_leave:'||p_employee_id::text));
  select * into previous from crew_leave_requests where id=p_request_id;
  if previous.id is not null then
    if previous.employee_id=p_employee_id and previous.start_date=p_work_date
      and previous.end_date=p_work_date and previous.leave_type='unpaid'
      and previous.reason=reason and previous.status='approved'
      and exists(select 1 from crew_leave_audit a where a.request_id=previous.id
        and a.action='submitted' and a.detail->>'payroll_run_id'=p_run_id::text) then
      return jsonb_build_object('id',previous.id,'status',previous.status);
    end if;
    raise exception using errcode='23505',message='Request identity was already used for another leave record.';
  end if;
  if run.status not in ('draft','review_required') or period.current_finalized_run_id is not null then
    raise exception using errcode='55000',message='Use the existing correction workflow for a closed Payroll period.';
  end if;
  if p_work_date>=(now() at time zone 'Asia/Kuala_Lumpur')::date
    or exists (select 1 from crew_attendance_records a where a.employee_id=p_employee_id
      and timezone('Asia/Kuala_Lumpur',a.clock_in_at)::date=p_work_date) then
    raise exception using errcode='22023',message='Choose an elapsed leave date without conflicting attendance. Resolve attendance conflicts in Attendance.';
  end if;
  if exists (select 1 from crew_leave_requests l where l.employee_id=p_employee_id
      and l.status in ('pending','approved') and p_work_date between l.start_date and l.end_date)
    or exists (select 1 from crew_approved_leaves l where l.employee_id=p_employee_id
      and p_work_date between l.start_date and l.end_date) then
    raise exception using errcode='23P01',message='Leave already exists on this date. Review the existing record in Leave.';
  end if;
  insert into crew_leave_requests(id,employee_id,employment_outlet_id,leave_type,start_date,end_date,
    duration_type,requested_days,reason,document_status,submitted_by)
  values(p_request_id,p_employee_id,outlet,'unpaid',p_work_date,p_work_date,
    'full_day',1,reason,'not_required',actor);
  insert into crew_leave_audit(request_id,action,actor_type,actor_employee_id,actor_user_id,detail)
  values(p_request_id,'submitted','admin',actor,auth.uid(),
    jsonb_build_object('source','payroll_confirmed_unpaid_leave','payroll_run_id',p_run_id));
  return public.crew_leave_review(p_request_id,'approve',null);
end $$;
revoke all on function public.payroll_record_unpaid_leave(uuid,uuid,uuid,date,text) from public,anon,authenticated;
grant execute on function public.payroll_record_unpaid_leave(uuid,uuid,uuid,date,text) to authenticated;
notify pgrst,'reload schema';
