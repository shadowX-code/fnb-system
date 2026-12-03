-- Verify the earnings and referral public RPCs against an isolated synthetic programme.
-- Historical order/settlement evidence is seeded solely to cross the month boundary.
-- The fixture does not post warehouse movements or send email/payment requests.
begin;
do $$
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
begin
  select e.auth_user_id,e.id into strict v_admin,v_employee from public.employees e join public.roles r on r.id=e.role_id
    where e.auth_user_id is not null and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
      and lower(r.name) in ('owner','admin') order by e.id limit 1;
  select id into strict v_customer from public.factory_customers where status='active' limit 1;
  select id into strict v_sku from public.factory_finished_goods where status='active' limit 1;
  select id into strict v_entity from public.legal_entities where is_active limit 1;
  assert not has_function_privilege('anon','public.factory_agent_referral_storefront(text,text,text,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.factory_agent_referral_storefront(text,text,text,jsonb)','EXECUTE');
  assert has_function_privilege('service_role','public.factory_agent_referral_storefront(text,text,text,jsonb)','EXECUTE');
  assert not has_table_privilege('authenticated','factory_agent_programme.earnings_statements','SELECT');
  assert not has_table_privilege('service_role','factory_agent_programme.referral_checkouts','SELECT');

  insert into factory_agent_programme.programmes(slug) values(v_slug) returning id into v_programme;
  insert into factory_agent_programme.programmes(slug) values(v_slug||'-other') returning id into v_other;
  insert into factory_agent_programme.agents(programme_id,id,customer_id,status,profile)
    values(v_programme,v_agent,v_customer,'active','{"contact_name":"QA earning Agent One"}'),
      (v_programme,v_agent_two,null,'active','{"contact_name":"QA earning Agent Two"}');
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
    values(v_programme,v_agent,v_issuer,v_subject,true),(v_programme,v_agent_two,v_issuer,v_subject_two,true);
  insert into factory_agent_programme.agreements(programme_id,version,title,terms,effective_from,published_at,published_by)
    values(v_programme,1,'QA synthetic agreement','Isolated test terms only.',v_month,v_at,v_employee) returning id into v_agreement;
  insert into factory_agent_programme.agreement_acceptances(programme_id,agent_id,agreement_id,issuer,subject,accepted_at)
    values(v_programme,v_agent,v_agreement,v_issuer,v_subject,v_at),
      (v_programme,v_agent_two,v_agreement,v_issuer,v_subject_two,v_at);
  v_terms := jsonb_set(factory_agent_programme.defaults(),'{tiers,1,benefits}','["QA Silver benefit"]',true)
    || jsonb_build_object('rebate_tier_basis','monthly_volume');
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
    values(v_policy,v_sku,jsonb_build_object('id',v_sku,'name','QA product'),20,'{}');
  update factory_agent_programme.policies set published_at=v_at,published_by=v_employee,operator_snapshot='{"name":"QA operator"}' where id=v_policy;

  foreach v_mode in array array['wholesale','referral','consignment'] loop
    v_quantity := case v_mode when 'wholesale' then 40 when 'referral' then 10 else 30 end;
    v_unit := case v_mode when 'wholesale' then 14 when 'referral' then 20 else 15 end;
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
        values(v_programme,v_agent,v_label,'settled',180,v_month+17,v_employee,v_at) returning id into v_settlement;
      insert into factory_agent_programme.trade_events(order_id,kind,status,amount,due_date,settlement_id,created_at,reviewed_at,reviewed_by)
        values(v_order,'sale','approved',180,v_month+17,v_settlement,v_at,v_at,v_employee) returning id into v_sale;
      insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(v_sale,v_item,12);
      insert into factory_agent_programme.trade_events(order_id,kind,status,amount,due_date,created_at,reviewed_at,reviewed_by)
        values(v_order,'sale','approved',90,v_month+17,v_at,v_at,v_employee) returning id into v_sale;
      insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(v_sale,v_item,6);
    else
      insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence,reviewed_at,reviewed_by)
        values(v_programme,v_order,gen_random_uuid(),'verified',v_label,'Simulated payment evidence',v_at,v_employee);
      if v_mode='wholesale' then v_wholesale_order:=v_order; v_wholesale_item:=v_item; end if;
    end if;
  end loop;

  v_details:=factory_agent_programme.reward_month_activity(v_programme,
    jsonb_build_object('agent_id',v_agent,'detail',true),v_at);
  assert (v_details#>>'{items,0,packs}')::numeric=52
    and (v_details#>>'{items,0,commission}')::numeric=40
    and (v_details#>>'{items,0,rebate}')::numeric=14.80, 'Rank and reward forecasts must use the published eligibility and rates.';
  assert exists(select from jsonb_array_elements(v_details#>'{items,0,lines}') l
    where l->>'mode'='consignment' and l->>'order_id' is not null and l->>'reward_kind'='rank');

  -- The scheduled worker must wait for the Malaysia month boundary and can retry safely.
  perform factory_agent_programme.generate_scheduled_statement_drafts(
    ((v_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur')-interval '1 second',v_month);
  assert not exists(select from factory_agent_programme.earnings_statements where programme_id=v_programme);
  perform factory_agent_programme.generate_scheduled_statement_drafts(
    (v_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur',v_month);
  perform factory_agent_programme.generate_scheduled_statement_drafts(
    (v_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur',v_month);
  assert (select count(*) from factory_agent_programme.earnings_statements
    where programme_id=v_programme and status='draft' and created_by is null)=2;
  assert (select count(*) from factory_agent_programme.consignment_statement_drafts where programme_id=v_programme and status='draft')=1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.factory_agentship_earnings_admin(v_programme,'referral_settings',jsonb_build_object('customer_id',v_customer,'payment_instructions','QA simulated payment instructions'));
  perform public.factory_agentship_earnings_admin(v_programme,'material_save','{"title":"QA Retail Sheet","body":"QA instructions","url":"https://example.test/materials"}');
  v_args:=jsonb_build_object('family','rewards','month',v_month_label,'agent_id',v_agent);
  v_details:=public.factory_agentship_settlement_admin(v_programme,'generate',v_args);
  assert jsonb_array_length(v_details->'results')=2;
  select (r->>'id')::uuid into v_statement from jsonb_array_elements(v_details->'results') r where r->>'kind'='rebate';
  select (r->>'id')::uuid into v_commission from jsonb_array_elements(v_details->'results') r where r->>'kind'='commission';
  assert v_details=public.factory_agentship_settlement_admin(v_programme,'generate',v_args);
  v_details:=public.factory_agentship_settlement_admin(v_programme,'detail',jsonb_build_object('family','rewards','id',v_statement));
  assert (v_details->>'amount')::numeric=14.80 and jsonb_array_length(v_details->'lines')=2
    and v_details#>>'{lines,0,rank}'='Silver' and v_details#>>'{lines,0,policy_version}'='1';
  v_details:=public.factory_agentship_settlement_admin(v_programme,'detail',jsonb_build_object('family','rewards','id',v_commission));
  assert (v_details->>'amount')::numeric=40 and jsonb_array_length(v_details->'lines')=1;
  begin
    perform public.factory_agentship_settlement_admin(v_programme,'generate',v_args||jsonb_build_object('month',to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM')));
    raise exception 'Open month generated.';
  exception when invalid_parameter_value then null;
  end;
  v_args := jsonb_build_object('id',v_commission,'amount',1.25,'reason','QA manual adjustment','request_id',v_request);
  assert (public.factory_agentship_earnings_admin(v_programme,'earnings_adjust',v_args)->>'amount')::numeric=41.25;
  assert (public.factory_agentship_earnings_admin(v_programme,'earnings_adjust',v_args)->>'amount')::numeric=41.25;
  begin
    perform public.factory_agentship_earnings_admin(v_programme,'earnings_adjust',v_args||'{"amount":2}');
    raise exception 'A changed adjustment reused its request ID';
  exception when sqlstate 'PT409' then null;
  end;
  v_args:=jsonb_build_object('family','rewards','ids',jsonb_build_array(v_statement,v_commission),
    'expected_amounts',jsonb_build_object(v_statement::text,14.80,v_commission::text,40));
  v_details:=public.factory_agentship_settlement_admin(v_programme,'approve',v_args);
  assert exists(select from jsonb_array_elements(v_details->'results') r where r->>'id'=v_commission::text and r->>'status'='exception');
  assert exists(select from jsonb_array_elements(v_details->'results') r where r->>'id'=v_statement::text and r->>'status'='approved');
  v_args:=jsonb_build_object('family','rewards','ids',jsonb_build_array(v_commission),'expected_amounts',jsonb_build_object(v_commission::text,41.25));
  assert public.factory_agentship_settlement_admin(v_programme,'approve',v_args)#>>'{results,0,status}'='approved';
  v_args:=jsonb_build_object('family','rewards','agent_id',v_agent,'month',v_month_label,
    'ids',jsonb_build_array(v_statement,v_commission),'reference',v_label,'amount',56.05);
  v_details:=public.factory_agentship_settlement_admin(v_programme,'record_reward_transfer',v_args);
  assert v_details->>'status'='settled';
  assert v_details=public.factory_agentship_settlement_admin(v_programme,'record_reward_transfer',v_args);
  begin
    perform public.factory_agentship_settlement_admin(v_programme,'record_reward_transfer',v_args||'{"amount":56.06}');
    raise exception 'A changed payout replay was accepted.';
  exception when sqlstate 'PT409' then null;
  end;
  v_details:=public.factory_agentship_settlement_admin(v_programme,'reward_months',jsonb_build_object('family','rewards','month',v_month_label));
  assert jsonb_array_length(v_details->'items')=1 and jsonb_array_length(v_details#>'{items,0,components}')=2
    and (v_details#>>'{items,0,amount}')::numeric=56.05 and (v_details#>>'{summary,paid}')::numeric=56.05;
  v_details:=public.factory_agentship_settlement_admin(v_programme,'list',jsonb_build_object('family','rewards','month',v_month_label,
    'search','NO MATCH','status','draft'));
  assert v_details->'items'='[]'::jsonb and (v_details#>>'{summary,awaiting_payout}')::numeric=0
    and (v_details#>>'{summary,paid}')::numeric=56.05;
  execute 'reset role';
  assert (select count(*) from factory_agent_programme.earnings_statements s
    where s.programme_id=v_programme and s.settlement_reference=v_label)=1;
  assert (select count(*) from factory_agent_programme.earnings_statements s
    where s.programme_id=v_programme and s.payout_anchor_id is not null and s.status='settled')=1;

  insert into factory_agent_programme.trade_events(order_id,kind,status,reason,created_at,reviewed_at,reviewed_by)
    values(v_wholesale_order,'return','approved','QA late return',clock_timestamp(),clock_timestamp(),v_employee) returning id into v_sale;
  insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(v_sale,v_wholesale_item,5);
  v_details:=factory_agent_programme.reward_month_activity(v_programme,jsonb_build_object('agent_id',v_agent),
    (v_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur');
  assert (v_details#>>'{items,0,return_adjustments}')::numeric=-1.4;
  execute 'set local role authenticated';
  v_details := public.factory_agentship_earnings_admin(v_programme,'earnings_generate',jsonb_build_object('month',v_next_label,'kind','rebate','agent_id',v_agent));
  assert (v_details->>'amount')::numeric=-1.4 and v_details#>>'{lines,0,line_type}'='late_return';
  v_details:=public.factory_agentship_earnings_admin(v_programme,'earnings_approve',jsonb_build_object('id',v_details->>'id'));
  assert (public.factory_agentship_settlement_admin(v_programme,'list',jsonb_build_object('family','rewards','month',v_next_label))
    #>>'{summary,reconciliation_count}')::int=1;
  perform public.factory_agentship_earnings_admin(v_programme,'earnings_settle',jsonb_build_object('id',v_details->>'id','reference',v_label||'-reconciled'));
  assert (public.factory_agentship_earnings_admin(v_programme,'earnings_statement',jsonb_build_object('id',v_statement))->>'amount')::numeric=14.80;
  v_details := public.factory_agentship_earnings_admin(v_programme,'earnings_generate',jsonb_build_object('month',v_later_label,'kind','rebate','agent_id',v_agent));
  assert (v_details->>'amount')::numeric=0 and jsonb_array_length(v_details->'lines')=0, 'a historical return posts its offset only once';
  execute 'reset role';

  assert not has_function_privilege('authenticated','factory_agent_programme.generate_scheduled_statement_drafts(timestamptz,date)','execute');
  assert not has_table_privilege('authenticated','factory_agent_programme.consignment_statement_drafts','SELECT');
  assert not has_function_privilege('service_role','public.factory_agentship_settlement_admin(uuid,text,jsonb)','execute');
  assert not has_function_privilege('service_role','factory_agent_programme.agent_dashboard_activity(uuid,uuid,date)','execute');
  execute 'set local role service_role';
  v_ref_code := (public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','referral_link'))->>'code';
  v_two_code := (public.factory_agentship_portal(v_slug,v_issuer,v_subject_two,'qa2@example.test','earnings','referral_link'))->>'code';
  assert v_ref_code<>v_two_code and v_ref_code=(public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','referral_link'))->>'code';
  v_details := public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','earnings_dashboard',jsonb_build_object('month',v_month_label,'workspace',true,'dashboard',true));
  assert (v_details#>>'{workspace,margins,wholesale,estimate}')::numeric=210;
  assert (v_details#>>'{workspace,margins,consignment,estimate}')::numeric=60;
  assert v_details#>'{workspace,margins,wholesale,verified_actual}'='null'::jsonb;
  assert (v_details#>>'{workspace,qualifying_packs,wholesale}')::numeric=35
    and (v_details#>>'{workspace,qualifying_packs,consignment}')::numeric=12;
  assert coalesce(v_details#>'{workspace,rewards,agent_referral}','null')='null'::jsonb;
  assert (v_details#>>'{workspace,approved_pending_payout}')::numeric=0;
  assert (v_details#>>'{workspace,payout_received}')::numeric=56.05;
  assert (v_details#>>'{workspace,estimated_total}')::numeric=326.05;
  assert jsonb_array_length(v_details->'statements')=2 and jsonb_array_length(v_details#>'{workspace,trend}')=6;
  assert (v_details#>>'{dashboard,channels,wholesale,completed_packs}')::numeric=35
    and (v_details#>>'{dashboard,channels,wholesale,product_sales}')::numeric=490;
  assert (v_details#>>'{dashboard,channels,consignment,completed_packs}')::numeric=12
    and (v_details#>>'{dashboard,channels,referral,product_sales}')::numeric=200
    and (v_details#>>'{dashboard,channels,dropshipping,completed_packs}')::numeric=0;
  assert (v_details#>>'{dashboard,product_sales}')::numeric=870
    and (v_details#>>'{dashboard,completed_orders}')::integer=2
    and jsonb_array_length(v_details#>'{dashboard,trend}')=6
    and (v_details#>>'{dashboard,trend,5,packs}')::numeric=57;
  assert not (public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','earnings_dashboard',
    jsonb_build_object('month',v_month_label,'workspace',true)) ? 'dashboard');
  assert (public.factory_agentship_portal(v_slug,v_issuer,v_subject_two,'qa2@example.test','earnings','earnings_dashboard',
    jsonb_build_object('month',v_month_label,'workspace',true,'dashboard',true))#>>'{dashboard,product_sales}')::numeric=0;
  v_args:=public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','earnings_dashboard',
    jsonb_build_object('month',v_next_label,'workspace',true));
  assert (v_args#>>'{workspace,payout_received}')::numeric=0 and (v_args#>>'{workspace,company_rewards}')::numeric=-1.40
    and v_args#>>'{statements,0,status}'='settled';
  assert v_details#>>'{materials,0,title}'='QA Retail Sheet';
  assert (v_details#>>'{progress,packs}')::numeric=47 and (v_details#>>'{progress,estimated_commission}')::numeric=40;
  assert jsonb_array_length(v_details->'notifications')=5;
  v_notice := (v_details#>>'{notifications,0,id}')::uuid;
  begin
    perform public.factory_agentship_portal(v_slug,v_issuer,v_subject_two,'qa2@example.test','earnings','notification_read',jsonb_build_object('id',v_notice));
    raise exception 'Another agent marked the notification read';
  exception when no_data_found then null;
  end;
  assert public.factory_agentship_portal(v_slug,v_issuer,v_subject,'qa1@example.test','earnings','notification_read',jsonb_build_object('id',v_notice))->>'read_at' is not null;
  begin
    perform public.factory_agentship_portal(v_slug,v_issuer,v_subject_two,'qa2@example.test','earnings','earnings_statement',jsonb_build_object('id',v_statement));
    raise exception 'Another agent read the statement';
  exception when no_data_found then null;
  end;
  begin
    perform public.factory_agent_referral_storefront(v_slug||'-other',v_ref_code,'catalogue');
    raise exception 'Another programme accepted the referral code';
  exception when no_data_found then null;
  end;
  assert (public.factory_agent_referral_storefront(v_slug,v_ref_code,'catalogue')#>>'{items,0,unit_price}')::numeric=20;
  v_args := jsonb_build_object('request_id',gen_random_uuid(),'lookup_token',v_lookup,
    'customer',jsonb_build_object('name','QA buyer','email','buyer@example.test','address','QA isolated address'),
    'items',jsonb_build_array(jsonb_build_object('sku_id',v_sku,'quantity',2)));
  v_details := public.factory_agent_referral_storefront(v_slug,v_ref_code,'submit',v_args);
  v_retail := (v_details->>'order_id')::uuid;
  assert (v_details->>'total')::numeric=40 and v_details->>'status'='submitted';
  assert not (v_details ?| array['agent_id','customer_snapshot','lookup_token','policy_id']);
  assert not ((v_details#>'{items,0}') ? 'price_snapshot');
  assert (public.factory_agent_referral_storefront(v_slug,v_ref_code,'submit',v_args)->>'order_id')::uuid=v_retail;
  begin
    perform public.factory_agent_referral_storefront(v_slug,v_ref_code,'submit',v_args||'{"customer":{"name":"Changed"}}');
    raise exception 'Changed buyer input reused the order request';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.factory_agent_referral_storefront(v_slug,v_two_code,'status',jsonb_build_object('order_id',v_retail,'lookup_token',v_lookup));
    raise exception 'Another referral attribution read the order';
  exception when no_data_found then null;
  end;
  begin
    perform public.factory_agent_referral_storefront(v_slug,v_ref_code,'status',jsonb_build_object('order_id',v_retail,'lookup_token',repeat('a',64)));
    raise exception 'A different lookup token read the order';
  exception when no_data_found then null;
  end;
  execute 'reset role';
  execute 'set local role authenticated';
  assert public.factory_agentship_trade_admin(v_programme,'order_approve',jsonb_build_object('id',v_retail,'request_id',gen_random_uuid()))->>'status'='approved';
  execute 'reset role';
  execute 'set local role service_role';
  v_args := jsonb_build_object('order_id',v_retail,'lookup_token',v_lookup,'request_id',gen_random_uuid(),
    'reference','QA payment only','evidence','Simulated receipt reference');
  assert public.factory_agent_referral_storefront(v_slug,v_ref_code,'payment',v_args)->>'payment_status'='submitted';
  assert public.factory_agent_referral_storefront(v_slug,v_ref_code,'payment',v_args)->>'payment_status'='submitted';
  execute 'reset role';
  execute 'set local role authenticated';
  assert public.factory_agentship_trade_admin(v_programme,'order_verify_payment',jsonb_build_object('id',v_retail,'request_id',gen_random_uuid()))->>'payment_status'='verified';
  execute 'reset role';
end;
$$;
rollback;
