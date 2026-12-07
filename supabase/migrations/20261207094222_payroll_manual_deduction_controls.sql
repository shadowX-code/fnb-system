-- Extend the existing component catalogue and append-only adjustment authorities.
select set_config('feedx.payroll_command','yes',true);
insert into public.payroll_component_definitions
  (code,name,component_type,epf_treatment,socso_treatment,eis_treatment,pcb_treatment,mid_period_policy)
values ('salary_advance','Salary Advance','deduction','excluded','excluded','excluded','excluded','next_full_period'),
       ('staff_loan_repayment','Staff Loan Repayment','deduction','excluded','excluded','excluded','excluded','next_full_period'),
       ('hostel_deduction','Hostel Deduction','deduction','excluded','excluded','excluded','excluded','next_full_period'),
       ('staff_purchase','Staff Purchase','deduction','excluded','excluded','excluded','excluded','next_full_period'),
       ('other_authorized_deduction','Other Authorized Deduction','deduction','excluded','excluded','excluded','excluded','next_full_period')
on conflict (code) do nothing;

-- Store the employer's structured evidence with the existing immutable reason.
-- Older free-text reasons and non-deductions keep their representation.
create function feedx_integrations.payroll_deduction_evidence(p_reason text)
returns jsonb language plpgsql immutable set search_path=pg_catalog as $$
declare payload text:=regexp_replace(coalesce(p_reason,''),'^Admin remark: ','');
begin
  if left(payload,18)='Payroll deduction ' then return substr(payload,19)::jsonb; end if;
  return null;
exception when invalid_text_representation then return null;
end $$;

create function feedx_integrations.payroll_deduction_authorized(p_reason text,p_code text,p_entity uuid,p_amount numeric)
returns boolean language plpgsql immutable set search_path=pg_catalog as $$
declare e jsonb:=feedx_integrations.payroll_deduction_evidence(p_reason);
begin
  if jsonb_typeof(e) is distinct from 'object' or p_entity is null
    or e->>'employer' is distinct from p_entity::text
    or nullif(btrim(e->>'reason'),'') is null
    or nullif(btrim(e->>'record'),'') is null
    or (e->'confirmed') is distinct from 'true'::jsonb
    or coalesce(e->>'limit','') !~ '^[0-9]{1,11}([.][0-9]{1,2})?$'
    or p_amount is null or p_amount<=0
    or p_code ~ '(^|_)(attendance|absence|unpaid|leave|lateness|late|early|fine|penalty|epf|socso|eis|pcb|lindung|statutory)(_|$)'
  then return false; end if;
  if p_code<>'salary_advance' and (nullif(btrim(e->>'permission'),'') is null
    or nullif(btrim(e->>'request'),'') is null) then return false; end if;
  if p_code='hostel_deduction' and nullif(btrim(e->>'certificate'),'') is null then return false; end if;
  return p_amount<=(e->>'limit')::numeric;
end $$;

-- Only the validation result and an opaque reference key are needed for totals.
create function feedx_integrations.payroll_deduction_line_authorization(p_reason text,p_code text,p_entity uuid,p_amount numeric)
returns jsonb language sql immutable set search_path=pg_catalog as $$
  select jsonb_build_object('approved',feedx_integrations.payroll_deduction_authorized(p_reason,p_code,p_entity,p_amount),
    'record_key',md5(lower(btrim(e->>'record'))),'limit',e->>'limit')
  from (select feedx_integrations.payroll_deduction_evidence(p_reason) e) evidence;
$$;

-- Validate the same input regardless of which existing Admin or Agent
-- adjustment command reaches the append-only table.
create function feedx_integrations.payroll_deduction_insert_guard()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.payroll_component_definitions%rowtype;
  assignment public.employee_employment_assignment_revisions%rowtype;
  employee uuid; entity uuid; on_date date;
