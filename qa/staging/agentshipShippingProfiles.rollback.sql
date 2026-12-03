-- Apply after the Shipping Profiles migration in a rollback-only Staging transaction.
do $test$
declare
  p factory_agent_programme.programmes;
  pol factory_agent_programme.policies;
  a factory_agent_programme.agents;
  line jsonb;
  addr jsonb := '{"method":"delivery","address":{"recipient":"Shipping QA","phone":"0123456789","line1":"Fixture","city":"Ipoh","state":"Perak","postcode":"31450"}}';
  settings factory_agent_programme.fulfilment_settings;
  profile jsonb := '{"rule":"quantity","regions":{"west_malaysia":{"enabled":true,"rate":4.25},"sabah":{"enabled":true,"rate":8},"sarawak":{"enabled":false},"labuan":{"enabled":true,"rate":10}},"free_shipping":{"basis":"subtotal","threshold":50,"regions":["west_malaysia","sabah"],"max_subsidy":6}}';
  mode text;
  q jsonb;
  s jsonb;
  base numeric;
  legacy jsonb;
  order_uid uuid;
  quote_token text;
  ref_code text;
  buyer jsonb := '{"name":"Shipping QA","email":"qa@example.invalid","phone":"0123456789"}';
  result jsonb;
  attempts int;
  staff_auth uuid;
  staff_quote jsonb;
