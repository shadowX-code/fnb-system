-- Verify only isolated Agentship records and a synthetic Warehouse batch.
-- All records, movements and audit evidence roll back.
begin;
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
  other_customer uuid;
  agent uuid;
  other_agent uuid;
  agreement uuid;
  policy uuid;
  sku uuid;
  location uuid;
  batch uuid;
  order_id uuid;
  ship uuid;
  lot uuid;
  event_id uuid;
  statement_id uuid;
  response jsonb;
  settings jsonb;
  data jsonb;
  day date:=factory_agent_programme.business_day(clock_timestamp());
begin
  select e.id,e.auth_user_id into strict admin_id,admin_auth
    from public.employees e join public.roles r on r.id=e.role_id
    where e.auth_user_id is not null and e.enable_system_login and e.access_state='active'
      and coalesce(e.is_active,true) and lower(coalesce(e.employment_status,''))='active' and lower(r.name) in ('owner','admin')
    order by case lower(r.name) when 'owner' then 0 else 1 end,e.id limit 1;
  assert not has_function_privilege('anon','public.factory_agentship_trade_admin(uuid,text,jsonb)','execute');
  assert not has_function_privilege('authenticated','factory_agent_programme.trade_command(uuid,uuid,text,jsonb)','execute');
  assert not has_table_privilege('authenticated','factory_agent_programme.trade_orders','select');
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
  insert into public.factory_customers(customer_name,status) values('QA ONLY Agentship Buyer '||suffix,'active') returning id into customer;
  insert into public.factory_customers(customer_name,status) values('QA ONLY Agentship Other Buyer '||suffix,'active') returning id into other_customer;
  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values('QA ONLY Agentship Stock '||suffix,'active',true,'Finished Goods Area') returning id into location;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,pack_size_qty,pack_size_uom,storage_location_id)
    values('QA ONLY Agentship Pack '||suffix,'QA-T-'||suffix,'active','Pack','Packs',100,120,'g',location) returning id into sku;
  insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,opening_qty,
    current_balance,batch_no,manufacturing_date,expiry_date)
    values(sku,location,'adjustment',100,100,'QA LOT '||suffix,day,day+60) returning id into batch;

  policy:=public.factory_agent_programme_admin_save('start',null,null,null,jsonb_build_object('slug',slug,'name','QA ONLY Agentship'));
  select id into strict programme from factory_agent_programme.programmes p where p.slug=('qa-agentship-trade-'||suffix);
  settings:=jsonb_set(factory_agent_programme.defaults(),'{tiers,0,consignment_limit_packs}','20');
  settings:=jsonb_set(settings,'{products}',jsonb_build_array(jsonb_build_object('sku_id',sku,'qualifying_packs_per_unit',1,'reference_price',20,'overrides','{}'::jsonb)));
  perform public.factory_agent_programme_admin_save('save',programme,policy,1,
    jsonb_build_object('name','QA ONLY Agentship','legal_entity_id',entity,'effective_from',day,'settings',settings));
  perform public.factory_agent_programme_admin_save('publish',programme,policy,2);
  agreement:=(public.factory_agents_admin_command(programme,'publish_agreement',null,null,
    jsonb_build_object('title','QA ONLY Non-binding agreement','terms','Illustrative Staging acceptance only','effective_from',day))->>'id')::uuid;

  application:=(public.factory_agent_portal_v1(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','register',customer_profile)->>'application_id')::uuid;
  agent:=(public.factory_agents_admin_command(programme,'approve',application,null,jsonb_build_object('customer_id',customer))->>'id')::uuid;
  perform public.factory_agent_portal_v1(slug,issuer,'trade-fixture-a-'||suffix,'trade-a@example.test','accept_agreement',
    jsonb_build_object('agreement_id',agreement,'accepted',true));
  perform public.factory_agents_admin_command(programme,'activate',agent,1);
  perform public.factory_agents_admin_command(programme,'update',agent,2,jsonb_build_object('customer_id',customer,
    'consignment_approval','approved','consignment_limit_packs',20));
  application:=(public.factory_agent_portal_v1(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','register',customer_profile)->>'application_id')::uuid;
  other_agent:=(public.factory_agents_admin_command(programme,'approve',application,null,jsonb_build_object('customer_id',other_customer))->>'id')::uuid;
  perform public.factory_agent_portal_v1(slug,issuer,'trade-fixture-b-'||suffix,'trade-b@example.test','accept_agreement',
    jsonb_build_object('agreement_id',agreement,'accepted',true));
  perform public.factory_agents_admin_command(programme,'activate',other_agent,1);

  data:=jsonb_build_object('request_id',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',10)));
  response:=factory_agent_programme.trade_command(programme,agent,'order_submit',data);
  order_id:=(response->>'id')::uuid;
  assert (response->>'amount')::numeric=140.00;
  assert factory_agent_programme.trade_command(programme,agent,'order_submit',data)=response;
  assert jsonb_array_length(factory_agent_programme.trade_command(programme,agent,'order_list','{}')->'items')=1;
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
  response:=factory_agent_programme.trade_command(programme,agent,'order_payment',jsonb_build_object('request_id',gen_random_uuid(),
    'id',order_id,'reference','simulated','evidence','simulated'));
  assert response->>'payment_status'='submitted';
  response:=public.factory_agentship_trade_admin(programme,'order_verify_payment',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'approve',true));
  assert response->>'payment_status'='verified';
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
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_request',data);
  order_id:=(response->>'id')::uuid;
  assert (response->>'amount')::numeric=300;
  assert (factory_agent_programme.trade_command(programme,agent,'consignment_list','{}')->>'exposure_packs')::numeric=20;
  begin
    perform factory_agent_programme.trade_command(programme,agent,'consignment_request',
      jsonb_set(data,'{request_id}',to_jsonb(gen_random_uuid())));
    raise exception 'additional exposure allowed';
  exception when object_not_in_prerequisite_state then null;
  end;
  response:=public.factory_agentship_trade_admin(programme,'consignment_approve',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id));
  assert response->>'status'='approved';
  ship:=public.factory_create_finished_good_dispatch(customer,response->>'number',day,'QA ONLY Agentship',admin_id,
    jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',20,'allocations',
      jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',20)))));
  select a.id into strict lot from public.factory_finished_good_dispatch_batch_allocations a
    join public.factory_finished_good_dispatch_items d on d.id=a.dispatch_item_id where d.dispatch_id=ship;
  perform public.factory_complete_finished_good_dispatch(ship);
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_receive',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id));
  assert response->>'status'='received';
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_sale_declare',jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,
    'items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',3))));
  event_id:=(response->>'event_id')::uuid;
  assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=20;
  assert public.factory_agentship_trade_admin(programme,'consignment_sale_review',jsonb_build_object('request_id',gen_random_uuid(),
    'id',order_id,'event_id',event_id,'approve',true))->>'event_id'=event_id::text;
  assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=20;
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
  response:=public.factory_agentship_trade_admin(programme,'consignment_settlement_create',jsonb_build_object('request_id',gen_random_uuid(),
    'agent_id',agent,'event_ids',jsonb_build_array(event_id)));
  statement_id:=(response->>'id')::uuid;
  assert (response->>'amount')::numeric=45;
  assert (response->>'overdue')::boolean;
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_settlement_payment',jsonb_build_object('request_id',gen_random_uuid(),
    'id',statement_id,'reference','simulated','evidence','simulated'));
  assert response->>'payment_status'='submitted';
  response:=public.factory_agentship_trade_admin(programme,'consignment_settlement_verify_payment',jsonb_build_object('request_id',gen_random_uuid(),
    'id',statement_id,'approve',true));
  assert response->>'status'='settled';
  assert (select quantity from factory_agent_programme.trade_exposure where programme_id=programme and agent_id=agent)=17;
  assert (select net_product_amount from factory_agent_programme.trade_earnings where programme_id=programme and mode='consignment')=45;
  response:=factory_agent_programme.trade_command(programme,agent,'consignment_disposition_request',jsonb_build_object('request_id',gen_random_uuid(),
    'id',order_id,'kind','return','reason','QA received','items',jsonb_build_array(jsonb_build_object('lot_id',lot,'quantity',17))));
  event_id:=(response->>'event_id')::uuid;
  data:=jsonb_build_object('request_id',gen_random_uuid(),'id',order_id,'event_id',event_id,'approve',true);
  assert public.factory_agentship_trade_admin(programme,'consignment_disposition_review',data)->>'event_id'=event_id::text;
  assert public.factory_agentship_trade_admin(programme,'consignment_disposition_review',data)->>'event_id'=event_id::text;
  assert (select count(*) from public.factory_product_stock_movements where reference_id=event_id)=1;
  assert (select current_balance from public.factory_finished_good_batch_balances where id=batch)=87;
  assert (select current_balance from public.factory_finished_goods where id=sku)=87;
  assert public.factory_agentship_trade_admin(programme,'consignment_close',jsonb_build_object('request_id',gen_random_uuid(),
    'id',order_id))->>'status'='closed';
  assert (public.factory_agentship_trade_admin(programme,'trade_overview','{}')->>'net_sales')::numeric=157;
end;
$$;
rollback;
