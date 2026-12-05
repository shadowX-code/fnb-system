-- Reuse the canonical dated resolver for both population reads and one-employee
-- authorization. The indexed raw revision predicate is only a candidate filter.
create function public.payroll_run_membership_evidence(p_run_id uuid, p_employee_id uuid)
returns table(employee_id uuid, employment jsonb)
language sql stable security definer set search_path=public,pg_temp as $$
  with dated_membership as materialized (
    select e.id, period.legal_entity_id, public.payroll_period_employment_resolve(e.id,period.id) as evidence
    from public.payroll_runs r
    join public.payroll_periods period on period.id=r.period_id
    join public.employees e on e.joined_date<=period.period_end
    where r.id=p_run_id and r.status not in ('finalized','paid')
      and (p_employee_id is null or e.id=p_employee_id)
      and exists(select 1 from public.employee_employment_assignment_revisions candidate
        where candidate.employee_id=e.id and candidate.legal_entity_id=period.legal_entity_id
          and candidate.effective_from<=period.period_end)
  )
  select s.employee_id, null::jsonb
  from public.payroll_run_profile_snapshots s
  join public.payroll_runs r on r.id=s.run_id
  where r.id=p_run_id and r.status in ('finalized','paid')
    and (p_employee_id is null or s.employee_id=p_employee_id)
  union all
  select m.id,m.evidence from dated_membership m
  where (m.evidence->'entity_ids') ? m.legal_entity_id::text
$$;
revoke all on function public.payroll_run_membership_evidence(uuid,uuid) from public,anon,authenticated;

create or replace function public.payroll_run_employee_ids(p_run_id uuid)
returns table(employee_id uuid)
language sql stable security definer set search_path=public as $$
  select m.employee_id from public.payroll_run_membership_evidence(p_run_id,null) m
$$;

create or replace function public.payroll_can_access_run_employee(p_run_id uuid, p_employee_id uuid, p_permission text)
returns boolean language plpgsql stable security definer set search_path=public as $$
declare
  v_period public.payroll_periods%rowtype;
  v_run public.payroll_runs%rowtype;
  v_workplace text;
  v_employment jsonb;
begin
  select * into v_run from public.payroll_runs where id=p_run_id;
  select * into v_period from public.payroll_periods where id=v_run.period_id;
  if p_employee_id is null or v_period.id is null
    or not public.payroll_can_manage_entity(v_period.legal_entity_id,p_permission) then return false; end if;
  select member.employment into v_employment
    from public.payroll_run_membership_evidence(p_run_id,p_employee_id) member;
  if not found then return false; end if;
  if public.current_user_has_all_outlet_access() then return true; end if;
  if v_run.status in ('finalized','paid') then
    select identity->>'workplace' into v_workplace from public.payroll_payslip_identity_snapshots
      where run_id=p_run_id and employee_id=p_employee_id;
  else
    v_workplace:=v_employment->'identity'->>'workplace';
  end if;
  return exists(select 1 from public.outlets outlet
    where public.current_user_can_access_outlet(outlet.id)
      and (lower(outlet.name)=lower(v_workplace) or lower(outlet.code)=lower(v_workplace)));
end $$;

-- The nearest-employer test already requires at least one revision naming the
-- Run employer. Restrict the scan before performing any per-day resolution.
do $patch$
declare
  original text := pg_get_functiondef('public.payroll_period_population_gaps(uuid)'::regprocedure);
  definition text;
begin
  definition := replace(original, 'with known_employers as materialized (', $sql$
  with candidates as materialized (
    select distinct r.employee_id
    from public.payroll_periods p
    join public.employee_employment_assignment_revisions r on r.legal_entity_id=p.legal_entity_id
    where p.id=p_period_id
  ), known_employers as materialized (
  $sql$);
  if definition=original or strpos(definition,'cross join public.employees e')=0
    or strpos(definition,'where r.legal_entity_id is not null')=0 then raise exception 'Unexpected Payroll population-gap authority'; end if;
  definition := replace(definition,'where r.legal_entity_id is not null',
    'where r.legal_entity_id is not null and r.employee_id in (select employee_id from candidates)');
  definition := replace(definition,'cross join public.employees e',
    'cross join candidates candidate join public.employees e on e.id=candidate.employee_id');
  execute definition;
end
$patch$;

-- Preserve the aggregate gap count even when the actor cannot see an
-- individual detail row. Count, detail and blocker use the same execution.
do $patch$
declare
  original text := pg_get_functiondef('feedx_integrations.hr_payroll_run_preparation_read(uuid,uuid)'::regprocedure);
  anchor text := '  return jsonb_build_object(''results'',v_rows,''employment_population''';
  definition text;
begin
  if strpos(original,anchor)=0 or strpos(original,'v_rows jsonb:=''[]''::jsonb;')=0 then
    raise exception 'Unexpected Payroll Run preparation authority';
  end if;
  definition := left(original,strpos(original,anchor)-1);
  definition := replace(definition,'v_rows jsonb:=''[]''::jsonb;',
    'v_rows jsonb:=''[]''::jsonb; v_population jsonb; v_gap_count integer;');
  execute definition || $body$
  if v_run.status not in ('finalized','paid') then
    select count(*), jsonb_build_object('unresolved_count',count(*),
      'records',coalesce(jsonb_agg(jsonb_build_object('employee_id',g.employee_id,
        'employee_name',e.full_name,'date_from',g.date_from,'date_to',g.date_to,
        'employment',jsonb_build_object('state','review_required','issue',g.issue,'missing_field',g.missing_field))
        order by g.date_from,g.employee_id) filter (where case when p_machine is null
          then public.payroll_can_access_employee(g.employee_id,'payroll.view')
          else feedx_integrations.hr_actor_employee(p_machine,g.employee_id) end),'[]'::jsonb))
    into v_gap_count,v_population
    from public.payroll_period_population_gaps(v_period.id) g
    left join public.employees e on e.id=g.employee_id;
  end if;
  return jsonb_build_object('results',v_rows,'employment_population',v_population,
    'period_start',v_period.period_start,'period_end',v_period.period_end,
    'employment_issue',case when v_gap_count>0 then 'employment_population_requires_review' end);
end
$function$
$body$;
end
$patch$;
