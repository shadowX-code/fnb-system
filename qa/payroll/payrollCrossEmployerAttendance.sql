-- Execute in a rollback-only transaction on Staging.
do $qa$
declare
  actor public.employees%rowtype;
  old_entity uuid := gen_random_uuid();
  new_entity uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  outlet uuid;
  position_name text;
  profile uuid;
  old_pay uuid;
  new_pay uuid;
  period uuid;
  run uuid;
  source_id uuid := gen_random_uuid();
  source_second uuid := gen_random_uuid();
  projected jsonb;
begin
  select * into strict actor from public.employees where full_name='Isaac Yap' and auth_user_id is not null;
  perform set_config('request.jwt.claim.sub', actor.auth_user_id::text, true);
  select id into strict outlet from public.outlets where is_active order by id limit 1;
  select name into strict position_name from public.job_positions where status='active' order by id limit 1;
  insert into public.legal_entities(id, legal_company_name, company_registration_no, registered_address, created_by_employee_id, updated_by_employee_id)
  values (old_entity, 'QA Transfer Previous Employer', old_entity::text, 'QA', actor.id, actor.id),
    (new_entity, 'QA Transfer New Employer', new_entity::text, 'QA', actor.id, actor.id);
  insert into public.employees(id, full_name, position, workplace, employment_type, employment_status, legal_entity_id, joined_date, initial_employment_effective_from)
  values (worker, 'QA Payroll Transfer', position_name, 'Management', 'part_time', 'active', old_entity, '2026-05-01', '2026-05-01');
  profile := public.payroll_profile_create(worker, '2026-05-01', 'hourly', 8, 'MYR', 'QA previous employer');
  select id into strict old_pay from public.payroll_compensation_versions where profile_id=profile;
  insert into public.employee_employment_assignment_revisions(employee_id,effective_from,employment_type,employment_status,position,legal_entity_id,workplace,source_kind,reason)
  values (worker,'2026-11-01','part_time','active',position_name,new_entity,'Management','admin_change','QA verified transfer');
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end) values (new_entity,'2026-11-01','2026-11-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values (period,1,'draft',false,'QA employer transfer',actor.id) returning id into run;
  insert into public.crew_attendance_records(id,employee_id,outlet_id,clock_in_at,clock_out_at,status)
  values (source_id,worker,outlet,'2026-11-02 18:00+08','2026-11-03 18:30+08','completed'),
    (source_second,worker,outlet,'2026-11-02 16:00+08','2026-11-02 17:00+08','completed');
  projected := public.payroll_run_evidence_read(run);
  assert (select count(*) from jsonb_array_elements(projected->'time') row
    where row->>'status'='attendance_only' and row->'approved_minutes' is null
      and (row#>>'{evidence,attendance_id}')::uuid in (source_id, source_second))=2;
  assert not exists(select 1 from public.payroll_payable_time_versions where employee_id=worker);
  assert projected#>>'{readiness,time,unreconciled}'='0';
  begin
    perform public.payroll_compensation_confirm_employer(profile,new_entity,'2026-10-31','hourly',8,'MYR','QA wrong employer date');
    raise exception 'Wrong employer date accepted';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.payroll_compensation_confirm_employer(profile,new_entity,'2026-11-01','hourly',8,'MYR','QA unauthenticated');
    raise exception 'Unauthenticated confirmation accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',actor.auth_user_id::text,true);
  new_pay := public.payroll_compensation_confirm_employer(profile,new_entity,'2026-11-01','hourly',8,'MYR','QA confirm same terms');
  assert exists(select 1 from public.payroll_compensation_versions where id=new_pay and legal_entity_id=new_entity and hourly_rate=8);
  assert exists(select 1 from public.payroll_compensation_versions where id=old_pay and legal_entity_id=old_entity and hourly_rate=8);
  begin
    perform public.payroll_compensation_confirm_employer(profile,new_entity,'2026-11-01','hourly',8,'MYR','QA duplicate');
    raise exception 'Repeat confirmation accepted';
  exception when object_not_in_prerequisite_state then null;
  end;
  assert (select count(*) from public.payroll_compensation_versions where profile_id=profile)=2;
  projected := public.payroll_run_evidence_read(run);
  assert not exists(select 1 from jsonb_array_elements(projected->'time') row where row->>'status'='attendance_only');
  assert (projected#>>'{readiness,time,unreconciled}')::integer > 0;
  assert exists(select 1 from public.crew_attendance_records where id=source_id and clock_out_at='2026-11-03 18:30+08');
  assert not exists(select 1 from public.payroll_payable_time_versions where employee_id=worker);
  perform public.payroll_run_prepare_time(run);
  assert exists(select 1 from public.payroll_payable_time_versions
    where employee_id=worker and work_date='2026-11-02' and status='review_required' and approved_minutes is null);
end
$qa$;
select 'PASS: employer-scoped attendance projection, authorization, explicit pay confirmation and preservation' as result;
