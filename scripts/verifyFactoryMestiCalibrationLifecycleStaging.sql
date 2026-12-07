-- Rollback-only QA on canonical Staging. Uses existing operator permissions; all calibration fixtures roll back.
begin;
set local lock_timeout = '3s';

do $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Kuala_Lumpur')::date;
  recorder uuid;
  verifier uuid;
  third_party uuid;
  equipment uuid;
  logical_id uuid := gen_random_uuid();
  first_id uuid;
  current_id uuid;
  proposed jsonb;
  initial_pass jsonb;
  late_fail jsonb;
  recent_pass jsonb;
  older_cert jsonb;
  cycle jsonb;
  history jsonb;
  future_version jsonb;
  due_before date;
  due_after date;
begin
  select e.auth_user_id into recorder from public.employees e join public.roles r on r.id=e.role_id
  where e.auth_user_id is not null and lower(e.employment_status)='active'
    and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
    and lower(r.name) in ('owner','admin') limit 1;
  select e.auth_user_id into verifier from public.employees e
  where e.auth_user_id is not null and e.auth_user_id<>recorder and lower(e.employment_status)='active'
    and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
    and exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
      where rp.role_id=e.role_id and p.code='factory_mesti_calibration.review')
    and not exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
      where rp.role_id=e.role_id and p.code in ('factory_mesti_calibration.complete','factory_mesti_calibration.manage')) limit 1;
  select e.auth_user_id into third_party from public.employees e join public.roles r on r.id=e.role_id
  where e.auth_user_id is not null and lower(e.employment_status)='active'
    and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
    and lower(r.name) not in ('owner','admin')
    and not exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
      where rp.role_id=e.role_id and p.code like 'factory_mesti_calibration.%') limit 1;
  select e.id into equipment from public.factory_equipment e where e.status='active' and e.current_location_id is not null limit 1;
  if recorder is null or verifier is null or third_party is null or equipment is null then
    raise exception 'QA needs existing recorder, distinct review-only employee, nonmember and active located equipment.';
  end if;

  insert into public.factory_mesti_calibration_requirements(logical_requirement_id,equipment_id,calibration_type,interval_months,effective_from,effective_until)
  values (logical_id,equipment,'QA Rollback Calibration',12,today-400,today-5) returning id into first_id;
  insert into public.factory_mesti_calibration_requirements(logical_requirement_id,equipment_id,calibration_type,interval_months,effective_from,version_no)
  values (logical_id,equipment,'QA Rollback Calibration',1,today-5,2) returning id into current_id;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',recorder,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'id'=current_id::text;
  if cycle->>'due_status' is distinct from 'not_calibrated' then raise exception 'Missing Pass must be Not Calibrated.'; end if;
  begin
    perform public.factory_mesti_record_calibration(current_id,jsonb_build_object('calibrated_date',today+1,'result','pass'));
    raise exception 'Future calibration accepted.';
  exception when invalid_parameter_value then
    if sqlerrm not like '%on or before today%' then raise; end if;
  end;
  begin
    perform public.factory_mesti_calibration_record_preview(current_id,today+1);
    raise exception 'Future calibration preview accepted.';
  exception when invalid_parameter_value then null;
  end;
  proposed := public.factory_mesti_calibration_record_preview(current_id,today-44);
  if proposed->>'requirement_id' is distinct from first_id::text
    or (proposed->>'scheduled_due')::date is distinct from today-400
    or (proposed->>'proposed_next_due')::date is distinct from public.factory_mesti_calibration_due_date(today-44,1)
  then raise exception 'Historical version, due date or active frequency is incorrect.'; end if;
  initial_pass := public.factory_mesti_record_calibration(current_id,jsonb_build_object('calibrated_date',today-44,'result','pass','scheduled_due_date',proposed->>'scheduled_due'));
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'id'=current_id::text;
  if cycle->>'latest_result' is distinct from 'pass' or cycle->>'last_calibration' is not null then
    raise exception 'Pending Pass incorrectly changed validity.'; end if;
  begin
    perform public.factory_mesti_verify_calibration((initial_pass->>'id')::uuid);
    raise exception 'Self-verification succeeded.';
  exception when insufficient_privilege then
    if sqlerrm not like '%Self-verification%' then raise; end if;
  end;
  execute 'reset role';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',verifier,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  begin
    perform public.factory_mesti_record_calibration(current_id,jsonb_build_object('calibrated_date',today,'result','pass'));
    raise exception 'Review-only user recorded calibration.';
  exception when insufficient_privilege then null;
  end;
  perform public.factory_mesti_verify_calibration((initial_pass->>'id')::uuid);
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'id'=current_id::text;
  due_before := public.factory_mesti_calibration_due_date(today-44,1);
  if (cycle->>'last_calibration')::date is distinct from today-44
    or (cycle->>'next_due')::date is distinct from due_before or cycle->>'due_status' is distinct from 'overdue'
  then raise exception 'Late verified Pass used the wrong active frequency or due status.'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',recorder,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  late_fail := public.factory_mesti_record_calibration(current_id,jsonb_build_object('calibrated_date',today-4,'result','fail'));
  recent_pass := public.factory_mesti_record_calibration(current_id,jsonb_build_object('calibrated_date',today-2,'result','pass'));
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'id'=current_id::text;
  if cycle->>'unresolved_failure' is distinct from 'true' or cycle->>'latest_result' is distinct from 'pass'
    or (cycle->>'next_due')::date is distinct from due_before or cycle->>'due_status' is distinct from 'not_calibrated'
  then raise exception 'A pending Pass concealed an unresolved Fail or extended validity.'; end if;
  execute 'reset role';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',verifier,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.factory_mesti_verify_calibration((recent_pass->>'id')::uuid);
  perform public.factory_mesti_verify_calibration((late_fail->>'id')::uuid);
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'id'=current_id::text;
  due_after := public.factory_mesti_calibration_due_date(today-2,1);
  if cycle->>'unresolved_failure' is distinct from 'false' or (cycle->>'next_due')::date is distinct from due_after
    or cycle->>'due_status' is distinct from 'current'
  then raise exception 'Verification order masked newer verified Pass.'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',recorder,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  proposed := public.factory_mesti_calibration_record_preview(current_id,today-411);
  if (proposed->>'proposed_next_due')::date is distinct from due_after
    or proposed->>'requirement_id' is distinct from first_id::text
  then raise exception 'Older certificate preview moved the cycle or lost the first known requirement.'; end if;
  older_cert := public.factory_mesti_record_calibration(current_id,jsonb_build_object('calibrated_date',today-411,'result','pass'));
  select value into history from public.factory_mesti_calibration_records() value where value->>'id'=older_cert->>'id';
  if history->>'calibration_type' is distinct from 'QA Rollback Calibration' or history->>'requirement_version' is distinct from '1'
    or (history->>'scheduled_due_date')::date is distinct from today-400 or history->>'recorded_by_current_user' is distinct from 'true'
  then raise exception 'History lost historical requirement provenance.'; end if;
  future_version := public.factory_save_mesti_calibration_requirement(jsonb_build_object('id',current_id,'equipment_id',equipment,'calibration_type','QA Rollback Calibration','interval_months',3,'effective_from',today+1,'status','active'));
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'logical_requirement_id'=logical_id::text;
  if cycle->>'id' is distinct from current_id::text or future_version->>'version_no' is distinct from '3'
    or (cycle->>'next_due')::date is distinct from due_after
  then raise exception 'Future frequency was applied before its effective date.'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',verifier,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.factory_mesti_verify_calibration((older_cert->>'id')::uuid);
  select value into cycle from public.factory_mesti_calibration_schedule() value where value->>'logical_requirement_id'=logical_id::text;
  select value into history from public.factory_mesti_calibration_records() value where value->>'id'=older_cert->>'id';
  if (cycle->>'latest_date')::date is distinct from today-2 or (cycle->>'next_due')::date is distinct from due_after
    or history->>'recorded_at' is distinct from older_cert->>'recorded_at' or history->>'verified_at' is null
  then raise exception 'Older verified evidence displaced current cycle, or changed the recorded timestamp.'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',third_party,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  begin
    perform public.factory_mesti_calibration_records();
    raise exception 'Unauthorized calibration history read succeeded.';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  if public.factory_mesti_calibration_due_date('2024-01-31',1) <> '2024-02-29'::date
    or public.factory_mesti_calibration_due_date('2024-02-29',12) <> '2025-02-28'::date then
    raise exception 'FAIL month-end or leap-year due calculation.';
  end if;
end $$;

select 'PASS: effective versions, backdating, future rejection, chronology, unresolved failure, recovery, evidence dates and permissions.' as calibration_workflow_verification;
rollback;
