-- Run with an authorized Staging Owner inside a rollback-only transaction.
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
  before_source jsonb;
  live jsonb;
  chosen jsonb;
  before_review jsonb;
  old_assignment uuid;
  context_after jsonb;
  intent_assignment jsonb;
  projection jsonb;
  terminal uuid;
  scoped_summary jsonb;
  day date := date '2026-11-08';
  calendar uuid; holiday uuid; holiday_state text; policy uuid; reconciled jsonb; ph jsonb; intent jsonb; quote jsonb; confirmed jsonb;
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


  select c.id,(entry->>'holiday_id')::uuid,entry#>>'{holiday,state_code}' into strict calendar,holiday,holiday_state
  from payroll_holiday_calendar_versions c cross join lateral jsonb_array_elements(c.entries) entry
  where c.year=2026 and c.status='published' and entry->'holiday'->>'holiday_date'='2026-11-08'
  order by c.revision desc limit 1;
  insert into payroll_outlet_state_versions(outlet_id,state_code,effective_from,actor_employee_id)
  values(site,coalesce(holiday_state,'MY-08'),'2026-11-01',actor);
  insert into payroll_paid_holiday_policy_versions(policy_id,name,year,revision,calendar_version_id,status,
    selected_holiday_ids,legal_entity_ids,request_id,request_fingerprint,actor_employee_id)
  values(gen_random_uuid(),'QA PH Reconcile',2026,1,calendar,'published',array[holiday],array[employer],gen_random_uuid(),'qa',actor)
    returning id into policy;
  insert into payroll_paid_holiday_assignments(legal_entity_id,year,policy_version_id) values(employer,2026,policy);
  insert into duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
  values(rev1,site,worker,day,'08:00','17:00',60,'working',site_name,now()) returning id into shift;
  insert into crew_attendance_records(employee_id,outlet_id,scheduled_roster_entry_id,clock_in_at,clock_out_at,status)
  values(worker,site,shift,(day+time '08:30') at time zone 'Asia/Kuala_Lumpur',
    (day+time '14:00') at time zone 'Asia/Kuala_Lumpur','completed');
  live:=public.payroll_time_evidence(worker,day);
  assert live#>>'{paid_holiday_policy,status}'='paid_holiday', live::text;
  insert into payroll_payable_time_versions(profile_id,employee_id,work_date,revision,source_fingerprint,evidence,
    issue_codes,classification,scheduled_minutes,actual_minutes,proposed_minutes,approved_minutes,status,actor_employee_id)
  values(profile,worker,day,1,live->>'source_fingerprint',live,
    array(select jsonb_array_elements_text(live->'issue_codes')),live->>'classification',(live->>'scheduled_minutes')::int,
    (live->>'actual_minutes')::int,(live->>'proposed_minutes')::int,null,'review_required',actor)
  returning id,to_jsonb(payroll_payable_time_versions) into old_review,before_source;
  insert into duty_roster_publications(outlet_id,week_start_date,week_end_date,revision,published_by)
  values(site,'2026-11-02','2026-11-08',5,auth.uid()) returning id into rev5;
  insert into duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
  values(rev5,site,worker,day,'08:30','14:00',0,'working',site_name,now());
  chosen:=public.payroll_run_employee_evidence_read(run,worker,true);
  select x into strict chosen from jsonb_array_elements(chosen->'time') x where x->>'work_date'=day::text;
  assert chosen#>>'{review_state,state}'='ph_review' and chosen#>>'{source_state,updated}'='true',chosen::text;
  assert chosen#>>'{latest_published_roster,revision}'='5';
  reconciled:=public.payroll_time_source_reconcile(run,old_review,chosen#>>'{source_state,fingerprint}');
  assert reconciled#>>'{row,scheduled_minutes}'='330' and reconciled#>>'{row,approved_minutes}' is null,reconciled::text;
  assert reconciled#>>'{row,supersedes_id}'=old_review::text;
  assert reconciled#>>'{row,source_state,updated}'='false';
  select x into strict ph from jsonb_array_elements(public.payroll_ph_statutory_read(run,worker)) x where x->>'date'=day::text;
  assert ph#>>'{context,time,scheduled_minutes}'='330',ph::text;
  intent:=jsonb_build_object('run_id',run,'employee_id',worker,'date',day,'treatment_model','unified_v1',
    'decision','approve_roster','treatment','custom','amount',88,'reason','QA reviewed current PH roster','request_id',gen_random_uuid());
  quote:=public.payroll_ph_treatment_preview(intent);
  assert quote#>>'{pay_preview,determinate}'='true',quote::text;
  intent:=intent||jsonb_build_object('context_fingerprint',quote->>'context_fingerprint','quote_fingerprint',quote->>'quote_fingerprint');
  confirmed:=public.payroll_ph_statutory_confirm(intent);
  assert confirmed->>'review_id' is not null,confirmed::text;
  assert public.payroll_ph_statutory_confirm(intent)->>'retry'='true';
  select x into strict ph from jsonb_array_elements(public.payroll_ph_statutory_read(run,worker)) x where x->>'date'=day::text;
  assert ph#>>'{context,time,approved_minutes}'='330' and ph#>>'{review,id}'=confirmed->>'review_id',ph::text;
  assert not (ph->'issues' ?| array['ph_approved_time_required','ph_eligibility_evidence_changed','ph_pay_treatment_required']),ph::text;
  assert (select to_jsonb(t) from payroll_payable_time_versions t where id=old_review)=before_source;
  assert not (public.payroll_calculation_project(run,worker)->'issues' ? ('stale_time_evidence:'||day));
  projection:=public.payroll_calculation_project(run,worker);
  assert projection->>'status'='ready',projection->'issues';
  assert exists(select 1 from payroll_run_calculation_versions v where v.run_id=run and v.employee_id=worker and v.status='ready');
  scoped_summary:=public.payroll_run_summary_read(run);
  assert not exists(select 1 from jsonb_array_elements(scoped_summary->'changed_rows') r
     where r->>'employee_id'=worker::text and r#>'{calculation,issues}' ? 'ph_eligibility_evidence_changed:2026-11-08');
  select to_jsonb(v) into strict before_review from payroll_ph_eligibility_reviews v where v.id=(confirmed->>'review_id')::uuid;

  old_assignment:=(employee_employment_assignment_at(worker,day)).id;
  intent_assignment:=jsonb_build_object('employment_type','part_time','employment_status','active','position',position_name,
    'legal_entity_id',employer,'workplace',site_name);
  perform public.employee_employment_assignment_save(worker,'2026-11-01',
    intent_assignment||jsonb_build_object('employment_jurisdiction','peninsular_labuan'),
    'QA documented existing jurisdiction',old_assignment,null);
  context_after:=payroll_ph_statutory_context(run,worker,day);
  assert public.payroll_ph_review_context_matches(before_review->'context',before_review->>'context_fingerprint',context_after);
  assert not public.payroll_ph_review_context_matches(before_review->'context','invalid',context_after);
  assert not public.payroll_ph_review_context_matches(before_review->'context',before_review->>'context_fingerprint',
    jsonb_set(context_after,'{employment,workplace}','"Changed workplace"'));
  assert not public.payroll_ph_review_context_matches(before_review->'context',before_review->>'context_fingerprint',
    jsonb_set(context_after,'{employment,employment_jurisdiction}','"sabah"'));
  assert not public.payroll_ph_review_context_matches(before_review->'context',before_review->>'context_fingerprint',
    jsonb_set(context_after,'{time,approved_minutes}','0'));
  assert not public.payroll_ph_review_context_matches(before_review->'context',before_review->>'context_fingerprint',
    jsonb_set(context_after,'{paid_holiday}','{}'));
  assert not (public.payroll_calculation_project(run,worker)->'issues' ? ('ph_eligibility_evidence_changed:'||day));
  assert (select to_jsonb(v) from payroll_ph_eligibility_reviews v where v.id=(confirmed->>'review_id')::uuid)=before_review;
  assert (select count(*) from payroll_ph_eligibility_reviews v where v.run_id=run and v.employee_id=worker)=1;

  perform public.employee_employment_assignment_save(worker,'2026-11-15',
    intent_assignment||jsonb_build_object('employment_status','terminated','employment_jurisdiction',null),
    'QA termination with original end date',(employee_employment_assignment_at(worker,'2026-11-15')).id,null);
  terminal:=(employee_employment_assignment_at(worker,'2026-11-15')).id;
  perform public.employee_employment_assignment_save(worker,'2026-11-16',
    intent_assignment||jsonb_build_object('employment_status','terminated','employment_jurisdiction','peninsular_labuan'),
    'QA terminal documentation only',terminal,null);
  assert (employee_employment_assignment_at(worker,'2026-11-16')).employment_end_date=date '2026-11-15';
  assert public.payroll_period_employment_resolve(worker,period)->>'state'='resolved';
  assert public.payroll_calculation_project(run,worker)->>'status'='ready';
  perform public.employee_employment_assignment_save(worker,'2026-11-20',intent_assignment,
    'QA genuine rehire',(employee_employment_assignment_at(worker,'2026-11-20')).id,null);
  assert public.payroll_period_employment_resolve(worker,period)->>'issue'='mid_period_employment_change';
  perform set_config('feedx.qa_ph_result','PH save to Ready, 330 minutes and immutable audit, linked jurisdiction confirmation compatible, material changes rejected, terminal follow-up Ready, genuine rehire blocked',true);
end
$qa$;
