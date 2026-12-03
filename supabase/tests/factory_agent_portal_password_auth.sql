-- Rollback-only test. Uses example.invalid identities and sends no email.
begin;
do $test$
declare
  agent_subject uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  instance uuid := '00000000-0000-0000-0000-000000000000';
  address text := agent_subject::text||'@example.invalid';
  employee_address text := staff::text||'@example.invalid';
  slug text := 'qa-'||replace(agent_subject::text,'-','');
  programme uuid;
  reservation uuid;
  provider_token text := encode(sha224(convert_to(address||'01234567','UTF8')),'hex');
  fingerprint text := encode(sha256(convert_to(provider_token,'UTF8')),'hex');
  replaced_token text := encode(sha224(convert_to(address||'12345678','UTF8')),'hex');
  n int;
begin
  insert into factory_agent_programme.programmes(slug) values(slug) returning id into programme;
  if public.factory_agent_portal_password_challenge(slug,address,'register','reserve')->>'state' is distinct from 'new'
    then raise exception 'New portal subject could not be reserved.'; end if;

  insert into auth.users(id,instance_id,aud,role,email,raw_app_meta_data)
    values(agent_subject,instance,'authenticated','feedx_portal_agent',address,
      jsonb_build_object('feedx_identity','agent_portal_v1','feedx_agent_programme',slug));
  insert into auth.users(id,instance_id,aud,role,email,raw_app_meta_data)
    values(staff,instance,'authenticated','authenticated',employee_address,'{}');
  insert into public.user_profiles(id,email) values(staff,employee_address);
  set constraints all immediate;

  if public.factory_agent_portal_password_challenge(slug,employee_address,'register','reserve') is not null
    or public.factory_agent_portal_password_challenge(slug,employee_address,'setup','reserve') is not null
    or public.factory_agent_portal_password_challenge(slug,employee_address,'reset','reserve') is not null
    then raise exception 'Staff address accepted by the password flow.'; end if;
  if public.factory_agent_portal_password_challenge(slug,address,'sign-in','inspect') is not null
    or public.factory_agent_portal_password_challenge(slug,address,'setup','reserve') is not null
    then raise exception 'Unverified portal account accepted by setup or sign-in.'; end if;

  for n in 1..3 loop
    if not public.factory_agent_portal_password_attempt(slug,address,'start')
      then raise exception 'Address budget rejected a valid attempt.'; end if;
  end loop;
  for n in 1..4 loop
    if public.factory_agent_portal_password_attempt(slug,upper(address),'start')
      then raise exception 'Address limit ignored.'; end if;
  end loop;
  if not public.factory_agent_portal_password_attempt(slug,'second@example.invalid','start')
    or not public.factory_agent_portal_password_attempt(slug,address,'complete')
    then raise exception 'Independent address or operation budget was consumed.'; end if;
  if (select requests from factory_agent_programme.password_attempts
      where programme_id=programme and operation='start' and email_hash='') is distinct from 4
    then raise exception 'Rejected attempts consumed the shared programme budget.'; end if;

  reservation := (public.factory_agent_portal_password_challenge(slug,address,'register','reserve')->>'reservation')::uuid;
  if reservation is null or public.factory_agent_portal_password_challenge(slug,address,'register','reserve') is not null
    then raise exception 'Registration did not reserve exactly one delivery.'; end if;
  if public.factory_agent_portal_password_challenge(slug,address,'register','confirm',reservation) is not null
    then raise exception 'A reservation accepted a missing delivery.'; end if;
  update auth.users set confirmation_token=provider_token,confirmation_sent_at=clock_timestamp() where id=agent_subject;
  if public.factory_agent_portal_password_challenge(slug,address,'register','confirm',gen_random_uuid()) is not null
    or public.factory_agent_portal_password_challenge(slug,address,'register','confirm',reservation)->>'subject' is distinct from agent_subject::text
    then raise exception 'Registration delivery was not bound to the exact reservation.'; end if;
  if public.factory_agent_portal_password_challenge(slug,address,'register','confirm',reservation) is not null
    then raise exception 'The same reservation could be confirmed twice.'; end if;
  if public.factory_agent_portal_password_challenge(slug,address,'setup','consume',null,fingerprint) is not null
    or public.factory_agent_portal_password_challenge(slug,address,'register','consume',null,repeat('0',64)) is not null
    then raise exception 'An incorrect purpose or fingerprint consumed a registration challenge.'; end if;

  update auth.users set confirmation_token=replaced_token,confirmation_sent_at=clock_timestamp() where id=agent_subject;
  if public.factory_agent_portal_password_challenge(slug,address,'register','consume',null,fingerprint) is not null
    or public.factory_agent_portal_password_challenge(slug,address,'register','consume',null,
      encode(sha256(convert_to(replaced_token,'UTF8')),'hex')) is not null
    then raise exception 'An unrelated provider delivery could be used.'; end if;

  update auth.users set email_confirmed_at=clock_timestamp() where id=agent_subject;
  update factory_agent_programme.password_challenges set reservation_at=now()-interval '2 minutes'
    where programme_id=programme and password_challenges.subject=agent_subject;
  reservation := (public.factory_agent_portal_password_challenge(slug,address,'setup','reserve')->>'reservation')::uuid;
  update auth.users set recovery_token=provider_token,recovery_sent_at=clock_timestamp() where id=agent_subject;
  if reservation is null
    or public.factory_agent_portal_password_challenge(slug,address,'setup','confirm',reservation)->>'subject' is distinct from agent_subject::text
    or public.factory_agent_portal_password_challenge(slug,address,'reset','consume',null,fingerprint) is not null
    or public.factory_agent_portal_password_challenge(slug,address,'setup','consume',null,fingerprint)->>'subject' is distinct from agent_subject::text
    or public.factory_agent_portal_password_challenge(slug,address,'setup','consume',null,fingerprint) is not null
    then raise exception 'Confirmed-user code did not match a single setup action.'; end if;

  update auth.users set raw_app_meta_data=raw_app_meta_data||'{"feedx_agent_password_enabled":true}'::jsonb where id=agent_subject;
  if public.factory_agent_portal_password_challenge(slug,address,'legacy','inspect') is not null
    or public.factory_agent_portal_password_challenge(slug,address,'sign-in','inspect')->>'subject' is distinct from agent_subject::text
    then raise exception 'Password-established identity remained eligible for legacy OTP or could not sign in.'; end if;

  insert into auth.sessions(id,user_id) values(session_id,agent_subject);
  if not public.factory_agent_portal_password_session(slug,address,agent_subject,session_id)
    or public.factory_agent_portal_password_session(slug,employee_address,staff,session_id)
    then raise exception 'Session scope did not match the portal subject.'; end if;
  delete from auth.sessions where id=session_id;
  if public.factory_agent_portal_password_session(slug,address,agent_subject,session_id)
    then raise exception 'Revoked session remained usable.'; end if;

  if has_function_privilege('anon','public.factory_agent_portal_password_attempt(text,text,text)','execute')
    or has_function_privilege('authenticated','public.factory_agent_portal_password_challenge(text,text,text,text,uuid,text)','execute')
    or has_function_privilege('authenticated','public.factory_agent_portal_password_session(text,text,uuid,uuid)','execute')
    or not has_function_privilege('service_role','public.factory_agent_portal_password_challenge(text,text,text,text,uuid,text)','execute')
    then raise exception 'Password authorities have incorrect grants.'; end if;
end $test$;
rollback;
