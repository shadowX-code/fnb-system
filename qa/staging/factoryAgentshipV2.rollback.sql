-- All synthetic records roll back before the optional UI evidence is returned.
create or replace function pg_temp.verify_agentship_v2() returns jsonb language plpgsql as $$
declare
  v_admin uuid;
  v_employee uuid;
  v_customer uuid;
  v_sku uuid;
  v_entity uuid;
  v_slug text := 'qa-earnings-'||left(gen_random_uuid()::text,8);
  v_programme uuid;
  v_other uuid;
  v_agent uuid := gen_random_uuid();
  v_agent_two uuid := gen_random_uuid();
  v_issuer text := 'https://qa-agent-fixture.example.test/';
  v_subject text := gen_random_uuid()::text;
  v_subject_two text := gen_random_uuid()::text;
  v_agreement uuid;
  v_policy uuid;
  v_terms jsonb;
  v_month date := (date_trunc('month',factory_agent_programme.business_day(clock_timestamp()))-interval '3 months')::date;
  v_at timestamptz := ((v_month+10)::timestamp at time zone 'Asia/Kuala_Lumpur');
  v_month_label text := to_char(v_month,'YYYY-MM');
  v_next_label text := to_char(v_month+interval '1 month','YYYY-MM');
  v_later_label text := to_char(v_month+interval '2 months','YYYY-MM');
  v_dispatch uuid;
  v_order uuid;
  v_item uuid;
  v_wholesale_order uuid;
  v_wholesale_item uuid;
  v_sale uuid;
  v_settlement uuid;
  v_mode text;
  v_quantity integer;
  v_unit numeric;
  v_details jsonb;
  v_args jsonb;
  v_request uuid := gen_random_uuid();
  v_statement uuid;
  v_commission uuid;
  v_ref_code text;
  v_two_code text;
  v_retail uuid;
  v_notice uuid;
  v_lookup text := replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  v_label text := 'QA earnings '||left(gen_random_uuid()::text,12);

  captured jsonb; child uuid:=gen_random_uuid(); grandchild uuid:=gen_random_uuid(); app uuid;
  invitation text; profile_data jsonb:='{"kind":"individual","contact_name":"QA partner","sales_channels":["Online"]}';
  rates numeric[]:=array[0,1,1,1,1,2,2,3]; packs int[]:=array[9,10,99,100,499,500,999,1000];
  idx int; facts jsonb; generated uuid; count_before int; first_policy uuid; args jsonb;
