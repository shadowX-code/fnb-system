-- Profile discovery uses verified employment on or after the Joined Date.
-- Keep raw compensation and revisions in history; they are not employer membership.
create function feedx_integrations.payroll_registry_employment(p_employee uuid, p_joined date, p_as_of date)
returns jsonb language sql stable set search_path=public,pg_temp as $$
  with dates as (
    select distinct greatest(r.effective_from,p_joined) as day
    from public.employee_employment_assignment_revisions r
    where r.employee_id=p_employee and p_joined<=p_as_of and r.effective_from<=p_as_of
  ), former as (
    select distinct a.legal_entity_id
    from dates d cross join lateral public.employee_employment_assignment_at(p_employee,d.day) a
    where a.legal_entity_id is not null and a.employment_status='active'
      and (a.employment_end_date is null or d.day<=a.employment_end_date)
  )
  select jsonb_build_object(
    'state',case when p_joined>p_as_of then 'not_started'
      when a.id is null or a.legal_entity_id is null then 'unresolved' else 'resolved' end,
    'legal_entity_id',a.legal_entity_id,'workplace',a.workplace,
    'status',case when a.employment_status='active' and a.employment_end_date<p_as_of then 'ended'
      else a.employment_status end,'end_date',a.employment_end_date,
    'verified_employer_ids',coalesce((select jsonb_agg(legal_entity_id order by legal_entity_id) from former),'[]'::jsonb))
  from (select case when p_joined<=p_as_of then public.employee_employment_assignment_at(p_employee,p_as_of) end) resolved(assignment)
  left join lateral (select (resolved.assignment).*) a on true
$$;
revoke all on function feedx_integrations.payroll_registry_employment(uuid,date,date) from public,anon,authenticated;

do $migration$
declare definition text:=pg_get_functiondef('public.payroll_foundation_read(uuid,uuid)'::regprocedure);
  fields text:=$anchor$    'employment_end_date',coalesce($anchor$;
begin
  if strpos(definition,fields)=0 then raise exception 'Unexpected Payroll registry projection'; end if;
  execute replace(definition,fields,$patch$    'registry_employment',feedx_integrations.payroll_registry_employment(e.id,e.joined_date,
      timezone('Asia/Kuala_Lumpur',now())::date),
$patch$||fields);
end
$migration$;

-- Only unapproved foreign-employer reviews on a verified current Run day
-- may be rebound. A finalized/paid period or a pinned foreign decision
-- requires the existing correction workflow, irrespective of the current employer.
create function feedx_integrations.payroll_may_rebind_time_review(
  p_old public.payroll_payable_time_versions, p_entity uuid, p_permission text
)
returns boolean language sql stable set search_path=public,pg_temp as $$
  select p_old.status='review_required' and p_old.approved_minutes is null
    and coalesce(p_old.approved_extra_minutes,0)=0
    and public.payroll_can_manage_entity((p_old.evidence->>'legal_entity_id')::uuid,p_permission)
    and exists (
      select 1 from public.employees e
      cross join lateral public.employee_employment_assignment_at(e.id,p_old.work_date) a
      where e.id=p_old.employee_id and p_old.work_date>=e.joined_date
        and (e.resigned_date is null or p_old.work_date<=e.resigned_date)
        and a.legal_entity_id=p_entity and a.employment_status='active'
        and (a.employment_end_date is null or p_old.work_date<=a.employment_end_date)
    )
    and not exists (
      select 1 from public.payroll_periods p join public.payroll_runs r on r.period_id=p.id
      where p.legal_entity_id=(p_old.evidence->>'legal_entity_id')::uuid
        and p_old.work_date between p.period_start and p.period_end and r.status in ('finalized','paid')
    )
    and not exists(select 1 from public.payroll_run_time_snapshots s where s.time_version_id=p_old.id)
$$;
revoke all on function feedx_integrations.payroll_may_rebind_time_review(public.payroll_payable_time_versions,uuid,text) from public,anon,authenticated;

do $migration$
declare definition text:=pg_get_functiondef('public.payroll_time_source_reconcile(uuid,uuid,text)'::regprocedure);
  anchor text:=$old$  or old.evidence->>'legal_entity_id' is distinct from period.legal_entity_id::text$old$;
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll source reconciliation scope'; end if;
  execute replace(definition,anchor,$new$  or (old.evidence->>'legal_entity_id' is distinct from period.legal_entity_id::text
    and (r.foundation_only or feedx_integrations.payroll_may_rebind_time_review(old,period.legal_entity_id,'payroll.review_time') is not true))$new$);
end
$migration$;

-- Complete only detailed reads. The Summary keeps its existing compact path.
-- Unapproved source rows never contribute approved minutes or replace saved history.
create function feedx_integrations.payroll_unrepresented_time_days(p_run_id uuid, p_members jsonb, p_saved jsonb)
returns jsonb language sql stable set search_path=public,pg_temp as $$
  with candidates as materialized (
    select r.status as run_status,r.foundation_only,period.legal_entity_id,e.id as employee_id,
      (day->>'work_date')::date as work_date, day as requirement
    from public.payroll_runs r join public.payroll_periods period on period.id=r.period_id
    cross join lateral jsonb_array_elements(p_members) m
    join public.employees e on e.id=(m->>'employee_id')::uuid
    cross join lateral jsonb_array_elements(m->'time_review') day
    cross join lateral public.employee_employment_assignment_at(e.id,(day->>'work_date')::date) a
    where r.id=p_run_id and (day->>'work_date')::date>=e.joined_date
      and a.legal_entity_id=period.legal_entity_id and a.employment_status='active'
      and (a.employment_end_date is null or (day->>'work_date')::date<=a.employment_end_date)
      and not exists(
      select 1 from jsonb_array_elements(p_saved) saved
      where saved->>'employee_id'=m->>'employee_id' and saved->>'work_date'=day->>'work_date')
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', coalesce(t.id::text,'source:'||c.employee_id||':'||c.work_date),
    'employee_id',c.employee_id, 'employee_name',e.full_name, 'work_date',c.work_date,
    'pay_basis',source->>'pay_basis','status',case c.requirement->>'state'
      when 'source_updated' then 'review_required' when 'unreconciled' then 'unreconciled' else 'source_only' end,
    'review_state',c.requirement,'issue_codes',coalesce(source->'issue_codes','[]'::jsonb),
    'classification',source->>'classification','scheduled_minutes',source->'scheduled_minutes',
    'actual_minutes',source->'actual_minutes','proposed_minutes',source->'proposed_minutes',
    'evidence',source||jsonb_build_object('outlet_name',o.name),
    'source_state',case when c.requirement->>'state'='source_updated' then jsonb_build_object(
      'updated',true,'fingerprint',source->>'source_fingerprint','employer_changed',true,
      'can_rebind',c.run_status in ('draft','review_required') and not c.foundation_only and t.id is not null
        and public.payroll_time_correction_allowed(c.legal_entity_id,c.work_date)
        and feedx_integrations.payroll_may_rebind_time_review(t.saved,c.legal_entity_id,'payroll.view') is true) end
  ) order by c.work_date,c.employee_id),'[]'::jsonb)
  from candidates c
  join public.employees e on e.id=c.employee_id
  cross join lateral (select public.payroll_time_evidence(c.employee_id,c.work_date) as source offset 0) live
  left join public.outlets o on o.id=(source->>'outlet_id')::uuid
  left join lateral (
    select t as saved,t.id from public.payroll_payable_time_versions t join public.payroll_profiles p on p.id=t.profile_id
    where p.employee_id=c.employee_id and t.work_date=c.work_date and c.requirement->>'state'='source_updated'
    order by t.revision desc limit 1
  ) t on true
  where source->>'legal_entity_id'=c.legal_entity_id::text