begin
  select * into strict p from factory_agent_programme.programmes where slug='idamans';
  select * into strict settings from factory_agent_programme.fulfilment_settings where programme_id=p.id;
  pol:=factory_agent_programme.applicable_policy(p.id,now());
  select * into strict a from factory_agent_programme.agents where programme_id=p.id and status='active' limit 1;
  select jsonb_build_array(jsonb_build_object('sku_id',sku_id,'quantity',2)) into strict line
    from factory_agent_programme.policy_products where policy_id=pol.id order by sku_id limit 1;
  select code into strict ref_code from factory_agent_programme.referral_links where programme_id=p.id and agent_id=a.id limit 1;

  assert not has_function_privilege('anon','factory_agent_programme.shipping_price(jsonb,text,numeric,integer,numeric)','execute');
  assert not has_function_privilege('authenticated','factory_agent_programme.shipping_settings_admin(uuid,jsonb,uuid)','execute');

  perform factory_agent_programme.validate_shipping_profile(profile);
  s:=factory_agent_programme.shipping_price(profile,'west_malaysia',50,2,null);
  assert s->>'delivery_fee'='2.50' and s#>>'{free_shipping,discount}'='6';
  s:=factory_agent_programme.shipping_price(profile,'sabah',49.50,2,null);
  assert (s->>'delivery_fee')::numeric=16 and (s#>>'{free_shipping,remaining}')::numeric=0.5;
  assert (factory_agent_programme.shipping_price(profile,'labuan',60,2,null)->>'delivery_fee')::numeric=20;
  begin
    perform factory_agent_programme.shipping_price(profile,'sarawak',50,2,null);
    raise exception 'Unavailable region quoted';
  exception when invalid_parameter_value then null; end;
  assert factory_agent_programme.shipping_region('{"postcode":"87000","state":"Labuan"}')='labuan';
  assert factory_agent_programme.shipping_region('{"postcode":"88000","state":"Sabah"}')='sabah';
  assert factory_agent_programme.shipping_region('{"postcode":"93000","state":"Sarawak"}')='sarawak';
  begin
    perform factory_agent_programme.shipping_region('{"postcode":"87000","state":"Perak"}');
    raise exception 'Mismatched postcode accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform factory_agent_programme.shipping_price(profile||'{"rule":"weight"}','west_malaysia',70,2,null);
    raise exception 'Missing shipping weight accepted';
  exception when invalid_parameter_value then null; end;
  assert (factory_agent_programme.shipping_price(profile||'{"rule":"weight"}','west_malaysia',20,2,1001)->>'delivery_fee')::numeric=8.50;
  assert (factory_agent_programme.shipping_price(profile||'{"rule":"fixed"}','west_malaysia',20,2,null)->>'delivery_fee')::numeric=4.25;
  assert (factory_agent_programme.shipping_price(profile||'{"rule":"free"}','west_malaysia',20,2,null)->>'delivery_fee')::numeric=0;
  assert factory_agent_programme.shipping_price(profile||'{"rule":"manual"}','west_malaysia',70,2,null)->>'delivery_fee' is null;
  s:=factory_agent_programme.shipping_price(jsonb_set(profile,'{free_shipping}',
    '{"basis":"packs","threshold":2,"regions":["west_malaysia"]}'),'west_malaysia',1,2,null);
  assert (s->>'delivery_fee')::numeric=0 and s#>>'{free_shipping,qualified}'='true';
  begin
    perform factory_agent_programme.validate_shipping_profile(profile #- '{regions,sabah,rate}');
    raise exception 'Missing rate accepted';
  exception when invalid_parameter_value then null; end;

  -- Reset only within the transaction, then verify the inherited legacy snapshots.
  update factory_agent_programme.fulfilment_settings set shipping_profiles=null where programme_id=p.id;
  legacy:=factory_agent_programme.resolve_fulfilment(p.id,a.id,'wholesale',addr,'{}');
  assert (legacy->>'delivery_fee')::numeric=settings.fixed_fee;
  assert not (legacy ? 'shipping_profile');
  update factory_agent_programme.fulfilment_settings
  set shipping_profiles=jsonb_build_object('retail',profile,'wholesale',profile,'consignment',profile,'dropshipping',profile)
  where programme_id=p.id;
  foreach mode in array array['direct','referral','wholesale','consignment','dropshipping'] loop
    q:=factory_agent_programme.checkout_lines(p.id,p.slug,a.tier_key,mode,line,now());
    s:=factory_agent_programme.resolve_fulfilment(p.id,a.id,mode,addr,q);
    assert s->>'shipping_profile'=factory_agent_programme.shipping_profile_key(mode) and s->>'shipping_region'='west_malaysia';
    base:=(s->>'shipping_base')::numeric;
    assert base=8.50;
    assert (s->>'delivery_fee')::numeric=case when (q->>'amount')::numeric>=50 then 2.50 else 8.50 end;
  end loop;
  s:=factory_agent_programme.resolve_fulfilment(p.id,a.id,'consignment','{"method":"pickup"}','{}');
  assert s->>'method'='pickup' and (s->>'delivery_fee')::numeric=0;
  -- Exercise the public Quote/Submit path, including actual immutable totals and retry.
  q:=public.factory_agent_referral_storefront(p.slug,null,'quote',jsonb_build_object('items',line,'fulfilment',addr));
  assert (q->>'delivery_fee')::numeric=8.50 and (q->>'payable_total')::numeric=(q->>'product_subtotal')::numeric+8.50;
  s:=public.factory_agent_referral_storefront(p.slug,ref_code,'quote',jsonb_build_object('items',line,'fulfilment',addr,'online_only',true));
  assert s->>'delivery_fee'=q->>'delivery_fee';
  quote_token:=q->>'token';
  for staff_auth in select auth_user_id from public.employees where auth_user_id is not null and enable_system_login and access_state='active'
  loop
    perform set_config('request.jwt.claim.sub',staff_auth::text,true);
    exit when public.current_user_has_permission('factory_agent_programme.manage')
      and public.current_user_has_permission('factory_agents.manage');
    staff_auth:=null;
  end loop;
  assert staff_auth is not null,'An authorized Staging operator is required.';
  staff_quote:=public.factory_agentship_fulfilment_settings(p.id,jsonb_build_object('preview',true,'profile',profile,
    'region','west_malaysia','packs',2,'subtotal',50));
  assert (staff_quote->>'delivery_fee')::numeric=2.50;
  staff_quote:=public.factory_agentship_trade_admin(p.id,'staff_checkout_quote',jsonb_build_object(
    'mode','wholesale','agent_id',a.id,'items',line,'fulfilment',addr));
  assert (staff_quote#>>'{fulfilment,shipping_base}')::numeric=8.50;
  perform set_config('request.jwt.claim.sub','',true);
  declare
    request_id uuid := gen_random_uuid();
    input jsonb := jsonb_build_object('items',line,'fulfilment',addr,'customer',buyer,
      'request_id',request_id,'quote_token',quote_token,'lookup_token',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
  begin
    result:=public.factory_agent_referral_storefront(p.slug,null,'submit',input);
    order_uid:=(result->>'order_id')::uuid;
    assert order_uid is not null;
    result:=public.factory_agent_referral_storefront(p.slug,null,'submit',input);
    assert (result->>'order_id')::uuid=order_uid;
    assert (select snapshot->>'shipping_region'='west_malaysia' and delivery_fee=8.50
      from factory_agent_programme.trade_fulfilments where order_id=order_uid);
    update factory_agent_programme.fulfilment_settings set shipping_profiles=jsonb_set(shipping_profiles,'{retail,regions,west_malaysia,rate}','5')
    where programme_id=p.id;
    begin
      perform public.factory_agent_referral_storefront(p.slug,null,'submit',input||jsonb_build_object('request_id',gen_random_uuid()));
      raise exception 'Changed rate accepted a stale quote';
    exception when sqlstate 'PT409' then
      get stacked diagnostics quote_token=pg_exception_hint;
      assert quote_token='checkout_quote_changed';
    end;
    assert (select delivery_fee=8.50 from factory_agent_programme.trade_fulfilments where order_id=order_uid);
    select count(*) into attempts from factory_agent_programme.trade_orders where programme_id=p.id and submission_request=request_id;
    assert attempts=1;
  end;
end;
$test$;
select 'Shipping profiles, regional rules, thresholds, order snapshots and retry passed' as verification;
