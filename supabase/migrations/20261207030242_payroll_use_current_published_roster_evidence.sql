-- The clock-in pin identifies the roster stream and the attendance work date.
-- Within that stream the latest publication owns the current Payroll proposal.
do $migration$
declare
  definition text := pg_get_functiondef('public.payroll_time_evidence_base(uuid,date)'::regprocedure);
  roster_declaration text := '  v_roster public.duty_roster_published_entries%rowtype;';
  old_pin text := $old$  -- Attendance pins the published revision seen at clock-in. A later roster
  -- publication must not silently replace that historical schedule evidence.
  select r.* into v_roster from public.duty_roster_published_entries r
    join public.crew_attendance_records a on a.scheduled_roster_entry_id=r.id
    where r.employee_id=p_employee_id and r.roster_date=p_work_date
      and a.employee_id=p_employee_id
    order by a.clock_in_at limit 1;
  if v_roster.id is null then$old$;
  new_pin text := $new$  select r.id,r.publication_id into v_clock_roster_id,v_clock_publication_id
  from public.duty_roster_published_entries r
  join public.crew_attendance_records a on a.scheduled_roster_entry_id=r.id
  where r.employee_id=p_employee_id and r.roster_date=p_work_date
    and a.employee_id=p_employee_id
  order by a.clock_in_at,a.id limit 1;
  if v_clock_roster_id is not null then
    select r.* into v_roster
    from public.duty_roster_publications pinned
    cross join lateral (
      select pub.id from public.duty_roster_publications pub
      where pub.outlet_id=pinned.outlet_id and pub.week_start_date=pinned.week_start_date
      order by pub.revision desc limit 1
    ) latest
    join public.duty_roster_published_entries r on r.publication_id=latest.id
      and r.employee_id=p_employee_id and r.roster_date=p_work_date
    where pinned.id=v_clock_publication_id;
  else$new$;
  clock_match text := 'or a.scheduled_roster_entry_id=v_roster.id);';
  clock_first text := 'or a.scheduled_roster_entry_id=v_roster.id)'||E'\n'||'    order by a.clock_in_at limit 1;';
begin
  if strpos(definition,roster_declaration)=0 or strpos(definition,old_pin)=0
    or strpos(definition,clock_match)=0 or strpos(definition,clock_first)=0 then
    raise exception 'Unexpected Payroll published roster or attendance resolver';
  end if;
  definition:=replace(definition,roster_declaration,roster_declaration||E'\n  v_clock_roster_id uuid;\n  v_clock_publication_id uuid;');
  definition:=replace(definition,old_pin,new_pin);
  definition:=replace(definition,clock_match,'or a.scheduled_roster_entry_id in (v_clock_roster_id,v_roster.id));');
  definition:=replace(definition,clock_first,
    'or a.scheduled_roster_entry_id in (v_clock_roster_id,v_roster.id))'||E'\n'||'    order by a.clock_in_at,a.id limit 1;');
  execute definition;
end
$migration$;

create function public.payroll_roster_evidence_changed(p_saved jsonb, p_current jsonb)
returns boolean language sql immutable set search_path=public,pg_temp as $$
  select (p_saved->>'roster_entry_id' is null,p_saved->>'roster_entry_type',p_saved->>'scheduled_start_at',
    p_saved->>'scheduled_end_at',p_saved->>'roster_break_minutes')
    is distinct from
    (p_current->>'roster_entry_id' is null,p_current->>'roster_entry_type',p_current->>'scheduled_start_at',
    p_current->>'scheduled_end_at',p_current->>'roster_break_minutes');
$$;
revoke all on function public.payroll_roster_evidence_changed(jsonb,jsonb) from public,anon,authenticated;

-- Compare exposed schedule content and all other evidence, while retaining the
-- original signed hashes and publication IDs on the immutable versions.
create or replace function public.payroll_source_evidence_matches(p_saved jsonb, p_fingerprint text, p_current jsonb)
returns boolean language sql stable set search_path=public as $$
  select case
    when p_fingerprint=p_current->>'source_fingerprint' then true
    when p_fingerprint is null or p_fingerprint is distinct from p_saved->>'source_fingerprint'
      or p_fingerprint is distinct from md5((p_saved-'source_fingerprint')::text)
      or p_current->>'source_fingerprint' is distinct from md5((p_current-'source_fingerprint')::text)
      or public.payroll_roster_evidence_changed(p_saved,p_current)
      or (p_saved->>'roster_publication_id' is null) <> (p_current->>'roster_publication_id' is null)
      or p_saved-array['source_fingerprint','compensation_version_id','roster_entry_id','roster_publication_id']
         is distinct from p_current-array['source_fingerprint','compensation_version_id','roster_entry_id','roster_publication_id']
      then false
    when p_saved->>'compensation_version_id' is not distinct from p_current->>'compensation_version_id' then true
    else exists(
      select 1 from public.payroll_compensation_versions saved
      join public.payroll_compensation_versions current
        on current.id=(p_current->>'compensation_version_id')::uuid and current.profile_id=saved.profile_id
      where saved.id=(p_saved->>'compensation_version_id')::uuid
        and saved.profile_id=(p_saved->>'profile_id')::uuid
        and public.payroll_compensation_evidence_matches(to_jsonb(saved),to_jsonb(current),(p_current->>'work_date')::date)
    ) end;
$$;

-- The Monthly shortcut must never hide a changed approved roster, including
-- dates originally approved automatically.
do $migration$
declare
  definition text := pg_get_functiondef('public.payroll_time_requirement(jsonb,jsonb)'::regprocedure);
  original text := 'if (p_time->>''status'' in (''approved_manual'',''non_payable'') and not coalesce(matched,false))';