begin
  select * into c from public.payroll_component_definitions where id=new.component_id;
  if c.component_type is distinct from 'deduction' then return new; end if;
  if TG_TABLE_NAME='payroll_run_component_adjustments' then
    if new.reverses_id is not null then return new; end if;
    employee:=new.employee_id;
    select p.legal_entity_id into entity from public.payroll_runs r
    join public.payroll_periods p on p.id=r.period_id where r.id=new.run_id;
    on_date:=public.payroll_employee_period_start(new.run_id,employee);
  else
    if not new.is_active then return new; end if;
    if c.mid_period_policy is null then
      raise exception using errcode='22023',message='Configure the recurring deduction period policy before assigning it.';
    end if;
    select p.employee_id into employee from public.payroll_profiles p where p.id=new.profile_id;
    on_date:=new.effective_from;
  end if;
  assignment:=public.employee_employment_assignment_at(employee,on_date);
  if TG_TABLE_NAME='payroll_recurring_component_versions' then entity:=assignment.legal_entity_id; end if;
  if assignment.employment_jurisdiction is distinct from 'peninsular_labuan'
    or assignment.legal_entity_id is distinct from entity or assignment.employment_status is distinct from 'active' then
    raise exception using errcode='22023',message='Confirm active Peninsular Malaysia or Labuan employment with this employer before recording a manual deduction.';
  end if;
  if not feedx_integrations.payroll_deduction_authorized(new.reason,c.code,entity,new.amount) then
    raise exception using errcode='22023',message='Enter valid deduction authorization and an approved amount. Attendance, leave and statutory items use their own Payroll workflows.';
  end if;
  if c.code='hostel_deduction' and new.amount > (case when on_date<date '2026-03-01' then 100 else 150 end) then
    raise exception using errcode='22023',message='Hostel deduction exceeds the applicable monthly accommodation limit.';
  end if;
  return new;
end $$;
create trigger payroll_deduction_adjustment_guard before insert on public.payroll_run_component_adjustments
for each row execute function feedx_integrations.payroll_deduction_insert_guard();
create trigger payroll_deduction_recurring_guard before insert on public.payroll_recurring_component_versions
for each row execute function feedx_integrations.payroll_deduction_insert_guard();

-- Annotate only component deductions. The existing earnings, statutory base,
-- adjustment rollback, scoped refresh and frozen read paths stay in place.
do $migration$
declare definition text:=pg_get_functiondef('feedx_integrations.payroll_calculation_with_days(uuid,uuid,jsonb,jsonb,text[])'::regprocedure);
  recurring text:='      if v_line is null or v_line=''null''::jsonb then continue; end if;';
  adjustment text:='      ''source'',jsonb_build_object(''run_adjustment_id'',v_adjustment.id,'||E'\n'||'        ''component_definition_id'',v_component.id));';
  columns text:='select a.id,a.component_id,a.amount from public.payroll_run_component_adjustments a';
