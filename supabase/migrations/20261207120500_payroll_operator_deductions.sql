-- Human Payroll commands can confirm a section 22 interest-free wage advance
-- from the ordinary deduction form. Exact statutory evidence paths remain intact.
create or replace function feedx_integrations.payroll_operator_advance_reason(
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
create or replace function feedx_integrations.payroll_deduction_internal_reference(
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