$$;
revoke all on function feedx_integrations.payroll_unrepresented_time_days(uuid,jsonb,jsonb) from public,anon,authenticated;

-- Use the same latest outlet/week publication rule as payable-time evidence.
-- A raw roster row only explains what was published. It cannot be approved as time.
create function feedx_integrations.payroll_unrepresented_roster_days(p_run_id uuid, p_members jsonb, p_time jsonb)
returns jsonb language sql stable set search_path=public,pg_temp as $$
  with published as materialized (
    select distinct on (entry.employee_id,entry.roster_date)
      entry.*,pub.revision, period.legal_entity_id,e.full_name,o.name as outlet_name
    from public.payroll_runs r join public.payroll_periods period on period.id=r.period_id
    cross join lateral jsonb_array_elements(p_members) member
    join public.employees e on e.id=(member->>'employee_id')::uuid
    join public.duty_roster_published_entries entry on entry.employee_id=e.id
    join public.duty_roster_publications pub on pub.id=entry.publication_id
    left join public.outlets o on o.id=entry.outlet_id
    cross join lateral public.employee_employment_assignment_at(e.id,entry.roster_date) assignment
    where r.id=p_run_id and entry.roster_date between greatest(period.period_start,e.joined_date) and period.period_end
      and e.joined_date is not null and (e.resigned_date is null or entry.roster_date<=e.resigned_date)
      and assignment.legal_entity_id=period.legal_entity_id and assignment.employment_status='active'
      and (assignment.employment_end_date is null or entry.roster_date<=assignment.employment_end_date)
      and not exists(select 1 from public.duty_roster_publications newer
        where newer.outlet_id=pub.outlet_id and newer.week_start_date=pub.week_start_date and newer.revision>pub.revision)
      and not exists(select 1 from jsonb_array_elements(p_time) shown
        where shown->>'employee_id'=entry.employee_id::text and shown->>'work_date'=entry.roster_date::text
          and (shown->>'status'<>'attendance_only' or shown#>>'{evidence,roster_entry_id}' is not null))
    order by entry.employee_id,entry.roster_date,pub.revision desc,pub.published_at desc,entry.id
  ), details as (
    select p.employee_id,p.roster_date,
      jsonb_build_object('roster_entry_id',p.id,'roster_publication_id',p.publication_id,
        'roster_entry_type',p.entry_type,'outlet_id',p.outlet_id,'outlet_name',p.outlet_name,
        'scheduled_start_at',(p.roster_date+p.start_time) at time zone 'Asia/Kuala_Lumpur',
        'scheduled_end_at',(p.roster_date+p.end_time+case when p.end_time<=p.start_time then interval '1 day' else interval '0 days' end) at time zone 'Asia/Kuala_Lumpur',
        'roster_break_minutes',p.break_minutes) as roster,
      jsonb_build_object('id','roster:'||p.id,'employee_id',p.employee_id,'employee_name',p.full_name,
        'work_date',p.roster_date,'status','roster_only',
        'review_state',jsonb_build_object('state',case when p.entry_type<>'working' then 'no_work_recorded'
          when pay.legal_entity_id is distinct from p.legal_entity_id then 'pay_setup_required'
          else 'scheduled_only' end,'required',false)) as row
    from published p
    left join lateral (
      select c.legal_entity_id from public.payroll_profiles profile
      join public.payroll_compensation_versions c on c.profile_id=profile.id
      where profile.employee_id=p.employee_id and c.effective_from<=p.roster_date
      order by c.effective_from desc,c.revision desc limit 1
    ) pay on true
  )
  select coalesce((select jsonb_agg(
      case when d.roster is not null then jsonb_set(x.item,'{evidence}',d.roster||(x.item->'evidence')) else x.item end
      order by x.ord)
    from jsonb_array_elements(p_time) with ordinality x(item,ord)
    left join details d on d.employee_id=(x.item->>'employee_id')::uuid and d.roster_date=(x.item->>'work_date')::date
      and x.item->>'status'='attendance_only'),'[]'::jsonb)
  ||coalesce((select jsonb_agg(d.row||jsonb_build_object('evidence',d.roster) order by d.roster_date,d.employee_id)
    from details d where not exists(select 1 from jsonb_array_elements(p_time) shown
      where shown->>'employee_id'=d.employee_id::text and shown->>'work_date'=d.roster_date::text)),'[]'::jsonb)
$$;
revoke all on function feedx_integrations.payroll_unrepresented_roster_days(uuid,jsonb,jsonb) from public,anon,authenticated;

do $migration$
declare definition text:=pg_get_functiondef('feedx_integrations.payroll_run_human_projection(uuid,uuid,boolean,boolean)'::regprocedure);
  from_anchor text:='  if not p_compact and (p_employee_id is not null';
  to_anchor text:='  if p_compact then';
  return_anchor text:=$anchor$  return jsonb_set(result,'{time}',time_rows);$anchor$;
  clock_anchor text:=$anchor$      'clock_in_at', a.clock_in_at, 'clock_out_at', a.clock_out_at)$anchor$;
  attendance_anchor text:='  join public.crew_attendance_records a on a.employee_id = (member->>''employee_id'')::uuid';
begin
  if strpos(definition,from_anchor)=0 or strpos(definition,to_anchor)<=strpos(definition,from_anchor)
    or strpos(definition,return_anchor)=0 or strpos(definition,attendance_anchor)=0 or strpos(definition,clock_anchor)=0 then
    raise exception 'Unexpected Payroll daily evidence projection';
  end if;
  definition:=left(definition,strpos(definition,from_anchor)-1)||$patch$
  if not p_compact then
    pending:=feedx_integrations.payroll_unrepresented_time_days(p_run_id,result#>'{preparation,results}',result->'time');
    result:=jsonb_set(result,'{time}',result->'time'||pending);
  end if;
$patch$||substr(definition,strpos(definition,to_anchor));
  definition:=replace(definition,attendance_anchor,attendance_anchor||$patch$
  join public.employees employee on employee.id=a.employee_id
$patch$);
  definition:=replace(definition,'    and work.day between period.period_start and period.period_end',
    '    and work.day between period.period_start and period.period_end
    and work.day>=employee.joined_date and (employee.resigned_date is null or work.day<=employee.resigned_date)');
  definition:=replace(definition,clock_anchor,clock_anchor||$patch$
    ||case when not p_compact and roster.id is not null then jsonb_build_object(
      'roster_entry_id',roster.id,'roster_publication_id',roster.publication_id,'roster_entry_type',roster.entry_type,
      'scheduled_start_at',(roster.roster_date+roster.start_time) at time zone 'Asia/Kuala_Lumpur',
      'scheduled_end_at',(roster.roster_date+roster.end_time+case when roster.end_time<=roster.start_time then interval '1 day' else interval '0 days' end) at time zone 'Asia/Kuala_Lumpur',
      'roster_break_minutes',roster.break_minutes) else '{}'::jsonb end
$patch$);
  execute replace(definition,return_anchor,$patch$  if not p_compact then
    time_rows:=feedx_integrations.payroll_unrepresented_roster_days(p_run_id,result#>'{preparation,results}',time_rows);
  end if;
$patch$||return_anchor);
end
$migration$;
