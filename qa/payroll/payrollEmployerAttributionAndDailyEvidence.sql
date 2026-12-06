-- Staging rehearsal only. Run inside an explicit rollback-only transaction.
do $qa$
declare
  owner_actor uuid:=public.payroll_admin_actor();
  owner_auth text:=auth.uid()::text;
  source_employer uuid:=gen_random_uuid();
  employer uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  transfer uuid:=gen_random_uuid();
  site uuid;
  site_name text:='QA employer evidence '||gen_random_uuid()::text;
  position_name text;
  first_revision uuid;
  profile uuid;
  publication uuid;
  roster uuid;
  period uuid;
  run uuid;
  old_period uuid;
  old_run uuid;
  pending_version uuid;
  protected_version uuid;
  reconciled_version uuid;
  work_day date;
  source jsonb;
  detailed jsonb;
  full_read jsonb;
  settled jsonb;
  source_before jsonb;
  selected_row jsonb;
  setup_row jsonb;
  guard_rows integer;
begin
  select name into strict position_name from public.job_positions where status='active' order by id limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(source_employer,'QA registry incorrect employer',source_employer::text,'QA',owner_actor,owner_actor),
    (employer,'QA registry verified employer',employer::text,'QA',owner_actor,owner_actor);
  insert into public.outlets(name,code,state_code)
  values(site_name,gen_random_uuid()::text,'MY-08') returning id into site;
  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
  values(worker,'QA corrected employer dates',position_name,site_name,'full_time','active',source_employer,'2026-11-15','2026-11-15'),
    (transfer,'QA legitimate former employer',position_name,site_name,'part_time','active',source_employer,'2026-10-01','2026-10-01');
  select id into strict first_revision from public.employee_employment_assignment_revisions where employee_id=worker;
  profile:=public.payroll_profile_create(worker,'2026-11-17','monthly',2600,'MYR','QA arrangement');
  perform public.payroll_profile_create(transfer,'2026-10-01','hourly',8,'MYR','QA former employer arrangement');
  insert into public.duty_roster_publications(outlet_id,week_start_date,week_end_date,revision,published_by)
  values(site,'2026-11-16','2026-11-22',1,auth.uid()) returning id into publication;
  for work_day in select d::date from generate_series('2026-11-17'::date,'2026-11-20'::date,interval '1 day') d loop
    insert into public.duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
    values(publication,site,worker,work_day,case when work_day<'2026-11-20' then time '10:00' end,
      case when work_day<'2026-11-20' then time '20:00' end,0,
      case when work_day='2026-11-20' then 'off' else 'working' end,site_name,now()) returning id into roster;
    if work_day<'2026-11-20' then
      insert into public.crew_attendance_records(employee_id,outlet_id,scheduled_roster_entry_id,clock_in_at,clock_out_at,status)
      values(worker,site,roster,(work_day+case when work_day='2026-11-18' then time '10:00' else time '10:42' end) at time zone 'Asia/Kuala_Lumpur',
        (work_day+time '20:00') at time zone 'Asia/Kuala_Lumpur','completed');
    end if;
  end loop;
  insert into public.duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
  values(publication,site,transfer,'2026-11-21','10:00','20:00',60,'working',site_name,now()),
    (publication,site,transfer,'2026-11-22','10:00','20:00',60,'working',site_name,now());
  insert into public.crew_attendance_records(employee_id,outlet_id,clock_in_at,clock_out_at,status)
  values(transfer,site,'2026-11-21 10:00+08','2026-11-21 20:00+08','completed');
  perform set_config('feedx.payroll_command','yes',true);
  for work_day in select unnest(array[date '2026-11-17',date '2026-11-19']) loop
    source:=public.payroll_time_evidence(worker,work_day);
    assert source->>'legal_entity_id'=source_employer::text;
    insert into public.payroll_payable_time_versions(profile_id,employee_id,work_date,revision,source_fingerprint,evidence,
      issue_codes,classification,scheduled_minutes,actual_minutes,proposed_minutes,approved_minutes,status,actor_employee_id,decision_reason)
    values(profile,worker,work_day,1,source->>'source_fingerprint',source,
      array(select jsonb_array_elements_text(source->'issue_codes')),source->>'classification',(source->>'scheduled_minutes')::int,
      (source->>'actual_minutes')::int,(source->>'proposed_minutes')::int,case when work_day='2026-11-19' then 558 end,
      case when work_day='2026-11-19' then 'approved_manual' else 'review_required' end,owner_actor,'QA original employer evidence')
    returning id into roster;
    if work_day='2026-11-17' then pending_version:=roster; source_before:=source; else protected_version:=roster; end if;
  end loop;
  update public.employees set joined_date='2026-11-17' where id=worker;
  insert into public.employee_employment_assignment_revisions(employee_id,effective_from,employment_type,employment_status,position,legal_entity_id,workplace,source_kind,reason,corrects_revision_id)
  values(worker,'2026-11-17','full_time','active',position_name,employer,site_name,'admin_change','QA original employer corrected',first_revision),
    (transfer,'2026-11-01','part_time','active',position_name,employer,site_name,'admin_change','QA verified transfer',null);
  perform public.payroll_compensation_confirm_employer(profile,employer,'2026-11-17','monthly',2600,'MYR','QA same-date employer pay confirmation');
  insert into public.payroll_periods(legal_entity_id,period_start,period_end) values(employer,'2026-11-01','2026-11-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(period,1,'draft',false,'QA employer attribution',owner_actor) returning id into run;
  insert into public.payroll_periods(legal_entity_id,period_start,period_end) values(source_employer,'2026-11-01','2026-11-30') returning id into old_period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(old_period,1,'draft',false,'QA historical scope',owner_actor) returning id into old_run;

  select x into strict setup_row from jsonb_array_elements(public.payroll_foundation_read()->'employees') x where x->>'id'=worker::text;
  assert setup_row#>>'{registry_employment,legal_entity_id}'=employer::text;
  assert setup_row#>'{registry_employment,verified_employer_ids}'=jsonb_build_array(employer);
  select x into strict setup_row from jsonb_array_elements(public.payroll_foundation_read()->'employees') x where x->>'id'=transfer::text;
  assert setup_row#>>'{registry_employment,legal_entity_id}'=employer::text;
  assert setup_row#>'{registry_employment,verified_employer_ids}' @> jsonb_build_array(source_employer,employer);
  assert not exists(select 1 from public.payroll_run_employee_ids(old_run) m where m.employee_id in (worker,transfer));

  detailed:=public.payroll_run_employee_evidence_read(run,worker,true);
  full_read:=public.payroll_run_evidence_read(run);
  assert (select jsonb_agg(x order by x->>'work_date') from jsonb_array_elements(detailed->'time') x)=
    (select jsonb_agg(x order by x->>'work_date') from jsonb_array_elements(full_read->'time') x where x->>'employee_id'=worker::text);
  assert jsonb_array_length(detailed->'time')=4;
  assert public.payroll_run_employee_evidence_read(run,worker,false)->'time'='null'::jsonb;
  assert not exists(select 1 from jsonb_array_elements(public.payroll_run_summary_read(run)->'changed_rows') row where row ? 'time');
  select x into strict selected_row from jsonb_array_elements(detailed->'time') x where x->>'work_date'='2026-11-17';
  assert selected_row#>>'{source_state,can_rebind}'='true' and selected_row#>>'{review_state,state}'='source_updated';
  assert selected_row#>>'{evidence,roster_entry_id}' is not null and selected_row#>>'{evidence,attendance_id}' is not null;
  assert exists(select 1 from jsonb_array_elements(detailed->'time') x where x->>'work_date'='2026-11-18'
    and x->>'status'='source_only' and x#>>'{review_state,automatic}'='true');
  assert exists(select 1 from jsonb_array_elements(detailed->'time') x where x->>'work_date'='2026-11-20'
    and x->>'status'='roster_only' and x#>>'{evidence,roster_entry_type}'='off');
  assert exists(select 1 from jsonb_array_elements(detailed->'time') x where x->>'work_date'='2026-11-19'
    and x#>>'{source_state,can_rebind}'='false' and x->>'approved_minutes' is null);
  guard_rows:=(select count(*) from public.payroll_payable_time_versions where employee_id=worker);
  begin
    perform public.payroll_time_source_reconcile(run,pending_version,'changed fingerprint');
    raise exception 'Outdated live fingerprint accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.payroll_time_source_reconcile(run,protected_version,
      public.payroll_time_evidence(worker,date '2026-11-19')->>'source_fingerprint');
    raise exception 'Prior approved time was writable through the rebind';
  exception when insufficient_privilege then null; end;
  begin
    perform public.payroll_time_source_reconcile(old_run,pending_version,selected_row#>>'{source_state,fingerprint}');
    raise exception 'Wrong employer Run accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.payroll_time_source_reconcile(run,pending_version,selected_row#>>'{source_state,fingerprint}');
    raise exception 'Unauthenticated reconciliation accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_auth,true);
  settled:=public.payroll_time_source_reconcile(run,pending_version,selected_row#>>'{source_state,fingerprint}');
  reconciled_version:=(settled#>>'{row,id}')::uuid;
  assert reconciled_version is not null and reconciled_version<>pending_version;
  assert exists(select 1 from public.payroll_payable_time_versions t where t.id=reconciled_version and t.supersedes_id=pending_version
    and t.evidence->>'legal_entity_id'=employer::text and t.status='review_required' and t.approved_minutes is null);
  assert (public.payroll_time_source_reconcile(run,pending_version,selected_row#>>'{source_state,fingerprint}')->>'retried')::boolean;
  assert (select count(*) from public.payroll_payable_time_versions where employee_id=worker)=guard_rows+1;
  assert exists(select 1 from public.payroll_payable_time_versions t where t.id=pending_version and t.evidence=source_before);
  assert exists(select 1 from public.payroll_payable_time_versions t where t.id=protected_version and t.approved_minutes=558);
  assert not exists(select 1 from public.payroll_run_calculation_versions where run_id=run);
  assert not exists(select 1 from public.payroll_run_statutory_versions where run_id=run);
  detailed:=public.payroll_run_employee_evidence_read(run,transfer,true);
  assert exists(select 1 from jsonb_array_elements(detailed->'time') x where x->>'work_date'='2026-11-21'
    and x->>'status'='attendance_only' and x#>>'{evidence,roster_entry_id}' is not null and x#>>'{evidence,attendance_id}' is not null);
  assert exists(select 1 from jsonb_array_elements(detailed->'time') x where x->>'work_date'='2026-11-22'
    and x->>'status'='roster_only' and x#>>'{review_state,state}'='pay_setup_required');
end
$qa$;
select 'PASS: dated registry, full/scoped daily evidence, explicit idempotent rebind, approved time preserved, pay-missing sources and denied paths' as result;
