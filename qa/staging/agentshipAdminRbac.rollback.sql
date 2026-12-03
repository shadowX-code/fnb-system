-- Staging only. All role, employee, programme, order and evidence fixtures roll back.
begin;
do $test$
declare
  fixture record;
  grant_role uuid;
  subject uuid;
  actor uuid;
  owner_subject uuid;
  programme uuid;
  draft uuid;
  customer uuid;
  agent uuid;
  test_order uuid;
  legal_entity uuid;
  change_request uuid:=gen_random_uuid();
  bank_change uuid:=gen_random_uuid();
  bank_secret uuid;
  subject_email text;
  result jsonb;
  sample text;
  payload jsonb;
begin
  select e.auth_user_id,e.id into strict owner_subject,actor from public.employees e
    join public.roles r on r.id=e.role_id where r.name='owner' and e.enable_system_login
      and e.access_state='active' and e.auth_user_id is not null limit 1;
  select id into strict legal_entity from public.legal_entities where is_active limit 1;

  insert into factory_agent_programme.programmes(slug) values('qa-admin-rbac-'||gen_random_uuid()) returning id into programme;
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings)
    values(programme,1,'RBAC fixture',legal_entity,current_date,factory_agent_programme.defaults()) returning id into draft;
  insert into public.factory_customers(customer_name,status) values('RBAC fixture','active') returning id into customer;
  insert into factory_agent_programme.agents(programme_id,customer_id,status,profile)
    values(programme,customer,'active','{"kind":"individual","contact_name":"RBAC fixture","email":"rbac@example.invalid"}') returning id into agent;
  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,mode,number,status,policy_id,quantity,amount,
    submission_request,submission_input,created_at,updated_at)
    values(programme,agent,customer,'wholesale','QA-RBAC-'||gen_random_uuid(),'approved',draft,10,100,
      gen_random_uuid(),'{}',clock_timestamp(),clock_timestamp()) returning id into test_order;
  insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence,notes,amount)
    values(programme,test_order,gen_random_uuid(),'submitted','RBAC-TEST-PAYMENT','Synthetic restricted evidence','Synthetic restricted note',100);
  bank_secret:=vault.create_secret('0000000003');
  insert into factory_agent_programme.membership_change_requests(id,programme_id,agent_id,kind,proposed,previous_identity,bank_secret_id)
    values(change_request,programme,agent,'identity','{"kind":"individual","legal_name":"RBAC fixture"}','{}',null),
      (bank_change,programme,agent,'bank','{"account_last4":"0003"}',null,bank_secret);

  for fixture in select * from (values
    ('role-admin',array['roles.view','roles.edit']),
    ('operations',array['factory_agents.view','factory_agents.manage','factory_agent_programme.view','factory_agent_programme.manage']),
    ('membership',array['factory_agents.view','factory_agents.approve']),
    ('bank',array['factory_agents.view','factory_agents.review']),
    ('bank-details',array['factory_agents.view','factory_agents.access']),
    ('bank-combined',array['factory_agents.view','factory_agents.review','factory_agents.access']),
    ('payments',array['factory_agents.view','payment_integrations.view','payment_integrations.verify']),
    ('provider',array['payment_integrations.view','payment_integrations.manage']),
    ('statement',array['factory_agents.view','factory_agentship_settlements.approve']),
    ('payout',array['factory_agents.view','factory_agentship_settlements.mark_paid']),
    ('publisher',array['factory_agent_programme.view','factory_agent_programme.publish']),
    ('warehouse',array['factory_finished_goods_dispatch.view','factory_finished_goods_dispatch.create']),
    ('warehouse-agent-reader',array['factory_agents.view','factory_finished_goods_dispatch.view','factory_finished_goods_dispatch.edit'])
  ) as roles(label,codes) loop
    subject:=gen_random_uuid();
    subject_email:='rbac-'||subject||'@example.invalid';
    insert into auth.users(id,email,aud,role) values(subject,subject_email,'authenticated','authenticated');
    insert into public.roles(name,description) values('qa-rbac-'||subject,fixture.label) returning id into grant_role;
    insert into public.role_permissions(role_id,permission_id)
      select grant_role,id from public.permissions where code=any(fixture.codes);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_subject,'role','authenticated')::text,true);
    insert into public.employees(auth_user_id,full_name,email,enable_system_login,role_id,access_state,employment_status,is_active)
      values(subject,'QA RBAC',subject_email,true,grant_role,'active','active',true);

    perform set_config('request.jwt.claims',jsonb_build_object('sub',subject,'role','authenticated')::text,true);
    execute 'set local role authenticated';
    assert public.current_user_has_permission(fixture.codes[1]), 'fixture grants missing for '||fixture.label;

    if fixture.label='operations' then
      result:=public.factory_agentship_trade_admin(programme,'order_detail',jsonb_build_object('id',test_order));
      assert result#>>'{payment,status}'='submitted' and result#>'{payment,evidence}' is null
        and result#>'{payment_history,0,notes}' is null, 'operator can see private payment evidence';
      assert public.factory_agentship_fulfilment_settings(programme) ? 'shipping_profiles';
      assert public.factory_agents_admin_read(programme,'applications',1,'','RBAC fixture') ? 'customers';
      assert public.factory_agentship_settlement_admin(programme,'list','{"family":"consignment"}') ? 'items';
    elsif fixture.label in ('membership','bank','bank-combined') then
      result:=public.factory_agents_admin_read(programme,'changes');
      assert jsonb_array_length(result->'rows')=1
        and result#>>'{rows,0,id}'=(case when fixture.label='membership' then change_request else bank_change end)::text;
      if fixture.label='bank-combined' then
        assert public.factory_agentship_membership_admin(programme,'bank_number',jsonb_build_object('id',bank_change))->>'account_number'='0000000003';
      end if;
    elsif fixture.label='payments' then
      result:=public.factory_agentship_trade_admin(programme,'order_detail',jsonb_build_object('id',test_order));
      assert result#>>'{payment,evidence}'='Synthetic restricted evidence';
      assert public.feedx_payment_admin('authorize_reconciliation',jsonb_build_object('legal_entity_id',legal_entity)) ? 'entities';
    elsif fixture.label='provider' then
      assert public.feedx_payment_admin('list',jsonb_build_object('legal_entity_id',legal_entity))->>'can_manage'='true';
    elsif fixture.label='warehouse' then
      assert public.factory_agentship_fulfilment('queue') ? 'items';
    elsif fixture.label='publisher' then
      assert public.factory_agent_programme_admin_read() ? 'programmes';
    end if;

    for sample in select format(c.statement,c.arg1,c.arg2) from (values
      ('role-admin','select public.feedx_payment_admin(%L)', 'list',null),
      ('role-admin','select public.feedx_payment_admin(%L)', 'authorize',null),
      ('role-admin','select public.factory_agentship_payment_monitor(%L)', 'entities',null),
      ('operations','select public.factory_agents_admin_command(%L,%L)',programme::text,'suspend'),
      ('operations','select public.factory_agents_admin_read(%L,%L)',programme::text,'changes'),
      ('operations','select public.factory_agent_programme_admin_save(%L,%L)','publish',programme::text),
      ('operations','select public.factory_agentship_payment_settings(%L,%L)',programme::text,'{}'),
      ('operations','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'order_verify_payment'),
      ('operations','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'trade_payment_slip'),
      ('operations','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'order_dispatch_link'),
      ('operations','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'consignment_return_receive'),
      ('operations','select public.factory_agentship_earnings_admin(%L,%L)',programme::text,'earnings_settle'),
      ('operations','select public.factory_agentship_settlement_admin(%L,%L)',programme::text,'issue'),
      ('operations','select public.factory_agentship_settlement_admin(%L,%L)',programme::text,'payout_destination'),
      ('membership','select public.factory_agentship_membership_admin(%L,''reject'',jsonb_build_object(''id'',%L))',programme::text,bank_change::text),
      ('membership','select public.factory_agents_admin_command(%L,%L)',programme::text,'publish_agreement'),
      ('bank','select public.factory_agentship_membership_admin(%L,''reject'',jsonb_build_object(''id'',%L))',programme::text,change_request::text),
      ('bank','select public.factory_agentship_membership_admin(%L,''bank_number'',jsonb_build_object(''id'',%L))',programme::text,bank_change::text),
      ('bank-details','select public.factory_agentship_membership_admin(%L,''bank_number'',jsonb_build_object(''id'',%L))',programme::text,bank_change::text),
      ('payments','select public.feedx_payment_admin(%L)','authorize',null),
      ('provider','select public.feedx_payment_admin(%L)','authorize_reconciliation',null),
      ('provider','select public.feedx_payment_admin(%L)','confirm_no_bill',null),
      ('provider','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'order_verify_payment'),
      ('statement','select public.factory_agentship_settlement_admin(%L,%L)',programme::text,'record_reward_transfer'),
      ('payout','select public.factory_agentship_earnings_admin(%L,%L)',programme::text,'earnings_approve'),
      ('publisher','select public.factory_agent_programme_admin_save(%L,%L)','save',programme::text),
      ('warehouse','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'order_detail'),
      ('warehouse-agent-reader','select public.factory_agentship_trade_admin(%L,%L)',programme::text,'order_dispatch_link')
    ) as c(role_test,statement,arg1,arg2) where c.role_test=fixture.label loop
      begin
        execute sample;
        raise exception 'Forbidden RPC allowed for %: %',fixture.label,sample;
      exception when insufficient_privilege then null;
      end;
    end loop;

    if fixture.label='operations' then
      payload:=jsonb_build_object('id',test_order,'reason','QA','request_id',gen_random_uuid());
      begin
        perform public.factory_agentship_trade_admin(programme,'order_cancel',payload);
        raise exception 'Operations cancelled a payment awaiting review';
      exception when insufficient_privilege then null;
      end;
    end if;
    execute 'reset role';
  end loop;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_subject,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  assert public.feedx_payment_admin('list')->>'can_manage'='true', 'owner lost existing authority';
  assert public.factory_agents_admin_read(programme,'changes')->>'total'='2', 'owner lost change review';
  assert not has_function_privilege('anon','public.factory_agentship_trade_admin(uuid,text,jsonb)','execute');
  execute 'reset role';
  assert not has_function_privilege('authenticated','factory_agent_programme.admin_payment_projection(jsonb)','execute');
end
$test$;
select 'PASS: Agentship staff role boundaries and payment evidence redaction' as result;
rollback;