begin
 begin
  select e.auth_user_id,e.id into strict v_admin,v_employee from public.employees e join public.roles r on r.id=e.role_id
    where e.auth_user_id is not null and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
      and lower(r.name) in ('owner','admin') order by e.id limit 1;
  insert into public.factory_customers(customer_name,status) values(v_label||' buyer','active') returning id into v_customer;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,pack_size_qty,pack_size_uom,base_qty,base_uom)
    values('QA Sambal retail pack','QA-V2-'||v_slug,'active','Pack','Packs',0,120,'g',0.12,'kg') returning id into v_sku;
  assert factory_agent_programme.is_idamans_retail_pack((select s from public.factory_finished_goods s where id=v_sku));
  insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values('QA partner operator',v_slug,'Staging fixture',v_employee,v_employee) returning id into v_entity;
  assert not has_function_privilege('anon','public.factory_agent_referral_storefront(text,text,text,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.factory_agent_referral_storefront(text,text,text,jsonb)','EXECUTE');
  assert has_function_privilege('service_role','public.factory_agent_referral_storefront(text,text,text,jsonb)','EXECUTE');
  assert not has_table_privilege('authenticated','factory_agent_programme.earnings_statements','SELECT');
  assert not has_table_privilege('service_role','factory_agent_programme.referral_checkouts','SELECT');

  insert into factory_agent_programme.programmes(slug) values(v_slug) returning id into v_programme;
  insert into factory_agent_programme.programmes(slug) values(v_slug||'-other') returning id into v_other;
  insert into factory_agent_programme.agents(programme_id,id,customer_id,status,profile)
    values(v_programme,v_agent,v_customer,'active','{"kind":"individual","contact_name":"Aina Rahman (QA)","sales_channels":["Online","Retail"],"phone":"+60000000001","email":"qa1@example.test"}'),
      (v_programme,v_agent_two,null,'active','{"contact_name":"QA earning Agent Two"}');
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
    values(v_programme,v_agent,v_issuer,v_subject,true),(v_programme,v_agent_two,v_issuer,v_subject_two,true);
  insert into factory_agent_programme.agreements(programme_id,version,title,terms,effective_from,published_at,published_by)
    values(v_programme,1,'QA synthetic agreement','Isolated test terms only.',v_month,v_at,v_employee) returning id into v_agreement;
  insert into factory_agent_programme.agreement_acceptances(programme_id,agent_id,agreement_id,issuer,subject,accepted_at)
    values(v_programme,v_agent,v_agreement,v_issuer,v_subject,v_at),
      (v_programme,v_agent_two,v_agreement,v_issuer,v_subject_two,v_at);

  v_terms:=factory_agent_programme.defaults();
  -- Set scenario inputs explicitly so later draft edits cannot change the fixture's expected results.
  v_terms:=v_terms||'{"agent_referral":{"minimum_personal_packs":10,"wholesale_sell_through":true},"referral_rebate":false,"defaults":{"wholesale":{"kind":"percentage","value":20},"consignment":{"kind":"percentage","value":15},"referral":{"kind":"percentage","value":15}},"tiers":[{"key":"starter","name":"Starter","minimum_packs":0,"rebate_percent":0,"agent_referral_percent":1,"consignment_limit_packs":20},{"key":"silver","name":"Silver","minimum_packs":100,"rebate_percent":2,"agent_referral_percent":1,"consignment_limit_packs":50},{"key":"gold","name":"Gold","minimum_packs":500,"rebate_percent":4,"agent_referral_percent":2,"consignment_limit_packs":150},{"key":"platinum","name":"Platinum","minimum_packs":1000,"rebate_percent":5,"agent_referral_percent":3,"consignment_limit_packs":300}]}'::jsonb;
  v_terms := jsonb_set(v_terms,'{products}',jsonb_build_array(jsonb_build_object('sku_id',v_sku,'reference_price',20,'overrides','{}'::jsonb)));
  perform factory_agent_programme.validate_settings(v_terms);
  begin
    perform factory_agent_programme.validate_settings(v_terms || '{"rebate_tier_basis":"invalid"}');
    raise exception 'Invalid tier basis accepted';
  exception when invalid_parameter_value then null;
  end;
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings)
    values(v_programme,1,'QA synthetic programme',v_entity,v_month,v_terms) returning id into v_policy;
  insert into factory_agent_programme.policy_products(policy_id,sku_id,sku_snapshot,reference_price,overrides)
    values(v_policy,v_sku,jsonb_build_object('id',v_sku,'name','QA Sambal retail pack','code','QA-PACK','sachets_per_pack',6,'grams_per_sachet',20),20,'{}');
  update factory_agent_programme.policies set published_at=v_at,published_by=v_employee,operator_snapshot='{"name":"QA operator"}' where id=v_policy;

  foreach v_mode in array array['wholesale','referral','consignment'] loop
    v_quantity := case v_mode when 'wholesale' then 40 when 'referral' then 10 else 30 end;
    v_unit := case v_mode when 'wholesale' then 16 when 'referral' then 20 else 17 end;
    insert into public.factory_finished_good_dispatches(dispatch_no,dispatch_date,customer_name,customer_id,status,completed_at)
      values(v_label||' '||v_mode,v_month+10,v_label,v_customer,'completed',v_at) returning id into v_dispatch;
    insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,customer_snapshot,mode,number,status,policy_id,quantity,
      amount,submission_request,submission_input,dispatch_id,created_at,updated_at,delivered_at,received_at)
      values(v_programme,v_agent,v_customer,case when v_mode='referral' then '{"name":"QA buyer"}'::jsonb end,
        v_mode,v_label||' '||v_mode,case when v_mode='consignment' then 'received' else 'delivered' end,
        v_policy,v_quantity,v_unit*v_quantity,gen_random_uuid(),'{}',v_dispatch,v_at,v_at,
        case when v_mode<>'consignment' then v_at end,case when v_mode='consignment' then v_at end) returning id into v_order;
    insert into factory_agent_programme.trade_order_items(order_id,sku_id,quantity,unit_price,price_snapshot)
      values(v_order,v_sku,v_quantity,v_unit,factory_agent_programme.resolve_price(v_programme,v_sku,v_mode,v_at,null)) returning id into v_item;
    if v_mode='consignment' then
      insert into factory_agent_programme.trade_settlements(programme_id,agent_id,number,status,amount,due_date,created_by,settled_at)
        values(v_programme,v_agent,v_label,'settled',204,v_month+17,v_employee,v_at) returning id into v_settlement;
      insert into factory_agent_programme.trade_events(order_id,kind,status,amount,due_date,settlement_id,created_at,reviewed_at,reviewed_by)
        values(v_order,'sale','approved',204,v_month+17,v_settlement,v_at,v_at,v_employee) returning id into v_sale;
      insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(v_sale,v_item,12);
      insert into factory_agent_programme.trade_events(order_id,kind,status,amount,due_date,created_at,reviewed_at,reviewed_by)
        values(v_order,'sale','approved',102,v_month+17,v_at,v_at,v_employee) returning id into v_sale;
      insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(v_sale,v_item,6);
    else
      insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence,reviewed_at,reviewed_by)
        values(v_programme,v_order,gen_random_uuid(),'verified',v_label,'Simulated payment evidence',v_at,v_employee);
      if v_mode='wholesale' then v_wholesale_order:=v_order; v_wholesale_item:=v_item; end if;
    end if;
  end loop;


  first_policy:=v_policy;
  for idx in 1..array_length(packs,1) loop
    assert factory_agent_programme.agent_referral_rate(v_terms,packs[idx])=rates[idx];
  end loop;
  assert factory_agent_programme.verified_personal_packs(v_programme,v_agent,v_month)=22; -- excludes 40 wholesale and six sold/unpaid
  assert factory_agent_programme.earnings_tier(v_terms,99)->>'name'='Starter';
  assert factory_agent_programme.earnings_tier(v_terms,100)->>'name'='Silver';
  assert factory_agent_programme.earnings_tier(v_terms,500)->>'name'='Gold';
  assert factory_agent_programme.earnings_tier(v_terms,1000)->>'name'='Platinum';
  assert not has_table_privilege('service_role','factory_agent_programme.referral_clearances','INSERT');
  assert not has_table_privilege('authenticated','factory_agent_programme.agent_attributions','UPDATE');
  begin
   perform public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','agent_invitation','{}');
   raise exception 'Uncleared invitation accepted';
  exception when sqlstate '55000' then null; end;
  insert into factory_agent_programme.referral_clearances values(v_policy,v_at-interval '1 day','Fixture verified sales','Fixture net product basis','Fixture approval only');
  invitation:=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','agent_invitation','{}')->>'code';
  assert invitation~'^a-[a-f0-9]{32}$';
  args:=profile_data||jsonb_build_object('invitation_code',invitation,'accepted',true,'agreement_id',v_agreement);
  app:=(public.factory_agent_portal_v1(v_slug,v_issuer,'new-partner','child@example.test','register',args)->>'application_id')::uuid;
  assert (public.factory_agent_portal_v1(v_slug,v_issuer,'new-partner','child@example.test','register',args)->>'application_id')::uuid=app;
  begin
   perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','register',args);
   raise exception 'Self invitation accepted';
  exception when sqlstate '55000' then null; end;
  begin
   perform public.factory_agent_portal_v1(v_slug||'-other',v_issuer,'other','other@example.test','register',args);
   raise exception 'Foreign invitation accepted';
  exception when invalid_parameter_value then null; end;
  begin
   perform public.factory_agent_portal_v1(v_slug,v_issuer,'new-partner','child@example.test','register',args||'{"invitation_code":"different"}');
   raise exception 'Referral reassigned';
  exception when sqlstate '55000' then null; end;
  insert into factory_agent_programme.agents(programme_id,id,application_id,status) values(v_programme,grandchild,app,'active');
  -- Historic synthetic cohort to exercise a closed statement. No live admissions are backdated.
  insert into factory_agent_programme.applications(programme_id,issuer,subject,profile,submitted_at)
   values(v_programme,v_issuer,'historic-child',profile_data,v_at-interval '2 days') returning id into app;
  insert into factory_agent_programme.agent_attributions values(v_programme,app,v_agent,v_at-interval '2 days');
  insert into factory_agent_programme.agents(programme_id,id,application_id,status) values(v_programme,child,app,'active');
  update factory_agent_programme.trade_orders set agent_id=child where id=v_wholesale_order;
  assert factory_agent_programme.verified_personal_packs(v_programme,child,v_month)=0;
  assert factory_agent_programme.earnings_snapshot(v_programme,v_agent,v_month,'agent_referral')='[]';
  args:=jsonb_build_object('id',v_wholesale_order,'line_id',v_wholesale_item,'reference','QA paid invoice','sold_on',factory_agent_programme.business_day(v_at),'packs',40,'evidence','QA marketplace ledger');
  facts:=factory_agent_programme.retail_command(v_programme,child,null,'retail_submit',args,v_at);
  assert factory_agent_programme.verified_personal_packs(v_programme,child,v_month)=0;
  perform factory_agent_programme.retail_command(v_programme,null,v_employee,'retail_approve',args||jsonb_build_object('receipt_id',facts->'id','verified_reference','QA seller invoice 40','reason','Verified against fixture ledger'),v_at);
  assert factory_agent_programme.verified_personal_packs(v_programme,child,v_month)=40;
  facts:=factory_agent_programme.earnings_snapshot(v_programme,v_agent,v_month,'agent_referral');
  assert jsonb_array_length(facts)=1 and (facts#>>'{0,amount}')::numeric=6.40;
  assert factory_agent_programme.earnings_snapshot(v_programme,v_agent_two,v_month,'agent_referral')='[]';
  update factory_agent_programme.agents set tier_key='platinum' where programme_id=v_programme and id=v_agent;
  assert (factory_agent_programme.earnings_snapshot(v_programme,v_agent,v_month,'agent_referral')#>>'{0,rate}')::numeric=1;
  assert (public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','consignment_list','{}')->>'limit_packs')::numeric=0;
  args:=jsonb_build_object('sku_id',v_sku,'wholesale',0,'consignment',1,'customer_referral',0,'active_agents',0,'average_packs',0,'direct_mode','wholesale');
  begin
    perform public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','simulate',args);
    raise exception 'Unapproved personal consignment quote';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','simulate',args||'{"consignment":0,"direct_mode":"consignment","active_agents":1,"average_packs":1}');
    raise exception 'Unapproved direct consignment quote';
  exception when invalid_parameter_value then null; end;
  update factory_agent_programme.agents set consignment_approval='approved',consignment_limit_packs=45 where programme_id=v_programme and id=v_agent;
  facts:=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','consignment_list','{}');
  assert (facts->>'limit_packs')::int=45 and (facts#>>'{exposure_breakdown,sold_unpaid}')::int=6;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  args:=jsonb_build_object('kind','agent_referral','agent_id',v_agent,'month',v_month_label);
  generated:=(public.factory_agentship_earnings_admin(v_programme,'earnings_generate',args)->>'id')::uuid;
  assert (public.factory_agentship_earnings_admin(v_programme,'earnings_generate',args)->>'id')::uuid=generated;
  assert public.factory_agentship_earnings_admin(v_programme,'earnings_approve',jsonb_build_object('id',generated))->>'status'='approved';
  assert public.factory_agentship_earnings_admin(v_programme,'earnings_settle',jsonb_build_object('id',generated,'reference',v_label))->>'status'='settled';
  assert factory_agent_programme.earnings_snapshot(v_programme,v_agent,(v_month+interval '1 month')::date,'agent_referral')='[]';
  insert into factory_agent_programme.trade_events(order_id,kind,status,created_at,reviewed_at,reviewed_by)
   values(v_wholesale_order,'return','approved',v_at,v_at,v_employee) returning id into v_sale;
  insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(v_sale,v_wholesale_item,5);
  assert (factory_agent_programme.earnings_snapshot(v_programme,v_agent,(v_month+interval '1 month')::date,'agent_referral')#>>'{0,amount}')::numeric=-0.80;
  args:=jsonb_build_object('sku_id',v_sku,'wholesale',100,'consignment',5,'customer_referral',5,'active_agents',2,'average_packs',10,'direct_mode','wholesale');
  select count(*) into count_before from factory_agent_programme.earnings_statements where programme_id=v_programme;
  facts:=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','simulate',args);
  assert facts->>'rank'='Silver' and (facts->>'verified_packs')::int=10 and (facts->>'rebate')::numeric=33.70
   and (facts->>'resale_margin')::numeric=415 and (facts->>'customer_commission')::numeric=15 and (facts->>'agent_commission')::numeric=3.20;
  assert (select count(*) from factory_agent_programme.earnings_statements where programme_id=v_programme)=count_before;
  -- Current-month sales exercise the dashboard separately from the settled historical cohort.
  foreach v_mode in array array['wholesale','referral'] loop
    v_quantity:=case v_mode when 'wholesale' then 28 else 14 end;
    v_unit:=case v_mode when 'wholesale' then 16 else 20 end;
    insert into public.factory_finished_good_dispatches(dispatch_no,dispatch_date,customer_name,customer_id,status,completed_at)
      values(v_label||' current '||v_mode,current_date,v_label,v_customer,'completed',clock_timestamp()) returning id into v_dispatch;
    insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,customer_snapshot,mode,number,status,policy_id,
      quantity,amount,submission_request,submission_input,dispatch_id,created_at,updated_at,delivered_at)
      values(v_programme,v_agent,v_customer,case when v_mode='referral' then '{"name":"QA buyer"}'::jsonb end,v_mode,
      'QA-'||upper(left(v_mode,1))||'-0042','delivered',v_policy,v_quantity,v_quantity*v_unit,gen_random_uuid(),'{}',v_dispatch,clock_timestamp(),clock_timestamp(),clock_timestamp())
      returning id into v_order;
    insert into factory_agent_programme.trade_order_items(order_id,sku_id,quantity,unit_price,price_snapshot) values(v_order,v_sku,v_quantity,v_unit,
      factory_agent_programme.resolve_price(v_programme,v_sku,v_mode,clock_timestamp(),null));
    insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence,reviewed_at,reviewed_by)
      values(v_programme,v_order,gen_random_uuid(),'verified',v_label,'QA only',clock_timestamp(),v_employee);
  end loop;
  select i.id,i.order_id into v_item,v_order from factory_agent_programme.trade_order_items i join factory_agent_programme.trade_orders o on o.id=i.order_id
   where o.programme_id=v_programme and o.agent_id=v_agent and o.mode='wholesale';
  args:=jsonb_build_object('id',v_order,'line_id',v_item,'reference','QA-shop-907','packs',10,'sold_on',factory_agent_programme.business_day(now()),'evidence','QA paid shop ledger 907','request_id',gen_random_uuid());
  facts:=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','retail_submit',args);
  assert facts=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','retail_submit',args);
  v_retail:=(facts->>'id')::uuid;
  begin
   perform public.factory_agentship_portal(v_slug,v_issuer,v_subject_two,'qa2@example.test','trade','retail_submit',args||jsonb_build_object('request_id',gen_random_uuid()));
   raise exception 'Foreign retail evidence accepted';
  exception when no_data_found or insufficient_privilege then null; end;
  perform public.factory_agentship_trade_admin(v_programme,'retail_approve',jsonb_build_object('id',v_order,'receipt_id',v_retail,'verified_reference','QA seller 907','reason','Confirmed against redacted invoice','request_id',gen_random_uuid()));
  perform public.factory_agentship_trade_admin(v_programme,'retail_refund',jsonb_build_object('id',v_order,'receipt_id',v_retail,'packs',2,'reason','Two packs credited','request_id',gen_random_uuid()));
  assert (select quantity_packs from factory_agent_programme.retail_evidence where source_id=v_retail)=8;
  begin
   perform public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','retail_submit',args||jsonb_build_object('packs',28,'reference','QA over-claim','request_id',gen_random_uuid()));
   raise exception 'Excess stock accepted';
  exception when sqlstate '55000' then null; end;
  facts:=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','retail_submit',
    args||jsonb_build_object('packs',1,'reference','Alternate agent label','request_id',gen_random_uuid()));
  begin
   perform public.factory_agentship_trade_admin(v_programme,'retail_approve',jsonb_build_object('id',v_order,'receipt_id',facts->'id','reason','QA duplicate',
    'verified_reference','  qa SELLER 907 ','request_id',gen_random_uuid()));
   raise exception 'Duplicate verified sale accepted';
  exception when unique_violation then null; end;
  perform public.factory_agentship_trade_admin(v_programme,'retail_reject',jsonb_build_object('id',v_order,'receipt_id',facts->'id','reason','Duplicate external receipt','request_id',gen_random_uuid()));
  assert exists(select from jsonb_array_elements(public.factory_agentship_trade_admin(v_programme,'order_detail',jsonb_build_object('id',v_order))->'retail_receipts') r where r->>'verified_reference'='QA seller 907');
  assert not exists(select from jsonb_array_elements(public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','order_detail',jsonb_build_object('id',v_order))->'retail_receipts') r where r->>'verified_reference' is not null);
  captured:=jsonb_build_object('retail_detail',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','order_detail',jsonb_build_object('id',v_order)));
  perform public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','referral_link','{}');
  captured:=captured||jsonb_build_object('session',public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','session'),
   'workspace',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','workspace','overview'),
   'earnings',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','earnings_dashboard'),
   'profile',public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','profile'),
   'agreement',public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','agreement'),
   'policy',public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','policy'),
   'catalogue',public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','catalogue'),
   'pricing',public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,'qa1@example.test','pricing',jsonb_build_object('sku_id',v_sku)),
   'order_list',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','order_list'),
   'consignment_list',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','consignment_list'),
   'consignment_settlement_list',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade','consignment_settlement_list'),
   'earnings_statement',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','earnings_statement',jsonb_build_object('id',generated)),
   'simulate',facts,'scenario_inputs',args);
  foreach v_mode in array array['order','consignment','consignment_settlement'] loop
    captured:=captured||jsonb_build_object(v_mode||'_detail',public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','trade',
      v_mode||'_detail',jsonb_build_object('id',captured#>>array[v_mode||'_list','items','0','id'])));
  end loop;
  assert (captured#>>'{catalogue,items,0,packaging,net_quantity}')::numeric=120 and captured#>>'{catalogue,items,0,packaging,net_uom}'='g';
  assert (captured#>>'{consignment_settlement_list,settled_total}')::numeric=204;
  assert captured#>'{catalogue,items,0,prices}'=captured#>'{pricing,items,0,prices}';
  for idx in 0..5 loop
    args:=jsonb_build_object('sku_id',v_sku,'direct_mode','wholesale','wholesale',case when idx>=1 then 100 else 0 end,
     'consignment',case when idx>=2 then 5 else 0 end,'customer_referral',case when idx>=3 then 5 else 0 end,
     'active_agents',case when idx>=4 then 2 else 0 end,'average_packs',case when idx>=5 then 10 else 0 end);
    captured:=captured||jsonb_build_object('example_'||idx,jsonb_build_object('input',args,'output',
      public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','simulate',args)));
  end loop;
  -- A second policy changes the price of a future transaction, never the snapshot of a completed one.
  v_terms:=jsonb_set(v_terms,'{tiers,0,pricing_percent}','{"wholesale":25,"referral":25}'::jsonb);
  perform factory_agent_programme.validate_settings(v_terms);
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings)
    values(v_programme,2,'QA future terms',v_entity,current_date+2,v_terms) returning id into v_policy;
  insert into factory_agent_programme.policy_products(policy_id,sku_id,sku_snapshot,reference_price,overrides)
   select v_policy,sku_id,sku_snapshot,reference_price,'{"referral":{"kind":"fixed","value":4}}' from factory_agent_programme.policy_products where policy_id=first_policy;
  update factory_agent_programme.policies set published_at=clock_timestamp(),published_by=v_employee,operator_snapshot='{"name":"QA operator"}' where id=v_policy;
  facts:=factory_agent_programme.resolve_price(v_programme,v_sku,'wholesale',clock_timestamp()+interval '3 days','starter');
  assert (facts->>'unit_amount')::numeric=15 and facts->>'rule_source'='rank_override';
  facts:=factory_agent_programme.resolve_price(v_programme,v_sku,'referral',clock_timestamp()+interval '3 days','starter');
  assert (facts->>'unit_amount')::numeric=4 and facts->>'rule_source'='product_override';
  assert (factory_agent_programme.resolve_price(v_programme,v_sku,'wholesale',v_at,'starter')->>'unit_amount')::numeric=16;
  assert not factory_agent_programme.referral_enabled(v_policy,clock_timestamp()+interval '3 days');
  -- Validate the owner's provisional price with the production resolver and calculator, isolated from the real draft.
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings)
   select v_programme,3,'Provisional-price fixture',v_entity,current_date+5,settings from factory_agent_programme.policies where id=first_policy returning id into v_policy;
  insert into factory_agent_programme.policy_products(policy_id,sku_id,sku_snapshot,reference_price,overrides)
   select v_policy,sku_id,sku_snapshot,13.90,'{}' from factory_agent_programme.policy_products where policy_id=first_policy;
  update factory_agent_programme.policies set published_at=clock_timestamp(),published_by=v_employee,operator_snapshot='{"name":"QA operator"}' where id=v_policy;
  args:=jsonb_build_object('sku_id',v_sku,'direct_mode','wholesale','wholesale',100,'verified_wholesale',0,'consignment',5,'customer_referral',5,'active_agents',2,'average_packs',10);
  facts:=factory_agent_programme.simulate(v_programme,v_agent,args,clock_timestamp()+interval '6 days');
  assert (facts->>'agent_commission')::numeric=0 and (facts->>'total')::numeric=322.27;
  captured:=captured||jsonb_build_object('provisional_inactive',facts);
  insert into factory_agent_programme.referral_clearances values(v_policy,clock_timestamp(),'Fixture only','Fixture only','Fixture only');
  facts:=factory_agent_programme.simulate(v_programme,v_agent,args,clock_timestamp()+interval '6 days');
  assert (facts->>'total')::numeric=324.49 and (facts->>'verified_packs')::int=10;
  captured:=captured||jsonb_build_object('provisional_cleared_fixture',facts);
  facts:=factory_agent_programme.simulate(v_programme,v_agent,args||'{"verified_wholesale":10,"consignment":0,"customer_referral":0}',clock_timestamp()+interval '6 days');
  assert (facts->>'qualified')::boolean and (facts->>'verified_packs')::int=10;
  begin
   perform factory_agent_programme.simulate(v_programme,v_agent,args||'{"verified_wholesale":101}',clock_timestamp()+interval '6 days');
   raise exception 'Simulator accepted more sell-through than delivered volume';
  exception when invalid_parameter_value then null; end;
  -- One physical unit can earn a fractional qualifying pack. Physical margins and
  -- commissions continue to use the number of goods actually sold.
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings)
   select v_programme,4,'Weighted unit fixture',v_entity,current_date+7,
    jsonb_set(settings,'{products,0,qualifying_packs_per_unit}','0.25') from factory_agent_programme.policies where id=first_policy returning id into v_policy;
  insert into factory_agent_programme.policy_products(policy_id,sku_id,sku_snapshot,reference_price,overrides)
   select v_policy,sku_id,sku_snapshot,13.90,'{}' from factory_agent_programme.policy_products where policy_id=first_policy;
  update factory_agent_programme.policies set published_at=clock_timestamp(),published_by=v_employee,operator_snapshot='{"name":"QA operator"}' where id=v_policy;
  facts:=factory_agent_programme.simulate(v_programme,v_agent,args,clock_timestamp()+interval '8 days');
  assert (facts->>'rank_packs')::numeric=26.25 and (facts->>'verified_packs')::numeric=2.5 and not (facts->>'qualified')::boolean;
  assert (facts->>'resale_margin')::numeric=288.40 and (facts->>'customer_commission')::numeric=10.45;
  assert (facts->>'rebate')::numeric=0 and facts->>'rank'='Starter';
  -- The same source cannot also reward the preceding generation.
  insert into factory_agent_programme.applications(programme_id,issuer,subject,profile,submitted_at)
   values(v_programme,v_issuer,'another-generation',profile_data,v_at-interval '1 day') returning id into app;
  insert into factory_agent_programme.agent_attributions values(v_programme,app,child,v_at-interval '1 day');
  insert into factory_agent_programme.agents(programme_id,id,application_id,status) values(v_programme,gen_random_uuid(),app,'active') returning id into grandchild;
  update factory_agent_programme.trade_orders set agent_id=grandchild where id=v_wholesale_order;
  assert not exists(select from factory_agent_programme.direct_reward_lines(v_programme,v_agent,v_month));
  raise exception using errcode='ZX001',message='Rollback isolated cohort';
 exception when sqlstate 'ZX001' then null;
 end;
 assert not exists(select from factory_agent_programme.programmes where id=v_programme);
 return captured;
end $$;
select pg_temp.verify_agentship_v2() as fixture;
