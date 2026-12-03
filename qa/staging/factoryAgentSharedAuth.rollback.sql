-- Simulate GoTrue's transaction and verify the database isolation without sending email.
begin;
do $$
declare
  v_id uuid := gen_random_uuid();
  v_email text := 'agent-auth-'||left(v_id::text,8)||'@example.test';
  v_employee_email text;
  v_slug text := 'qa-auth-'||left(v_id::text,8);
begin
  assert to_regrole('feedx_portal_agent') is null, 'portal Auth marker must not resolve to a PostgreSQL role';
  assert not has_function_privilege('authenticated','public.factory_agent_portal_auth_identity(text,text,uuid,boolean)','execute');
  select lower(btrim(email)) into strict v_employee_email from public.employees where email like '%@%.%' limit 1;
  insert into factory_agent_programme.programmes(slug) values(v_slug);
  assert public.factory_agent_portal_auth_identity(v_slug,v_employee_email,null,true)='blocked';
  assert public.factory_agent_portal_auth_identity(v_slug,v_email,null,true)='new';
  insert into auth.users(id,aud,role,email,raw_app_meta_data)
    values(v_id,'authenticated','authenticated',v_email,'{}');
  update auth.users set role='feedx_portal_agent' where id=v_id;
  update auth.users set raw_app_meta_data=jsonb_build_object('feedx_identity','agent_portal_v1','feedx_agent_programme',v_slug) where id=v_id;
  set constraints all immediate;
  assert public.factory_agent_portal_auth_identity(v_slug,v_email,v_id,false)='portal';
  assert public.factory_agent_portal_auth_identity('idamans',v_email,v_id,false)='blocked';
  assert public.factory_agent_portal_auth_identity(v_slug,'different@example.test',v_id,false)='blocked';

  begin
    update auth.users set role='authenticated' where id=v_id;
    raise exception 'A portal user gained a Data API role.';
  exception when check_violation then null;
  end;
  begin
    update auth.users set email=v_employee_email where id=v_id;
    raise exception 'A portal user took an Employee identity.';
  exception when check_violation or unique_violation then null;
  end;
  for n in 3..30 loop
    assert public.factory_agent_portal_auth_identity(v_slug,v_email,null,true)='portal';
  end loop;
  assert public.factory_agent_portal_auth_identity(v_slug,v_email,null,true)='limited';
end;
$$;
rollback;