begin
  if strpos(definition,original)=0 then raise exception 'Unexpected Payroll time review requirement'; end if;
  execute replace(definition,original,original||E'\n   '||
    'or (p_time->>''status''=''approved_auto'' and not matched and public.payroll_roster_evidence_changed(p_time->''evidence'',p_source))');
end
$migration$;

-- Prepare and bulk synchronization can append a fresh proposal for a changed
-- roster. Accepted time, including automatic approvals, requires explicit
-- date-level reconciliation. Never make a refreshed proposal an approval.
do $migration$
declare
  definition text := pg_get_functiondef('feedx_integrations.hr_payroll_time_reconcile(uuid,uuid,date,date,uuid)'::regprocedure);
  declaration text := '  v_requirement jsonb;';
  skip_existing text := '      if p_run is not null and v_latest.id is not null then';
  skip_automatic text := '      if p_run is not null and coalesce((v_requirement->>''automatic'')::boolean,false) then';
  status text := '      v_status:=case when cardinality(v_issues)=0 and (v_evidence->>''proposed_minutes'') is not null';
  insert_columns text := '        approved_minutes,status,actor_employee_id,actor_machine_id)';
  insert_values text := '        v_status,v_actor,p_machine)';
begin
  if strpos(definition,declaration)=0 or strpos(definition,skip_existing)=0 or strpos(definition,skip_automatic)=0
    or strpos(definition,status)=0 or strpos(definition,insert_columns)=0 or strpos(definition,insert_values)=0 then
    raise exception 'Unexpected Payroll Evidence Sync contract';
  end if;
  definition:=replace(definition,declaration,declaration||E'\n  v_roster_changed boolean;\n  v_refresh_proposal boolean;');
  definition:=replace(definition,skip_existing,$body$      v_roster_changed:=v_latest.id is not null
        and public.payroll_roster_evidence_changed(v_latest.evidence,v_evidence);
      v_refresh_proposal:=v_roster_changed and v_latest.status='review_required'
        and v_latest.approved_minutes is null and coalesce(v_latest.approved_extra_minutes,0)=0
        and v_latest.evidence->>'legal_entity_id'=p_legal_entity_id::text;
      if v_latest.id is not null and not v_refresh_proposal and (p_run is not null or v_roster_changed) then$body$);
  definition:=replace(definition,skip_automatic,'      if p_run is not null and not v_refresh_proposal and coalesce((v_requirement->>''automatic'')::boolean,false) then');
  definition:=replace(definition,status,
    '      v_status:=case when v_refresh_proposal then ''review_required'''||E'\n        when '||
    'cardinality(v_issues)=0 and (v_evidence->>''proposed_minutes'') is not null');
  definition:=replace(definition,insert_columns,'        approved_minutes,status,actor_employee_id,actor_machine_id,decision_reason)');
  definition:=replace(definition,insert_values,
    '        v_status,v_actor,p_machine,case when v_refresh_proposal then v_latest.decision_reason end)');
  execute definition;
end
$migration$;

-- Only the detail read exposes a fresh proposal alongside the immutable saved
-- evidence. Keep Summary on its existing compact day-evidence path.
do $migration$
declare
  definition text := pg_get_functiondef('feedx_integrations.payroll_time_compare_source(public.payroll_payable_time_versions,jsonb)'::regprocedure);
  original text := '''fingerprint'',p_source->>''source_fingerprint'',''changes'',coalesce((';
begin
  if strpos(definition,original)=0 then raise exception 'Unexpected Payroll time source comparison'; end if;
  execute replace(definition,original,$fields$'fingerprint',p_source->>'source_fingerprint',
    'current_roster_proposal',case when p_time.id is not null and p_source is not null
      and p_time.evidence->>'legal_entity_id'=p_source->>'legal_entity_id'
      and public.payroll_roster_evidence_changed(p_time.evidence,p_source)
      then jsonb_build_object(
        'roster_entry_type',p_source->'roster_entry_type','scheduled_start_at',p_source->'scheduled_start_at',
        'scheduled_end_at',p_source->'scheduled_end_at','roster_break_minutes',p_source->'roster_break_minutes',
        'scheduled_minutes',p_source->'scheduled_minutes','proposed_minutes',p_source->'proposed_minutes',
        'extra_candidate_minutes',p_source->'extra_candidate_minutes','classification',p_source->'classification',
        'issue_codes',p_source->'issue_codes')
      end,
    'changes',coalesce(($fields$);
end
$migration$;

-- Make audit history navigable after an unapproved proposal is refreshed.
do $migration$
declare
  definition text := pg_get_functiondef('feedx_integrations.payroll_time_projection_with_days(uuid,date,date,uuid,boolean,jsonb)'::regprocedure);
  original text := '''reason'',h.decision_reason,''actor_employee_id'',h.actor_employee_id,''at'',h.decided_at)';
begin
  if strpos(definition,original)=0 then raise exception 'Unexpected Payroll review history projection'; end if;
  execute replace(definition,original,$fields$'reason',h.decision_reason,'actor_employee_id',h.actor_employee_id,'at',h.decided_at,
      'roster',case when h.evidence->>'roster_entry_id' is not null then jsonb_build_object(
        'roster_entry_type',h.evidence->'roster_entry_type','scheduled_start_at',h.evidence->'scheduled_start_at',
        'scheduled_end_at',h.evidence->'scheduled_end_at','roster_break_minutes',h.evidence->'roster_break_minutes') end)$fields$);
end
$migration$;
