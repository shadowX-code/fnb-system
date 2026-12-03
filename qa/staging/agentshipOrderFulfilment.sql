-- Run inside a transaction with the Staging migration applied. Roll back all fixtures.
do $test$
declare
  seed factory_agent_programme.trade_orders;
  member factory_agent_programme.agents;
  operator uuid;
  operator_auth uuid;
  sku uuid;
  batch uuid;
  source uuid;
  channel text;
  shipping_method text;
  ref text;
  original_stock numeric;
  prior_stock numeric;
  day date:=factory_agent_programme.business_day(clock_timestamp());
  detail jsonb;
  draft uuid;
  response jsonb;
  carrier_data jsonb;
  recipient_token text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  pick jsonb;
  filters jsonb;
  label text:='FULFILMENT-QA-' || gen_random_uuid()::text;
begin
  select o.* into strict seed from factory_agent_programme.trade_orders o
    join factory_agent_programme.programmes g on g.id=o.programme_id and g.slug='idamans'
    where o.number='ID-763' and o.mode='direct';
  select i.sku_id into strict sku from factory_agent_programme.trade_order_items i where order_id=seed.id;
  select * into member from factory_agent_programme.agents a where a.programme_id=seed.programme_id and a.status='active'
    and exists(select from factory_agent_programme.membership_acceptances aa join factory_agent_programme.portal_members pm using(programme_id,issuer,subject)
      where aa.programme_id=a.programme_id and aa.agent_id=a.id and aa.agreement_id=(factory_agent_programme.required_agreement(a.programme_id,a.id,now())).id
        and pm.agent_id=a.id and pm.enabled)
    order by (a.consignment_approval='approved') desc,a.consignment_limit_packs desc nulls last limit 1;
  assert member.id is not null,'An existing eligible Staging membership is required for rolled-back order fixtures.';
  -- Receive permission exclusively through an already-authorized Staff claim.
  for operator,operator_auth in select id,auth_user_id from public.employees where enable_system_login and access_state='active'
    and coalesce(is_active,true) and lower(employment_status)='active' and auth_user_id is not null
  loop
    perform set_config('request.jwt.claim.sub',operator_auth::text,true);
    if public.current_user_has_permission('factory_finished_goods_dispatch.view')
      and public.current_user_has_permission('factory_finished_goods_dispatch.create')
      and public.current_user_has_permission('factory_finished_goods_dispatch.edit')
      and public.current_user_has_permission('factory_finished_goods_dispatch.complete') then exit; end if;
    operator:=null;
  end loop;
  assert operator is not null,'No authorized Warehouse test operator exists.';
  assert not has_function_privilege('anon','public.factory_agentship_fulfilment(text,uuid,jsonb)','execute');
  assert not has_function_privilege('anon','public.factory_courier_options()','execute');
  assert has_function_privilege('authenticated','public.factory_courier_options()','execute');
  assert (select count(distinct id) from public.factory_courier_options())=14;
  assert not has_function_privilege('anon','public.factory_finished_good_dispatch_methods(uuid[])','execute');
  assert not has_function_privilege('service_role','public.factory_finished_good_dispatch_methods(uuid[])','execute');
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  begin
    perform public.factory_finished_good_dispatch_methods(array[]::uuid[]);
    raise exception 'Non-staff access was unexpectedly allowed.';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',operator_auth::text,true);
  begin
    perform public.factory_finished_good_dispatch_methods(array_fill(gen_random_uuid(), array[101]));
    raise exception 'Unbounded method request was unexpectedly allowed.';
  exception when invalid_parameter_value then null;
  end;
  insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,
    opening_qty,current_balance,batch_no,manufacturing_date,expiry_date)
  select sku,g.storage_location_id,'adjustment',40,40,label,day,day+1 from public.factory_finished_goods g where id=sku;
  update public.factory_finished_goods set current_balance=current_balance+40 where id=sku;
  select current_balance into original_stock from public.factory_finished_goods where id=sku;
  assert original_stock>=7;
  for channel,shipping_method in select * from (values
    ('direct','delivery'),('referral','delivery'),('wholesale','delivery'),
    ('dropshipping','delivery'),('consignment','delivery'),('direct','pickup'),('consignment','pickup'),
    ('unpaid','delivery'),('cancelled','delivery')) modes(channel,method)
  loop
    source:=gen_random_uuid();
    ref:=case channel when 'direct' then 'ID-' when 'dropshipping' then 'AG-D-'
      when 'consignment' then 'AG-C-' else 'AG-W-' end ||
      (880000000+floor(random()*9999999)::integer)::text;
    insert into factory_agent_programme.trade_orders(id,programme_id,agent_id,customer_id,customer_snapshot,
      mode,number,policy_id,quantity,amount,submission_request,submission_input,created_at,updated_at)
    values(source,seed.programme_id,case when channel='direct' then null else member.id end,
      coalesce(case when channel not in ('direct','referral') then member.customer_id end,seed.customer_id),
      case when channel in ('direct','referral') then jsonb_build_object('name',label,'email','qa@example.test') end,
      case when channel in ('unpaid','cancelled') then 'wholesale' else channel end,ref,seed.policy_id,1,seed.amount,
      gen_random_uuid(),'{}',now(),now());
    insert into factory_agent_programme.trade_order_items(order_id,sku_id,quantity,unit_price,price_snapshot)
      select source,sku,1,i.unit_price,i.price_snapshot
      from factory_agent_programme.trade_order_items i where i.order_id=seed.id;
    insert into factory_agent_programme.trade_fulfilments(order_id,snapshot,delivery_fee)
    values(source,case shipping_method when 'pickup' then jsonb_build_object('method','pickup','pickup',jsonb_build_object(
      'name','QA collection','address','QA controlled fixture','hours','Test only','contact','Test only')) else
      '{"method":"delivery","delivery_rule":"free","address":{"recipient":"QA recipient","phone":"0123456789","line1":"QA street fixture","line2":"","postcode":"50000","city":"Kuala Lumpur","state":"Kuala Lumpur"}}'::jsonb end,0);
    if channel='dropshipping' then
      update factory_agent_programme.trade_fulfilments
      set recipient_lookup_hash=extensions.digest(decode(recipient_token,'hex'),'sha256') where order_id=source;
    end if;
    update factory_agent_programme.trade_orders set status='approved' where id=source;
    if channel not in ('unpaid','consignment') then
      insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence,reviewed_at,reviewed_by,amount,method)
      values(seed.programme_id,source,gen_random_uuid(),'verified','QA only','Rollback proof',now(),operator,seed.amount,'bank_transfer');
    end if;
    detail:=public.factory_agentship_fulfilment('detail',source);
    if channel='unpaid' then
      assert detail->>'blocked' like '%payment%';
      begin
        perform public.factory_agentship_fulfilment('prepare',source);
        raise exception 'Unpaid order could be prepared';
      exception when sqlstate '55000' then null;
      end;
      continue;
    end if;
    if detail->>'blocked' is not null then raise exception 'Unexpected % eligibility error: %',channel,detail->>'blocked'; end if;
    filters:=jsonb_build_object('search',lower(ref),'mode',detail->>'mode','method',shipping_method,'progress','pending');
    assert public.factory_agentship_fulfilment('queue',null,filters)#>>'{items,0,id}'=source::text,
      'Combined case-insensitive search and filters excluded an eligible source';
    assert public.factory_agentship_fulfilment('queue',null,filters||'{"offset":25}')#>'{items}'='[]',
      'Queue ignored offset';
    assert public.factory_agentship_fulfilment('queue',null,filters||jsonb_build_object('method',
      case shipping_method when 'pickup' then 'delivery' else 'pickup' end))#>'{items}'='[]',
      'Queue ignored delivery method';
    assert public.factory_agentship_fulfilment('queue',null,filters||jsonb_build_object('mode',
      case channel when 'direct' then 'wholesale' else 'direct' end))#>'{items}'='[]',
      'Queue ignored sales channel';
    detail:=public.factory_agentship_fulfilment('prepare',source);
    draft:=(detail#>>'{dispatch,id}')::uuid;
    assert draft is not null and detail->>'progress'='preparing';
    assert public.factory_agentship_fulfilment('queue',null,filters)#>'{items}'='[]','Pending filter still showed prepared order';
    assert public.factory_agentship_fulfilment('queue',null,filters||'{"progress":"preparing"}')#>>'{items,0,id}'=source::text;
    assert public.factory_agentship_fulfilment('prepare',source)#>>'{dispatch,id}'=draft::text,'Duplicate draft';
    assert (public.factory_get_finished_good_dispatch_result(draft)#>>'{items,0,quantity}')::numeric=1;
    begin
      perform public.factory_complete_finished_good_dispatch(draft);
      raise exception 'Packing verification was bypassed';
    exception when others then
      if sqlerrm='Packing verification was bypassed' then raise; end if;
    end;
    if channel='cancelled' then
      update factory_agent_programme.trade_orders set status='cancelled' where id=source;
      assert (select status from public.factory_finished_good_dispatches where id=draft)='cancelled';
      assert not exists(select from public.factory_product_stock_movements where reference_id=draft);
      continue;
    end if;
    select (x->>'batch_id')::uuid into batch from jsonb_array_elements(
      public.factory_finished_good_batch_availability_data(sku,draft,day)->'batches') x
      where (x->>'available_qty')::numeric>=1 and (channel<>'consignment' or x->>'expiry_date' is not null)
      order by (x->>'expiry_date')::date nulls last,x->>'manufacturing_date',x->>'batch_id' limit 1;
    assert batch is not null,'No eligible batch is available for '||channel||' '||shipping_method;
    pick:=jsonb_build_array(jsonb_build_object('finished_good_id',sku,'quantity',1,'allocations',
      jsonb_build_array(jsonb_build_object('batch_balance_id',batch,'quantity',1))));
    begin
      perform public.factory_agentship_fulfilment('pack',source,jsonb_build_object(
        'updated_at',detail#>>'{dispatch,updated_at}','items',jsonb_set(pick,'{0,allocations,0,quantity}',to_jsonb(999999))));
      raise exception 'An over-allocated batch was accepted';
    exception when others then
      if sqlerrm='An over-allocated batch was accepted' then raise; end if;
    end;
    select current_balance into prior_stock from public.factory_finished_goods where id=sku;
    detail:=public.factory_agentship_fulfilment('pack',source,jsonb_build_object('updated_at',detail#>>'{dispatch,updated_at}','items',pick));
    assert detail->>'progress'='packed';
    assert public.factory_agentship_fulfilment('queue',null,filters||'{"progress":"packed"}')#>>'{items,0,id}'=source::text;
    begin
      perform public.factory_agentship_fulfilment('reopen',source,jsonb_build_object('updated_at','2000-01-01T00:00:00Z'));
      raise exception 'A stale preparation revision was accepted';
    exception when serialization_failure then null;
    end;
    if shipping_method='pickup' then
      detail:=public.factory_agentship_fulfilment('ready',source,jsonb_build_object('updated_at',detail#>>'{dispatch,updated_at}'));
      assert detail->>'progress'='ready_for_collection';
      assert public.factory_agentship_fulfilment('queue',null,filters||'{"progress":"ready_for_collection"}')#>>'{items,0,id}'=source::text;
      assert (factory_agent_programme.trade_order_json(source,true)->>'fulfilment_status')='ready_for_collection';
      assert (select current_balance from public.factory_finished_goods where id=sku)=prior_stock;
      assert not exists(select from public.factory_product_stock_movements where reference_id=draft);
    end if;
    carrier_data:=case
      when shipping_method='pickup' then '{}'
      when channel='wholesale' then '{"carrier_id":"own_delivery"}'
      when channel='dropshipping' then '{"carrier_id":"other","carrier":" QA Courier ","tracking_reference":"QA-TRACK-1"}'
      when channel='referral' then '{"carrier_id":"dhl_ecommerce","tracking_reference":"QA-TRACK-1"}'
      when channel='consignment' then '{"carrier":"QA Legacy Courier","tracking_reference":"QA-TRACK-1"}'
      else '{"carrier_id":"jt_express","carrier":"Ignored override","tracking_reference":"QA-TRACK-1"}'
    end;
    if shipping_method='delivery' then
      begin
        perform public.factory_agentship_fulfilment('complete',source,jsonb_build_object(
          'updated_at',detail#>>'{dispatch,updated_at}','carrier_id','other','carrier',E' \t '));
        raise exception 'Other was accepted without a courier name.';
      exception when invalid_parameter_value then null;
      end;
      begin
        perform public.factory_agentship_fulfilment('complete',source,jsonb_build_object(
          'updated_at',detail#>>'{dispatch,updated_at}','carrier_id','unknown','carrier','Fake courier'));
        raise exception 'An unknown courier identifier was accepted.';
      exception when invalid_parameter_value then null;
      end;
      assert not exists(select from public.factory_product_stock_movements where reference_id=draft);
    end if;
    response:=public.factory_agentship_fulfilment('complete',source,carrier_data||jsonb_build_object('updated_at',detail#>>'{dispatch,updated_at}'));
    assert response#>>'{dispatch,id}'=draft::text and response#>>'{dispatch,status}'='completed';
    assert (select method from public.factory_finished_good_dispatch_methods(array[draft, gen_random_uuid()]))=shipping_method,
      'History did not return the linked method, or exposed an unrelated row';
    assert (select current_balance from public.factory_finished_goods where id=sku)=prior_stock-1;
    assert (select count(*) from public.factory_product_stock_movements where reference_id=draft and quantity=-1)=1;
    assert (public.factory_finished_good_stock_capacity(sku,null,day,source)->>'own_reserved_quantity')::numeric=0;
    assert (select dispatch_id from factory_agent_programme.trade_orders where id=source)=draft;
    assert response->>'status'=case when shipping_method='pickup' and channel<>'consignment' then 'delivered' else 'dispatched' end;
    if shipping_method='pickup' then
      assert response->>'progress'='collected' and response->>'carrier' is null and response->>'carrier_id' is null;
    else
      assert response->>'carrier_id' is not distinct from (carrier_data->>'carrier_id');
      assert response->>'carrier'=case channel when 'wholesale' then 'Own Delivery'
        when 'dropshipping' then 'QA Courier' when 'referral' then 'DHL eCommerce'
        when 'consignment' then 'QA Legacy Courier' else 'J&T Express' end;
      assert response->>'tracking_reference' is not distinct from (carrier_data->>'tracking_reference');
      assert factory_agent_programme.trade_order_json(source,true)->>'carrier'=response->>'carrier';
      assert factory_agent_programme.trade_order_json(source,false)->>'carrier'=response->>'carrier';
      if channel in ('direct','referral') then
        assert factory_agent_programme.customer_referral_receipt(source)->>'carrier'=response->>'carrier';
      end if;
      if channel='dropshipping' then
        assert public.factory_agentship_recipient_delivery(source,recipient_token)->>'carrier'='QA Courier';
        assert public.factory_agentship_recipient_delivery(source,recipient_token)->>'tracking_reference'='QA-TRACK-1';
      end if;
      if channel='direct' then
        begin
          perform public.factory_agentship_trade_admin(seed.programme_id,'order_tracking_update',
            jsonb_build_object('id',source,'request_id',gen_random_uuid(),'carrier_id','skynet'));
          raise exception 'Tracking edit accepted a missing reference.';
        exception when invalid_parameter_value then null;
        end;
        response:=public.factory_agentship_trade_admin(seed.programme_id,'order_tracking_update',
          jsonb_build_object('id',source,'request_id',gen_random_uuid(),'carrier_id','skynet','tracking_reference','QA-TRACK-2'));
        assert response->>'carrier'='Skynet' and response->>'carrier_id'='skynet' and response->>'tracking_reference'='QA-TRACK-2';
        assert factory_agent_programme.customer_referral_receipt(source)->>'carrier'='Skynet';
      end if;
    end if;
    assert public.factory_agentship_fulfilment('complete',source,carrier_data)#>>'{dispatch,id}'=draft::text;
    assert (select count(*) from public.factory_product_stock_movements where reference_id=draft and quantity=-1)=1;
  end loop;
  assert (select current_balance from public.factory_finished_goods where id=sku)=original_stock-7;
end
$test$;
select 'Wholesale, Consignment, Dropshipping, Direct, Affiliate and both pickup paths passed' as result;
