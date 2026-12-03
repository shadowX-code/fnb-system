-- Verify membership, policy and portal authority against one rolled-back programme.
begin;
do $$
declare
  v_admin uuid;
  v_customer uuid;
  v_sku uuid;
  v_entity uuid;
  v_programme uuid;
  v_slug text := 'qa-agents-' || left(gen_random_uuid()::text,8);
  v_issuer text := 'https://qa-agent-issuer.example.test/';
  v_subject text := 'qa-agent-fixture';
  v_email text := 'agent-fixture@example.test';
  v_profile jsonb := '{"kind":"business","contact_name":"Fixture Agent","business_name":"QA Fixture Distributor","sales_channels":["Retail","Social"]}';
  v_today date := factory_agent_programme.business_day(clock_timestamp());
  v_application uuid;
  v_rejected uuid;
  v_agent uuid;
  v_agreement uuid;
  v_policy uuid;
  v_settings jsonb;
  row_data jsonb;
begin
  select e.auth_user_id into strict v_admin from public.employees e join public.roles r on r.id=e.role_id
    where e.auth_user_id is not null and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
      and lower(r.name) in ('owner','admin') order by e.id limit 1;
  insert into public.factory_customers(customer_name,status)
    values('QA ONLY Identity resolution '||gen_random_uuid(),'active') returning id into v_customer;
  select id into strict v_sku from public.factory_finished_goods where status='active' limit 1;
  select id into strict v_entity from public.legal_entities where is_active limit 1;

  assert not has_function_privilege('anon','public.factory_agent_portal_v1(text,text,text,text,text,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.factory_agent_portal_v1(text,text,text,text,text,jsonb)','execute');
  assert has_function_privilege('service_role','public.factory_agent_portal_v1(text,text,text,text,text,jsonb)','execute');
  assert not has_schema_privilege('authenticated','factory_agent_programme','usage');

  perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  execute 'set local role authenticated';
  begin
    perform public.factory_agents_admin_read();
    raise exception 'Unknown Auth user gained Agents access.';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  v_policy := public.factory_agent_programme_admin_save('start',null,null,null,jsonb_build_object('slug',v_slug,'name','QA Agents Programme'));
  select (entry->>'id')::uuid into strict v_programme
    from jsonb_array_elements(public.factory_agent_programme_admin_read()->'programmes') entry where entry->>'slug'=v_slug;
  assert public.factory_agents_admin_read(v_programme)->>'programme_id'=v_programme::text;
  execute 'reset role';
  insert into factory_agent_programme.agreements(programme_id,version,title,terms,effective_from,published_by)
    select v_programme,1,'Fixture agreement','Nonbinding fixture terms.',v_today-5,id from public.employees where auth_user_id=v_admin returning id into v_agreement;

  execute 'set local role service_role';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='registration_required';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'agreement')->>'id'=v_agreement::text;
  begin
    perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'register',v_profile);
    raise exception 'Submission skipped agreement acceptance.';
  exception when object_not_in_prerequisite_state then null; end;
  v_profile:=v_profile||jsonb_build_object('accepted',true,'agreement_id',v_agreement);
  v_application := (public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'register',v_profile)->>'application_id')::uuid;
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'register',v_profile)->>'application_id'=v_application::text;
  begin
    perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject || '-other',v_email,'application');
    raise exception 'Another subject could read the application.';
  exception when no_data_found then null;
  end;
  begin
    perform public.factory_agent_portal_v1('idamans',v_issuer,v_subject,v_email,'application');
    raise exception 'The subject could read the application under another programme.';
  exception when no_data_found then null;
  end;
  v_rejected := (public.factory_agent_portal_v1(v_slug,v_issuer,'qa-rejected-subject','rejected@example.test','register',
    '{"kind":"individual","contact_name":"Rejected Fixture","sales_channels":[]}'::jsonb||jsonb_build_object('accepted',true,'agreement_id',v_agreement))->>'application_id')::uuid;
  execute 'reset role';

  execute 'set local role authenticated';
  assert public.factory_agents_admin_command(v_programme,'reject',v_rejected,null,'{"reason":"Internal fixture reason"}')->>'status'='rejected';
  perform public.factory_agents_admin_command(v_programme,'request_information',v_application,1,'{"reason":"Confirm your contact."}');
  execute 'reset role';
  execute 'set local role service_role';
  row_data:=public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'application');
  assert row_data->>'information_request'='Confirm your contact.' and row_data#>>'{profile,contact_name}'='Fixture Agent';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='information_requested';
  perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'register',v_profile||jsonb_build_object('application_revision',2));
  execute 'reset role';
  -- Roll back an isolated missing-acceptance legacy applicant through the original table shape.
  begin
    insert into factory_agent_programme.applications(programme_id,issuer,subject,profile,verified_at)
      values(v_programme,v_issuer,'legacy-pending',v_profile,clock_timestamp()) returning id into v_rejected;
    begin
      perform public.factory_agents_admin_command(v_programme,'approve_activate',v_rejected,1);
      raise exception 'Legacy applicant bypassed current acceptance.';
    exception when object_not_in_prerequisite_state then null; end;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null; end;
  execute 'set local role authenticated';
  v_agreement:=(public.factory_agents_admin_command(v_programme,'publish_agreement',null,null,
    jsonb_build_object('title','Updated fixture','terms','Nonbinding changed terms.','effective_from',v_today))->>'id')::uuid;
  begin
    perform public.factory_agents_admin_command(v_programme,'approve_activate',v_application,3);
    raise exception 'Outdated terms allowed approval.';
  exception when object_not_in_prerequisite_state then null; end;
  execute 'reset role';
  execute 'set local role service_role';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='agreement_required';
  perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'accept_agreement',jsonb_build_object('agreement_id',v_agreement,'accepted',true));
  execute 'reset role';
  execute 'set local role authenticated';
  v_agent := (public.factory_agents_admin_command(v_programme,'approve',v_application)->>'id')::uuid;
  begin
    perform public.factory_agents_admin_command(v_programme,'activate',v_agent,1);
    raise exception 'Membership activated before agreement acceptance.';
  exception when object_not_in_prerequisite_state then null;
  end;
  execute 'reset role';
  assert (select customer_id is null from factory_agent_programme.agents where programme_id=v_programme and id=v_agent);

  execute 'set local role service_role';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='pending_activation';
  row_data := public.factory_agent_portal_v1(v_slug,v_issuer,'qa-rejected-subject','rejected@example.test','application');
  assert row_data->>'status'='rejected' and not (row_data ? 'review_reason');
  begin
    perform public.factory_agent_portal_v1(v_slug,v_issuer,'qa-rejected-subject','rejected@example.test','profile');
    raise exception 'Rejected applicant gained membership profile.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'accept_agreement',
      jsonb_build_object('agreement_id',gen_random_uuid(),'accepted',true));
    raise exception 'Wrong agreement version accepted.';
  exception when object_not_in_prerequisite_state then null;
  end;
  row_data := public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'accept_agreement',
    jsonb_build_object('agreement_id',v_agreement,'accepted',true));
  assert row_data->>'version'='2' and row_data->>'accepted_at' is not null;
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'accept_agreement',
    jsonb_build_object('agreement_id',v_agreement,'accepted',true))->>'accepted_at'=row_data->>'accepted_at';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='pending_activation';
  execute 'reset role';

  v_settings := factory_agent_programme.defaults();
  v_settings := jsonb_set(v_settings,'{tiers,0,consignment_limit_packs}','20');
  v_settings := jsonb_set(v_settings,'{products}',jsonb_build_array(jsonb_build_object('sku_id',v_sku,'qualifying_packs_per_unit',1,'reference_price',19.95,
    'overrides','{"consignment":{"kind":"fixed","value":12.5}}'::jsonb)));
  execute 'set local role authenticated';

  assert public.factory_agent_programme_admin_prices(v_policy,v_settings)->v_sku::text->'wholesale'->>'unit_amount'='13.97';
  assert public.factory_agent_programme_admin_prices(v_policy,v_settings)->v_sku::text->'consignment'->>'rule_source'='product_override';
  perform public.factory_agent_programme_admin_save('save',v_programme,v_policy,1,
    jsonb_build_object('name','QA Agents Programme','legal_entity_id',v_entity,'effective_from',v_today,'settings',v_settings));
  perform public.factory_agent_programme_admin_save('publish',v_programme,v_policy,2);
  execute 'reset role';

  execute 'set local role service_role';
  row_data := public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session');
  assert row_data->>'state'='pending_activation' and row_data->>'activation_blocker' like '%Factory Customer%';
  execute 'reset role';
  execute 'set local role authenticated';
  assert public.factory_agents_admin_command(v_programme,'resolve_customer',v_agent,1,jsonb_build_object(
    'customer_id',v_customer,'customer_resolution','link','customer_legal_entity_id',v_entity,
    'customer_evidence','QA identity and operating entity verified')) ->>'status'='active';
  assert public.factory_agents_admin_command(v_programme,'approve_activate',v_application,null,jsonb_build_object('customer_id',v_customer))->>'id'=v_agent::text;
  assert public.factory_agents_admin_command(v_programme,'consignment_approve',v_agent,3)->>'status'='approved';
  execute 'reset role';
  execute 'set local role service_role';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'profile')->'profile'->>'email'=v_email;
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'policy')->>'consignment_limit_packs'='20';
  assert jsonb_array_length(public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'catalogue')->'items')=1;
  row_data := public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'pricing',jsonb_build_object('sku_id',v_sku));
  assert row_data#>>'{items,0,prices,wholesale}'='13.97' and row_data#>>'{items,0,prices,consignment}'='12.50'
    and row_data#>>'{items,0,prices,referral}'='3.99';
  assert row_data#>>'{items,0,packaging,inventory_units_per_pack}'='1';
  begin
    perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'pricing',jsonb_build_object('sku_id',gen_random_uuid()));
    raise exception 'Non-eligible SKU priced.';
  exception when no_data_found then null;
  end;
  execute 'reset role';

  execute 'set local role authenticated';
  declare individual uuid;
  begin
    individual:=(public.factory_agents_admin_command(v_programme,'issue_agreement',v_agent,null,
      jsonb_build_object('title','QA individual terms','terms','Nonbinding individual supplement.','effective_from',v_today))->>'id')::uuid;
    execute 'reset role'; execute 'set local role service_role';
    assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='agreement_required';
    assert public.factory_agent_portal_v1(v_slug,v_issuer,'unrelated','other@example.test','agreement')->>'id'=v_agreement::text;
    perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'accept_agreement',jsonb_build_object('agreement_id',individual,'accepted',true));
    assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='active';
    execute 'reset role'; execute 'set local role authenticated';
  end;
  assert public.factory_agents_admin_command(v_programme,'suspend',v_agent,4,'{"reason":"Fixture suspension"}')->>'status'='suspended';
  execute 'reset role';
  execute 'set local role service_role';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'policy')->'available_modes'='[]'::jsonb;
  begin
    perform public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'catalogue');
    raise exception 'Suspended membership read sellable catalogue.';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role authenticated';
  assert public.factory_agents_admin_command(v_programme,'reactivate',v_agent,5)->>'status'='active';
  assert public.factory_agents_admin_command(v_programme,'terminate',v_agent,6,'{"reason":"Fixture termination","confirmed":true}')->>'status'='terminated';
  execute 'reset role';
  execute 'set local role service_role';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'session')->>'state'='terminated';
  assert public.factory_agent_portal_v1(v_slug,v_issuer,v_subject,v_email,'profile')->>'agent_id'=v_agent::text;
  assert public.factory_agentship_portal(v_slug,v_issuer,v_subject,v_email,'trade','order_list')->'items'='[]'::jsonb;
  execute 'reset role';

  assert (select count(*) from factory_agent_programme.agreement_acceptances where programme_id=v_programme)=4;
  begin
    update factory_agent_programme.agreements set terms='Changed fixture' where id=v_agreement;
    raise exception 'Published agreement evidence was edited.';
  exception when object_not_in_prerequisite_state then null;
  end;
  assert (select factory_agent_programme.sale_unit_available('idamans',
    factory_agent_programme.pack_configuration(s)||'{"qualifying_packs_per_unit":0.25}',s) from public.factory_finished_goods s where product_code='S9' limit 1);
  assert not (select factory_agent_programme.sale_unit_available('idamans',
    factory_agent_programme.pack_configuration(s)||'{"qualifying_packs_per_unit":0.25,"net_quantity":0}',s) from public.factory_finished_goods s where product_code='S9' limit 1);
  assert not factory_agent_programme.is_idamans_retail_pack((select s from public.factory_finished_goods s where product_code='S9' limit 1));
  assert factory_agent_programme.is_idamans_retail_pack(jsonb_populate_record(null::public.factory_finished_goods,
    '{"packaging_type":"Pack","pack_size_qty":120,"pack_size_uom":"g","base_qty":0.12,"base_uom":"kg"}'));
  assert not factory_agent_programme.is_idamans_retail_pack(jsonb_populate_record(null::public.factory_finished_goods,
    '{"packaging_type":"Pack","pack_size_qty":20,"pack_size_uom":"g","base_qty":20,"base_uom":"g"}'));
end;
$$;
rollback;
