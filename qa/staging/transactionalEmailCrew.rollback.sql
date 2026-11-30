begin;
do $qa$
declare
  creator_fixture uuid := gen_random_uuid();
  employee_id_fixture uuid := gen_random_uuid();
  outlet_id_fixture uuid := gen_random_uuid();
  workplace_fixture text := 'QA Mail Auth '||outlet_id_fixture::text;
  mobile_fixture text := '+999'||lpad(((random()*999999999)::int)::text,9,'0');
  passcode_fixture text;
  login jsonb;
  scoped jsonb;
  denied boolean := false;
begin
  loop
    passcode_fixture := lpad(((random()*9999)::int)::text,4,'0');
    exit when public.crew_valid_passcode(passcode_fixture);
  end loop;
  insert into public.outlets(id,name) values(outlet_id_fixture, workplace_fixture);
  insert into auth.users(id,instance_id,aud,role,email)
    values(creator_fixture,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',creator_fixture::text||'@example.invalid');
  perform set_config('request.jwt.claim.sub',creator_fixture::text,true);
  insert into public.employees(id,full_name,employee_code,workplace,position,contact)
    values(employee_id_fixture,'QA Mail Auth Crew','QA-MAIL-'||employee_id_fixture::text,workplace_fixture,'Crew',mobile_fixture);
  insert into public.crew_access(employee_id,mobile_number,passcode_hash,primary_outlet_id)
    values(employee_id_fixture,mobile_fixture,extensions.crypt(passcode_fixture,extensions.gen_salt('bf')),outlet_id_fixture);
  perform set_config('request.jwt.claim.sub','',true);
  set local role anon;
  login := public.crew_authenticate(mobile_fixture,passcode_fixture,'qa-mail-auth-rollback');
  if login#>>'{employee,id}' is distinct from employee_id_fixture::text or login#>>'{access,outlet_id}' is distinct from outlet_id_fixture::text or length(coalesce(login->>'token',''))<32 then
    raise exception 'Crew did not issue an isolated opaque session';
  end if;
  scoped := public.crew_outlet_scope(login->>'token');
  if (select count(*) from jsonb_array_elements(scoped->'outlets') x where x->>'id'=outlet_id_fixture::text) <> 1 then
    raise exception 'Crew scoped outlet unavailable';
  end if;
  reset role;
  if exists(select 1 from public.employees where id=employee_id_fixture and auth_user_id is not null) or exists(select 1 from auth.users where id=employee_id_fixture) then
    raise exception 'Unexpected Auth identity';
  end if;
  update public.crew_sessions set revoked_at=now() where employee_id=employee_id_fixture;
  set local role anon;
  begin
    perform public.crew_outlet_scope(login->>'token');
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then raise exception 'Revoked session was accepted'; end if;
  reset role;
end $qa$;
rollback;
