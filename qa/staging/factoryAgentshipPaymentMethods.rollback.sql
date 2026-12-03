-- Run against FeedX Staging in a transaction. No provider calls, merchant edits or policy-owner records.
begin;

do $qa$
declare
  fixture constant text := 'qa-channel-payment-methods';
  issuer constant text := 'https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1';
  email constant text := 'qa-channel-payment-methods@example.test';
  today date := factory_agent_programme.business_day(clock_timestamp());
  actor uuid;
  employee uuid;
  operator uuid;
  location_id uuid;
  sku uuid;
  policy uuid;
  programme uuid;
  agreement uuid;
  member uuid;
  customer uuid;
  subject uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  order_id uuid;
  referral_code text := replace(gen_random_uuid()::text,'-','');
  lookup_token text := encode(extensions.gen_random_bytes(32),'hex');
  terms jsonb;
  application jsonb;
  activation jsonb;
  items jsonb;
  address jsonb := '{"method":"delivery","address":{"recipient":"QA Shipping","phone":"+60123456789","line1":"123 Jalan QA","city":"Petaling Jaya","postcode":"46000","state":"Selangor"}}';
  wholesale_input jsonb;
  input jsonb;
  quote jsonb;
  receipt jsonb;
  result jsonb;
  invalid jsonb;
