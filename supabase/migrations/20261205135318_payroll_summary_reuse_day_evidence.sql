-- Resolve an employee's live daily inputs once within the caller's read snapshot.
-- This private function does not create stored projections or trust client input.
create function feedx_integrations.payroll_run_day_evidence(
  p_employee_id uuid, p_profile_id uuid, p_from date, p_to date
)
returns jsonb language sql stable set search_path=public,pg_temp as $$
  with saved as (
    select distinct on (work_date) work_date, to_jsonb(t) as evidence
    from public.payroll_payable_time_versions t
    where profile_id=p_profile_id and work_date between p_from and p_to
    order by work_date, revision desc
  ), sources as materialized (
    select day::date as work_date, public.payroll_time_evidence(p_employee_id,day::date) as evidence
    from generate_series(p_from,p_to,interval '1 day') day
  )
  select jsonb_object_agg(sources.work_date,jsonb_build_object(
    'source',sources.evidence,'saved',saved.evidence,
    'requirement',public.payroll_time_requirement(sources.evidence,saved.evidence)))
  from sources left join saved using(work_date)
$$;
revoke all on function feedx_integrations.payroll_run_day_evidence(uuid,uuid,date,date) from public,anon,authenticated;

create function feedx_integrations.payroll_run_employee_workplace_allowed(
  p_run_id uuid, p_employee_id uuid, p_frozen boolean, p_employment jsonb
)
returns boolean language plpgsql stable set search_path=public,pg_temp as $$
declare workplace text;
begin
  if public.current_user_has_all_outlet_access() then return true; end if;
  if p_frozen then
    select identity->>'workplace' into workplace from public.payroll_payslip_identity_snapshots
    where run_id=p_run_id and employee_id=p_employee_id;
  else
    workplace:=p_employment#>>'{identity,workplace}';
  end if;
  return exists(select 1 from public.outlets outlet
    where public.current_user_can_access_outlet(outlet.id)
      and (lower(outlet.name)=lower(workplace) or lower(outlet.code)=lower(workplace)));
end
$$;
revoke all on function feedx_integrations.payroll_run_employee_workplace_allowed(uuid,uuid,boolean,jsonb) from public,anon,authenticated;

create or replace function public.payroll_can_access_run_employee(p_run_id uuid, p_employee_id uuid, p_permission text)
returns boolean language plpgsql stable security definer set search_path=public as $$
declare
  v_period public.payroll_periods%rowtype;
  v_run public.payroll_runs%rowtype;
  v_employment jsonb;
begin
  select * into v_run from public.payroll_runs where id=p_run_id;
  select * into v_period from public.payroll_periods where id=v_run.period_id;
  if p_employee_id is null or v_period.id is null
    or not public.payroll_can_manage_entity(v_period.legal_entity_id,p_permission) then return false; end if;
  select member.employment into v_employment
    from public.payroll_run_membership_evidence(p_run_id,p_employee_id) member;
  if not found then return false; end if;
  return feedx_integrations.payroll_run_employee_workplace_allowed(
    p_run_id,p_employee_id,v_run.status in ('finalized','paid'),v_employment);
end
$$;

