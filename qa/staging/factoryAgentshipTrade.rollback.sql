-- Verify only isolated Agentship records and a synthetic Warehouse batch.
-- All records, movements and audit evidence roll back.
-- Set feedx.qa_scope to consignment_reconciliation to stop after the consignment lifecycle.
-- Use consignment_batch_provenance for the same lifecycle via order-driven Warehouse fulfilment.
-- Use order_operational_buckets for the Orders summary and filter checks.
-- Use business_references to include public checkout and Warehouse checks, then stop after pickup verification.
begin;
create function pg_temp.complete_test_delivery(order_id uuid, picks jsonb)
returns uuid language plpgsql as $$
declare detail jsonb;
begin
  detail:=public.factory_agentship_fulfilment('prepare',order_id);
  detail:=public.factory_agentship_fulfilment('pack',order_id,jsonb_build_object(
    'updated_at',detail#>>'{dispatch,updated_at}','items',picks));
  detail:=public.factory_agentship_fulfilment('complete',order_id,jsonb_build_object(
    'updated_at',detail#>>'{dispatch,updated_at}','carrier_id','own_delivery'));
  return (detail#>>'{dispatch,id}')::uuid;
end;
$$;
do $$
declare
  admin_id uuid;
  admin_auth uuid;
  entity uuid;
  suffix text:=left(replace(gen_random_uuid()::text,'-',''),12);
  slug text:='qa-agentship-trade-'||suffix;
  issuer text:='https://qa-agentship.example.test/';
  customer_profile jsonb:='{"kind":"individual","contact_name":"Agentship QA only","sales_channels":[]}';
  application uuid;
  programme uuid;
  customer uuid;
  auto_customer uuid;
  agent uuid;
  other_agent uuid;
  agreement uuid;
  policy uuid;
  sku uuid;
  checkout_sku uuid;
  location uuid;
  batch uuid;
  order_id uuid;
  ship uuid;
  lot uuid;
  event_id uuid;
  duplicate_sale uuid;
  statement_id uuid;
  draft_id uuid;
  response jsonb;
  settings jsonb;
  code text;
  referral_id uuid;
  portal_row jsonb;
  data jsonb;
  day date:=factory_agent_programme.business_day(clock_timestamp());
begin
  select e.id,e.auth_user_id into strict admin_id,admin_auth
    from public.employees e join public.roles r on r.id=e.role_id
    where e.auth_user_id is not null and e.enable_system_login and e.access_state='active'
      and coalesce(e.is_active,true) and lower(coalesce(e.employment_status,''))='active' and lower(r.name) in ('owner','admin')
    order by case lower(r.name) when 'owner' then 0 else 1 end,e.id limit 1;
  assert not has_function_privilege('anon','public.factory_agentship_trade_admin(uuid,text,jsonb)','execute');
  assert not has_function_privilege('anon','public.factory_agents_customer_resolution(uuid,text,uuid,text)','execute');
  assert not has_function_privilege('service_role','public.factory_agents_customer_resolution(uuid,text,uuid,text)','execute');
  assert not has_function_privilege('anon','public.factory_agents_admin_member_details(uuid,uuid)','execute');
  assert not has_function_privilege('service_role','public.factory_agents_admin_member_details(uuid,uuid)','execute');
  assert not has_table_privilege('authenticated','factory_agent_programme.customer_identity_evidence','insert');
  assert not has_function_privilege('authenticated','factory_agent_programme.trade_command(uuid,uuid,text,jsonb)','execute');
  assert not has_table_privilege('authenticated','factory_agent_programme.trade_orders','select');
  assert not has_function_privilege('authenticated','public.factory_finished_good_batch_availability_data(uuid,uuid,date)','execute');
  assert not has_function_privilege('anon','factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)','execute');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  execute 'set local role authenticated';
  begin
    perform public.factory_agentship_trade_admin(gen_random_uuid(),'trade_overview','{}');
    raise exception 'Unlinked Auth account accessed an Agentship Admin RPC.';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_auth,'role','authenticated')::text,true);

  insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values('QA ONLY Agentship '||suffix,'QA-AGENTSHIP-'||suffix,'STAGING FIXTURE',admin_id,admin_id) returning id into entity;
  insert into public.factory_customers(customer_name,email,status)
    values(customer_profile->>'contact_name','trade-a@example.test','active') returning id into customer;
  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values('QA ONLY Agentship Stock '||suffix,'active',true,'Finished Goods Area') returning id into location;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,pack_size_qty,pack_size_uom,storage_location_id)
    values('QA ONLY Agentship Pack '||suffix,'QA-T-'||suffix,'active','Pack','Packs',100,120,'g',location) returning id into sku;
  insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,opening_qty,
    current_balance,batch_no,manufacturing_date,expiry_date)
    values(sku,location,'adjustment',100,100,'QA LOT '||suffix,day,day+60) returning id into batch;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,pack_size_qty,pack_size_uom,storage_location_id)
    values('QA ONLY 120 g checkout pack','QA-CHECKOUT-'||suffix,'active','Pack','Packs',0,120,'g',location)
    returning id into checkout_sku;

  policy:=public.factory_agent_programme_admin_save('start',null,null,null,jsonb_build_object('slug',slug,'name','QA ONLY Agentship'));
  select id into strict programme from factory_agent_programme.programmes p where p.slug=('qa-agentship-trade-'||suffix);
  settings:=jsonb_set(factory_agent_programme.defaults(),'{tiers,0,consignment_limit_packs}','20')
    ||'{"referral_rank_qualification":true,"referral_rebate":false,"referral_payment_deadline_hours":12}'::jsonb;
  settings:=jsonb_set(settings,'{products}',jsonb_build_array(
    jsonb_build_object('sku_id',sku,'qualifying_packs_per_unit',1,'reference_price',20,'overrides','{}'::jsonb),
    jsonb_build_object('sku_id',checkout_sku,'qualifying_packs_per_unit',1,'reference_price',13.90,
      'overrides','{"wholesale":{"kind":"percentage","value":20}}'::jsonb)));
  settings:=jsonb_set(settings,'{defaults,dropshipping}','{"kind":"percentage","value":15}')
    || '{"dropshipping":{"eligibility":"all_active","minimum_units":1,"payment_deadline_hours":24,"rank_qualification":true,"rebate":true}}';
  perform public.factory_agent_programme_admin_save('save',programme,policy,1,
    jsonb_build_object('name','QA ONLY Agentship','legal_entity_id',entity,'effective_from',day,'settings',settings));
  response:=public.factory_agentship_trade_admin(programme,'staff_options','{}');
  assert (response->>'policy_available')::boolean is false;
  perform public.factory_agent_programme_admin_save('publish',programme,policy,2);
  agreement:=(public.factory_agents_admin_command(programme,'publish_agreement',null,null,
    jsonb_build_object('title','QA ONLY Non-binding agreement','terms','Illustrative Staging acceptance only','effective_from',day))->>'id')::uuid;

  application:=(public.factory_agent_portal_v1(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','register',customer_profile||jsonb_build_object('agreement_id',agreement,'accepted',true))->>'application_id')::uuid;
  assert factory_agent_programme.customer_resolution_options(programme,
    (select profile from factory_agent_programme.applications where id=application),true,clock_timestamp())->>'state'='review';
  begin
    perform public.factory_agents_admin_command(programme,'approve_activate',application,1);
    raise exception 'Unverified legacy customer reused automatically.';
  exception when object_not_in_prerequisite_state then null;
  end;
  declare
    other_entity uuid;
    conflicting_customer uuid;
  begin
    insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
      values('QA ONLY Other Operator '||suffix,'QA-OTHER-'||suffix,'STAGING FIXTURE',admin_id,admin_id) returning id into other_entity;
    insert into public.factory_customers(customer_name,email,status)
      values(customer_profile->>'contact_name','trade-a@example.test','active') returning id into conflicting_customer;
    insert into factory_agent_programme.customer_identity_evidence(customer_id,legal_entity_id,verified_name,verified_email,verified_by)
      values(conflicting_customer,other_entity,factory_agent_programme.customer_identity_key(customer_profile->>'contact_name'),'trade-a@example.test',admin_id);
    begin
      perform public.factory_agents_admin_command(programme,'approve_activate',application,1,jsonb_build_object(
        'customer_id',conflicting_customer,'customer_resolution','link','customer_legal_entity_id',entity,
        'customer_evidence','QA cross-scope record must be rejected'));
      raise exception 'A customer from another entity was linked.';
    exception when object_not_in_prerequisite_state then
      assert SQLERRM like '%verified Legal Entity scope%';
    end;
    begin
      perform public.factory_agents_admin_command(programme,'approve_activate',application,1,jsonb_build_object(
        'customer_resolution','create','customer_legal_entity_id',entity,'customer_evidence','QA duplicate email must be rejected'));
      raise exception 'A duplicate customer was created.';
    exception when object_not_in_prerequisite_state then
      assert SQLERRM like '%already uses this verified email%';
    end;
    raise sqlstate 'P9000';
  exception when sqlstate 'P9000' then null;
  end;
  assert not exists(select from factory_agent_programme.agents a where a.application_id=application);
  agent:=(public.factory_agents_admin_command(programme,'approve_activate',application,1,jsonb_build_object(
    'customer_id',customer,'customer_resolution','link','customer_legal_entity_id',entity,
    'customer_evidence','QA verified customer registration and Legal Entity'))->>'id')::uuid;
  assert (select created_by is null from public.factory_customers where id=customer);
  assert exists(select from factory_agent_programme.customer_identity_evidence where customer_id=customer and legal_entity_id=entity);
  response:=public.factory_agents_admin_member_details(programme,agent);
  assert response#>>'{customer,verified_legal_entity}'='QA ONLY Agentship '||suffix;
  assert response#>>'{agreement_history,0,terms}'='Illustrative Staging acceptance only';
  begin
    perform public.factory_agents_admin_member_details(gen_random_uuid(),agent);
    raise exception 'Another programme exposed the Agent details.';
  exception when no_data_found then null;
  end;
  perform public.factory_agent_portal_v1(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','accept_agreement',
    jsonb_build_object('agreement_id',agreement,'accepted',true));
  assert (select status='active' from factory_agent_programme.agents where id=agent);
  perform public.factory_agents_admin_command(programme,'consignment_approve',agent,2);
  application:=(public.factory_agent_portal_v1(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','register',customer_profile||jsonb_build_object(
    'contact_name','QA new agent '||suffix,'agreement_id',agreement,'accepted',true))->>'application_id')::uuid;
  assert factory_agent_programme.customer_resolution_options(programme,
    (select profile from factory_agent_programme.applications where id=application),true,clock_timestamp())->>'state'='create';
  begin
    perform public.factory_agents_admin_command(programme,'approve_activate',application,1,jsonb_build_object(
      'customer_legal_entity_id',entity,'expected_customer_match',customer));
    raise exception 'Confirmed reuse silently created a customer.';
  exception when object_not_in_prerequisite_state then
    assert SQLERRM like '%customer match changed%';
  end;
  response:=public.factory_agents_admin_command(programme,'approve_activate',application,1,jsonb_build_object('customer_legal_entity_id',entity));
  other_agent:=(response->>'id')::uuid;
  auto_customer:=(response->>'customer_id')::uuid;
  assert public.factory_agents_admin_command(programme,'approve_activate',application,1,jsonb_build_object('customer_legal_entity_id',entity))=response;
  assert exists(select from public.factory_customers c join factory_agent_programme.customer_identity_evidence e on e.customer_id=c.id
    where c.id=auto_customer and c.created_by=admin_id and e.legal_entity_id=entity and c.email='trade-b@example.test');
  perform public.factory_agent_portal_v1(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','accept_agreement',
    jsonb_build_object('agreement_id',agreement,'accepted',true));
  assert (select status='active' from factory_agent_programme.agents where id=other_agent);

  response:=public.factory_agentship_payment_settings(programme,jsonb_build_object('bank_name','QA Bank',
    'account_holder','QA Programme','account_number','QA001','instructions','Quote order number'));
  assert response->>'bank_name'='QA Bank';
  response:=public.factory_agentship_trade_admin(programme,'staff_options',jsonb_build_object('agent_id',agent,'mode','consignment'));
  assert response->>'state'='ready' and (response->>'minimum_wholesale_packs')::int=10 and (response->>'policy_version')::int=1;
  assert (response->>'headroom')::int=20 and exists (
    select from jsonb_array_elements(response->'products') item
    where item->>'sku_id'=sku::text and (item->>'unit_price')::numeric=15);

  -- Use a subtransaction so checkout tests do not affect the later dispatch and settlement scenarios.
  declare
    channel text;
    checkout_action text;
    cart jsonb := jsonb_build_object('items',jsonb_build_array(jsonb_build_object('sku_id',checkout_sku,'quantity',10)));
    quote jsonb;
    refreshed jsonb;
    intent jsonb;
    created jsonb;
    rejection_hint text;
    subject text := 'trade-fixture-a-'||suffix;
    checkout_email text := 'trade-a@example.test';
    recovery_revision integer;
    resolution jsonb;
    other_intent jsonb;
    other_quote jsonb;
  begin
    foreach channel in array array['wholesale','consignment'] loop
      checkout_action := case channel when 'wholesale' then 'order_submit' else 'consignment_request' end;
      update factory_agent_programme.agents set customer_id=null where id=agent returning revision into recovery_revision;
      begin
        perform public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade','checkout_quote',cart||jsonb_build_object('mode',channel));
        raise exception 'Missing customer link accepted at quote.';
      exception when sqlstate 'PT409' then
        get stacked diagnostics rejection_hint = pg_exception_hint;
        assert rejection_hint='checkout_customer_required';
      end;
      begin
        perform public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade',checkout_action,cart||jsonb_build_object('request_id',gen_random_uuid()));
        raise exception 'Missing customer link accepted at submit.';
      exception when sqlstate 'PT409' then
        get stacked diagnostics rejection_hint = pg_exception_hint;
        assert rejection_hint='checkout_customer_required';
      end;
      assert not exists(select from factory_agent_programme.trade_orders t where t.programme_id=programme and t.agent_id=agent and mode=channel);
      assert factory_agent_programme.customer_resolution_options(programme,
        (select profile from factory_agent_programme.agents where id=agent),true,clock_timestamp())->>'state'='reuse';
      begin
        perform public.factory_agents_admin_command(programme,'resolve_customer',agent,recovery_revision,jsonb_build_object(
          'customer_legal_entity_id',entity,'expected_customer_match',null));
        raise exception 'Confirmed creation silently reused a customer.';
      exception when object_not_in_prerequisite_state then
        assert SQLERRM like '%customer match changed%';
      end;
      begin
        perform public.factory_agents_admin_command(programme,'resolve_customer',agent,recovery_revision-1);
        raise exception 'A stale agent update resolved a customer.';
      exception when object_not_in_prerequisite_state then null;
      end;
      resolution:=public.factory_agents_admin_command(programme,'resolve_customer',agent,recovery_revision,jsonb_build_object(
        'customer_legal_entity_id',entity,'expected_customer_match',customer));
      assert resolution->>'status'='active' and (resolution->>'customer_id')::uuid=customer;
      assert public.factory_agents_admin_command(programme,'resolve_customer',agent,recovery_revision,jsonb_build_object('customer_legal_entity_id',entity))=resolution;
      quote := public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade','checkout_quote',cart||jsonb_build_object('mode',channel));
      assert (quote->>'quantity')::int=10 and (quote->>'policy_revision')::int=2;
      assert quote#>>'{items,0,unit_price}' is not null and not (quote->'items'->0 ? 'price_snapshot');
      if channel='wholesale' then
        assert (quote#>>'{items,0,unit_price}')::numeric=11.12 and (quote->>'amount')::numeric=111.20;
      end if;
      intent := cart || jsonb_build_object('request_id',gen_random_uuid(),'quote_token',quote->>'token');
      update factory_agent_programme.trade_terms set instructions=instructions||' QA refreshed terms' where programme_id=programme;
      begin
        perform public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade',checkout_action,intent);
        raise exception 'An out-of-date quote was accepted.';
      exception when sqlstate 'PT409' then
        get stacked diagnostics rejection_hint = pg_exception_hint;
        assert rejection_hint='checkout_quote_changed';
      end;
      assert not exists(select from factory_agent_programme.trade_orders t where t.programme_id=programme and t.agent_id=agent and mode=channel);
      refreshed := public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade','checkout_quote',cart||jsonb_build_object('mode',channel));
      assert refreshed->>'token'<>quote->>'token';
      intent := cart || jsonb_build_object('request_id',gen_random_uuid(),'quote_token',refreshed->>'token');
      created := public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade',checkout_action,intent);
      assert created->>'number' ~ (case channel when 'wholesale' then '^WS-' else '^CS-' end
        || to_char(day,'YYMMDD') || '-[0-9]{2,}$');
      assert (created->>'amount')::numeric=(refreshed->>'amount')::numeric;
      assert exists(select from factory_agent_programme.trade_order_items i where i.order_id=(created->>'id')::uuid
        and i.quantity=10 and i.unit_price=(refreshed#>>'{items,0,unit_price}')::numeric
        and (i.price_snapshot->>'policy_id')::uuid=policy);
      update factory_agent_programme.trade_terms set instructions=instructions||' QA after commit' where programme_id=programme;
      assert public.factory_agentship_portal(slug,issuer,subject,checkout_email,'trade',checkout_action,intent)=created;
      assert (select count(*) from factory_agent_programme.trade_orders t where t.programme_id=programme and t.agent_id=agent and mode=channel)=1;

      -- The auto-provisioned new Agent uses the same Portal quote and submit path.
      if channel='consignment' then
        assert (select consignment_approval from factory_agent_programme.agents where id=other_agent)='pending';
        perform public.factory_agents_admin_command(programme,'consignment_approve',other_agent,2);
      end if;
      other_quote:=public.factory_agentship_portal(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','trade','checkout_quote',
        cart||jsonb_build_object('mode',channel));
      other_intent:=cart||jsonb_build_object('request_id',gen_random_uuid(),'quote_token',other_quote->>'token');
      created:=public.factory_agentship_portal(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','trade',checkout_action,other_intent);
      assert exists(select from factory_agent_programme.trade_orders t where t.id=(created->>'id')::uuid
        and t.customer_id=auto_customer and t.mode=channel);
    end loop;
    raise sqlstate 'P9000';
  exception when sqlstate 'P9000' then null;
  end;

  perform public.factory_agentship_earnings_admin(programme,'referral_settings',jsonb_build_object('customer_id',customer));
  code:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','earnings','referral_link')->>'code';
  data:=jsonb_build_object('agent_id',other_agent,'source','phone','fulfilment','QA delivery','request_id',gen_random_uuid(),
    'mode','referral','referral_code',code,'attribution_evidence','QA only buyer referral message','customer',
    jsonb_build_object('name','QA buyer','email','buyer@example.test','address','QA address'),
    'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)));
  begin
    perform public.factory_agentship_trade_admin(programme,'staff_create_trade',data);
    raise exception 'Wrong referral agent accepted.';
  exception when raise_exception then assert SQLERRM like '%referral code%'; end;
  data:=data || jsonb_build_object('agent_id',agent);
  response:=public.factory_agentship_trade_admin(programme,'staff_create_trade',data);
  referral_id:=(response->>'id')::uuid;
  assert exists(select from factory_agent_programme.referral_checkouts checkout where checkout.order_id=referral_id and agent_id=agent);
  portal_row:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_detail',jsonb_build_object('id',referral_id));
  assert portal_row->>'mode'='referral' and not (portal_row ? 'customer_snapshot') and not (portal_row ? 'assistance');
  assert public.factory_agentship_trade_admin(programme,'staff_create_trade',data)=response;

  data:=jsonb_build_object('request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',10)));
  data:=data || jsonb_build_object('agent_id',agent,'source','whatsapp','fulfilment','QA delivery','mode','wholesale');
  response:=public.factory_agentship_trade_admin(programme,'staff_create_trade',data);
  assert response->>'staff_name' is not null and (response->>'agent_id')::uuid=agent;
  assert response->>'payment_instructions'=E'QA Bank\nQA Programme\nQA001\nQuote order number';
  order_id:=(response->>'id')::uuid;
  assert (response->>'amount')::numeric=140.00;
  assert public.factory_agentship_trade_admin(programme,'staff_create_trade',data)=response;
  assert jsonb_array_length(factory_agent_programme.trade_command(programme,agent,'order_list','{"mode":"wholesale"}')->'items')=1;
  assert jsonb_array_length(factory_agent_programme.trade_command(programme,other_agent,'order_list','{}')->'items')=0;
  begin
    perform factory_agent_programme.trade_command(programme,other_agent,'order_detail',jsonb_build_object('id',order_id));
    raise exception 'another Agent saw the details';
  exception when no_data_found then null;
  end;
  response:=public.factory_agentship_trade_admin(programme,'order_approve',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id));
  assert response->>'status'='approved';
  ship:=public.factory_create_finished_good_dispatch(customer,response->>'number',day,'QA ONLY Agentship',admin_id,
    jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',10,'allocations',
      jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',10)))));
  select a.id into strict lot from public.factory_finished_good_dispatch_batch_allocations a
    join public.factory_finished_good_dispatch_items d on d.id=a.dispatch_item_id where d.dispatch_id=ship;
  begin
    perform public.factory_complete_finished_good_dispatch(ship);
    raise exception 'unpaid shipment allowed';
  exception when object_not_in_prerequisite_state then null;
  end;
  data:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'reference','simulated','evidence','simulated',
    'paid_on',day,'method','bank_transfer','amount',70);
  begin
    perform public.factory_agentship_trade_admin(programme,'staff_order_payment',data);
    raise exception 'Partial payment accepted.';
  exception when raise_exception then assert SQLERRM like '%full outstanding balance%'; end;
  data:=data || jsonb_build_object('amount',140);
  response:=public.factory_agentship_trade_admin(programme,'staff_order_payment',data);
  assert (response->>'outstanding')::numeric=140 and (response#>>'{payment,amount}')::numeric=140;
  perform public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('id',order_id,'payment_id',response#>>'{payment,id}',
    'request_id',gen_random_uuid(),'approve',false));
  response:=public.factory_agentship_trade_admin(programme,'staff_order_payment',data || jsonb_build_object('request_id',gen_random_uuid()));
  assert response->>'payment_status'='submitted';
  response:=public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'approve',true));
  assert response->>'payment_status'='verified' and (response->>'outstanding')::numeric=0;
  portal_row:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_detail',jsonb_build_object('id',order_id));
  assert portal_row->>'payment_status'='verified' and portal_row->'items'=response->'items';
  perform public.factory_complete_finished_good_dispatch(ship);
  assert (select status from factory_agent_programme.trade_orders where id=order_id)='dispatched';
  response:=public.factory_agentship_trade_admin(programme,'order_deliver',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id));
  assert response->>'status'='delivered';
  assert (select net_product_amount from factory_agent_programme.trade_earnings where programme_id=programme and mode='wholesale')=140;
  response:=factory_agent_programme.trade_command(programme,agent,'order_return_request',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,
    'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',2)),'reason','QA return'));
  event_id:=(response->>'event_id')::uuid;
  data:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'event_id',event_id,'approve',true);
  assert public.factory_agentship_trade_admin(programme,'order_return_review',data)->>'event_id'=event_id::text;
  assert (select net_product_amount from factory_agent_programme.trade_earnings where programme_id=programme and mode='wholesale')=112;
  assert (public.factory_agentship_trade_admin(programme,'trade_overview','{}')->>'net_sales')::numeric=112;

  data:=jsonb_build_object('request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',20)));
  data:=data || jsonb_build_object('agent_id',agent,'source','phone','fulfilment','QA delivery','mode','consignment');
  response:=public.factory_agentship_trade_admin(programme,'staff_create_trade',data);
  order_id:=(response->>'id')::uuid;
  assert (response->>'amount')::numeric=300;
  assert (factory_agent_programme.trade_command(programme,agent,'consignment_list','{}')->>'exposure_packs')::numeric=20;
  begin
    perform public.factory_agentship_trade_admin(programme,'staff_create_trade',
      jsonb_set(data,'{request_id}',to_jsonb(gen_random_uuid())));
    raise exception 'additional exposure allowed';
  exception when object_not_in_prerequisite_state then null;
  end;
  response:=public.factory_agentship_trade_admin(programme,'consignment_approve',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id));
  assert response->>'status'='approved';
  if current_setting('feedx.qa_scope',true)='consignment_batch_provenance' then
    declare
      detail jsonb;
      items jsonb;
      availability jsonb;
      undated uuid;
      dated uuid;
    begin
      insert into factory_agent_programme.trade_fulfilments(order_id,snapshot,delivery_fee)
      values(order_id,'{"method":"delivery","delivery_rule":"free","address":{"recipient":"QA only","phone":"0123456789","line1":"QA address","postcode":"50000","city":"Kuala Lumpur","state":"Kuala Lumpur"}}',0);
      detail:=public.factory_agentship_fulfilment('prepare',order_id);
      ship:=(detail#>>'{dispatch,id}')::uuid;
      assert ship is not null and detail->>'progress'='preparing';
      assert public.factory_agentship_fulfilment('prepare',order_id)#>>'{dispatch,id}'=ship::text;
      -- Add undated physical stock in a subtransaction to prove that it is
      -- excluded by the read model AND rejected when posted directly to Save.
      begin
        insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,
          opening_qty,current_balance,batch_no) values(sku,location,'adjustment',20,20,'QA UNDATED '||suffix)
          returning id into undated;
        perform public.factory_adjust_finished_good_balance(sku,20);
        availability:=public.factory_get_finished_good_batch_availability(sku,ship,day);
        assert (availability->>'aggregate_balance')::numeric=110;
        assert (availability->>'missing_expiry_quantity')::numeric=20;
        assert not exists(select from jsonb_array_elements(availability->'batches') v where v->>'batch_id'=undated::text);
        items:=jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',20,'allocations',
          jsonb_build_array(jsonb_build_object('batch_balance_id',undated,'quantity',20))));
        begin
          perform public.factory_agentship_fulfilment('save',order_id,jsonb_build_object('updated_at',detail#>>'{dispatch,updated_at}','items',items));
          raise exception 'An undated Consignment allocation was accepted.';
        exception when object_not_in_prerequisite_state then
          assert sqlerrm like '%no expiry date%';
        end;
        raise sqlstate 'P9000';
      exception when sqlstate 'P9000' then null;
      end;
      availability:=public.factory_get_finished_good_batch_availability(sku,ship,day);
      select (candidate->>'batch_id')::uuid into strict dated from jsonb_array_elements(availability->'batches') candidate
        where (candidate->>'available_qty')::numeric>=20 order by (candidate->>'expiry_date')::date limit 1;
      assert dated=batch;
      items:=jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',20,'allocations',
        jsonb_build_array(jsonb_build_object('batch_balance_id',dated,'quantity',20))));
      detail:=public.factory_agentship_fulfilment('pack',order_id,jsonb_build_object('updated_at',detail#>>'{dispatch,updated_at}','items',items));
      assert detail->>'progress'='packed';
      detail:=public.factory_agentship_fulfilment('complete',order_id,jsonb_build_object(
        'updated_at',detail#>>'{dispatch,updated_at}','carrier','QA Courier','tracking_reference','QA-CONSIGNMENT'));
      assert detail->>'progress'='dispatched';
      assert exists(select from public.factory_product_stock_movements where reference_id=ship and quantity=-20);
      raise notice 'Isolated Consignment: exact dated allocation, undated rejection, pack and stock-out passed';
    end;
  else
    ship:=public.factory_create_finished_good_dispatch(customer,response->>'number',day,'QA ONLY Agentship',admin_id,
      jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',20,'allocations',
        jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',20)))));
    perform public.factory_complete_finished_good_dispatch(ship);
  end if;
  select a.id into strict lot from public.factory_finished_good_dispatch_batch_allocations a
    join public.factory_finished_good_dispatch_items d on d.id=a.dispatch_item_id where d.dispatch_id=ship;
  response:=public.factory_agentship_trade_admin(programme,'consignment_detail',jsonb_build_object('id',order_id));
  assert response->>'status'='dispatched' and (response#>>'{consignment_balances,custody_packs}')::int=0;
  begin
    perform public.factory_agentship_trade_admin(programme,'consignment_receive',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id));
    raise exception 'A staff receipt without evidence was accepted.';
  exception when invalid_parameter_value then null;
  end;
  response:=public.factory_agentship_trade_admin(programme,'consignment_receive',jsonb_build_object('request_id',gen_random_uuid(),
    'id',order_id,'reason','QA signed proof of delivery'));
  assert response->>'status'='received';
  response:=public.factory_agentship_trade_admin(programme,'consignment_detail',jsonb_build_object('id',order_id));
  assert response#>>'{receipt_confirmation,reference}'='QA signed proof of delivery' and response#>>'{receipt_confirmation,employee_name}' is not null;
  assert (response#>>'{consignment_balances,custody_packs}')::int=20;

  declare
    later_batch uuid;
    later_lot uuid;
    sale jsonb;
    selected jsonb;
  begin
    -- Split the isolated receipt projection to exercise FEFO and real selection with two custody batches.
    insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,
      opening_qty,current_balance,batch_no,manufacturing_date,expiry_date)
    values(sku,location,'adjustment',6,6,'QA LATER '||suffix,day,day+75) returning id into later_batch;
    update public.factory_finished_good_dispatch_batch_allocations set quantity=14 where id=lot;
    insert into public.factory_finished_good_dispatch_batch_allocations(dispatch_item_id,batch_balance_id,quantity,batch_no,
      manufacturing_date,expiry_date,storage_location_id)
    select dispatch_item_id,later_batch,6,'QA LATER '||suffix,day,day+75,location
    from public.factory_finished_good_dispatch_batch_allocations where id=lot returning id into later_lot;
    sale:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'sold_on',day,
      'products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',15)));
    selected:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
      'trade','consignment_sale_declare',sale);
    assert selected#>>'{events,0,status}'='approved' and left(selected#>>'{events,0,report_reference}',3)='SR-';
    assert (select i.quantity from factory_agent_programme.trade_event_items i
      where i.event_id=(selected->>'event_id')::uuid and i.lot_id=lot)=14;
    assert (select i.quantity from factory_agent_programme.trade_event_items i
      where i.event_id=(selected->>'event_id')::uuid and i.lot_id=later_lot)=1;
    assert selected#>>'{sales_progress,sold}'='15' and selected#>>'{sales_progress,remaining}'='5';
    sale:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'sold_on',day,
      'products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',2)));
    begin
      perform public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
        'trade','consignment_sale_declare',sale||jsonb_build_object('expected_items',
          jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',2))));
      raise exception 'A stale suggested allocation was accepted.';
    exception when sqlstate 'PT409' then null; end;
    raise sqlstate 'P9002';
  exception when sqlstate 'P9002' then null;
  end;
  declare
    later_batch uuid;
    later_lot uuid;
    sale jsonb;
    selected jsonb;
  begin
    insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,
      opening_qty,current_balance,batch_no,manufacturing_date,expiry_date)
    values(sku,location,'adjustment',6,6,'QA OVERRIDE '||suffix,day,day+75) returning id into later_batch;
    update public.factory_finished_good_dispatch_batch_allocations set quantity=14 where id=lot;
    insert into public.factory_finished_good_dispatch_batch_allocations(dispatch_item_id,batch_balance_id,quantity,batch_no,
      manufacturing_date,expiry_date,storage_location_id)
    select dispatch_item_id,later_batch,6,'QA OVERRIDE '||suffix,day,day+75,location
    from public.factory_finished_good_dispatch_batch_allocations where id=lot returning id into later_lot;
    sale:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'sold_on',day,
      'products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',2)),
      'items',jsonb_build_array(jsonb_build_object('lot_id',later_lot,'quantity',2)));
    selected:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
      'trade','consignment_sale_declare',sale);
    assert (select i.quantity from factory_agent_programme.trade_event_items i
      where i.event_id=(selected->>'event_id')::uuid and i.lot_id=later_lot)=2;
    raise sqlstate 'P9002';
  exception when sqlstate 'P9002' then null;
  end;

  declare
    recorder_role uuid:=gen_random_uuid();
    recorder_auth uuid:=gen_random_uuid();
    recorder_employee uuid:=gen_random_uuid();
    recorded_sale uuid;
    confirmed_sale uuid;
    staff_input jsonb:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'agent_id',agent,
      'sold_on',day,'sale_reference','QA staff receipt for review','confirm',false,
      'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',3)));
    manager_input jsonb;
    saved jsonb;
    snapshot jsonb;
    manager_claims text:=current_setting('request.jwt.claims');
  begin
    insert into auth.users(id,email,aud,role) values(recorder_auth,'qa-sale-'||suffix||'@example.invalid','authenticated','authenticated');
    insert into public.roles(id,name,is_active,outlet_access_type) values(recorder_role,'qa_sale_'||suffix,true,'none');
    insert into public.employees(id,auth_user_id,full_name,email,role_id,enable_system_login,access_state,is_active,workplace)
    values(recorder_employee,recorder_auth,'QA Sale Recorder','qa-sale-'||suffix||'@example.invalid',recorder_role,true,'active',true,'Management');
    insert into public.role_permissions(role_id,permission_id)
    select recorder_role,p.id from public.permissions p where p.code='factory_agents.view';
    perform set_config('request.jwt.claims',jsonb_build_object('sub',recorder_auth,'role','authenticated')::text,true);
    execute 'set local role authenticated';
    begin
      perform public.factory_agentship_trade_admin(programme,'consignment_sale_record',staff_input);
      raise exception 'View-only staff recorded a sale.';
    exception when insufficient_privilege then null; end;
    execute 'reset role';
    insert into public.role_permissions(role_id,permission_id)
    select recorder_role,p.id from public.permissions p where p.code='factory_agents.record';
    execute 'set local role authenticated';
    begin
      perform public.factory_agentship_trade_admin(programme,'consignment_sale_record',staff_input||jsonb_build_object('agent_id',other_agent));
      raise exception 'A sale was recorded for the wrong beneficiary.';
    exception when sqlstate 'PT409' then null; end;
    snapshot:=public.factory_agentship_trade_admin(programme,'consignment_list',jsonb_build_object('agent_id',agent,'queue','record_sales'));
    assert snapshot#>>'{items,0,id}'=order_id::text;
    saved:=public.factory_agentship_trade_admin(programme,'consignment_sale_record',staff_input);
    recorded_sale:=(saved->>'event_id')::uuid;
    assert recorded_sale is not null and public.factory_agentship_trade_admin(programme,'consignment_sale_record',staff_input)=saved;
    assert (saved#>>'{lots,0,available_quantity}')::int=17
      and (saved#>>'{consignment_balances,sales_to_review}')::int=0
      and (saved#>>'{consignment_balances,unissued_amount}')::numeric=45;
    begin
      perform public.factory_agentship_trade_admin(programme,'consignment_sale_record',
        staff_input||jsonb_build_object('request_id',gen_random_uuid(),'sale_reference',' qa STAFF receipt for review '));
      raise exception 'Duplicate staff receipt was recorded.';
    exception when sqlstate 'PT409' then null; end;
    execute 'reset role';
    perform set_config('request.jwt.claims',manager_claims,true);
    manager_input:=staff_input||jsonb_build_object('request_id',gen_random_uuid(),'confirm',true,
      'sale_reference','QA staff confirmed receipt');
    execute 'set local role authenticated';
    saved:=public.factory_agentship_trade_admin(programme,'consignment_sale_record',manager_input);
    confirmed_sale:=(saved->>'event_id')::uuid;
    assert confirmed_sale is not null and public.factory_agentship_trade_admin(programme,'consignment_sale_record',manager_input)=saved;
    assert (saved#>>'{lots,0,available_quantity}')::int=14
      and (saved#>>'{consignment_balances,custody_packs}')::int=14
      and (saved#>>'{consignment_balances,unissued_amount}')::numeric=90;
    begin
      perform public.factory_agentship_trade_admin(programme,'consignment_sale_record',
        manager_input||jsonb_build_object('request_id',gen_random_uuid(),'sale_reference','QA staff receipt for review'));
      raise exception 'A duplicate was confirmed while the first copy was in review.';
    exception when sqlstate 'PT409' then null; end;
    snapshot:=public.factory_agentship_trade_admin(programme,'consignment_detail',jsonb_build_object('id',order_id));
    assert exists(select from jsonb_array_elements(snapshot->'events') e where e->>'id'=recorded_sale::text
      and e#>>'{staff_recording,employee_name}'='QA Sale Recorder');
    assert exists(select from jsonb_array_elements(snapshot->'events') e where e->>'id'=confirmed_sale::text
      and e#>>'{staff_recording,source}'='staff_assisted' and e->>'confirmed_by' is not null);
    execute 'reset role';
    assert exists(select from factory_agent_programme.trade_events e where e.id=confirmed_sale and e.reviewed_by=admin_id
      and e.status='approved' and e.due_date=day+7);
    assert exists(select from public.audit_logs a where a.metadata->>'event_id'=confirmed_sale::text
      and a.metadata->>'agent_id'=agent::text and a.metadata->>'actor_employee_id'=admin_id::text
      and a.metadata->>'sale_reference' like 'SR-%' and a.metadata->>'confirmed'='true');
    execute 'set local role service_role';
    snapshot:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
      'trade','consignment_detail',jsonb_build_object('id',order_id));
    assert (snapshot#>>'{consignment_balances,unissued_amount}')::numeric=90
      and (snapshot#>>'{lots,0,available_quantity}')::int=14;
    assert exists(select from jsonb_array_elements(snapshot->'events') e where e->>'id'=confirmed_sale::text
      and e->>'status'='approved' and e->>'external_reference'='QA staff confirmed receipt' and e->>'report_reference' like 'SR-%'
      and not (e ? 'staff_recording') and not (e ? 'confirmed_by'));
    execute 'reset role';
    execute 'set local role authenticated';
    snapshot:=public.factory_agentship_trade_admin(programme,'consignment_detail',jsonb_build_object('id',order_id));
    assert (snapshot#>>'{consignment_balances,unissued_amount}')::numeric=90
      and exists(select from jsonb_array_elements(snapshot->'events') e where e->>'id'=recorded_sale::text
        and e#>>'{staff_recording,employee_name}'='QA Sale Recorder' and e->>'confirmed_by' is not null);
    execute 'reset role';
    raise sqlstate 'P9000';
  exception when sqlstate 'P9000' then null;
  end;

  data:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'sold_on',day,'sale_reference','QA POS A',
    'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',3)));
  begin
    perform factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',
      jsonb_set(data,'{items,0,quantity}','21'));
    raise exception 'An oversized sale declaration was accepted.';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',
      jsonb_set(data,'{items,0,lot_id}',to_jsonb(gen_random_uuid())));
    raise exception 'A non-custody batch was accepted.';
  exception when object_not_in_prerequisite_state then null;
  end;
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',
    (data-'items')||jsonb_build_object('products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',3))));
  event_id:=(response->>'event_id')::uuid;
  assert response#>>'{events,0,status}'='approved' and response#>>'{events,0,report_reference}' like 'SR-%';
  assert factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',
    (data-'items')||jsonb_build_object('products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',3))))->>'event_id'=event_id::text;
  begin
    perform factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,
      'sold_on',day,'external_reference','qa POS a','products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1))));
    raise exception 'A duplicate receipt was recorded.';
  exception when sqlstate 'PT409' then null; end;
  duplicate_sale:=factory_agent_programme.trade_declare(
    (select o from factory_agent_programme.trade_orders o where id=order_id),'sale',
    jsonb_set(data,'{sale_reference}',to_jsonb('QA historical exception'::text)));
  assert (factory_agent_programme.trade_command(programme,agent,'consignment_list','{}')#>>'{consignment_balances,sales_to_review}')::int=1;
  perform public.factory_agentship_trade_admin(programme,'consignment_sale_review',jsonb_build_object('request_id',gen_random_uuid(),
    'id',order_id,'event_id',duplicate_sale,'approve',false,'reason','QA historical exception'));
  assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=20;
  data:=jsonb_build_object('event_ids',jsonb_build_array(event_id));
  assert public.factory_agentship_trade_admin(programme,'consignment_confirm_sales',data)#>>'{results,0,status}'='approved';
  assert public.factory_agentship_trade_admin(programme,'consignment_confirm_sales',data)#>>'{results,0,status}'='approved';
  assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=20;
  assert (select due_date from factory_agent_programme.trade_events where id=event_id)=day+7;
  assert public.factory_agentship_settlement_admin(programme,'generate','{"family":"consignment"}')->'results'='[]'::jsonb;
  update factory_agent_programme.trade_events set due_date=day-1 where id=event_id;
  begin
    perform factory_agent_programme.trade_command(programme,agent,'consignment_request',
      jsonb_build_object('request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1))));
    raise exception 'Overdue replenishment was allowed.';
  exception when object_not_in_prerequisite_state then
    assert SQLERRM like '%Overdue consignment%';
  end;
  assert not exists (select from factory_agent_programme.trade_earnings where programme_id=programme and mode='consignment');
  assert jsonb_array_length(public.factory_agentship_trade_admin(programme,'consignment_settlement_candidates','{}')->'items')=1;
  assert (factory_agent_programme.trade_command(programme,agent,'consignment_list','{}')->>'awaiting_statement')::numeric=45;
  assert (factory_agent_programme.trade_command(programme,agent,'consignment_list','{}')#>>'{consignment_balances,unissued_amount}')::numeric=45;
  response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"tab":"to_pay"}');
  assert response->'items'='[]'::jsonb and (response#>>'{summary,total_outstanding}')::numeric=0;
  assert (response#>>'{summary,total_paid}')::numeric=140;

  response:=public.factory_agentship_settlement_admin(programme,'generate','{"family":"consignment"}');
  draft_id:=(response#>>'{results,0,id}')::uuid;
  assert draft_id is not null and jsonb_array_length(response->'results')=1;
  assert public.factory_agentship_settlement_admin(programme,'generate','{"family":"consignment"}')->'results'='[]'::jsonb;
  assert public.factory_agentship_settlement_admin(programme,'select_sales',jsonb_build_object(
    'family','consignment','agent_id',agent,'event_ids',jsonb_build_array(event_id)))->>'id'=draft_id::text;
  response:=public.factory_agentship_settlement_admin(programme,'detail',jsonb_build_object('family','consignment','id',draft_id));
  assert (response->>'amount')::numeric=45 and (response#>>'{items,0,quantity}')::int=3 and response#>>'{items,0,policy_version}'='1';
  begin
    perform public.factory_agentship_settlement_admin(programme,'issue',jsonb_build_object('family','consignment','id',draft_id));
    raise exception 'A statement was issued without the amount reviewed.';
  exception when sqlstate 'PT409' then null;
  end;
  assert factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"tab":"to_pay","type":"consignment"}')->'items'='[]'::jsonb;
  response:=public.factory_agentship_settlement_admin(programme,'issue',jsonb_build_object('family','consignment','id',draft_id,'expected_amount',45));
  statement_id:=(response->>'id')::uuid;
  assert public.factory_agentship_settlement_admin(programme,'issue',jsonb_build_object('family','consignment','id',draft_id))->>'id'=statement_id::text;
  response:=public.factory_agentship_settlement_admin(programme,'list','{"family":"consignment","search":"NO MATCH"}');
  assert response->'items'='[]'::jsonb and (response#>>'{summary,outstanding}')::numeric=45 and (response#>>'{summary,overdue}')::numeric=45;
  response:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
    'trade','payments_workspace','{"tab":"to_pay","type":"consignment","limit":1}');
  assert (response#>>'{summary,total_outstanding}')::numeric=45 and (response#>>'{summary,actionable_amount}')::numeric=45;
  assert response#>>'{summary,next_due}'=(day-1)::text;
  assert response#>>'{items,0,action}'='pay' and response#>>'{items,0,transaction_id}'=statement_id::text;
  declare
    temp_order uuid;
  begin
    response:=public.factory_agentship_trade_admin(programme,'staff_create_trade',jsonb_build_object(
      'request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',10)),
      'agent_id',agent,'source','phone','fulfilment','QA delivery','mode','wholesale'));
    temp_order:=(response->>'id')::uuid;
    perform public.factory_agentship_trade_admin(programme,'order_approve',
      jsonb_build_object('request_id',gen_random_uuid(),'id',temp_order));
    response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"type":"wholesale","limit":1}');
    assert response#>>'{items,0,transaction_id}'=temp_order::text;
    assert (response#>>'{summary,total_outstanding}')::numeric=185 and (response#>>'{summary,actionable_amount}')::numeric=185;
    assert response#>>'{summary,next_due}'=(day-1)::text;
    perform factory_agent_programme.trade_command(programme,agent,'order_cancel',
      jsonb_build_object('request_id',gen_random_uuid(),'id',temp_order));
    response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"type":"wholesale"}');
    assert response->'items'='[]'::jsonb and (response#>>'{summary,total_outstanding}')::numeric=45;
    raise sqlstate 'P9000';
  exception when sqlstate 'P9000' then null;
  end;


  response:=public.factory_agentship_trade_admin(programme,'staff_statement_payment',jsonb_build_object('request_id',gen_random_uuid(),'amount',45,'method','cash','paid_on',day,
    'id',statement_id,'reference','simulated','evidence','simulated'));
  assert response->>'payment_status'='submitted';
  response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"tab":"under_review","type":"consignment"}');
  assert (response#>>'{summary,under_review}')::numeric=45 and (response#>>'{summary,actionable_amount}')::numeric=0;
  assert response#>>'{items,0,action}'='view' and response#>>'{items,0,status}'='under_review';
  perform public.factory_agentship_trade_admin(programme,'consignment_settlement_verify_payment',jsonb_build_object(
    'request_id',gen_random_uuid(),'id',statement_id,'approve',false,'reason','QA resubmit statement slip'));
  response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"tab":"to_pay","type":"consignment"}');
  assert response#>>'{items,0,action}'='resubmit';
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_settlement_payment',
    jsonb_build_object('id',statement_id,'request_id',gen_random_uuid(),'reference','QA-STATEMENT-RESUBMIT',
      'slip',jsonb_build_object('mime','application/pdf','content',encode(convert_to('%PDF-1.4 QA STATEMENT','UTF8'),'base64'))));
  assert response->>'payment_status'='submitted';
  data:=jsonb_build_object('request_id',gen_random_uuid(),'id',statement_id,'approve',true);
  response:=public.factory_agentship_trade_admin(programme,'consignment_settlement_verify_payment',data);
  assert response->>'status'='settled' and (response->>'outstanding')::numeric=0;
  assert public.factory_agentship_trade_admin(programme,'consignment_settlement_verify_payment',data)=response;
  assert (select count(*) from factory_agent_programme.trade_payments where settlement_id=statement_id and status='verified')=1;
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_list','{}');
  assert (response#>>'{consignment_balances,issued_outstanding}')::numeric=0
    and (response#>>'{consignment_balances,issued_overdue}')::numeric=0;
  response:=public.factory_agentship_trade_admin(programme,'consignment_settlement_detail',jsonb_build_object('id',statement_id));
  assert factory_agent_programme.trade_command(programme,agent,'trade_payment_slip',jsonb_build_object('id',response#>>'{payment,id}'))->>'mime'='application/pdf';
  begin
    perform factory_agent_programme.trade_command(programme,other_agent,'trade_payment_slip',jsonb_build_object('id',response#>>'{payment,id}'));
    raise exception 'An unrelated Agent opened settlement evidence.';
  exception when no_data_found then null; end;
  response:=public.factory_agentship_settlement_admin(programme,'detail',jsonb_build_object('family','consignment','id',statement_id));
  assert (response->>'outstanding')::numeric=0 and response#>>'{payment_history,0,status}'='verified'
    and response#>>'{payment_history,1,status}'='rejected';
  assert (public.factory_agentship_settlement_admin(programme,'list','{"family":"consignment"}')#>>'{summary,paid}')::numeric=45;
  portal_row:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"tab":"history","limit":1}');
  assert jsonb_array_length(portal_row->'items')=1 and portal_row->>'next_cursor' is not null;
  assert (portal_row#>>'{summary,total_paid}')::numeric=185 and (portal_row#>>'{summary,total_outstanding}')::numeric=0;
  response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace',jsonb_build_object(
    'tab','history','limit',1,'after',portal_row->>'next_cursor'));
  assert jsonb_array_length(response->'items')=1 and response#>>'{items,0,id}'<>portal_row#>>'{items,0,id}';
  assert response->'summary'=portal_row->'summary';
  response:=factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"tab":"history","type":"consignment","search":"QA-STATEMENT"}');
  assert jsonb_array_length(response->'items')=1 and response#>>'{items,0,payment_reference}'='QA-STATEMENT-RESUBMIT';
  assert response->'summary'=portal_row->'summary';
  response:=factory_agent_programme.trade_command(programme,other_agent,'payments_workspace',jsonb_build_object(
    'tab','history','agent_id',agent));
  assert response->'items'='[]'::jsonb and (response#>>'{summary,total_paid}')::numeric=0;

  assert public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','consignment_settlement_detail',
    jsonb_build_object('id',statement_id))->>'status'='settled';
  assert response is not null;
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_list','{"status":"cancelled"}');
  assert response#>>'{sales_progress,sold}'='3' and response#>>'{capacity,sold_unsettled}'='0';
  assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=17;
  assert (select net_product_amount from factory_agent_programme.trade_earnings where programme_id=programme and mode='consignment')=45;
  declare
    make_return jsonb;
    receive_return jsonb;
    snapshot_credit jsonb;
    source_sale uuid;
    warehouse_receipt uuid;
    collected uuid;
    before_stock numeric;
  begin
    select current_balance into before_stock from public.factory_finished_goods where id=sku;
    perform public.factory_agentship_fulfilment_settings(programme,jsonb_build_object('revision',0,'delivery_rule','free',
      'pickup_enabled',true,'pickup_name','QA inspection','pickup_address','QA address','pickup_hours','By appointment','pickup_contact','QA'));
    make_return:=jsonb_build_object('id',order_id,'request_id',gen_random_uuid(),'kind','return','method','drop_off',
      'reason','QA unsold packs','evidence','QA return note','items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',10)));
    response:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
      'trade','consignment_disposition_request',(make_return-'reason'-'evidence'-'items')||
      jsonb_build_object('reason_code','unsold','products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',10))));
    assert response#>>'{consignment_returns,0,reference}' like 'CR-%';
    event_id:=(response->>'event_id')::uuid;
    assert event_id is not null and response#>>'{stock_activity,pending_return}'='10';
    assert response#>>'{stock_activity,in_hand}'='17' and response#>>'{stock_activity,sellable}'='7';
    declare
      courier_id uuid;
      courier jsonb:=(make_return-'reason'-'evidence'-'items')||jsonb_build_object(
        'request_id',gen_random_uuid(),'method','courier','reason_code','unsold',
        'products',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)));
      checked jsonb;
    begin
      begin
        perform public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
          'trade','consignment_disposition_request',courier||'{"reason_code":"damaged_packaging"}');
        raise exception 'An exceptional return accepted missing evidence.';
      exception when invalid_parameter_value then null; end;
      checked:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
        'trade','consignment_disposition_request',courier);
      courier_id:=(checked->>'event_id')::uuid;
      perform public.factory_agentship_trade_admin(programme,'consignment_return_approve',jsonb_build_object(
        'id',order_id,'event_id',courier_id,'request_id',gen_random_uuid(),'reason','Courier handover'));
      checked:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
        'trade','consignment_return_tracking',jsonb_build_object('id',order_id,'event_id',courier_id,'request_id',gen_random_uuid(),
          'tracking_reference','QA-COURIER-12'));
      assert exists(select from jsonb_array_elements(checked->'consignment_returns') entry
        where entry->>'id'=courier_id::text and entry->>'tracking_reference'='QA-COURIER-12');
      assert (select current_balance from public.factory_finished_goods where id=sku)=before_stock;
      raise sqlstate 'P9003';
    exception when sqlstate 'P9003' then null;
    end;
    response:=factory_agent_programme.trade_command(programme,agent,'consignment_list','{}');
    assert response#>>'{capacity,pending_return}'='10' and response#>>'{capacity,sellable}'='7' and response#>>'{capacity,used}'='17';
    assert response#>>'{consignment_balances,pending_return_packs}'='10'
      and response#>>'{consignment_balances,sellable_packs}'='7' and response#>>'{items,0,return_count}'='1';
    declare
      listed jsonb;
      ref text;
    begin
      listed:=public.factory_agentship_trade_admin(programme,'consignment_returns_queue',
        jsonb_build_object('status','requested','agent_id',agent,'search','Unsold Stock'));
      assert listed#>>'{summary,requested}'='1' and listed#>>'{items,0,id}'=event_id::text;
      assert listed#>>'{items,0,items,0,sku_id}'=sku::text;
      ref:=listed#>>'{items,0,reference}';
      assert public.factory_agentship_trade_admin(programme,'consignment_returns_queue',
        jsonb_build_object('search',ref,'status','completed'))#>>'{summary,requested}'='1';
      assert public.factory_agentship_trade_admin(programme,'consignment_returns_queue',
        jsonb_build_object('search',ref,'agent_id',other_agent))->'items'='[]'::jsonb;
      assert public.factory_agentship_trade_admin(programme,'consignment_returns_queue',
        jsonb_build_object('search','no such return'))->'items'='[]'::jsonb;
      listed:=public.factory_agentship_trade_admin(programme,'consignment_list','{"queue":"expiry"}');
      assert listed->'items'='[]'::jsonb;
      begin
        update public.factory_finished_good_dispatch_batch_allocations set expiry_date=day+10 where id=lot;
        listed:=public.factory_agentship_trade_admin(programme,'consignment_list','{"queue":"expiry"}');
        assert listed#>>'{items,0,id}'=order_id::text and listed->>'expiring_lots'='1';
        raise sqlstate 'P9005';
      exception when sqlstate 'P9005' then null; end;
    end;
    assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=17;
    begin
      perform factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',
        jsonb_build_object('id',order_id,'request_id',gen_random_uuid(),'sale_reference','QA-excess-sale','sold_on',day,
          'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',8))));
      raise exception 'Reserved packs were accepted for a second sale';
    exception when object_not_in_prerequisite_state then null; end;
    begin
      perform factory_agent_programme.trade_command(programme,other_agent,'consignment_return_cancel',
        jsonb_build_object('id',order_id,'event_id',event_id,'request_id',gen_random_uuid(),'reason','Wrong account'));
      raise exception 'Other agent changed a return.';
    exception when no_data_found then null; end;
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_approve',
      jsonb_build_object('id',order_id,'event_id',event_id,'request_id',gen_random_uuid(),'reason','QA arranged warehouse handover'));
    assert response#>>'{consignment_returns,0,status}'='awaiting_return';
    assert (select current_balance from public.factory_finished_goods where id=sku)=before_stock;
    assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=17;
    receive_return:=jsonb_build_object('id',order_id,'event_id',event_id,'request_id',gen_random_uuid(),
      'condition','sellable','storage_id',location,'evidence','QA signed receipt 1',
      'received_items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',4)));
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_receive',receive_return);
    assert response#>>'{consignment_returns,0,status}'='partial';
    assert response#>>'{stock_activity,pending_return}'='6' and response#>>'{stock_activity,in_hand}'='13';
    assert public.factory_agentship_trade_admin(programme,'consignment_return_receive',receive_return)=response;
    assert (select current_balance from public.factory_finished_good_batch_balances where id=batch)=before_stock+4;
    warehouse_receipt:=(response#>>'{consignment_returns,0,receipts,0,id}')::uuid;
    assert (select count(*) from public.factory_product_stock_movements where reference_id=warehouse_receipt)=1;
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_receive',receive_return||
      jsonb_build_object('request_id',gen_random_uuid(),'condition','damaged','evidence','QA damaged receipt 2',
        'received_items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',2))));
    assert response#>>'{stock_activity,in_hand}'='11' and response#>>'{stock_activity,pending_return}'='4';
    assert (select current_balance from public.factory_finished_goods where id=sku)=before_stock+4;
    response:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test',
      'trade','consignment_return_cancel',jsonb_build_object('id',order_id,'event_id',event_id,'request_id',gen_random_uuid(),'reason','QA remainder cancelled'));
    assert response#>>'{stock_activity,pending_return}'='0';
    response:=public.factory_agentship_trade_admin(programme,'consignment_disposition_request',make_return||
      jsonb_build_object('request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',1))));
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_reject',
      jsonb_build_object('id',order_id,'event_id',response->>'event_id','request_id',gen_random_uuid(),'reason','QA rejected during inspection planning'));
    assert response#>>'{stock_activity,pending_return}'='0';
    response:=public.factory_agentship_trade_admin(programme,'consignment_disposition_request',make_return||
      jsonb_build_object('request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',11))));
    collected:=(response->>'event_id')::uuid;
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_receive',receive_return||
      jsonb_build_object('event_id',collected,'request_id',gen_random_uuid(),'receive_and_complete',true,
        'evidence','QA walk-in full receipt','received_items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',11))));
    assert response#>>'{consignment_returns,0,status}'='completed' and response#>>'{stock_activity,in_hand}'='0';
    assert (select current_balance from public.factory_finished_goods where id=sku)=before_stock+15;
    assert (select sum(net_product_amount) from factory_agent_programme.trade_earnings where programme_id=programme and mode='consignment')=45;
    assert (select amount from factory_agent_programme.trade_settlements where id=statement_id)=45;

    select id into strict source_sale from factory_agent_programme.trade_events where settlement_id=statement_id;
    response:=public.factory_agentship_trade_admin(programme,'consignment_disposition_request',make_return||
      jsonb_build_object('request_id',gen_random_uuid(),'sale_id',source_sale,
        'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',1))));
    collected:=(response->>'event_id')::uuid;
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_receive',receive_return||
      jsonb_build_object('event_id',collected,'request_id',gen_random_uuid(),'receive_and_complete',true,
        'evidence','QA sold receipt','received_items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',1))));
    warehouse_receipt:=(response#>>'{consignment_returns,0,receipts,0,id}')::uuid;
    snapshot_credit:=factory_agent_programme.trade_settlement_json(statement_id,true);
    assert snapshot_credit->>'amount'='45.00' and (snapshot_credit#>>'{return_credits,0,amount}')::numeric=15;
    assert (select sum(net_product_amount) from factory_agent_programme.trade_earnings where programme_id=programme and mode='consignment')=30;
    assert (select current_balance from public.factory_finished_goods where id=sku)=before_stock+16;
    response:=public.factory_agentship_trade_admin(programme,'consignment_return_record_credit',
      jsonb_build_object('id',order_id,'receipt_id',warehouse_receipt,'request_id',gen_random_uuid(),'credit_reference','QA-CREDIT-1'));
    assert factory_agent_programme.trade_settlement_json(statement_id,true)#>>'{return_credits,0,reference}'='QA-CREDIT-1';
    assert public.factory_agentship_trade_admin(programme,'consignment_close',jsonb_build_object('request_id',gen_random_uuid(),
      'id',order_id))->>'status'='closed';
    -- Leave the following independent commerce fixtures on their original stock and earnings baseline.
    raise sqlstate 'P9001';
  exception when sqlstate 'P9001' then null;
  end;
  if current_setting('feedx.qa_scope',true) in ('consignment_reconciliation','consignment_batch_provenance','consignment_returns') then
    raise notice 'Isolated Consignment: agent request and cancellation, approval, partial receipt, damage, rejection, walk-in and sold credit passed';
    return;
  end if;
  declare
    pickup_snapshot jsonb;
    options jsonb;
    fee_order uuid;
    pick_order uuid;
    payment_id uuid;
    lines jsonb := jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',10));
    address jsonb := '{"recipient":"QA Fixture","phone":"+60 11 123 4567","line1":"1 Fixture Lane","line2":"Unit 4","city":"Kuala Lumpur","state":"Kuala Lumpur","postcode":"50000"}';
    delivery jsonb;
    quote jsonb;
    submission jsonb;
    slip jsonb := jsonb_build_object('mime','application/pdf','content',encode(convert_to('%PDF-1.4 QA FIXTURE','UTF8'),'base64'));
    prov jsonb := jsonb_build_object('revision',0,'delivery_rule','fixed','fixed_fee',8.50,
      'pickup_enabled',true,'pickup_name','Staging fixture collection','pickup_address','Staging fixture address only','pickup_hours','Testing only','pickup_contact','Staging QA');
  begin
    assert public.factory_agentship_fulfilment_settings(programme)->>'revision'='0';
    assert public.factory_agentship_fulfilment_settings(programme,prov)->>'revision'='1';
    if current_setting('feedx.qa_scope',true) is distinct from 'order_operational_buckets' then
    declare
      merchant uuid;
      order_ref uuid;
      expiring_order uuid;
      paid_dispatch uuid;
      attempt_ref uuid;
      lookup_key text:=repeat('e',64);
      cart jsonb:=jsonb_build_object('items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
        'fulfilment',jsonb_build_object('method','delivery','address',address));
      buyer jsonb:='{"name":"QA Online","email":"guest-online@example.test"}';
      checkout jsonb;
      start_input jsonb;
      observation jsonb;
      admin_claims text:=current_setting('request.jwt.claims');
    begin
      assert not has_function_privilege('authenticated','public.feedx_payment_worker(text,jsonb)','execute');
      assert not has_function_privilege('anon','public.feedx_payment_admin(text,jsonb)','execute');
      assert not has_table_privilege('authenticated','feedx_integrations.payment_integrations','select');
      checkout:=public.feedx_payment_admin('save',jsonb_build_object('legal_entity_id',entity,'merchant_reference','sandbox-'||suffix,
        'api_key','fixture-billplz-api-key','signing_key','fixture-billplz-signing-key'));
      merchant:=(checkout#>>'{entities,0,integration_id}')::uuid;
      assert checkout::text not like '%fixture-billplz-%';
      begin
        perform public.feedx_payment_admin('enable',jsonb_build_object('legal_entity_id',entity,'revision',1));
        raise exception 'Untested merchant was enabled.';
      exception when object_not_in_prerequisite_state then null; end;
      perform set_config('request.jwt.claims','{"role":"service_role"}',true);
      perform public.feedx_payment_worker('test_finish',jsonb_build_object('integration_id',merchant,'revision',1));
      perform set_config('request.jwt.claims',admin_claims,true);
      perform public.feedx_payment_admin('enable',jsonb_build_object('legal_entity_id',entity,'revision',1));
      assert public.factory_agent_referral_storefront(slug,code,'catalogue')->>'payment_method'='online';
      declare
        direct_payload jsonb;
        direct_receipt jsonb;
      begin
        direct_payload:=cart||jsonb_build_object('quote_token',public.factory_agent_referral_storefront(slug,null,'quote',cart)->>'token',
          'lookup_token',repeat('b',64),'customer',buyer,'request_id',gen_random_uuid());
        direct_receipt:=public.factory_agent_referral_storefront(slug,null,'submit',direct_payload);
        assert direct_receipt->>'order_no' ~ ('^OS-'||to_char(day,'YYMMDD')||'-[0-9]{2,}$');
        assert public.factory_agent_referral_storefront(slug,null,'submit',direct_payload)->>'order_id'=direct_receipt->>'order_id';
        assert public.factory_agent_referral_storefront(slug,null,'status',
          jsonb_build_object('order_id',direct_receipt->>'order_id','lookup_token',repeat('b',64)))->>'order_no'=direct_receipt->>'order_no';
        raise sqlstate 'P9002';
      exception when sqlstate 'P9002' then null; end;
      cart:=cart||jsonb_build_object('quote_token',public.factory_agent_referral_storefront(slug,code,'quote',cart)->>'token',
        'lookup_token',lookup_key,'customer',buyer);
      checkout:=public.factory_agent_referral_storefront(slug,code,'submit',cart||jsonb_build_object('request_id',gen_random_uuid()));
      order_ref:=(checkout->>'order_id')::uuid;
      assert checkout->>'payment_method'='online' and checkout->>'can_submit_payment'='false' and checkout->>'can_start_online_payment'='true';
      assert (checkout->>'payable_total')::numeric=28.50;
      start_input:=jsonb_build_object('programme',slug,'code',code,'lookup',jsonb_build_object('order_id',order_ref,'lookup_token',lookup_key));
      begin
        perform public.factory_agent_referral_storefront(slug,code,'payment',start_input->'lookup'||
          jsonb_build_object('request_id',gen_random_uuid(),'reference','QA should be blocked','evidence','QA slip'));
        raise exception 'Online order accepted a slip.';
      exception when sqlstate 'PT409' then null; end;
      perform set_config('request.jwt.claims','{"role":"service_role"}',true);
      begin
        perform public.feedx_payment_worker('start',start_input||jsonb_build_object('lookup',(start_input->'lookup')||jsonb_build_object('lookup_token',repeat('f',64))));
        raise exception 'An incorrect lookup token started an online payment.';
      exception when no_data_found then null; end;
      checkout:=public.feedx_payment_worker('start',start_input);
      attempt_ref:=(checkout->>'attempt_id')::uuid;
      assert (checkout->>'amount_minor')::numeric=2850 and checkout->>'currency'='MYR' and checkout->>'merchant_reference'='sandbox-'||suffix;
      assert not (public.feedx_payment_worker('start',start_input)?'api_key');
      observation:=jsonb_build_object('attempt_id',attempt_ref,'reference',attempt_ref,'provider_id','fixture1',
        'currency','MYR','merchant_reference','sandbox-'||suffix,'amount_minor',2850,'state','pending',
        'hosted_url','https://www.billplz-sandbox.com/bills/fixture1');
      assert public.feedx_payment_worker('observe',observation)->>'state'='pending';
      begin
        perform public.feedx_payment_worker('observe',observation||'{"amount_minor":1,"state":"paid"}');
        raise exception 'Mismatched amount confirmed payment.';
      exception when invalid_parameter_value then null; end;
      update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 second' where id=order_ref;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      assert (select status from factory_agent_programme.trade_orders where id=order_ref)='approved';
      assert not factory_agent_programme.referral_payment_release_allowed(order_ref);
      observation:=observation||jsonb_build_object('state','paid','paid_amount_minor',2850,'paid_at',clock_timestamp());
      assert public.feedx_payment_worker('observe',observation)->>'state'='paid';
      assert public.feedx_payment_worker('observe',observation)->>'state'='paid';
      assert (select count(*) from factory_agent_programme.trade_payments p where p.order_id=order_ref and p.status='verified' and p.amount=28.50)=1;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      assert (select status from factory_agent_programme.trade_orders where id=order_ref)='approved';
      assert public.factory_agent_referral_storefront(slug,code,'status',start_input->'lookup')->>'payment_status'='verified';
      assert public.factory_agent_referral_storefront(slug,code,'status',start_input->'lookup')->>'online_payment_status'='paid';

      declare
        buyer_order jsonb;
        buyer_id uuid;
        worker_input jsonb;
        worker_terms jsonb;
        buyer_attempt uuid;
        order_quote jsonb;
        observed jsonb;
        fixture_subject text:='trade-fixture-a-'||suffix;
      begin
        assert public.factory_agentship_portal(slug,issuer,fixture_subject,'trade-a@example.test','trade','dropshipping_payment_options')
          @> '["online","bank_transfer"]';
        buyer_order:=jsonb_build_object('mode','dropshipping','payment_method','online',
          'items',cart->'items','fulfilment',cart->'fulfilment');
        order_quote:=public.factory_agentship_portal(slug,issuer,fixture_subject,'trade-a@example.test','trade','checkout_quote',buyer_order);
        buyer_order:=public.factory_agentship_portal(slug,issuer,fixture_subject,'trade-a@example.test','trade','order_submit',
          buyer_order||jsonb_build_object('quote_token',order_quote->>'token','request_id',gen_random_uuid()));
        buyer_id:=(buyer_order->>'id')::uuid;
        assert buyer_order->>'online_payment'='true' and buyer_order->>'payment_readiness'='ready_to_pay';
        assert not buyer_order->'allowed_actions' ? 'order_payment';
        begin
          perform public.factory_agentship_portal(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','trade','dropshipping_online_payment',
            jsonb_build_object('id',buyer_id));
          raise exception 'Other agent could start an online payment';
        exception when no_data_found then null; end;
        worker_input:=jsonb_build_object('programme',slug,'agent_order',
          public.factory_agentship_portal(slug,issuer,fixture_subject,'trade-a@example.test','trade','dropshipping_online_payment',jsonb_build_object('id',buyer_id)));
        worker_terms:=public.feedx_payment_worker('start',worker_input);
        buyer_attempt:=(worker_terms->>'attempt_id')::uuid;
        assert worker_terms->>'buyer_email'='trade-a@example.test';
        assert (worker_terms->>'amount_minor')::numeric=2550;
        assert not public.feedx_payment_worker('start',worker_input) ? 'attempt_id';
        observed:=jsonb_build_object('attempt_id',buyer_attempt,'reference',buyer_attempt,'provider_id','fixture-dropship',
          'currency','MYR','merchant_reference','sandbox-'||suffix,'amount_minor',2550,'state','pending',
          'hosted_url','https://www.billplz-sandbox.com/bills/fixture-dropship');
        assert public.feedx_payment_worker('observe',observed)->>'state'='pending';
        assert public.feedx_payment_worker('start',worker_input)->>'hosted_url'=observed->>'hosted_url';
        observed:=observed||jsonb_build_object('state','paid','paid_amount_minor',2550,'paid_at',clock_timestamp());
        assert public.feedx_payment_worker('observe',observed)->>'state'='paid';
        assert public.feedx_payment_worker('observe',observed)->>'state'='paid';
        assert (select count(*) from factory_agent_programme.trade_payments p where p.order_id=buyer_id and p.status='verified')=1;
        -- End the test-only order in the standard verified refund authority before the shared fixture continues.
        perform set_config('request.jwt.claims',admin_claims,true);
        perform public.factory_agentship_trade_admin(programme,'order_cancel',jsonb_build_object(
          'id',buyer_id,'request_id',gen_random_uuid(),'refund_reference','QA only','reason','Fixture cleanup'));
        perform set_config('request.jwt.claims','{"role":"service_role"}',true);
      end;

      checkout:=public.factory_agent_referral_storefront(slug,code,'submit',cart||jsonb_build_object('request_id',gen_random_uuid()));
      expiring_order:=(checkout->>'order_id')::uuid;
      checkout:=public.feedx_payment_worker('start',start_input||jsonb_build_object('lookup',jsonb_build_object('order_id',expiring_order,'lookup_token',lookup_key)));
      attempt_ref:=(checkout->>'attempt_id')::uuid;
      observation:=observation||jsonb_build_object('attempt_id',attempt_ref,'reference',attempt_ref,'provider_id','fixture2','state','closed');
      assert public.feedx_payment_worker('observe',observation)->>'state'='closed';
      update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 second' where id=expiring_order;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      assert (select status from factory_agent_programme.trade_orders where id=expiring_order)='expired';
      assert public.feedx_payment_worker('observe',observation||'{"state":"paid"}')->>'state'='review';
      assert not exists(select from factory_agent_programme.trade_payments p where p.order_id=expiring_order);
      perform set_config('request.jwt.claims',admin_claims,true);
      checkout:=public.factory_agent_referral_storefront(slug,code,'status',start_input->'lookup');
      paid_dispatch:=pg_temp.complete_test_delivery(order_ref,jsonb_build_array(jsonb_build_object('finished_good_id',sku,
        'quantity',1,'allocations',jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',1)))));
      assert public.factory_agentship_trade_admin(programme,'order_deliver',jsonb_build_object(
        'id',order_ref,'request_id',gen_random_uuid()))->>'status'='delivered';
      assert (factory_agent_programme.customer_referral_performance(programme,agent,date_trunc('month',day)::date)->>'qualified_commission')::numeric=4;
      raise sqlstate 'P9001';
    exception when sqlstate 'P9001' then null;
    end;
    declare
      guest_order uuid;
      expiry_order uuid;
      accepted jsonb;
      intent jsonb;
      delivery_order jsonb;
      receipt jsonb;
      lookup text:=repeat('d',64);
      dispatch_id uuid;
      payment uuid;
      current_month date:=date_trunc('month',day)::date;
    begin
      assert public.factory_agent_referral_storefront(slug,code,'catalogue')->>'status'='ready';
      intent:=jsonb_build_object('items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
        'fulfilment',jsonb_build_object('method','delivery','address',address));
      accepted:=public.factory_agent_referral_storefront(slug,code,'quote',intent);
      assert (accepted->>'product_subtotal')::numeric=20 and (accepted->>'payable_total')::numeric=28.50;
      intent:=intent||jsonb_build_object('quote_token',accepted->>'token','lookup_token',lookup,'request_id',gen_random_uuid(),
        'customer',jsonb_build_object('name','QA guest','email','guest@example.test','phone','+60 11 123 4567'));
      receipt:=public.factory_agent_referral_storefront(slug,code,'submit',intent);
      guest_order:=(receipt->>'order_id')::uuid;
      assert receipt->>'order_no' ~ ('^AS-'||to_char(day,'YYMMDD')||'-[0-9]{2,}$');
      assert receipt->>'status'='approved' and receipt->>'payment_readiness'='ready_to_pay'
        and (receipt->>'payable_total')::numeric=28.50 and (receipt->>'can_submit_payment')::boolean;
      assert (select o.payment_window_hours from factory_agent_programme.trade_orders o where o.id=guest_order)=12;
      assert public.factory_agent_referral_storefront(slug,code,'submit',intent)->>'order_id'=guest_order::text;
      assert not (public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_detail',
        jsonb_build_object('id',guest_order))->'allowed_actions' ? 'order_payment');
      accepted:=jsonb_build_object('order_id',guest_order,'lookup_token',lookup,'reference','QA guest slip',
        'request_id',gen_random_uuid(),'slip',slip);
      receipt:=public.factory_agent_referral_storefront(slug,code,'payment',accepted);
      assert receipt->>'payment_status'='submitted' and receipt#>'{payment,has_slip}'='true'::jsonb;
      payment:=(receipt#>>'{payment,id}')::uuid;
      assert receipt#>>'{payment,reference_code}' ~ ('^PM-'||to_char(day,'YYMMDD')||'-[0-9]{2,}$');
      assert public.factory_agent_referral_storefront(slug,code,'slip',accepted||jsonb_build_object('payment_id',payment))->>'mime'='application/pdf';
      begin
        perform public.factory_agent_referral_storefront(slug,code,'slip',accepted||jsonb_build_object('payment_id',payment,'lookup_token',repeat('f',64)));
        raise exception 'Wrong tracking token read guest evidence.';
      exception when no_data_found then null; end;
      update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 second' where id=guest_order;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      assert (select o.status from factory_agent_programme.trade_orders o where o.id=guest_order)='approved';
      perform public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object(
        'id',guest_order,'payment_id',payment,'request_id',gen_random_uuid(),'approve',false,'reason','QA comparison rejected'));
      receipt:=public.factory_agent_referral_storefront(slug,code,'status',accepted);
      assert receipt#>>'{payment,rejection_reason}'='QA comparison rejected' and (receipt->>'can_submit_payment')::boolean;
      assert (receipt->>'payment_due_at')::timestamptz>clock_timestamp();
      receipt:=public.factory_agent_referral_storefront(slug,code,'payment',accepted||jsonb_build_object('request_id',gen_random_uuid(),'reference','QA guest slip corrected'));
      assert jsonb_array_length(receipt->'payment_history')=2;
      assert public.factory_agentship_trade_admin(programme,'order_verify_payment',
        jsonb_build_object('id',guest_order,'request_id',gen_random_uuid(),'approve',true))->>'payment_status'='verified';
      dispatch_id:=pg_temp.complete_test_delivery(guest_order,jsonb_build_array(jsonb_build_object('finished_good_id',sku,
        'quantity',1,'allocations',jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',1)))));
      assert public.factory_agent_referral_storefront(slug,code,'status',accepted)->>'status'='dispatched';
      assert public.factory_agentship_trade_admin(programme,'order_deliver',jsonb_build_object(
        'id',guest_order,'request_id',gen_random_uuid()))->>'status'='delivered';
      assert (select p.packs from factory_agent_programme.rank_volume_by_channel(programme,agent,current_month) p where p.mode='referral')=1;
      assert (factory_agent_programme.customer_referral_performance(programme,agent,current_month)->>'qualified_commission')::numeric=4;
      assert not exists(select from factory_agent_programme.earnings_source_lines(programme,agent,current_month,'rebate') l where l.mode='referral');

      perform public.factory_agentship_fulfilment_settings(programme,(prov-'fixed_fee')||'{"delivery_rule":"manual","revision":1}');
      begin
        perform public.factory_agent_referral_storefront(slug,code,'submit',intent||jsonb_build_object('request_id',gen_random_uuid()));
        raise exception 'A stale shipping quote created another order.';
      exception when sqlstate 'PT409' then null; end;
      accepted:=public.factory_agent_referral_storefront(slug,code,'quote',intent);
      assert accepted->'payable_total'='null'::jsonb;
      delivery_order:=public.factory_agent_referral_storefront(slug,code,'submit',intent||jsonb_build_object(
        'request_id',gen_random_uuid(),'quote_token',accepted->>'token'));
      expiry_order:=(delivery_order->>'order_id')::uuid;
      assert delivery_order->>'payment_readiness'='awaiting_shipping_quote'
        and delivery_order->'payment_instructions'='null'::jsonb and delivery_order->'can_submit_payment'='false'::jsonb;
      assert public.factory_agentship_trade_admin(programme,'order_confirm_delivery_fee',jsonb_build_object(
        'id',expiry_order,'delivery_fee',5,'request_id',gen_random_uuid()))->>'status'='approved';
      update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 second' where id=expiry_order;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      assert (select o.status from factory_agent_programme.trade_orders o where o.id=expiry_order)='expired';
      assert public.factory_agentship_trade_admin(programme,'order_detail',jsonb_build_object('id',guest_order))->>'status'='delivered';

      intent:=intent||'{"fulfilment":{"method":"pickup"}}';
      accepted:=public.factory_agent_referral_storefront(slug,code,'quote',intent);
      assert (accepted->>'payable_total')::numeric=20 and accepted#>>'{fulfilment,pickup,name}'='Staging fixture collection';
      raise sqlstate 'P9000';
    exception when sqlstate 'P9000' then null;
    end;
    end if;
    options:=factory_agent_programme.trade_command(programme,agent,'trade_fulfilment_options','{}');
    assert (options#>>'{delivery,fixed_fee}')::numeric=8.50;
    assert options#>>'{pickup,name}'='Staging fixture collection' and not (options->'pickup'?'location_id');
    assert jsonb_array_length(options->'addresses')=0;
    delivery:=jsonb_build_object('method','delivery','address',address,'save_address',true);
    quote:=factory_agent_programme.checkout_quote(programme,slug,agent,jsonb_build_object('mode','wholesale','items',lines,'fulfilment',delivery));
    assert (quote#>>'{items,0,reference_price}')::numeric=20;
    assert (quote#>>'{fulfilment,delivery_fee}')::numeric=8.50;
    assert (quote->>'amount')::numeric=140;
    submission:=jsonb_build_object('request_id',gen_random_uuid(),'items',lines,'fulfilment',delivery,'quote_token',quote->'token');
    assert public.factory_agentship_fulfilment_settings(programme,(prov-'fixed_fee')||'{"delivery_rule":"manual","revision":1}')->>'revision'='2';
    begin
      perform factory_agent_programme.trade_command(programme,agent,'order_submit',submission);
      raise exception 'Changed delivery quote accepted';
    exception when sqlstate 'PT409' then
      assert sqlerrm like '%terms changed%';
    end;
    quote:=factory_agent_programme.checkout_quote(programme,slug,agent,jsonb_build_object('mode','wholesale','items',lines,'fulfilment',delivery));
    submission:=submission||jsonb_build_object('quote_token',quote->'token');
    response:=factory_agent_programme.trade_command(programme,agent,'order_submit',submission);
    fee_order:=(response->>'id')::uuid;
    assert factory_agent_programme.trade_command(programme,agent,'order_submit',submission)->>'id'=fee_order::text;
    assert response#>>'{fulfilment,address,postcode}'='50000' and response->>'payable_total' is null;
    assert response->>'confirmation_review_reason'='shipping_quote_required' and response->>'payment_readiness'='awaiting_shipping_quote';
    assert not exists(select from jsonb_array_elements(factory_agent_programme.trade_command(programme,agent,
      'payments_workspace','{"type":"wholesale"}')->'items') i where i->>'transaction_id'=fee_order::text);

    response:=public.factory_agentship_trade_admin(programme,'order_list',jsonb_build_object(
      'mode','wholesale','delivery_method','delivery','payment_status','unsubmitted','queue','shipping_quote','limit',1));
    assert (response#>>'{summary,shipping_quote}')::int=1;
    assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,delivery_method}'='delivery';
    assert response#>'{items,0,payable_total}'='null'::jsonb;
    response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"action_required","limit":1}');
    assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,operational_bucket}'='action_required';
    assert (response#>>'{summary,action_required}')::int=1;
    response:=public.factory_agentship_trade_admin(programme,'order_list',jsonb_build_object(
      'mode','wholesale','search','NO SUCH FIXTURE ORDER','limit',1));
    assert response->'items'='[]'::jsonb and (response#>>'{summary,shipping_quote}')::int=1;

    assert (factory_agent_programme.trade_command(programme,agent,'trade_fulfilment_options','{}')->'addresses'->0)=address;
    assert factory_agent_programme.trade_command(programme,other_agent,'trade_fulfilment_options','{}')->'addresses'='[]'::jsonb;
    assert (public.factory_agentship_trade_admin(programme,'staff_options',jsonb_build_object('agent_id',agent,'mode','wholesale'))->'addresses'->0)=address;
    assert public.factory_agentship_trade_admin(programme,'staff_options',jsonb_build_object('agent_id',other_agent,'mode','wholesale'))->'addresses'='[]'::jsonb;
    begin
      perform public.factory_agentship_trade_admin(programme,'order_approve',jsonb_build_object('id',fee_order,'request_id',gen_random_uuid()));
      raise exception 'Manual review bypassed an unconfirmed fee.';
    exception when object_not_in_prerequisite_state then
      assert sqlerrm like '%Confirm the shipping fee%';
    end;
    submission:=jsonb_build_object('id',fee_order,'request_id',gen_random_uuid(),'reference','QA-TRANSFER','slip',slip);
    begin
      perform factory_agent_programme.trade_command(programme,agent,'order_payment',submission);
      raise exception 'Payment without confirmed delivery fee accepted';
    exception when sqlstate 'PT409' then
      assert sqlerrm like '%delivery charges%';
    end;
    response:=public.factory_agentship_trade_admin(programme,'order_confirm_delivery_fee',jsonb_build_object('id',fee_order,'request_id',gen_random_uuid(),'delivery_fee',10));
    assert response->>'payment_readiness'='ready_to_pay';
    assert exists(select 1 from jsonb_array_elements(factory_agent_programme.trade_command(programme,agent,'order_list','{}')->'items') row_data
      where row_data->>'id'=fee_order::text and row_data->>'payment_readiness'='ready_to_pay' and (row_data->>'payable_total')::numeric=150);
    assert (response->>'payable_total')::numeric=150 and (response->>'outstanding')::numeric=150 and (response->>'amount')::numeric=140;
    response:=public.factory_agentship_trade_admin(programme,'order_list','{"queue":"pending_payment","limit":1}');
    assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,operational_bucket}'='pending_payment';
    portal_row:=public.factory_agentship_trade_admin(programme,'order_list',jsonb_build_object('queue','pending_payment','limit',1,
      'after',response#>>'{items,0,id}'));
    assert portal_row->'summary'=response->'summary' and not exists(select from jsonb_array_elements(portal_row->'items') i where i->>'id'=fee_order::text);
    response:=factory_agent_programme.trade_command(programme,agent,'order_payment',submission);
    payment_id:=(response#>>'{payment,id}')::uuid;
    assert (response#>>'{payment,has_slip}')::boolean;
    assert public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"action_required"}')#>>'{items,0,id}'=fee_order::text;
    assert factory_agent_programme.trade_command(programme,agent,'order_payment',submission)#>>'{payment,id}'=payment_id::text;
    assert public.factory_agentship_trade_admin(programme,'trade_payment_slip',jsonb_build_object('id',payment_id))->>'mime'='application/pdf';
    begin
      perform factory_agent_programme.trade_command(programme,other_agent,'trade_payment_slip',jsonb_build_object('id',payment_id));
      raise exception 'Unrelated Agent read the payment slip';
    exception when no_data_found then null;
    end;
    response:=public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('id',fee_order,
      'payment_id',payment_id,'request_id',gen_random_uuid(),'approve',false,'reason','QA slip unreadable'));
    assert response#>>'{payment,rejection_reason}'='QA slip unreadable';
    response:=factory_agent_programme.trade_command(programme,agent,'order_payment',submission||jsonb_build_object('request_id',gen_random_uuid(),'reference','QA-SECOND-TRANSFER'));
    assert response->>'payment_status'='submitted' and response#>>'{payment,id}'<>payment_id::text;
    assert jsonb_array_length(public.factory_agentship_trade_admin(programme,'order_detail',
      jsonb_build_object('id',fee_order))->'payment_history')=2;
    portal_row:=factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',fee_order));
    assert jsonb_array_length(portal_row->'payment_history')=2 and not (portal_row#>'{payment_history,0}'?'notes');
    assert portal_row#>>'{payment_history,1,status}'='rejected';

    payment_id:=(response#>>'{payment,id}')::uuid;
    response:=public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('id',fee_order,
      'payment_id',payment_id,'request_id',gen_random_uuid(),'approve',true));
    assert response->>'outstanding_amount'='0';
    declare
      draft jsonb;
      picked jsonb:=jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',10,'allocations',
        jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',10))));
    begin
      response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"pending_fulfilment"}');
      assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,fulfilment_status}'='pending';
      draft:=public.factory_agentship_fulfilment('prepare',fee_order);
      response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"pending_fulfilment"}');
      assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,fulfilment_status}'='preparing';
      draft:=public.factory_agentship_fulfilment('pack',fee_order,
        jsonb_build_object('updated_at',draft#>>'{dispatch,updated_at}','items',picked));
      response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"pending_fulfilment"}');
      assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,fulfilment_status}'='packed';
      perform public.factory_agentship_fulfilment('complete',fee_order,jsonb_build_object(
        'updated_at',draft#>>'{dispatch,updated_at}','carrier','J&T Express','tracking_reference','QA-ORDER-BUCKET'));
      response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"in_transit"}');
      assert response#>>'{items,0,id}'=fee_order::text and response#>>'{items,0,operational_bucket}'='in_transit';
      assert (response#>>'{summary,pending_fulfilment}')::int=0;
      raise sqlstate 'P9004';
    exception when sqlstate 'P9004' then null;
    end;

    quote:=factory_agent_programme.checkout_quote(programme,slug,agent,jsonb_build_object('mode','wholesale','items',lines,'fulfilment','{"method":"pickup"}'::jsonb));
    pickup_snapshot:=quote->'fulfilment';
    response:=public.factory_agentship_trade_admin(programme,'staff_create_trade',
      jsonb_build_object('agent_id',agent,'source','phone','mode','wholesale','items',lines,'fulfilment','{"method":"pickup"}'::jsonb,'request_id',gen_random_uuid()));
    pick_order:=(response->>'id')::uuid;
    assert response->'fulfilment'=pickup_snapshot;
    assert (response->>'payable_total')::numeric=140;
    assert response->>'status'='approved' and response->>'payment_readiness'='ready_to_pay'
      and response->'allowed_actions'?'order_payment';
    assert (select count(*) from factory_agent_programme.earnings_notices n where n.order_id=pick_order)=1;
    assert exists (select 1 from jsonb_array_elements(
      factory_agent_programme.earnings_command(programme,agent,'earnings_dashboard','{}')->'notifications') n
      where n->>'order_id'=pick_order::text and n->>'title'='Wholesale order awaiting payment');
    assert not exists(select 1 from public.factory_product_stock_movements m where m.reference_id=pick_order);
    assert public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_detail',
      jsonb_build_object('id',pick_order))->'fulfilment'=pickup_snapshot;
    begin
      update factory_agent_programme.trade_orders o set payment_instructions=null where o.id=pick_order;
      response:=factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',pick_order));
      assert response->>'payment_readiness'='payment_instructions_missing' and not (response->'allowed_actions'?'order_payment');
      begin
        perform factory_agent_programme.trade_command(programme,agent,'order_payment',
          jsonb_build_object('id',pick_order,'request_id',gen_random_uuid(),'reference','QA-SLIP-WITHOUT-INSTRUCTIONS','slip',slip));
        raise exception 'A slip without payment instructions was accepted.';
      exception when sqlstate 'PT409' then assert sqlerrm like '%instructions were not recorded%'; end;
      raise sqlstate 'P9000';
    exception when sqlstate 'P9000' then null;
    end;
    response:=factory_agent_programme.trade_command(programme,agent,'order_payment',
      jsonb_build_object('id',pick_order,'request_id',gen_random_uuid(),'reference','QA-TRANSFER-PICKUP','slip',slip));
    perform public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('id',pick_order,
      'payment_id',response#>>'{payment,id}','request_id',gen_random_uuid(),'approve',true));
    declare
      draft jsonb;
      picked jsonb:=jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',10,'allocations',
        jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',10))));
    begin
      draft:=public.factory_agentship_fulfilment('prepare',pick_order);
      ship:=(draft#>>'{dispatch,id}')::uuid;
      assert (public.factory_get_finished_good_batch_availability(sku,ship,day)->>'own_reserved_quantity')::numeric=10;
      draft:=public.factory_agentship_fulfilment('pack',pick_order,jsonb_build_object(
        'updated_at',draft#>>'{dispatch,updated_at}','items',picked));
      draft:=public.factory_agentship_fulfilment('ready',pick_order,jsonb_build_object('updated_at',draft#>>'{dispatch,updated_at}'));
      assert factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',pick_order))->>'fulfilment_status'='ready_for_collection';
      response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"ready_collection"}');
      assert response#>>'{items,0,id}'=pick_order::text and response#>>'{items,0,operational_bucket}'='ready_collection';
      assert not exists(select from jsonb_array_elements(public.factory_agentship_trade_admin(programme,'order_list',
        '{"mode":"wholesale","queue":"pending_fulfilment"}')->'items') i where i->>'id'=pick_order::text);
      draft:=public.factory_agentship_fulfilment('complete',pick_order,jsonb_build_object('updated_at',draft#>>'{dispatch,updated_at}'));
      assert draft->>'progress'='collected';
      assert (public.factory_get_finished_good_batch_availability(sku,ship,day)->>'own_reserved_quantity')::numeric=0;
    end;
    response:=public.factory_agentship_trade_admin(programme,'order_list','{"mode":"wholesale","queue":"completed"}');
    assert exists(select from jsonb_array_elements(response->'items') i where i->>'id'=pick_order::text and i->>'operational_bucket'='completed');
    if current_setting('feedx.qa_scope',true) in ('order_operational_buckets','business_references') then
      raise notice 'Order operational buckets passed with verified payment, dispatch and collection';
      return;
    end if;
    assert (select net_product_amount from factory_agent_programme.trade_earnings where source_id in (select id from factory_agent_programme.trade_order_items i where i.order_id=pick_order))=140;

    response:=public.factory_agentship_trade_admin(programme,'staff_create_trade',
      jsonb_build_object('agent_id',agent,'source','phone','mode','consignment','items',lines,'fulfilment',delivery,'request_id',gen_random_uuid()));
    assert (response->>'amount')::numeric=150 and response->>'payable_total' is null;
    assert not response->'allowed_actions'?'order_payment';
    assert public.factory_agentship_fulfilment_settings(programme,(prov-'fixed_fee')||'{"delivery_rule":"free","revision":2}')->>'revision'='3';
    assert (factory_agent_programme.checkout_quote(programme,slug,agent,jsonb_build_object('mode','wholesale','items',lines,'fulfilment',delivery))#>>'{fulfilment,delivery_fee}')::numeric=0;
    assert (factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',fee_order))->>'delivery_fee')::numeric=10;
    -- At this point eligible stock is 77, and other approved orders already commit 10.
    submission:=jsonb_build_object('request_id',gen_random_uuid(),'fulfilment','{"method":"pickup"}'::jsonb,
      'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',75)));
    quote:=factory_agent_programme.checkout_quote(programme,slug,agent,submission||jsonb_build_object('mode','wholesale'));
    assert quote->'stock_review_items'=jsonb_build_array(sku);
    response:=factory_agent_programme.trade_command(programme,agent,'order_submit',submission);
    assert response->>'status'='submitted' and response->>'confirmation_review_reason'='stock_review';
    assert not (response->'allowed_actions'?'order_payment');
    begin
      perform public.factory_agentship_trade_admin(programme,'order_approve',
        jsonb_build_object('id',response->>'id','request_id',gen_random_uuid()));
      raise exception 'Manual review bypassed insufficient available stock.';
    exception when object_not_in_prerequisite_state then assert sqlerrm like '%stock is currently insufficient%'; end;

    submission:=jsonb_build_object('request_id',gen_random_uuid(),'items',lines,'fulfilment',delivery);
    response:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_submit',submission);
    assert response->>'status'='approved' and response->>'payment_readiness'='ready_to_pay';
    assert factory_agent_programme.trade_command(programme,agent,'order_submit',submission)->>'id'=response->>'id';
    assert (select count(*) from factory_agent_programme.earnings_notices n where n.order_id=(response->>'id')::uuid)=1;


    declare
      held_order uuid:=(response->>'id')::uuid;
      held_deadline timestamptz:=(response->>'payment_due_at')::timestamptz;
      rejected_deadline timestamptz;
      blocked_dispatch uuid;
      capacity jsonb;
    begin
      assert not has_function_privilege('authenticated','public.factory_finished_good_stock_capacity(uuid,uuid,date,uuid)','execute');
      assert not has_function_privilege('service_role','factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)','execute');
      assert held_deadline between clock_timestamp()+interval '23 hours 59 minutes' and clock_timestamp()+interval '24 hours';
      assert (select payment_due_at from factory_agent_programme.trade_orders where id=fee_order) is not null;
      capacity:=public.factory_get_finished_good_batch_availability(sku,null,day);
      assert (capacity->>'agentship_reserved_quantity')::numeric=20 and (capacity->>'available_to_commit')::numeric=57;
      blocked_dispatch:=public.factory_create_finished_good_dispatch(auto_customer,'Standalone QA '||suffix,day,
        'QA ONLY standalone stock commitment check',admin_id,jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',58,
          'allocations',jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',58)))));
      begin
        perform public.factory_complete_finished_good_dispatch(blocked_dispatch);
        raise exception 'Standalone Warehouse dispatch consumed committed stock.';
      exception when object_not_in_prerequisite_state then assert sqlerrm like '%committed to Agentship%'; end;
      assert (select current_balance from public.factory_finished_goods where id=sku)=77;
      assert not exists(select from public.factory_product_stock_movements where reference_id=blocked_dispatch);

      response:=factory_agent_programme.trade_command(programme,agent,'order_payment',
        jsonb_build_object('id',held_order,'request_id',gen_random_uuid(),'reference','QA-SLIP-REVIEW','slip',slip));
      payment_id:=(response#>>'{payment,id}')::uuid;
      update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 minute' where id=held_order;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      response:=factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',held_order));
      assert response->>'payment_readiness'='under_review' and response->>'status'='approved';
      response:=public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('id',held_order,
        'payment_id',payment_id,'request_id',gen_random_uuid(),'approve',false,'reason','QA slip unreadable'));
      rejected_deadline:=(response->>'payment_due_at')::timestamptz;
      assert response->>'payment_readiness'='ready_to_pay' and rejected_deadline>held_deadline;
      update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 minute' where id in (held_order,fee_order);
      begin
        perform factory_agent_programme.trade_command(programme,agent,'order_payment',
          jsonb_build_object('id',held_order,'request_id',gen_random_uuid(),'reference','QA-LATE-SLIP','slip',slip));
        raise exception 'A late payment slip was accepted.';
      exception when sqlstate 'PT409' then assert sqlerrm like '%deadline has passed%'; end;
      perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
      response:=factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',held_order));
      assert response->>'payment_readiness'='expired' and response->>'status'='expired'
        and response->>'payment_expired_at' is not null and (response->>'outstanding_amount')::numeric=0
        and not (response->'allowed_actions'?'order_payment');
      assert (select status from factory_agent_programme.trade_orders where id=fee_order)='approved';
      assert not exists(select from jsonb_array_elements(factory_agent_programme.trade_command(programme,agent,
        'payments_workspace','{"tab":"to_pay"}')->'items') i where i->>'transaction_id'=held_order::text);

      capacity:=public.factory_get_finished_good_batch_availability(sku,null,day);
      assert (capacity->>'agentship_reserved_quantity')::numeric=10 and (capacity->>'available_to_commit')::numeric=67;
      response:=factory_agent_programme.trade_command(programme,agent,'order_submit',
        jsonb_build_object('request_id',gen_random_uuid(),'items',lines,'fulfilment',delivery));
      assert response->>'payment_readiness'='ready_to_pay';
      response:=factory_agent_programme.trade_command(programme,agent,'order_cancel',
        jsonb_build_object('id',response->>'id','request_id',gen_random_uuid()));
      assert response->>'status'='cancelled';
      assert (public.factory_get_finished_good_batch_availability(sku,null,day)->>'available_to_commit')::numeric=67;
      perform public.factory_complete_finished_good_dispatch(blocked_dispatch);
      assert (select current_balance from public.factory_finished_goods where id=sku)=19;
      assert (select count(*) from factory_agent_programme.earnings_notices n where n.order_id=held_order
        and n.title='Wholesale order expired')=1;
    end;
    assert public.factory_agentship_fulfilment_settings(programme,(prov-'fixed_fee')||'{"delivery_rule":"free","revision":3,"pickup_enabled":false}')->>'revision'='4';
    assert factory_agent_programme.trade_command(programme,agent,'trade_fulfilment_options','{}')->>'pickup' is null;
    assert factory_agent_programme.trade_command(programme,agent,'order_detail',jsonb_build_object('id',pick_order))->'fulfilment'=pickup_snapshot;
  end;
  -- Dropshipping uses an isolated synthetic programme with the proposed settings.
  declare
    placed jsonb;
    quote jsonb;
    paid jsonb;
    intent jsonb;
    purchase uuid;
    staged_dispatch uuid;
    return_request uuid;
    stock_before numeric;
    note jsonb;
    expiry_order uuid;
    cancelled_order uuid;
    token text:=encode(extensions.gen_random_bytes(32),'hex');
    day_month date:=date_trunc('month',day)::date;
    address jsonb:='{"recipient":"QA Final Recipient","phone":"+60 11 123 4567","line1":"1 Fixture Lane","city":"Kuala Lumpur","state":"Kuala Lumpur","postcode":"50000"}';
  begin
    assert not has_function_privilege('anon','public.factory_agentship_recipient_delivery(uuid,text)','execute');
    assert not has_function_privilege('authenticated','public.factory_agentship_recipient_delivery(uuid,text)','execute');
    stock_before:=(public.factory_finished_good_stock_capacity(sku,null,day,null)->>'available_to_commit')::numeric;
    intent:=jsonb_build_object('mode','dropshipping','payment_method','bank_transfer',
      'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',2)),
      'fulfilment',jsonb_build_object('method','delivery','address',address));
    quote:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','checkout_quote',intent);
    assert (quote->>'amount')::numeric=34 and (quote->>'minimum_dropshipping_packs')::int=1, quote::text;
    intent:=intent||jsonb_build_object('quote_token',quote->>'token','request_id',gen_random_uuid());
    placed:=public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_submit',intent);
    purchase:=(placed->>'id')::uuid;
    assert placed->>'mode'='dropshipping' and placed->>'number' ~ '^DS-[0-9]{6}-[0-9]{2,}$' and placed->>'status'='approved', placed::text;
    assert placed->>'payment_readiness'='ready_to_pay' and (placed->>'payable_total')::numeric=34, placed::text;
    assert (select customer_id from factory_agent_programme.trade_orders where id=purchase)=customer;
    assert (select customer_snapshot from factory_agent_programme.trade_orders where id=purchase) is null;
    assert (select payment_window_hours from factory_agent_programme.trade_orders where id=purchase)=24;
    assert (public.factory_finished_good_stock_capacity(sku,null,day,null)->>'available_to_commit')::numeric=stock_before-2;
    assert public.factory_agentship_portal(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','trade','order_submit',intent)=placed;
    assert factory_agent_programme.trade_command(programme,agent,'order_list','{"mode":"dropshipping"}')#>>'{items,0,id}'=purchase::text;
    assert factory_agent_programme.trade_command(programme,agent,'payments_workspace','{"type":"dropshipping","tab":"to_pay"}')
      #>>'{items,0,type}'='dropshipping';
    note:=jsonb_build_object('id',purchase,'lookup_token',token,'request_id',gen_random_uuid());
    begin
      perform factory_agent_programme.trade_command(programme,other_agent,'order_delivery_link',note);
      raise exception 'Cross-agent delivery link creation passed';
    exception when no_data_found then null; end;
    assert factory_agent_programme.trade_command(programme,agent,'order_delivery_link',note)->>'order_id'=purchase::text;
    assert (select payload::text not like '%'||token||'%' from factory_agent_programme.trade_requests where request_id=(note->>'request_id')::uuid);
    assert public.factory_agentship_recipient_delivery(purchase,token) is null;
    begin
      perform public.factory_agentship_fulfilment('prepare',purchase);
      raise exception 'Unpaid Dropshipping dispatch allowed';
    exception when object_not_in_prerequisite_state then null; end;
    paid:=public.factory_agentship_trade_admin(programme,'staff_order_payment',jsonb_build_object(
      'id',purchase,'request_id',gen_random_uuid(),'amount',34,'paid_on',day,'method','bank_transfer',
      'reference','QA-DROP-test','evidence','Simulated evidence'));
    assert paid->>'payment_status'='submitted';
    paid:=public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object(
      'id',purchase,'request_id',gen_random_uuid(),'approve',true));
    assert paid->>'payment_status'='verified';
    staged_dispatch:=pg_temp.complete_test_delivery(purchase,jsonb_build_array(jsonb_build_object('finished_good_id',sku,
      'quantity',2,'allocations',jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',2)))));
    perform public.factory_agentship_trade_admin(programme,'order_deliver',jsonb_build_object('id',purchase,'request_id',gen_random_uuid()));
    assert (select net_product_amount from factory_agent_programme.trade_earnings f
      join factory_agent_programme.trade_order_items i on i.id=f.source_id where i.order_id=purchase)=34;
    assert (select packs from factory_agent_programme.rank_volume_by_channel(programme,agent,day_month) where mode='dropshipping')=2;
    assert (select count(*) from factory_agent_programme.earnings_source_lines(programme,agent,day_month,'rebate') where mode='dropshipping')=1;
    assert (select count(*) from factory_agent_programme.earnings_source_lines(programme,agent,day_month,'commission') where mode='dropshipping')=0;
    return_request:=(factory_agent_programme.trade_command(programme,agent,'order_return_request',jsonb_build_object(
      'id',purchase,'request_id',gen_random_uuid(),'reason','QA customer return',
      'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1))))->>'event_id')::uuid;
    perform public.factory_agentship_trade_admin(programme,'order_return_review',jsonb_build_object(
      'id',purchase,'event_id',return_request,'request_id',gen_random_uuid(),'approve',true));
    assert (select packs from factory_agent_programme.rank_volume_by_channel(programme,agent,day_month) where mode='dropshipping')=1;
    assert (select net_product_amount from factory_agent_programme.earnings_source_lines(programme,agent,day_month,'rebate') where mode='dropshipping')=17;
    expiry_order:=(factory_agent_programme.trade_command(programme,agent,'order_submit',
      intent||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
    cancelled_order:=(factory_agent_programme.trade_command(programme,agent,'order_submit',
      intent||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
    stock_before:=(public.factory_finished_good_stock_capacity(sku,null,day,null)->>'available_to_commit')::numeric;
    assert factory_agent_programme.trade_command(programme,agent,'order_cancel',jsonb_build_object(
      'id',cancelled_order,'request_id',gen_random_uuid()))->>'status'='cancelled';
    update factory_agent_programme.trade_orders set payment_due_at=clock_timestamp()-interval '1 second' where id=expiry_order;
    perform factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp());
    assert (select status from factory_agent_programme.trade_orders where id=expiry_order)='expired';
    assert (public.factory_finished_good_stock_capacity(sku,null,day,null)->>'available_to_commit')::numeric=stock_before+4;
    raise notice 'Dropshipping checkout, same-request retry, stock, payment, Warehouse, rank, rebate, privacy and return passed';
  end;
end;
$$;
rollback;
