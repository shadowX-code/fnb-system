-- A date is recorded only when the supporting authorization covers repeat
-- charges. Existing authorizations without a date remain valid for their own
-- saved deduction, and do not authorize a separate deduction.
create function feedx_integrations.payroll_deduction_coverage(p_date text,p_through date)
returns boolean language sql stable set search_path=pg_catalog as $$
  select case when p_date is null then true
    when p_date ~ '^\d{4}-\d{2}-\d{2}$' and pg_input_is_valid(p_date,'date')
      then p_date::date>=p_through
    else false end;
$$;
revoke all on function feedx_integrations.payroll_deduction_coverage(text,date) from public,anon,authenticated;

-- Authorization stays on the existing adjustment or component version. Use the
-- saved row ID to resolve it under the same employee, employer and component.
create function feedx_integrations.payroll_deduction_authorization_choices(
  p_component_id uuid,p_run_id uuid,p_employee_id uuid,p_adjustment_id uuid,
  p_profile_id uuid,p_effective_from date
) returns table(source_id uuid, evidence jsonb)
language plpgsql stable set search_path=public,pg_temp as $$
declare
  entity uuid; employee uuid; on_date date; through_date date; c payroll_component_definitions%rowtype;
begin
  select * into c from public.payroll_component_definitions where id=p_component_id;
  if c.component_type is distinct from 'deduction' or not c.is_active then return; end if;
  if p_run_id is not null and p_profile_id is null then
    select p.legal_entity_id,p.period_end into entity,through_date
    from payroll_runs r join payroll_periods p on p.id=r.period_id
    where r.id=p_run_id and r.status in ('draft','review_required') and not r.foundation_only;
    if entity is null or not public.payroll_can_manage_entity(entity,'payroll.adjust')
      or not public.payroll_can_access_run_employee(p_run_id,p_employee_id,'payroll.adjust') then
      raise exception using errcode='42501',message='Payroll adjustment scope denied.';
    end if;
    employee:=p_employee_id;
    on_date:=public.payroll_employee_period_start(p_run_id,employee);
  elsif p_profile_id is not null and p_run_id is null and p_effective_from is not null then
    select f.employee_id into employee from payroll_profiles f where f.id=p_profile_id;
    if employee is null or not public.payroll_can_access_employee(employee,'payroll.setup') then
      raise exception using errcode='42501',message='Payroll component scope denied.';
    end if;
    entity:=(public.employee_employment_assignment_at(employee,p_effective_from)).legal_entity_id;
    if entity is null or not public.payroll_can_manage_entity(entity,'payroll.setup') then
      raise exception using errcode='42501',message='Payroll component employer scope denied.';
    end if;
    on_date:=p_effective_from;
    through_date:=(date_trunc('month',on_date)+interval '1 month - 1 day')::date;
    if c.mid_period_policy='next_full_period' and extract(day from on_date)<>1 then
      through_date:=(date_trunc('month',on_date)+interval '2 months - 1 day')::date;
    end if;
  else
    raise exception using errcode='22023',message='Select a Payroll Run or an effective-dated payroll profile.';
  end if;

  return query
  with matching as (
    select a.id,a.reason,a.amount,a.created_at,
      a.id=p_adjustment_id and a.run_id=p_run_id same_deduction
    from payroll_run_component_adjustments a join payroll_runs r on r.id=a.run_id
    join payroll_periods p on p.id=r.period_id
    where a.employee_id=employee and a.component_id=c.id and p.legal_entity_id=entity
      and a.reverses_id is null
      and ((a.id=p_adjustment_id and a.run_id=p_run_id) or p.period_end<on_date)
      and not exists(select 1 from payroll_run_component_adjustments reversed where reversed.reverses_id=a.id)
    union all
    select v.id,v.reason,v.amount,v.created_at,true
    from (
      select * from payroll_recurring_component_versions version
      where version.profile_id=p_profile_id and version.component_id=c.id
      order by version.effective_from desc limit 1
    ) v
    where v.is_active and v.effective_from<on_date
  ), verified as (
    select m.*,feedx_integrations.payroll_deduction_evidence(m.reason) proof
    from matching m where feedx_integrations.payroll_deduction_authorized(m.reason,c.code,entity,m.amount)
  ), eligible as (
    select v.*,lower(btrim(v.proof->>'record')) record_key from verified v
    where (v.same_deduction or (v.proof->>'authorization_through' is not null and v.proof->>'authorization_source' is null))
      and feedx_integrations.payroll_deduction_coverage(v.proof->>'authorization_through',through_date)
  )
  select distinct on (e.record_key) e.id,e.proof from eligible e
  order by e.record_key,e.same_deduction desc nulls last,e.created_at desc,e.id;