begin
  assert not exists(select from factory_agent_programme.programmes where slug=fixture);
  select e.id,e.auth_user_id into strict employee,actor from public.employees e
    join public.roles r on r.id=e.role_id
    where e.auth_user_id is not null and e.enable_system_login and e.access_state='active'
      and coalesce(e.is_active,true) and lower(r.name)='owner' order by e.id limit 1;
  -- Reuse only the public readiness of a verified, enabled merchant. Never call the provider.
  select p.legal_entity_id into strict operator from factory_agent_programme.policies p
    join factory_agent_programme.programmes g on g.id=p.programme_id and g.slug='idamans'
    where p.published_at is not null and feedx_integrations.payment_options(p.id) is not null;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  result := public.feedx_payment_admin('summary',jsonb_build_object('legal_entity_id',operator));
  assert result @> '{"provider":"billplz","status":"enabled","environment":"staging","hosted_payment":true}';
  assert result-array['provider','environment','status','hosted_payment','available_groups','methods_discovered_at']='{}'::jsonb;
  perform set_config('request.jwt.claims','{}',true);
  begin
    perform public.feedx_payment_admin('summary',jsonb_build_object('legal_entity_id',operator));
    raise exception 'Unauthorised read succeeded';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);

  assert factory_agent_programme.allowed_payment_methods('{}','referral')='["online","bank_transfer"]'::jsonb;
  assert factory_agent_programme.allowed_payment_methods('{}','dropshipping')='["bank_transfer","online"]'::jsonb;
  foreach invalid in array array['null','{"direct":["online"]}','{"wholesale":["online"]}',
    '{"dropshipping":["online","online"]}','{"consignment":"bank_transfer"}','{"referral":[null]}']::jsonb[] loop
    begin
      perform factory_agent_programme.validate_payment_methods(invalid);
      raise exception 'Invalid methods were accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;

  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values('QA Channel Payment Location','active',true,'Finished Goods Area') returning id into location_id;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,
    pack_size_qty,pack_size_uom,storage_location_id)
    values('QA Channel Payment Pack','QA-CH-PAY','active','Pack','Packs',40,120,'g',location_id) returning id into sku;
  insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,
    opening_qty,current_balance,batch_no,manufacturing_date,expiry_date)
    values(sku,location_id,'adjustment',40,40,'QA Channel Payment Batch',today,today+60);
  policy:=public.factory_agent_programme_admin_save('start',null,null,null,jsonb_build_object('slug',fixture,'name','QA Channel Payments'));
  select programme_id into strict programme from factory_agent_programme.policies where id=policy;
  terms:=jsonb_set(factory_agent_programme.defaults(),'{defaults,dropshipping}','{"kind":"percentage","value":15}')
    || '{"dropshipping":{"eligibility":"all_active","minimum_units":1,"payment_deadline_hours":24,"rank_qualification":true,"rebate":true},
      "payment_methods":{"dropshipping":["bank_transfer"],"wholesale":["bank_transfer"],"consignment":[],"referral":["bank_transfer"]}}';
  terms:=jsonb_set(terms,'{products}',jsonb_build_array(jsonb_build_object(
    'sku_id',sku,'qualifying_packs_per_unit',1,'reference_price',13.90,'overrides','{}'::jsonb)));
  perform public.factory_agent_programme_admin_save('save',programme,policy,1,jsonb_build_object(
    'name','QA Channel Payments','legal_entity_id',operator,'effective_from',today,'settings',terms));
  assert (select settings->'payment_methods' from factory_agent_programme.policies where id=policy)=terms->'payment_methods';
  perform public.factory_agent_programme_admin_save('publish',programme,policy,2);
  agreement:=(public.factory_agents_admin_command(programme,'publish_agreement',null,null,
    jsonb_build_object('title','QA fixture agreement','terms','Synthetic checkout data for technical acceptance only.',
      'effective_from',today))->>'id')::uuid;
  application:=public.factory_agent_portal_v1(fixture,issuer,subject::text,email,'register',
    jsonb_build_object('kind','individual','contact_name','QA Channel Buyer','sales_channels','[]'::jsonb,
      'agreement_id',agreement,'accepted',true));
  activation:=public.factory_agents_admin_command(programme,'approve_activate',(application->>'application_id')::uuid,1,
    jsonb_build_object('customer_legal_entity_id',operator));
  member:=(activation->>'id')::uuid;
  customer:=(activation->>'customer_id')::uuid;
  perform public.factory_agentship_fulfilment_settings(programme,
    '{"revision":0,"delivery_rule":"fixed","fixed_fee":4,"pickup_enabled":false}');
  insert into factory_agent_programme.referral_settings(programme_id,customer_id,updated_by) values(programme,customer,employee);
  insert into factory_agent_programme.referral_links(programme_id,agent_id,code) values(programme,member,referral_code);

  assert factory_agent_programme.dropshipping_payment_methods(policy,null)='[]'::jsonb;
  assert factory_agent_programme.dropshipping_payment_methods(policy,'QA instruction')='["bank_transfer"]'::jsonb;
  items := jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',10));
  wholesale_input := jsonb_build_object('mode','wholesale','items',items,'fulfilment',address);
  begin
    perform factory_agent_programme.checkout_quote(programme,fixture,member,wholesale_input);
    raise exception 'Wholesale quote accepted with missing Bank Transfer configuration';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Bank Transfer instructions are missing%';
  end;
  perform public.factory_agentship_payment_settings(programme,'{"instructions":"QA only. No transfer is requested."}');
  quote:=factory_agent_programme.checkout_quote(programme,fixture,member,wholesale_input);
  input:=jsonb_build_object('items',items,'fulfilment',address,'quote_token',quote->>'token');
  order_id:=factory_agent_programme.submit_trade(programme,member,'wholesale',request_id,input);
  assert (select status='approved' and online_payment_integration_id is null and payment_instructions is not null
    from factory_agent_programme.trade_orders where id=order_id);
  assert factory_agent_programme.submit_trade(programme,member,'wholesale',request_id,input)=order_id;
  result:=factory_agent_programme.assisted_trade_options(programme,jsonb_build_object('mode','consignment','agent_id',member));
  assert result->>'state'='payment_unavailable',result::text;
  begin
    perform factory_agent_programme.submit_trade(programme,member,'consignment',gen_random_uuid(),input);
    raise exception 'Consignment without a permitted settlement method was accepted';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Consignment needs%';
  end;
  items:=jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1));
  input:=jsonb_build_object('mode','dropshipping','payment_method','online','items',items,'fulfilment',address);
  begin
    perform factory_agent_programme.checkout_quote(programme,fixture,member,input);
    raise exception 'Dropshipping quote accepted a disallowed provider';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Choose an available Dropshipping%';
  end;
  input:=input||'{"payment_method":"bank_transfer"}';
  quote:=factory_agent_programme.checkout_quote(programme,fixture,member,input);
  order_id:=factory_agent_programme.submit_trade(programme,member,'dropshipping',gen_random_uuid(),
    jsonb_build_object('payment_method','bank_transfer','items',items,'fulfilment',address,'quote_token',quote->>'token'));
  assert (select mode='dropshipping' and online_payment_integration_id is null and payment_instructions is not null
    from factory_agent_programme.trade_orders where id=order_id);

  result:=public.factory_agent_referral_storefront(fixture,referral_code,'catalogue','{"online_only":true}');
  assert result->>'status'='setup_required' and result->>'payment_method' is null and result->'payment_methods'='[]'::jsonb,result::text;
  input:=jsonb_build_object('online_only',true,'items',items,'fulfilment',address,
    'customer',jsonb_build_object('name','QA Customer','email',email),'lookup_token',lookup_token,'request_id',gen_random_uuid());
  begin
    perform public.factory_agent_referral_storefront(fixture,referral_code,'quote',input);
    raise exception 'Online-only Referral accepted Bank Transfer as fallback';
  exception when sqlstate 'PT409' then assert sqlerrm like 'This shop is not accepting orders%';
  end;
  quote:=public.factory_agent_referral_storefront(fixture,null,'quote',input);
  input:=input||jsonb_build_object('quote_token',quote->>'token');
  receipt:=public.factory_agent_referral_storefront(fixture,null,'submit',input);
  order_id:=(receipt->>'order_id')::uuid;
  assert receipt->>'payment_method'='online' and receipt->>'source'='direct',receipt::text;
  assert public.factory_agent_referral_storefront(fixture,null,'submit',input)->>'order_id'=order_id::text;
  assert not exists(select from feedx_integrations.payment_attempts where payment_attempts.order_id=(receipt->>'order_id')::uuid);

  input:=input||jsonb_build_object('online_only',false,'request_id',gen_random_uuid());
  quote:=public.factory_agent_referral_storefront(fixture,referral_code,'quote',input);
  input:=input||jsonb_build_object('quote_token',quote->>'token');
  receipt:=public.factory_agent_referral_storefront(fixture,referral_code,'submit',input);
  assert receipt->>'payment_method'='bank_transfer' and receipt->>'source'='referral',receipt::text;
  assert (select status='approved' and online_payment_integration_id is null and payment_instructions is not null
    from factory_agent_programme.trade_orders where id=(receipt->>'order_id')::uuid);
end
$qa$;

rollback;
select not exists(select from factory_agent_programme.programmes where slug='qa-channel-payment-methods') as fixture_absent;
