-- Share the effective-employment check between deduction entry and projection.
-- Only immutable People revisions establish legal employer and jurisdiction.
create function feedx_integrations.payroll_deduction_employment_issue(p_spans jsonb,p_entity uuid)
returns text language sql stable set search_path=public,pg_temp as $$
  with active as (
    select r.id,r.legal_entity_id,r.employment_status,r.employment_jurisdiction
    from jsonb_array_elements(p_spans) span
    left join employee_employment_assignment_revisions r on r.id=(span->>'revision_id')::uuid
    where span->>'employment_status'='active'
  )
  select case
    when p_entity is null or not exists(select 1 from active)
      or exists(select 1 from active where id is null or legal_entity_id is distinct from p_entity
        or employment_status is distinct from 'active') then 'manual_deduction_employment_required'
    when exists(select 1 from active where employment_jurisdiction in ('sabah','sarawak'))
      then 'manual_deduction_jurisdiction_unsupported'
    when exists(select 1 from active where employment_jurisdiction is distinct from 'peninsular_labuan')
      then 'manual_deduction_jurisdiction_required'
  end
$$;
revoke all on function feedx_integrations.payroll_deduction_employment_issue(jsonb,uuid) from public,anon,authenticated;

do $migration$
declare
  guard text:=pg_get_functiondef('feedx_integrations.payroll_deduction_insert_guard()'::regprocedure);
  projection text:=pg_get_functiondef('feedx_integrations.payroll_manual_deduction_check(jsonb,numeric,date,jsonb)'::regprocedure);
  old_scope text:=$scope$  assignment:=public.employee_employment_assignment_at(employee,on_date);
  if TG_TABLE_NAME='payroll_recurring_component_versions' then entity:=assignment.legal_entity_id; end if;
  if assignment.employment_jurisdiction is distinct from 'peninsular_labuan'
    or assignment.legal_entity_id is distinct from entity or assignment.employment_status is distinct from 'active' then
    raise exception using errcode='22023',message='Confirm active Peninsular Malaysia or Labuan employment with this employer before recording a manual deduction.';
  end if;$scope$;
  old_projection text:=$projection$      case when not exists(select 1 from jsonb_array_elements(p_employment->'spans') s where s->>'employment_status'='active')
        or exists(select 1 from jsonb_array_elements(p_employment->'spans') s
          left join public.employee_employment_assignment_revisions r on r.id=(s->>'revision_id')::uuid
          where s->>'employment_status'='active' and r.employment_jurisdiction is distinct from 'peninsular_labuan')
        then 'manual_deduction_jurisdiction_required' end,$projection$;
begin
  if strpos(guard,old_scope)=0 or strpos(projection,old_projection)=0
    or strpos(guard,'  employee uuid; entity uuid; on_date date;')=0
    or strpos(guard,'select p.legal_entity_id into entity from public.payroll_runs r')=0 then
    raise exception 'Unexpected Payroll manual deduction authority';
  end if;

  guard:=replace(guard,'  employee uuid; entity uuid; on_date date;',
    '  employee uuid; entity uuid; on_date date; period_id uuid; employment jsonb; issue text;');
  guard:=replace(guard,'select p.legal_entity_id into entity from public.payroll_runs r',
    'select p.legal_entity_id,p.id into entity,period_id from public.payroll_runs r');
  execute replace(guard,old_scope,$scope$  if TG_TABLE_NAME='payroll_run_component_adjustments' then
    employment:=public.payroll_period_employment_resolve(employee,period_id);
    issue:=case when employment->>'state' is distinct from 'resolved'
      then 'manual_deduction_employment_required'
      else feedx_integrations.payroll_deduction_employment_issue(employment->'spans',entity)
    end;
  else
    assignment:=public.employee_employment_assignment_at(employee,on_date);
    entity:=assignment.legal_entity_id;
    issue:=feedx_integrations.payroll_deduction_employment_issue(
      jsonb_build_array(jsonb_build_object('revision_id',assignment.id,'employment_status',assignment.employment_status)),entity);
  end if;
  if issue is not null then
    raise exception using errcode='22023',message=case issue
      when 'manual_deduction_employment_required' then 'Resolve the employee’s dated employment and Legal Employer in People → Change Employment before saving this deduction.'
      when 'manual_deduction_jurisdiction_unsupported' then 'Manual deductions currently support only Peninsular Malaysia or Labuan employment. Review the applicable rules for this employee’s jurisdiction.'
      else 'Confirm Employment Jurisdiction for the applicable dates in People → Change Employment before saving this deduction.'
    end;
  end if;$scope$);

  execute replace(projection,old_projection,$projection$      case when p_employment->>'state' is distinct from 'resolved'
        then 'manual_deduction_employment_required'
        else feedx_integrations.payroll_deduction_employment_issue(
          p_employment->'spans',(p_employment#>>'{identity,legal_entity_id}')::uuid)
      end,$projection$);
end
$migration$;