end $$;
revoke all on function feedx_integrations.payroll_deduction_authorization_choices(uuid,uuid,uuid,uuid,uuid,date) from public,anon,authenticated;

create function public.payroll_deduction_authorizations(
  p_component_id uuid,p_run_id uuid,p_employee_id uuid,p_adjustment_id uuid,
  p_profile_id uuid,p_effective_from date
) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',c.source_id,'reference',c.evidence->>'record',
    'limit',c.evidence->'limit') order by c.source_id),'[]'::jsonb)
  from feedx_integrations.payroll_deduction_authorization_choices(
    p_component_id,p_run_id,p_employee_id,p_adjustment_id,p_profile_id,p_effective_from) c;
$$;
revoke all on function public.payroll_deduction_authorizations(uuid,uuid,uuid,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.payroll_deduction_authorizations(uuid,uuid,uuid,uuid,uuid,date) to authenticated;

-- Resolve again at write time, and keep the existing add/edit/reverse command
-- and its request ID as the source of truth for the financial transaction.
create function public.payroll_draft_adjustment_save(p_request_id uuid,p_run_id uuid,p_employee_id uuid,p_action text,
  p_adjustment_id uuid,p_component_id uuid,p_amount numeric,p_remark text,p_authorization_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare proof jsonb; prior payroll_run_component_adjustments%rowtype; remark text;
begin
  perform public.payroll_admin_actor();
  if p_action is null or p_action not in ('add','edit') or p_authorization_id is null or nullif(btrim(p_remark),'') is null then
    raise exception using errcode='22023',message='A valid adjustment action and reason are required.';
  end if;
  if not public.payroll_can_access_run_employee(p_run_id,p_employee_id,'payroll.adjust') then
    raise exception using errcode='42501',message='Payroll adjustment scope denied.';
  end if;
  -- Serialize retry and revocation of the same source before reading the receipt.
  perform 1 from payroll_run_component_adjustments
  where id=p_authorization_id and employee_id=p_employee_id and component_id=p_component_id for update;
  select * into prior from payroll_run_component_adjustments where id=p_request_id;
  if prior.id is not null then
    proof:=feedx_integrations.payroll_deduction_evidence(prior.reason);
    if prior.run_id is distinct from p_run_id or prior.employee_id is distinct from p_employee_id
      or prior.component_id is distinct from p_component_id or prior.amount is distinct from p_amount
      or proof->>'authorization_source' is distinct from p_authorization_id::text
      or proof->>'adjustment_action' is distinct from p_action
      or proof->>'adjustment_replaces' is distinct from p_adjustment_id::text
      or proof->>'reason' is distinct from btrim(p_remark) then
      raise exception using errcode='23505',message='Request identity was already used for another deduction.';
    end if;
    remark:=regexp_replace(prior.reason,'^Admin remark: ','');
  else
    select c.evidence into proof from feedx_integrations.payroll_deduction_authorization_choices(
      p_component_id,p_run_id,p_employee_id,p_adjustment_id,null,null) c where c.source_id=p_authorization_id;
    if proof is null then raise exception using errcode='22023',message='The saved deduction authorization is no longer available. Review the supporting evidence.'; end if;
    remark:='Payroll deduction '||(proof||jsonb_build_object('reason',btrim(p_remark),'authorization_source',p_authorization_id,
      'adjustment_action',p_action,'adjustment_replaces',p_adjustment_id))::text;
  end if;
  return public.payroll_draft_adjustment_save(
    p_request_id,p_run_id,p_employee_id,p_action,p_adjustment_id,p_component_id,p_amount,remark);
end $$;

create function public.payroll_recurring_adjust(p_profile_id uuid,p_component_id uuid,p_effective_from date,
  p_amount numeric,p_is_active boolean,p_reason text,p_authorization_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare proof jsonb; employee uuid;
begin
  perform public.payroll_admin_actor();
  if not coalesce(p_is_active,false) or p_authorization_id is null or nullif(btrim(p_reason),'') is null then
    raise exception using errcode='22023',message='An active recurring deduction and reason are required.';
  end if;
  select f.employee_id into employee from payroll_profiles f where f.id=p_profile_id;
  if employee is null or not public.payroll_can_access_employee(employee,'payroll.setup') then
    raise exception using errcode='42501',message='Payroll component scope denied.';
  end if;
  perform 1 from payroll_profiles where id=p_profile_id for update;
  perform 1 from payroll_run_component_adjustments
  where id=p_authorization_id and employee_id=employee and component_id=p_component_id for update;
  select c.evidence into proof from feedx_integrations.payroll_deduction_authorization_choices(
    p_component_id,null,null,null,p_profile_id,p_effective_from) c where c.source_id=p_authorization_id;
  if proof is null then raise exception using errcode='22023',message='The saved deduction authorization is no longer available. Review the supporting evidence.'; end if;
  return public.payroll_recurring_adjust(p_profile_id,p_component_id,p_effective_from,p_amount,true,
    'Payroll deduction '||((proof-array['adjustment_action','adjustment_replaces'])||
      jsonb_build_object('reason',btrim(p_reason),'authorization_source',p_authorization_id))::text);
end $$;

revoke all on function public.payroll_draft_adjustment_save(uuid,uuid,uuid,text,uuid,uuid,numeric,text,uuid),
  public.payroll_recurring_adjust(uuid,uuid,date,numeric,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.payroll_draft_adjustment_save(uuid,uuid,uuid,text,uuid,uuid,numeric,text,uuid),
  public.payroll_recurring_adjust(uuid,uuid,date,numeric,boolean,text,uuid) to authenticated;

do $migration$
declare
  definition text:=pg_get_functiondef('feedx_integrations.payroll_deduction_insert_guard()'::regprocedure);
  anchor text:='  if c.code=''hostel_deduction''';
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll deduction insert guard'; end if;
  execute replace(definition,anchor,$guard$  if not feedx_integrations.payroll_deduction_coverage(
    feedx_integrations.payroll_deduction_evidence(new.reason)->>'authorization_through',
    (date_trunc('month',on_date)+interval '1 month'
      + case when TG_TABLE_NAME='payroll_recurring_component_versions' and c.mid_period_policy='next_full_period'
          and extract(day from on_date)<>1 then interval '1 month' else interval '0 days' end-interval '1 day')::date
  ) then
    raise exception using errcode='22023',message='The deduction authorization must cover the applicable payroll period.';
  end if;
$guard$||anchor);
end
$migration$;

do $migration$
declare
  definition text:=pg_get_functiondef('feedx_integrations.payroll_deduction_line_authorization(text,text,uuid,numeric)'::regprocedure);
  anchor text:='''limit'',e->>''limit'')';
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll deduction line authority'; end if;
  execute replace(definition,anchor,'''limit'',e->>''limit'') || case when e->>''authorization_through'' is not null then
    jsonb_build_object(''authorization_through'',e->>''authorization_through'') else ''{}''::jsonb end');
end
$migration$;

do $migration$
declare
  definition text:=pg_get_functiondef('feedx_integrations.payroll_manual_deduction_check(jsonb,numeric,date,jsonb)'::regprocedure);
  anchor text:='where a->>''approved'' is distinct from ''true''';
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll deduction check'; end if;
  execute replace(definition,anchor,anchor||E'\n          or not feedx_integrations.payroll_deduction_coverage(a->>''authorization_through'',(p_month+interval ''1 month - 1 day'')::date)');
end
$migration$;
notify pgrst,'reload schema';