begin
  if strpos(definition,recurring)=0 or strpos(definition,adjustment)=0 or strpos(definition,columns)=0 then
    raise exception 'Unexpected Payroll component calculation contract';
  end if;
  definition:=replace(definition,columns,'select a.id,a.component_id,a.amount,a.reason from public.payroll_run_component_adjustments a');
  definition:=replace(definition,recurring,recurring||$rec$
      if v_line->>'kind'='deduction' and (v_line->>'amount')::numeric>0 then
        v_line:=jsonb_set(v_line,'{source,deduction_authorizations}',coalesce((
          select jsonb_agg(feedx_integrations.payroll_deduction_line_authorization(a->>'reason',v_line->>'code',
            v_period.legal_entity_id,(a->>'amount')::numeric))
          from jsonb_array_elements(v_source#>'{evidence,assignments}') a
          where v_source#>'{evidence,active_version_ids}' ? (a->>'id')
        ),'[]'::jsonb));
      end if;$rec$);
  definition:=replace(definition,adjustment,adjustment||$adj$
    if v_line->>'kind'='deduction' then
      v_line:=jsonb_set(v_line,'{source,deduction_authorizations}',jsonb_build_array(
        feedx_integrations.payroll_deduction_line_authorization(v_adjustment.reason,v_component.code,
          v_period.legal_entity_id,v_adjustment.amount)));
    end if;$adj$);
  execute definition;
end
$migration$;

-- Check the payable amount only after the existing statutory projection has
-- calculated employee contributions and PCB. Use core wages actually earned
-- as the conservative cap base and never include reimbursements or components.
create function feedx_integrations.payroll_manual_deduction_check(
  p_lines jsonb,p_employee_statutory numeric,p_month date,p_employment jsonb
) returns jsonb language sql stable set search_path=public,pg_temp as $$
  with lines as materialized (select x,ord from jsonb_array_elements(p_lines) with ordinality as line(x,ord)),
  manual as materialized (
    select x,ord from lines where x->>'kind'='deduction' and x#>>'{source,component_definition_id}' is not null
      and (x->>'amount')::numeric>0
  ), amounts as (
    select coalesce(sum((x->>'amount')::numeric),0) manual,
      coalesce(sum((x->>'amount')::numeric) filter (where x->>'code'='hostel_deduction'),0) hostel
    from manual
  ), refs as (
    select ord,a->>'record_key' ref
    from manual cross join lateral jsonb_array_elements(coalesce(x#>'{source,deduction_authorizations}','[]'::jsonb)) a
    where a->>'approved'='true'
    group by ord,a->>'record_key'
  ), hostel_terms as (
    select min((a->>'limit')::numeric) authorized_limit
    from manual cross join lateral jsonb_array_elements(x#>'{source,deduction_authorizations}') a
    where x->>'code'='hostel_deduction' and a->>'approved'='true'
  ), wages as (
    select greatest(0,coalesce(sum(case
      when x->>'kind'='earning' and x#>>'{source,component_definition_id}' is null then (x->>'amount')::numeric
      when x->>'kind'='deduction' and x->>'code'='unpaid_time' then -(x->>'amount')::numeric
      else 0 end),0)) earned from lines
  )
  select case when amounts.manual>0 then jsonb_build_object(
    'manual_amount',amounts.manual,'employee_statutory',p_employee_statutory,
    'cap',trunc(wages.earned/2,2),'issues',to_jsonb(array_remove(array[
      case when not exists(select 1 from jsonb_array_elements(p_employment->'spans') s where s->>'employment_status'='active')
        or exists(select 1 from jsonb_array_elements(p_employment->'spans') s
          left join public.employee_employment_assignment_revisions r on r.id=(s->>'revision_id')::uuid
          where s->>'employment_status'='active' and r.employment_jurisdiction is distinct from 'peninsular_labuan')
        then 'manual_deduction_jurisdiction_required' end,
      case when exists(select 1 from manual where not exists(
          select 1 from jsonb_array_elements(x#>'{source,deduction_authorizations}'))
        or exists(select 1 from jsonb_array_elements(x#>'{source,deduction_authorizations}') a
          where a->>'approved' is distinct from 'true'
          or case when a->>'approved'='true' then (x->>'amount')::numeric>(a->>'limit')::numeric else false end))
        then 'manual_deduction_authorization_required' end,
      case when exists(select 1 from refs group by ref having count(*)>1) then 'manual_deduction_duplicate' end,
      case when amounts.hostel>least(hostel_terms.authorized_limit,case when p_month<date '2026-03-01' then 100 else 150 end)
        then 'manual_deduction_hostel_limit' end,
      case when amounts.manual+p_employee_statutory>trunc(wages.earned/2,2) then 'manual_deduction_monthly_limit' end
    ],null))) end
  from amounts cross join wages cross join hostel_terms;
$$;

do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.payroll_statutory_with_calculation(uuid,uuid,jsonb)'::regprocedure);
  declaration text := 'employee_amount numeric; applicable boolean; lindung_line jsonb; frozen jsonb; status text;';
  anchor text := ' status:=case when cardinality(issues)=0 then ''ready'' else ''review_required'' end;';
begin
  if strpos(definition,declaration)=0 or strpos(definition,anchor)=0 then
    raise exception 'Unexpected Payroll statutory totals contract';
  end if;
  definition:=replace(definition,declaration,declaration||' deduction_check jsonb;');
  execute replace(definition,anchor,$check$ if run.status in ('draft','review_required','ready')
    and calc.non_statutory_deductions>0 then
   deduction_check:=feedx_integrations.payroll_manual_deduction_check(
     calc.lines,employee_total,period.period_start,calc.inputs->'employment_assignment');
   if deduction_check is not null then
    inputs:=inputs||jsonb_build_object('manual_deduction_check',deduction_check);
    issues:=issues||array(select jsonb_array_elements_text(deduction_check->'issues'));
   end if;
 end if;
$check$||anchor);
end
$migration$;

revoke all on function feedx_integrations.payroll_deduction_evidence(text),
  feedx_integrations.payroll_deduction_authorized(text,text,uuid,numeric),
  feedx_integrations.payroll_deduction_insert_guard(),
  feedx_integrations.payroll_deduction_line_authorization(text,text,uuid,numeric),
  feedx_integrations.payroll_manual_deduction_check(jsonb,numeric,date,jsonb) from public,anon,authenticated;

do $migration$
declare definition text:=pg_get_functiondef('public.payroll_draft_adjustment_save(uuid,uuid,uuid,text,uuid,uuid,numeric,text)'::regprocedure);
  anchor text:='  v_reverse_id:=case';
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll draft adjustment contract'; end if;
  execute replace(definition,anchor,$require$  if nullif(btrim(p_remark),'') is null and exists(
    select 1 from public.payroll_component_definitions c where c.id=v_source.component_id and c.component_type='deduction'
  ) then
    raise exception using errcode='22023',message='A reason is required to change or remove a deduction.';
  end if;
$require$||anchor);
end
$migration$;
