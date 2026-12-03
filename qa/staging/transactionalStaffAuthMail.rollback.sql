begin;
do $qa$
declare
  uid uuid := gen_random_uuid();
  creator_fixture uuid := gen_random_uuid();
  employee uuid := gen_random_uuid();
  role_fixture uuid := gen_random_uuid();
  email_fixture text := uid::text || '@example.invalid';
  email_hash text := encode(sha256(convert_to(email_fixture, 'UTF8')), 'hex');
  other_hash text := encode(sha256(convert_to('other-'||email_fixture, 'UTF8')), 'hex');
  lease1 uuid; lease2 uuid;
  duplicate_constraint text;
begin
  assert not has_function_privilege('authenticated','public.transactional_staff_auth_mail_eligible(uuid,text,text,text)','execute');
  assert not has_function_privilege('anon','public.transactional_staff_setup_begin(uuid,uuid)','execute');
  assert not has_function_privilege('authenticated','public.transactional_staff_setup_end(uuid)','execute');
  assert has_function_privilege('service_role','public.transactional_staff_auth_mail_eligible(uuid,text,text,text)','execute');
  assert not has_table_privilege('service_role','transactional_mail.staff_setup_requests','select');

  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'invite');
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'signup');
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');

  insert into auth.users(id,aud,role,email)
    values(creator_fixture,'authenticated','authenticated',creator_fixture::text||'@example.invalid');
  perform set_config('request.jwt.claim.sub',creator_fixture::text,true);
  insert into public.roles(id,name,is_active,outlet_access_type)
    values(role_fixture,'QA mail '||role_fixture,true,'none');
  insert into public.employees(id,full_name,employee_code,email,role_id,is_active,enable_system_login,access_state)
    values(employee,'QA mail fixture','MAIL-'||employee,email_fixture,role_fixture,true,false,'no_access');
  -- Permission-checked onboarding sends the native administrative invite before
  -- setting enable_system_login or linking the employee to the freshly inserted Auth row.
  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'invite');
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'signup');
  insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
    values(uid,'authenticated','authenticated',email_fixture,'{}','{"feedx_identity":"staff"}');
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  lease1 := public.transactional_staff_setup_begin(employee,uid);
  lease2 := public.transactional_staff_setup_begin(employee,uid);
  assert lease1<>lease2 and public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  assert not public.transactional_staff_auth_mail_eligible(uid,other_hash,'recovery');
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'email_change');
  perform public.transactional_staff_setup_end(lease1);
  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  update transactional_mail.staff_setup_requests set expires_at=now()-interval '1 second' where id=lease2;
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  perform public.transactional_staff_setup_end(lease2);
  assert not exists(select from transactional_mail.staff_setup_requests where subject_id=uid);

  update public.employees set auth_user_id=uid,enable_system_login=true,access_state='invited' where id=employee;
  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'email_change');
  assert public.transactional_staff_auth_mail_eligible(uid,other_hash,'email_changed_notification',email_hash);
  assert not public.transactional_staff_auth_mail_eligible(uid,other_hash,'recovery',email_hash);
  assert not public.transactional_staff_auth_mail_eligible(gen_random_uuid(),email_hash,'invite');
  update auth.users set invited_at=now() where id=uid;
  update public.employees set enable_system_login=false,access_state='disabled' where id=employee;
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'invite');
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  uid := gen_random_uuid();
  email_fixture := uid::text||'@example.invalid';
  email_hash := encode(sha256(convert_to(email_fixture,'UTF8')),'hex');
  insert into auth.users(id,aud,role,email,invited_at)
    values(uid,'authenticated','authenticated',email_fixture,now());
  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  update auth.users set banned_until=now()+interval '1 day' where id=uid;
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  update auth.users set banned_until=null, deleted_at=now() where id=uid;
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  update auth.users set deleted_at=null, raw_app_meta_data='{"feedx_identity":"other_realm"}' where id=uid;
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');

  -- All three established lookup priorities disagree. An exact employee link wins.
  uid := gen_random_uuid();
  email_fixture := uid::text||'@example.invalid';
  email_hash := encode(sha256(convert_to(email_fixture,'UTF8')),'hex');
  insert into auth.users(id,aud,role,email) values(uid,'authenticated','authenticated',email_fixture);
  employee := gen_random_uuid();
  insert into public.employees(id,full_name,employee_code,email,role_id,is_active,enable_system_login,access_state,auth_user_id)
    values(employee,'Mail canonical','M1-'||uid,'linked-'||email_fixture,role_fixture,true,true,'active',uid),
          (uid,'Mail legacy','M2-'||uid,'legacy-'||email_fixture,role_fixture,true,false,'disabled',null),
          (gen_random_uuid(),'Mail fallback','M3-'||uid,email_fixture,role_fixture,true,true,'active',null);
  assert public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  update public.employees set auth_user_id=null where id=employee;
  assert not public.transactional_staff_auth_mail_eligible(uid,email_hash,'recovery');
  begin
    insert into public.employees(id,full_name,employee_code,email)
      values(gen_random_uuid(),'Mail duplicate','M4-'||uid,' '||upper(email_fixture)||' ');
    raise exception 'Normalized employee identity was not unique';
  exception when unique_violation then
    get stacked diagnostics duplicate_constraint=constraint_name;
    assert duplicate_constraint='employees_normalized_email_identity_unique';
  end;
end $qa$;
rollback;
