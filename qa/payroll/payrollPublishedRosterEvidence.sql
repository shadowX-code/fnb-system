-- Run with an authorized Staging Owner identity in a rollback-only transaction.
do $qa$
declare
  actor uuid:=public.payroll_admin_actor();
  employer uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  site uuid;
  site_name text:='QA roster evidence '||gen_random_uuid();
  position_name text;
  profile uuid;
  rev1 uuid;
  rev5 uuid;
  shift uuid;
  period uuid;
  run uuid;
  old_review uuid;
  old_manual uuid;
  old_auto uuid;
  original_attendance uuid;
  before_source jsonb;
  before_manual jsonb;
  before_auto jsonb;
  live jsonb;
  calculation jsonb;
  detail jsonb;
  summary jsonb;
  prepared jsonb;
  chosen jsonb;
  saved public.payroll_payable_time_versions%rowtype;
  day date;
begin
  select name into strict position_name from public.job_positions where status='active' order by id limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(employer,'QA Payroll published roster',employer::text,'QA',actor,actor);
  insert into public.outlets(name,code,state_code) values(site_name,gen_random_uuid()::text,'MY-08') returning id into site;
  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
  values(worker,'QA hourly roster lifecycle',position_name,site_name,'part_time','active',employer,'2026-11-01','2026-11-01');
  profile:=public.payroll_profile_create(worker,'2026-11-01','hourly',8,'MYR','QA hourly terms');
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(employer,'2026-11-01','2026-11-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(period,1,'draft',false,'QA roster evidence',actor) returning id into run;
  insert into public.duty_roster_publications(outlet_id,week_start_date,week_end_date,revision,published_by)
  values(site,'2026-11-02','2026-11-08',1,auth.uid()) returning id into rev1;

  for day in select d::date from generate_series(date '2026-11-03',date '2026-11-06',interval '1 day') d loop
    insert into public.duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
    values(rev1,site,worker,day,'08:00','17:00',60,'working',site_name,now()) returning id into shift;
    insert into public.crew_attendance_records(employee_id,outlet_id,scheduled_roster_entry_id,clock_in_at,clock_out_at,status)
    values(worker,site,shift,
      (day+case when day='2026-11-03' then time '08:59:19.775872' else time '08:00' end) at time zone 'Asia/Kuala_Lumpur',
      (day+case when day='2026-11-03' then time '14:05:30.530511' else time '17:00' end) at time zone 'Asia/Kuala_Lumpur','completed')
    returning id into original_attendance;
    live:=public.payroll_time_evidence(worker,day);
    insert into public.payroll_payable_time_versions(profile_id,employee_id,work_date,revision,source_fingerprint,evidence,
      issue_codes,classification,scheduled_minutes,actual_minutes,proposed_minutes,approved_minutes,status,actor_employee_id,decision_reason)
    values(profile,worker,day,1,live->>'source_fingerprint',live,
      array(select jsonb_array_elements_text(live->'issue_codes')),live->>'classification',(live->>'scheduled_minutes')::int,
      (live->>'actual_minutes')::int,(live->>'proposed_minutes')::int,case when day<>'2026-11-03' then 480 end,
      case when day='2026-11-03' then 'review_required' when day='2026-11-04' then 'approved_manual' else 'approved_auto' end,
      actor,case when day='2026-11-04' then 'QA approved original roster' end)
    returning * into saved;
    case day
      when date '2026-11-03' then old_review:=saved.id; before_source:=live;
      when date '2026-11-04' then old_manual:=saved.id; before_manual:=to_jsonb(saved);
      when date '2026-11-05' then old_auto:=saved.id; before_auto:=to_jsonb(saved);
      else null;
    end case;
  end loop;
  assert before_source->>'proposed_minutes'='246';

  insert into public.duty_roster_publications(outlet_id,week_start_date,week_end_date,revision,published_by)
  values(site,'2026-11-02','2026-11-08',5,auth.uid()) returning id into rev5;
  insert into public.duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
  values(rev5,site,worker,'2026-11-03','08:30','14:00',0,'working',site_name,now()),
    (rev5,site,worker,'2026-11-04','08:00','17:00',60,'working',site_name,now()),
    (rev5,site,worker,'2026-11-05','08:00','17:00',0,'working',site_name,now());
  -- The sixth is absent from the new publication. A draft cannot supply it.
  insert into public.duty_rosters(outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,status)
  values(site,worker,'2026-11-03','00:00','23:00',0,'draft'),(site,worker,'2026-11-06','00:00','23:00',0,'draft');

  live:=public.payroll_time_evidence(worker,date '2026-11-03');
  assert live->>'roster_publication_id'=rev5::text and live->>'scheduled_minutes'='330';
  assert live->>'actual_minutes'='306' and live->>'proposed_minutes'='300' and live->>'extra_candidate_minutes'='5';
  assert live->'issue_codes'='["late_arrival"]'::jsonb and live->>'attendance_id'=before_source->>'attendance_id';
  assert public.payroll_time_evidence(worker,date '2026-11-06')->>'roster_entry_id' is null;
  assert public.payroll_time_evidence(worker,date '2026-11-06')->'issue_codes' ? 'unscheduled_work';
  assert public.payroll_time_evidence_matches(before_manual,public.payroll_time_evidence(worker,date '2026-11-04'));
  assert not public.payroll_time_evidence_matches(before_auto,public.payroll_time_evidence(worker,date '2026-11-05'));
  calculation:=public.payroll_calculation_project(run,worker);
  assert calculation->'issues' ? 'stale_time_evidence:2026-11-03';
  assert not (calculation->'issues' ? 'stale_time_evidence:2026-11-04');
  assert calculation->'issues' ? 'stale_time_evidence:2026-11-05';

  detail:=public.payroll_run_employee_evidence_read(run,worker,true);
  select item into strict chosen from jsonb_array_elements(detail->'time') item where item->>'work_date'='2026-11-03';
  assert chosen#>>'{source_state,current_roster_proposal,proposed_minutes}'='300';
  assert chosen#>>'{evidence,roster_publication_id}'=rev1::text and chosen#>>'{review_state,state}'='source_updated';
  assert chosen->>'approved_minutes' is null and chosen#>>'{latest_published_roster,revision}'='5';
  summary:=public.payroll_run_summary_read(run);
  assert exists(select 1 from jsonb_array_elements(summary->'changed_rows') item where item->>'employee_id'=worker::text);
  assert not exists(select 1 from jsonb_array_elements(summary->'changed_rows') item where item ? 'time');
  assert (select count(*) from public.payroll_payable_time_versions where employee_id=worker)=4;

  prepared:=public.payroll_run_prepare_time(run);
  assert prepared->>'created'='1', prepared::text;
  assert public.payroll_run_prepare_time(run)->>'created'='0';
  select * into strict saved from public.payroll_payable_time_versions
  where employee_id=worker and work_date='2026-11-03' and revision=2;
  assert saved.supersedes_id=old_review and saved.status='review_required' and saved.approved_minutes is null;
  assert saved.proposed_minutes=300 and saved.evidence->>'roster_publication_id'=rev5::text;
  assert (select evidence from public.payroll_payable_time_versions where id=old_review)=before_source;
  assert (select to_jsonb(t) from public.payroll_payable_time_versions t where id=old_manual)=before_manual;
  assert (select to_jsonb(t) from public.payroll_payable_time_versions t where id=old_auto)=before_auto;
  assert (select count(*) from public.payroll_payable_time_versions where employee_id=worker)=5;
  detail:=public.payroll_run_employee_evidence_read(run,worker,true);
  select item into strict chosen from jsonb_array_elements(detail->'time') item where item->>'work_date'='2026-11-03';
  assert chosen#>>'{history,1,roster,roster_break_minutes}'='60';
  assert chosen#>>'{evidence,roster_publication_id}'=rev5::text and chosen#>>'{review_state,state}'='review_required';
  assert public.payroll_calculation_project(run,worker)->'issues' ? 'unresolved_time_exception:2026-11-03';
  select item into strict chosen from jsonb_array_elements(detail->'time') item where item->>'work_date'='2026-11-05';
  assert chosen#>>'{review_state,state}'='source_updated' and chosen->>'approved_minutes'='480';

  chosen:=public.payroll_time_source_reconcile(run,old_auto,chosen#>>'{source_state,fingerprint}');
  assert chosen#>>'{row,status}'='review_required' and chosen#>>'{row,approved_minutes}' is null;
  assert chosen#>>'{row,supersedes_id}'=old_auto::text;
  assert (select to_jsonb(t) from public.payroll_payable_time_versions t where id=old_auto)=before_auto;
end
$qa$;
