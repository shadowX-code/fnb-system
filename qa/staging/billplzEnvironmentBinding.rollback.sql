-- Include after applying the binding migration in the same disposable database transaction.
-- Uses invented secrets and identity, makes no network calls, and rolls back with the caller.
do $qa$
declare
  target text := feedx_integrations.payment_environment();
  other text := case target when 'staging' then 'production' else 'staging' end;
  actor uuid := gen_random_uuid();
  qa_role uuid := gen_random_uuid();
  entity uuid := gen_random_uuid();
  employee uuid;
  integration uuid;
  email text := 'qa-billplz-' || actor || '@example.invalid';
  api_key text := 'fixture-api-key-never-sent';
  signing_key text := 'fixture-signature-key-never-sent';
  scope jsonb := jsonb_build_object('legal_entity_id',entity);
  result jsonb;
  claim jsonb;
begin
  assert target in ('staging','production');
  assert not has_table_privilege('authenticated','feedx_integrations.payment_deployment','SELECT');
  assert not has_table_privilege('service_role','feedx_integrations.payment_deployment','INSERT');
  assert strpos(pg_get_functiondef('feedx_integrations.queue_payment_reconciliation()'::regprocedure),
    'from feedx_integrations.payment_deployment where singleton') > 0;

  insert into auth.users(id,email,aud,role) values(actor,email,'authenticated','authenticated');
  insert into public.roles(id,name,is_active,outlet_access_type) values(qa_role,'qa-billplz-'||qa_role,true,'all');
  insert into public.role_permissions(role_id,permission_id)
    select qa_role,id from public.permissions where code in ('payment_integrations.view','payment_integrations.manage');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.employees(auth_user_id,full_name,email,role_id,enable_system_login,access_state,is_active,workplace)
    values(actor,'Billplz QA',email,qa_role,true,'active',true,'Management') returning id into employee;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values(entity,'Billplz QA '||entity,entity::text,'QA only',employee,employee);

  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  begin
    perform public.feedx_payment_admin('list',scope);
    raise exception 'Unprivileged admin request succeeded';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  assert public.feedx_payment_admin('summary',scope) @> jsonb_build_object('environment',target,'status','unconfigured','hosted_payment',false);
  result := public.feedx_payment_admin('save',scope || jsonb_build_object(
    'merchant_reference','qa-collection','api_key',api_key,'signing_key',signing_key,'environment',other));
  integration := (result#>>'{entities,0,integration_id}')::uuid;
  assert result->>'environment'=target and integration is not null;
  assert strpos(result::text,api_key)=0 and strpos(result::text,signing_key)=0;
  begin
    update feedx_integrations.payment_integrations set environment=other where id=integration;
    raise exception 'Cross-environment integration write succeeded';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.feedx_payment_worker('test',jsonb_build_object('integration_id',integration));
    raise exception 'Admin could read service credentials';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  scope := scope || jsonb_build_object('integration_id',integration,'revision',(result#>>'{entities,0,revision}')::integer);
  assert (public.feedx_payment_worker('test',scope))->>'environment'=target;
  perform public.feedx_payment_worker('test_finish',scope);
  assert public.feedx_payment_worker('methods_due','{}') @> jsonb_build_array(integration);
  claim := public.feedx_payment_worker('methods_begin',scope);
  assert claim->>'claim' is not null;
  perform public.feedx_payment_worker('methods_finish',scope || claim || jsonb_build_object('catalog',
    '{"methods":[{"code":"fpx","active":true}],"checkout":[{"code":"MB2U0227","group":"fpx"}],"gateways_verified":true}'::jsonb));

  if target='production' then
    assert public.feedx_payment_worker('start','{}') = '{"state":"unavailable"}'::jsonb;
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  if target='production' then
    begin
      perform public.feedx_payment_admin('enable',scope);
      raise exception 'Live checkout enabled during preparation';
    exception when object_not_in_prerequisite_state then
      assert sqlerrm='Production checkout requires a separate activation release.';
    end;
    assert public.feedx_payment_admin('summary',scope) @> '{"environment":"production","status":"verified","hosted_payment":false}';
    assert feedx_integrations.checkout_methods(integration) = '[]'::jsonb;
  else
    perform public.feedx_payment_admin('enable',scope);
    assert public.feedx_payment_admin('summary',scope) @> '{"environment":"staging","status":"enabled","hosted_payment":true}';
  end if;
  raise notice 'Billplz preparation passed for %', target;
end;
$qa$;