-- Only dates appearing in an assigned calendar could return a paid-holiday
-- fallback when live time evidence is missing. Actual outlet selection and
-- statutory pricing remain in the canonical PH context.
create function feedx_integrations.payroll_run_possible_holiday_dates(p_entity uuid, p_from date, p_to date)
returns text[] language sql stable set search_path=public,pg_temp as $$
  select coalesce(array_agg(distinct entry#>>'{holiday,holiday_date}')
    filter (where entry#>>'{holiday,holiday_date}' is not null),'{}'::text[])
  from public.payroll_paid_holiday_assignments assignment
  join public.payroll_paid_holiday_policy_versions policy on policy.id=assignment.policy_version_id
  join public.payroll_holiday_calendar_versions calendar on calendar.id=policy.calendar_version_id
  cross join lateral jsonb_array_elements(calendar.entries||policy.additional_entries) entry
  where assignment.legal_entity_id=p_entity
    and assignment.year between extract(year from p_from) and extract(year from p_to)
$$;
revoke all on function feedx_integrations.payroll_run_possible_holiday_dates(uuid,date,date) from public,anon,authenticated;

-- Retain one implementation of each authority. Anchor each signature and body
-- change to the currently deployed definition; abort on a divergent definition.
do $migration$
declare definition text := pg_get_functiondef('public.payroll_ph_statutory_context(uuid,uuid,date)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_ph_statutory_context(p_run uuid, p_employee uuid, p_day date)$sql$, $sql$feedx_integrations.payroll_ph_context_with_source(p_run uuid, p_employee uuid, p_day date, p_source jsonb, p_source_resolved boolean)$sql$],
    array[$sql$source:=payroll_time_evidence(p_employee,p_day);$sql$, $sql$source:=case when p_source_resolved then p_source else payroll_time_evidence(p_employee,p_day) end;$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_ph_statutory_context(uuid,uuid,date)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

-- Deep links already identify a Run. Resolve its read path while the browser
-- loads the independent Payroll foundation. Neither branch performs Prepare.
create function public.payroll_run_entry_read(p_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare run_status text; entity_id uuid; payload jsonb;
begin
  perform public.payroll_admin_actor();
  select r.status,p.legal_entity_id into run_status,entity_id
  from public.payroll_runs r join public.payroll_periods p on p.id=r.period_id where r.id=p_run_id;
  if entity_id is null or not public.payroll_can_manage_entity(entity_id,'payroll.view') then
    raise exception using errcode='42501',message='Payroll Run view authority denied.';
  end if;
  payload:=case when run_status in ('finalized','paid') then public.payroll_finalized_record_read(p_run_id)
    else public.payroll_run_summary_read(p_run_id) end;
  return jsonb_build_object('run_id',p_run_id,'status',run_status,'data',payload);
end
$$;
revoke all on function public.payroll_run_entry_read(uuid) from public,anon,authenticated;
grant execute on function public.payroll_run_entry_read(uuid) to authenticated;
create or replace function public.payroll_ph_statutory_context(p_run uuid, p_employee uuid, p_day date)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_ph_context_with_source(p_run,p_employee,p_day,null,false)
$$;
revoke all on function feedx_integrations.payroll_ph_context_with_source(uuid,uuid,date,jsonb,boolean) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('public.payroll_ph_statutory_project(uuid,uuid,date)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_ph_statutory_project(p_run uuid, p_employee uuid, p_day date)$sql$, $sql$feedx_integrations.payroll_ph_projection_with_source(p_run uuid, p_employee uuid, p_day date, p_source jsonb, p_source_resolved boolean)$sql$],
    array[$sql$context jsonb:=payroll_ph_statutory_context(p_run,p_employee,p_day);$sql$, $sql$context jsonb:=feedx_integrations.payroll_ph_context_with_source(p_run,p_employee,p_day,p_source,p_source_resolved);$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_ph_statutory_project(uuid,uuid,date)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function public.payroll_ph_statutory_project(p_run uuid, p_employee uuid, p_day date)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_ph_projection_with_source(p_run,p_employee,p_day,null,false)
$$;
revoke all on function feedx_integrations.payroll_ph_projection_with_source(uuid,uuid,date,jsonb,boolean) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('public.payroll_calculation_project(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_calculation_project(p_run_id uuid, p_employee_id uuid)$sql$, $sql$feedx_integrations.payroll_calculation_with_days(p_run_id uuid, p_employee_id uuid, p_days jsonb, p_employment jsonb, p_ph_dates text[])$sql$],
    array[$sql$      v_source:=public.payroll_time_evidence(p_employee_id,v_day);
      select * into v_time from public.payroll_payable_time_versions
        where profile_id=v_profile.id and work_date=v_day order by revision desc limit 1;
      v_requirement:=public.payroll_time_requirement(v_source,to_jsonb(v_time));$sql$, $sql$      if p_days is not null then
        v_source:=nullif(p_days->v_day::text->'source','null'::jsonb);
        v_time:=jsonb_populate_record(null::public.payroll_payable_time_versions,
          nullif(p_days->v_day::text->'saved','null'::jsonb));
        v_requirement:=nullif(p_days->v_day::text->'requirement','null'::jsonb);
      else
        v_source:=public.payroll_time_evidence(p_employee_id,v_day);
        select * into v_time from public.payroll_payable_time_versions
          where profile_id=v_profile.id and work_date=v_day order by revision desc limit 1;
        v_requirement:=public.payroll_time_requirement(v_source,to_jsonb(v_time));
      end if;$sql$],
    array[$sql$      select * into v_time from public.payroll_payable_time_versions
        where profile_id=v_profile.id and work_date=v_day order by revision desc limit 1;
      v_inputs:=jsonb_set(v_inputs,'{time}'$sql$, $sql$      v_inputs:=jsonb_set(v_inputs,'{time}'$sql$],
    array[$sql$      v_ph:=public.payroll_ph_statutory_project(p_run_id,p_employee_id,v_day);$sql$, $sql$      -- A non-holiday live source cannot yield a statutory PH context. A
      -- missing source still needs the canonical workplace/policy fallback.
      v_ph:=case when v_source#>>'{paid_holiday_policy,status}'='paid_holiday'
        or (v_source is null and (p_ph_dates is null or v_day::text=any(p_ph_dates))) then feedx_integrations.payroll_ph_projection_with_source(p_run_id,p_employee_id,v_day,v_source,true) end;$sql$],
    array[$sql$v_employment:=public.payroll_period_employment_resolve(p_employee_id,v_period.id);$sql$,
      $sql$v_employment:=coalesce(p_employment,public.payroll_period_employment_resolve(p_employee_id,v_period.id));$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_calculation_project(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function public.payroll_calculation_project(p_run_id uuid, p_employee_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_calculation_with_days(p_run_id,p_employee_id,null,null,null)
$$;
revoke all on function feedx_integrations.payroll_calculation_with_days(uuid,uuid,jsonb,jsonb,text[]) from public,anon,authenticated;

-- Statutory freshness compares with the same current earnings fingerprint.
-- Callers without a projection still resolve it inside the same authority.
do $migration$
declare definition text := pg_get_functiondef('public.payroll_statutory_project_pre_epf_oct2025(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_statutory_project_pre_epf_oct2025(p_run_id uuid, p_employee_id uuid)$sql$, $sql$feedx_integrations.payroll_statutory_base_with_calculation(p_run_id uuid, p_employee_id uuid, p_calculation jsonb)$sql$],
    array[$sql$(public.payroll_calculation_project(p_run_id,p_employee_id)->>'input_fingerprint')$sql$, $sql$(case when p_calculation is not null then p_calculation->>'input_fingerprint'
        else public.payroll_calculation_project(p_run_id,p_employee_id)->>'input_fingerprint' end)$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_statutory_project_pre_epf_oct2025(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function public.payroll_statutory_project_pre_epf_oct2025(p_run_id uuid, p_employee_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_statutory_base_with_calculation(p_run_id,p_employee_id,null)
$$;
revoke all on function feedx_integrations.payroll_statutory_base_with_calculation(uuid,uuid,jsonb) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('public.payroll_statutory_project_pre_manual_pcb(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_statutory_project_pre_manual_pcb(p_run_id uuid, p_employee_id uuid)$sql$, $sql$feedx_integrations.payroll_statutory_epf_with_calculation(p_run_id uuid, p_employee_id uuid, p_calculation jsonb)$sql$],
    array[$sql$public.payroll_statutory_project_pre_epf_oct2025(p_run_id,p_employee_id)$sql$, $sql$feedx_integrations.payroll_statutory_base_with_calculation(p_run_id,p_employee_id,p_calculation)$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_statutory_project_pre_manual_pcb(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function public.payroll_statutory_project_pre_manual_pcb(p_run_id uuid, p_employee_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_statutory_epf_with_calculation(p_run_id,p_employee_id,null)
$$;
revoke all on function feedx_integrations.payroll_statutory_epf_with_calculation(uuid,uuid,jsonb) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('public.payroll_statutory_project_pre_lindung(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_statutory_project_pre_lindung(p_run_id uuid, p_employee_id uuid)$sql$, $sql$feedx_integrations.payroll_statutory_pcb_with_calculation(p_run_id uuid, p_employee_id uuid, p_calculation jsonb)$sql$],
    array[$sql$public.payroll_statutory_project_pre_manual_pcb(p_run_id,p_employee_id)$sql$, $sql$feedx_integrations.payroll_statutory_epf_with_calculation(p_run_id,p_employee_id,p_calculation)$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_statutory_project_pre_lindung(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function public.payroll_statutory_project_pre_lindung(p_run_id uuid, p_employee_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_statutory_pcb_with_calculation(p_run_id,p_employee_id,null)
$$;
revoke all on function feedx_integrations.payroll_statutory_pcb_with_calculation(uuid,uuid,jsonb) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('public.payroll_statutory_project(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_statutory_project(p_run_id uuid, p_employee_id uuid)$sql$, $sql$feedx_integrations.payroll_statutory_with_calculation(p_run_id uuid, p_employee_id uuid, p_calculation jsonb)$sql$],
    array[$sql$public.payroll_statutory_project_pre_lindung(p_run_id,p_employee_id)$sql$, $sql$feedx_integrations.payroll_statutory_pcb_with_calculation(p_run_id,p_employee_id,p_calculation)$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_statutory_project(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function public.payroll_statutory_project(p_run_id uuid, p_employee_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select feedx_integrations.payroll_statutory_with_calculation(p_run_id,p_employee_id,null)
$$;
revoke all on function feedx_integrations.payroll_statutory_with_calculation(uuid,uuid,jsonb) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.payroll_run_preparation(uuid,uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$feedx_integrations.payroll_run_preparation(p_machine uuid, p_run_id uuid, p_employee_id uuid)$sql$, $sql$feedx_integrations.payroll_run_prepare_projection(p_machine uuid, p_run_id uuid, p_employee_id uuid, p_share_days boolean)$sql$],
    array[$sql$v_gap_count integer;$sql$, $sql$v_gap_count integer; v_days jsonb; v_ph_dates text[];$sql$],
    array[$sql$  for v_member in select m.employee_id,m.employment,p.id profile_id$sql$,
      $sql$  if p_share_days and v_run.status not in ('finalized','paid') then
    v_ph_dates:=feedx_integrations.payroll_run_possible_holiday_dates(v_period.legal_entity_id,
      v_period.period_start,v_period.period_end);
  end if;
  for v_member in select m.employee_id,m.employment,p.id profile_id$sql$],
    array[$sql$and not public.payroll_can_access_run_employee(p_run_id,v_member.employee_id,'payroll.view'))$sql$,
      $sql$and not case when p_share_days then
        feedx_integrations.payroll_run_employee_workplace_allowed(p_run_id,v_member.employee_id,false,v_member.employment)
      else public.payroll_can_access_run_employee(p_run_id,v_member.employee_id,'payroll.view') end)$sql$],
    array[$sql$      v_projection:=public.payroll_calculation_project(p_run_id,v_member.employee_id);$sql$, $sql$      v_days:=case when p_share_days and v_member.profile_id is not null then
        feedx_integrations.payroll_run_day_evidence(v_member.employee_id,v_member.profile_id,
          v_period.period_start,v_period.period_end) end;
      v_projection:=feedx_integrations.payroll_calculation_with_days(p_run_id,v_member.employee_id,v_days,
        v_member.employment,v_ph_dates);$sql$],
    array[$sql$where (day->>'required')::boolean and day->>'state'<>'ready')));$sql$, $sql$where (day->>'required')::boolean and day->>'state'<>'ready'))
      ||case when p_share_days and v_days is not null then jsonb_build_object('day_evidence',v_days) else '{}'::jsonb end);$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: feedx_integrations.payroll_run_preparation(uuid,uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function feedx_integrations.payroll_run_preparation(p_machine uuid, p_run_id uuid, p_employee_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_prepare_projection(p_machine,p_run_id,p_employee_id,false)
$$;
revoke all on function feedx_integrations.payroll_run_prepare_projection(uuid,uuid,uuid,boolean) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.hr_payroll_run_time_readiness(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$feedx_integrations.hr_payroll_run_time_readiness(p_machine uuid, p_run_id uuid)$sql$, $sql$feedx_integrations.payroll_run_time_readiness_with_days(p_machine uuid, p_run_id uuid, p_days jsonb)$sql$],
    array[$sql$ for member in select m.employee_id,p.id profile_id from payroll_run_employee_ids(r.id) m
  join payroll_profiles p on p.employee_id=m.employee_id loop$sql$, $sql$ for member in
  select m.employee_id,p.id profile_id from payroll_run_employee_ids(r.id) m
  join payroll_profiles p on p.employee_id=m.employee_id where p_days is null
  union all
  select asserted.key::uuid,null::uuid from jsonb_each(p_days) asserted
 loop$sql$],
    array[$sql$  if p_machine is null then
   if not payroll_can_access_run_employee$sql$, $sql$  if p_days is null and p_machine is null then
   if not payroll_can_access_run_employee$sql$],
    array[$sql$   source:=payroll_time_evidence(member.employee_id,day);$sql$, $sql$   source:=case when p_days is not null then nullif(p_days->member.employee_id::text->day::text->'source','null'::jsonb)
     else payroll_time_evidence(member.employee_id,day) end;$sql$],
    array[$sql$   select * into t from payroll_payable_time_versions where profile_id=member.profile_id and work_date=day order by revision desc limit 1;
   requirement:=payroll_time_requirement(source,to_jsonb(t));$sql$, $sql$   if p_days is not null then
     requirement:=p_days->member.employee_id::text->day::text->'requirement';
   else
     select * into t from payroll_payable_time_versions where profile_id=member.profile_id and work_date=day order by revision desc limit 1;
     requirement:=payroll_time_requirement(source,to_jsonb(t));
   end if;$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: feedx_integrations.hr_payroll_run_time_readiness(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function feedx_integrations.hr_payroll_run_time_readiness(p_machine uuid, p_run_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_time_readiness_with_days(p_machine,p_run_id,null)
$$;
revoke all on function feedx_integrations.payroll_run_time_readiness_with_days(uuid,uuid,jsonb) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.payroll_time_projection(uuid,date,date,uuid,boolean)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$feedx_integrations.payroll_time_projection(p_legal_entity_id uuid, p_from date, p_to date, p_employee_id uuid, p_compact boolean)$sql$, $sql$feedx_integrations.payroll_time_projection_with_days(p_legal_entity_id uuid, p_from date, p_to date, p_employee_id uuid, p_compact boolean, p_days jsonb)$sql$],
    array[$sql$public.payroll_time_requirement(live.source,to_jsonb(t)),
    'evidence'$sql$, $sql$case when live.day_evidence#>>'{saved,id}'=t.id::text then live.day_evidence->'requirement'
      else public.payroll_time_requirement(live.source,to_jsonb(t)) end,
    'evidence'$sql$],
    array[$sql$  cross join lateral (select public.payroll_time_evidence(t.employee_id,t.work_date) as source offset 0) live$sql$, $sql$  cross join lateral (
    select day.evidence as day_evidence, case when day.evidence is null then
      public.payroll_time_evidence(t.employee_id,t.work_date) else nullif(day.evidence->'source','null'::jsonb) end as source
    from (select p_days->t.employee_id::text->t.work_date::text as evidence) day offset 0
  ) live$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: feedx_integrations.payroll_time_projection(uuid,date,date,uuid,boolean)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
create or replace function feedx_integrations.payroll_time_projection(p_legal_entity_id uuid, p_from date, p_to date, p_employee_id uuid, p_compact boolean)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_time_projection_with_days(p_legal_entity_id,p_from,p_to,p_employee_id,p_compact,null)
$$;
revoke all on function feedx_integrations.payroll_time_projection_with_days(uuid,date,date,uuid,boolean,jsonb) from public,anon,authenticated;

-- The compact path has already verified the same dated Run members.
do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.payroll_run_pcb_projection(uuid,uuid,boolean)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$feedx_integrations.payroll_run_pcb_projection(p_run_id uuid, p_employee_id uuid, p_compact boolean)$sql$,
      $sql$feedx_integrations.payroll_run_pcb_projection_with_members(p_run_id uuid, p_employee_id uuid, p_compact boolean, p_members jsonb)$sql$],
    array[$sql$from public.payroll_run_membership_evidence(p_run_id,p_employee_id) member$sql$,
      $sql$from (
    select m.employee_id from public.payroll_run_membership_evidence(p_run_id,p_employee_id) m where p_members is null
    union all
    select (m->>'employee_id')::uuid from jsonb_array_elements(p_members) m
  ) member$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll PCB projection'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

create or replace function feedx_integrations.payroll_run_pcb_projection(p_run_id uuid, p_employee_id uuid, p_compact boolean)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_pcb_projection_with_members(p_run_id,p_employee_id,p_compact,null)
$$;
revoke all on function feedx_integrations.payroll_run_pcb_projection_with_members(uuid,uuid,boolean,jsonb) from public,anon,authenticated;

do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.payroll_run_projection(uuid,uuid,uuid,boolean,boolean)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$ prep jsonb; member jsonb;$sql$, $sql$ prep jsonb; days jsonb; member jsonb;$sql$],
    array[$sql$prep:=feedx_integrations.payroll_run_preparation(p_machine,p_run_id,p_employee_id);$sql$, $sql$prep:=feedx_integrations.payroll_run_prepare_projection(p_machine,p_run_id,p_employee_id,p_compact);$sql$],
    array[$sql$ issue:=prep->>'employment_issue';$sql$, $sql$ if p_compact then
   select coalesce(jsonb_object_agg(m->>'employee_id',m->'day_evidence')
       filter (where m ? 'day_evidence'),'{}'::jsonb),
     jsonb_set(prep,'{results}',coalesce(jsonb_agg(m-'day_evidence' order by ord),'[]'::jsonb))
   into days,prep
   from jsonb_array_elements(prep->'results') with ordinality as member_rows(m,ord);
 end if;
 issue:=prep->>'employment_issue';$sql$],
    array[$sql$stat_project:=public.payroll_statutory_project(p_run_id,s.employee_id);$sql$, $sql$stat_project:=feedx_integrations.payroll_statutory_with_calculation(p_run_id,s.employee_id,projected);$sql$],
    array[$sql$feedx_integrations.payroll_time_projection(p.legal_entity_id,p.period_start,p.period_end,p_employee_id,p_compact)$sql$, $sql$feedx_integrations.payroll_time_projection_with_days(p.legal_entity_id,p.period_start,p.period_end,p_employee_id,p_compact,days)$sql$],
    array[$sql$feedx_integrations.payroll_run_pcb_projection(p_run_id,p_employee_id,p_compact)$sql$,
      $sql$feedx_integrations.payroll_run_pcb_projection_with_members(p_run_id,p_employee_id,p_compact,
        case when p_compact then prep->'results' end)$sql$],
    array[$sql$feedx_integrations.hr_payroll_run_time_readiness(p_machine,p_run_id)$sql$, $sql$feedx_integrations.payroll_run_time_readiness_with_days(p_machine,p_run_id,days)$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: feedx_integrations.payroll_run_projection(uuid,uuid,uuid,boolean,boolean)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;
