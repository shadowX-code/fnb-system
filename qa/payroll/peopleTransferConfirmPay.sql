-- Execute inside a rollback-only Staging or compatible rehearsal transaction.
do $qa$
declare
  actor public.employees%rowtype;
  worker uuid := gen_random_uuid();
  old_entity uuid := gen_random_uuid();
  new_entity uuid := gen_random_uuid();
  third_entity uuid := gen_random_uuid();
  baseline uuid;
  original_pay uuid;
  profile uuid;
  position_name text;
  transfer date := '2026-11-01';
  draft jsonb;
  saved jsonb;
begin
  select * into strict actor from public.employees where full_name='Isaac Yap' and auth_user_id is not null;
  perform set_config('request.jwt.claim.sub',actor.auth_user_id::text,true);
  select name into strict position_name from public.job_positions where status='active' order by id limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values (old_entity,'QA Atomic Previous Employer',old_entity::text,'QA',actor.id,actor.id),
    (new_entity,'QA Atomic New Employer',new_entity::text,'QA',actor.id,actor.id),
    (third_entity,'QA Atomic Deferred Employer',third_entity::text,'QA',actor.id,actor.id);
  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
  values(worker,'QA Atomic Payroll Transfer',position_name,'Management','part_time','active',old_entity,'2026-05-01','2026-05-01');
  baseline := (public.employee_employment_assignment_at(worker,transfer)).id;
  profile := public.payroll_profile_create(worker,'2026-05-01','hourly',8,'MYR','QA original pay');
  original_pay := (public.employee_transfer_pay_preview(worker,transfer)#>>'{previous_pay,id}')::uuid;
  assert original_pay is not null;
  draft := jsonb_build_object('employment_type','part_time','employment_status','active','position',position_name,'workplace','Management','legal_entity_id',new_entity);
  begin
    perform public.employee_transfer_confirm_pay(worker,transfer,draft,'QA expected rollback',baseline,null,
      jsonb_build_object('mode','change','effective_from',transfer,'basis','hourly','rate',0));
    raise exception 'Invalid pay confirmation accepted';
  exception when invalid_parameter_value then null;
  end;
  assert (select count(*) from public.employee_employment_assignment_revisions where employee_id=worker)=1;
  assert (select legal_entity_id from public.employees where id=worker)=old_entity;
  assert (select count(*) from public.payroll_compensation_versions where profile_id=profile)=1;
  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.employee_transfer_pay_preview(worker,transfer);
    raise exception 'Unauthorized pay preview accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',actor.auth_user_id::text,true);
  saved := public.employee_transfer_confirm_pay(worker,transfer,draft,'QA reviewed terms',baseline,null,
    jsonb_build_object('mode','keep','effective_from',transfer,'previous_pay_id',original_pay));
  assert (select legal_entity_id from public.employees where id=worker)=new_entity;
  assert exists(select 1 from public.payroll_compensation_versions where id=(saved->>'compensation_revision_id')::uuid
    and effective_from=transfer and legal_entity_id=new_entity and hourly_rate=8
    and source_document_id is null and default_cost_outlet_id is null);
  begin
    perform public.employee_transfer_confirm_pay(worker,transfer,draft,'QA retry',baseline,null,
      jsonb_build_object('mode','keep','effective_from',transfer,'previous_pay_id',original_pay));
    raise exception 'Duplicate transfer accepted';
  exception when invalid_parameter_value or serialization_failure then null;
  end;
  assert (select count(*) from public.payroll_compensation_versions where profile_id=profile)=2;
  saved := public.employee_transfer_confirm_pay(worker,'2026-12-01',draft||jsonb_build_object('legal_entity_id',old_entity),
    'QA reviewed changed pay',(saved#>>'{revision,id}')::uuid,null,
    jsonb_build_object('mode','change','effective_from','2026-12-02','basis','hourly','rate',9));
  assert exists(select 1 from public.payroll_compensation_versions where id=(saved->>'compensation_revision_id')::uuid
    and effective_from='2026-12-02' and legal_entity_id=old_entity and hourly_rate=9);
  perform public.employee_employment_assignment_save(worker,'2026-12-03',draft||jsonb_build_object('legal_entity_id',third_entity),
    'QA configure later',(saved#>>'{revision,id}')::uuid,null);
  assert (select legal_entity_id from public.employees where id=worker)=third_entity;
  assert (select count(*) from public.payroll_compensation_versions where profile_id=profile)=3;
  assert exists(select 1 from public.payroll_compensation_versions where id=original_pay and legal_entity_id=old_entity and hourly_rate=8);
end
$qa$;
select 'PASS: keep, change, defer, atomic rollback, authorization and duplicate protection' as result;
