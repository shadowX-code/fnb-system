-- Run on the verified Staging project. Fixtures and audit events roll back.
begin;

do $$
declare
  v_auth uuid;
  v_entity uuid;
  v_sku uuid;
  v_customer uuid;
  v_programme uuid;
  v_other_programme uuid;
  v_agent uuid;
  v_policy uuid;
  v_next uuid;
  v_result jsonb;
  v_settings jsonb;
  v_payload jsonb;
  v_admin_data jsonb;
  scenario jsonb;
  operation text;
  detail text;
  staff uuid;
  agreement uuid;
  v_today date := factory_agent_programme.business_day(clock_timestamp());
  v_before timestamptz := clock_timestamp();
begin
  select e.auth_user_id into strict v_auth
  from public.employees e join public.roles r on r.id = e.role_id
  where e.auth_user_id is not null and e.enable_system_login and e.access_state = 'active'
    and coalesce(e.is_active,true) and lower(r.name) in ('owner','admin')
  order by e.id limit 1;
  select id into strict v_entity from public.legal_entities where is_active order by id limit 1;
  select id into strict v_sku from public.factory_finished_goods where status = 'active' order by id limit 1;
  select id into strict v_customer from public.factory_customers order by id limit 1;

  assert factory_agent_programme.qualifying_volume(3,'{"product":{"qualifying_packs_per_unit":0.25}}')=0.75;
  assert factory_agent_programme.qualifying_volume(3,'{"product":{"qualifying_packs_per_unit":0}}')=0;
  assert factory_agent_programme.qualifying_volume(3,'{"product":{}}')=3;
  assert not has_function_privilege('anon','public.factory_agent_programme_payout_preview(uuid,uuid,text,integer,jsonb)','execute');
  assert not has_function_privilege('anon','public.factory_agent_programme_payout_preview(uuid,uuid,text,integer,jsonb,text)','execute');
  assert not has_function_privilege('anon','public.factory_agent_programme_rank_preview(uuid,uuid,jsonb)','execute');
  assert not has_schema_privilege('authenticated','factory_agent_programme','usage'), 'private schema grant';
  assert not has_schema_privilege('service_role','factory_agent_programme','usage'), 'service role bypass grant';
  assert not has_function_privilege('anon','public.factory_agent_programme_admin_read()','execute'), 'anonymous read grant';
  assert not has_function_privilege('authenticated','factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)','execute'), 'raw resolver grant';

  perform set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role','authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.factory_agent_programme_admin_read();
    raise exception 'An external subject received Admin data.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.factory_agent_programme_admin_save('start',null,null,null,'{"slug":"access-probe","name":"Access Probe"}');
    raise exception 'An external subject wrote Admin data.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.factory_agent_programme_payout_preview(gen_random_uuid(),gen_random_uuid(),'wholesale',10,null,'rank');
    raise exception 'An external subject used the rank preview.';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_auth,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  v_admin_data := public.factory_agent_programme_admin_read();
  assert v_admin_data->'programmes' @> '[{"slug":"idamans"}]'::jsonb, 'missing Idamans seed';

  v_policy := public.factory_agent_programme_admin_save('start',null,null,null,
    jsonb_build_object('slug','qa-programme-' || left(gen_random_uuid()::text,8),'name','QA Agent Programme'));
  select (g->>'id')::uuid, p->'settings' into strict v_programme, v_settings
  from jsonb_array_elements(public.factory_agent_programme_admin_read()->'programmes') g
  cross join lateral jsonb_array_elements(g->'policies') p where (p->>'id')::uuid = v_policy;

  assert exists (select from jsonb_array_elements(public.factory_agent_programme_admin_read()->'programmes') g,
    jsonb_array_elements(g->'policies') p where (p->>'id')::uuid=v_policy and (p->>'effective_from')::date=v_today), 'initial Malaysia date';
  assert (v_settings->>'minimum_wholesale_packs')::int = 10, 'wholesale minimum';
  assert v_settings->>'settlement_cycle' = 'weekly', 'settlement cycle';
  assert (v_settings#>>'{tiers,3,rebate_percent}')::numeric = 6, 'seed Platinum rebate';
  v_settings := jsonb_set(v_settings,'{products}',jsonb_build_array(jsonb_build_object(
    'sku_id',v_sku, 'qualifying_packs_per_unit',1,'reference_price',19.95, 'overrides','{"consignment":{"kind":"fixed","value":12.5}}'::jsonb)));
  v_payload := jsonb_build_object('name','QA Agent Programme','legal_entity_id',v_entity,'effective_from',v_today-7,'settings',v_settings);

  begin
    perform public.factory_agent_programme_admin_save('publish',v_programme,v_policy,1);
    raise exception 'Incomplete draft published.';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.factory_agent_programme_admin_save('save',v_programme,v_policy,1,v_payload #- '{settings,products,0,qualifying_packs_per_unit}');
    raise exception 'New SKU accepted without a qualifying volume mapping.';
  exception when invalid_parameter_value then null;
  end;
  v_settings:=jsonb_set(v_settings,'{tiers,1,pricing_rules}','{"wholesale":{"kind":"fixed","value":8.75},"consignment":{"kind":"percentage","value":33}}');
  v_payload:=jsonb_set(v_payload,'{settings}',v_settings);
  v_result:=public.factory_agent_programme_rank_preview(v_policy,v_sku,v_settings);
  assert (v_result#>>'{silver,wholesale,unit_amount}')::numeric=8.75 and v_result#>>'{silver,wholesale,rule_source}'='rank_override';
  assert (v_result#>>'{silver,consignment,unit_amount}')::numeric=12.50 and v_result#>>'{silver,consignment,rule_source}'='product_override';
  -- Preview only: same physical line, saved rank price, product override and weighted monthly qualification.
  scenario:=jsonb_set(v_settings,'{products,0,qualifying_packs_per_unit}','0.5');
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'wholesale',99,scenario);
  assert v_result->>'monthly_rank'='Starter' and (v_result->>'qualifying_packs')::numeric=49.5;
  assert (v_result#>>'{ranks,silver,rate}')::numeric=0 and (v_result#>>'{ranks,silver,amounts,total,payout}')::numeric=0;
  assert v_result=public.factory_agent_programme_payout_preview(v_policy,v_sku,'wholesale',99,scenario,'sales_volume');
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'wholesale',99,scenario,'rank');
  assert v_result->>'monthly_rank'='Starter' and (v_result->>'qualifying_packs')::numeric=49.5;
  assert (v_result#>>'{ranks,silver,rate}')::numeric=2 and (v_result#>>'{ranks,silver,amounts,total,payout}')::numeric=17.33;
  assert (v_result#>>'{ranks,starter,amounts,total,payout}')::numeric=0;
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'referral',99,scenario,'rank');
  assert (v_result#>>'{ranks,platinum,rate}')::numeric=0 and (v_result#>>'{ranks,platinum,amounts,total,rebate}')::numeric=0;
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'wholesale',100,scenario);
  assert v_result->>'monthly_rank'='Silver' and (v_result#>>'{ranks,silver,amounts,total,rebate}')::numeric=17.50;
  assert (v_result#>>'{ranks,silver,amounts,unit,rebate}')::numeric=0.18;
  assert (v_result#>>'{ranks,silver,amounts,total,margin}')::numeric=1120 and (v_result#>>'{ranks,silver,amounts,total,proceeds}')::numeric=857.5;
  scenario:=jsonb_set(scenario,'{tiers,1,consignment_limit_packs}','50')||'{"rebate_tier_basis":"transaction_tier"}';
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'consignment',3,scenario);
  assert v_result#>>'{ranks,silver,source}'='product_override' and (v_result#>>'{ranks,silver,amounts,total,payout}')::numeric=.75;
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'referral',3,scenario);
  assert (v_result->>'qualifying_packs')::numeric=0 and (v_result#>>'{ranks,silver,amounts,total,payout}')::numeric=11.97;
  v_result:=public.factory_agent_programme_payout_preview(v_policy,v_sku,'referral',3,scenario||'{"referral_rebate":true}');
  assert (v_result#>>'{ranks,silver,amounts,total,payout}')::numeric=13.17 and (v_result#>>'{ranks,silver,amounts,total,proceeds}')::numeric=46.68;
  assert (v_result#>>'{ranks,silver,amounts,total,earnings}')::numeric=13.17;
  assert public.factory_agent_programme_admin_save('save',v_programme,v_policy,1,v_payload) = v_policy;
  assert public.factory_agent_programme_admin_save('save',v_programme,v_policy,2,v_payload) = v_policy;
  begin
    perform public.factory_agent_programme_admin_save('save',v_programme,v_policy,1,v_payload);
    raise exception 'Stale draft overwrote newer settings.';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.factory_agent_programme_admin_preview(v_programme,v_sku,'wholesale',v_today);
    raise exception 'A draft was used for pricing.';
  exception when no_data_found then null;
  end;
  -- Validate and publish must reject the same affected history. A nested rollback removes only QA evidence.
  execute 'reset role';
  select id into strict staff from public.employees where auth_user_id=v_auth;
  insert into factory_agent_programme.agreements(programme_id,version,title,terms,effective_from,published_by)
    values (v_programme,1,'Fixture agreement','Fixture terms',v_today+2,staff) returning id into agreement;
  insert into factory_agent_programme.agents(programme_id, customer_id) values (v_programme, v_customer) returning id into v_agent;
  begin
    insert into factory_agent_programme.trade_settlements(programme_id, agent_id, number, amount, due_date, created_by)
      values (v_programme, v_agent, v_agent::text, 12, v_today, staff);
    foreach operation in array array['validate_publication','publish'] loop
      begin
        perform public.factory_agent_programme_admin_save(operation,v_programme,v_policy,2);
        raise exception 'Historical settlement was ignored.';
      exception when invalid_parameter_value then
        get stacked diagnostics detail = pg_exception_detail;
        assert detail = 'effective_from' and sqlerrm like '%consignment settlement%';
      end;
    end loop;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
  begin
    insert into factory_agent_programme.trade_orders(programme_id, agent_id, customer_id, mode, number,
      policy_id, quantity, amount, submission_request, submission_input, created_at, updated_at)
      values(v_programme, v_agent, v_customer, 'wholesale', v_agent::text, v_policy, 1, 10, gen_random_uuid(), '{}', clock_timestamp(), clock_timestamp());
    begin
      perform public.factory_agent_programme_admin_save('validate_publication',v_programme,v_policy,2);
      raise exception 'Historical order was ignored.';
    exception when invalid_parameter_value then
      assert sqlerrm like '%existing order%';
    end;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
  execute 'set local role authenticated';
  assert public.factory_agent_programme_admin_save('validate_publication',v_programme,v_policy,2) = v_policy;
  execute 'reset role';
  assert not exists (select from factory_agent_programme.policy_products where policy_id=v_policy);
  assert exists (select from factory_agent_programme.policies where id=v_policy and published_at is null and revision=2 and effective_from=v_today-7);
  assert not exists (select from public.audit_logs where metadata->>'policy_id'=v_policy::text and action like '%validate_publication%');
  execute 'set local role authenticated';
  assert public.factory_agent_programme_admin_save('publish',v_programme,v_policy,2) = v_policy;
  assert public.factory_agent_programme_admin_save('publish',v_programme,v_policy,2) = v_policy;
  v_result := public.factory_agent_programme_admin_preview(v_programme,v_sku,'wholesale',v_today);
  assert (v_result->>'unit_amount')::numeric = 13.97 and v_result->>'rule_source' = 'programme_default', 'wholesale rounding';
  assert v_result->>'rebate_qualification' = 'delivery_and_payment';
  v_result := public.factory_agent_programme_admin_preview(v_programme,v_sku,'consignment',v_today);
  assert (v_result->>'unit_amount')::numeric = 12.50 and v_result->>'rule_source' = 'product_override', 'consignment override';
  assert v_result->>'rebate_qualification' = 'confirmed_sale_and_settlement';
  v_result := public.factory_agent_programme_admin_preview(v_programme,v_sku,'referral',v_today);
  assert (v_result->>'unit_amount')::numeric = 3.99 and (v_result->>'rebate_percent')::numeric = 0, 'referral percentage and rebate';
  begin
    perform public.factory_agent_programme_admin_preview(v_programme,gen_random_uuid(),'wholesale',v_today);
    raise exception 'Ineligible SKU was priced.';
  exception when no_data_found then null;
  end;

  v_next := public.factory_agent_programme_admin_save('start',v_programme);
  assert public.factory_agent_programme_admin_save('start',v_programme) = v_next;
  v_settings := jsonb_set(v_settings, '{products,0,overrides,wholesale}', '{"kind":"fixed","value":11.25}');
  v_payload := v_payload || jsonb_build_object('settings',v_settings);
  perform public.factory_agent_programme_admin_save('save',v_programme,v_next,1,v_payload);
  begin
    perform public.factory_agent_programme_admin_save('publish',v_programme,v_next,2);
    raise exception 'A successor was published with an overlapping start date.';
  exception when invalid_parameter_value then null;
  end;
  v_payload := v_payload || jsonb_build_object('effective_from',v_today+1);
  perform public.factory_agent_programme_admin_save('save',v_programme,v_next,2,v_payload);
  perform public.factory_agent_programme_admin_save('publish',v_programme,v_next,3);
  declare third uuid := public.factory_agent_programme_admin_save('start',v_programme);
  begin
    perform public.factory_agent_programme_admin_save('save',v_programme,third,1,v_payload);
    begin
      perform public.factory_agent_programme_admin_save('validate_publication',v_programme,third,2);
      raise exception 'Scheduled effective date reused.';
    exception when invalid_parameter_value then
      assert sqlerrm like ('Choose ' || (v_today+2)::text || '%');
    end;
  end;
  v_result := public.factory_agent_programme_admin_preview(v_programme,v_sku,'wholesale',v_today);
  assert (v_result->>'unit_amount')::numeric = 13.97 and (v_result->>'policy_id')::uuid = v_policy, 'scheduled version became active early';
  v_result := public.factory_agent_programme_admin_preview(v_programme,v_sku,'wholesale',v_today+1);
  assert (v_result->>'unit_amount')::numeric = 11.25 and (v_result->>'policy_id')::uuid = v_next, 'forward-effective product override';

  execute 'reset role';
  begin
    perform factory_agent_programme.resolve_price(v_programme,v_sku,'wholesale',v_before,null);
    raise exception 'Same-day publication retroactively changed pricing.';
  exception when no_data_found then null;
  end;
  v_result := factory_agent_programme.resolve_price(v_programme,v_sku,'wholesale',clock_timestamp(),'gold');
  assert (v_result->>'rebate_percent')::numeric = 4 and v_result->>'rebate_basis' = 'eligible_net_product_amount';
  v_result := factory_agent_programme.resolve_price(v_programme,v_sku,'referral',clock_timestamp(),'gold');
  assert (v_result->>'rebate_percent')::numeric = 0, 'referral excluded despite nonzero tier';
  assert (select count(*) from public.audit_logs where action = 'factory_agent_programme_publish'
      and metadata->>'programme_id' = v_programme::text and user_id = v_auth) = 2, 'publication audit or replay';

  begin
    update factory_agent_programme.policies set name = 'Changed' where id = v_policy;
    raise exception 'Published policy was mutable.';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    update factory_agent_programme.policy_products set reference_price = 99 where policy_id = v_policy and sku_id = v_sku;
    raise exception 'Published product price was mutable.';
  exception when object_not_in_prerequisite_state then null;
  end;

  select id into strict v_other_programme from factory_agent_programme.programmes where slug = 'idamans';
  assert (factory_agent_programme.applicable_policy(v_programme, v_before)).id is null, 'retroactive commercial access';
  assert (factory_agent_programme.applicable_agreement(v_programme,clock_timestamp())).id is null, 'commercial date advanced agreement access';
  assert (factory_agent_programme.applicable_agreement(v_programme,(v_today+2)::timestamp at time zone 'Asia/Kuala_Lumpur')).id=agreement;
  assert not exists (select from factory_agent_programme.agreement_acceptances where programme_id=v_programme);
  begin
    insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject)
      values (v_other_programme,v_agent,'qa-issuer','qa-subject');
    raise exception 'Portal member was bound to a different programme.';
  exception when foreign_key_violation then null;
  end;
end;
$$;

rollback;
