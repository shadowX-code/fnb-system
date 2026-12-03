-- FeedX Staging only. All membership, commercial and warehouse fixtures roll back.
begin;
do $$
declare
  actor uuid;
  actor_auth uuid;
  programme uuid;
  policy uuid;
  agreement uuid;
  agent uuid;
  other_agent uuid;
  customer uuid;
  entity uuid;
  location uuid;
  sku uuid;
  stock_request uuid;
  stock_line uuid;
  a_sale uuid;
  settlement uuid;
  earnings uuid;
  pending_stock uuid;
  issued_statement uuid;
  term uuid;
  previous_month date:= (factory_agent_programme.earnings_period(null,clock_timestamp())-interval '1 month')::date;
  month_start date:=factory_agent_programme.earnings_period(null,clock_timestamp());
  previous_at timestamptz:=(previous_month+3)::timestamp at time zone 'Asia/Kuala_Lumpur';
  now_at timestamptz:=clock_timestamp();
  suffix text:=left(gen_random_uuid()::text,8);
  slug text:='qa-effective-rank-'||suffix;
  issuer text:='https://qa-rank.example.test/auth/v1';
  email text:='qa-'||suffix||'@example.test';
  member factory_agent_programme.agents;
  terms factory_agent_programme.policies;
  data jsonb;
  result jsonb;
  settings jsonb:=factory_agent_programme.defaults();
begin
  select e.id,e.auth_user_id into strict actor,actor_auth from public.employees e join public.roles r on r.id=e.role_id
    where e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true) and e.auth_user_id is not null
      and lower(coalesce(e.employment_status,''))='active' and lower(r.name) in ('owner','admin') order by e.id limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_auth,'role','authenticated')::text,true);
  assert not has_function_privilege('anon','public.factory_agents_registered(uuid,int,text,jsonb)','execute');
  assert not has_function_privilege('authenticated','factory_agent_programme.trade_require_resolution_member(uuid,uuid,timestamptz)','execute');

  insert into factory_agent_programme.programmes(slug) values(slug) returning id into programme;
  insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values('QA Rank '||suffix,'QA-RANK-'||suffix,'QA only',actor,actor) returning id into entity;
  insert into public.factory_customers(customer_name,email,status) values('QA Member',email,'active') returning id into customer;
  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values('QA Rank Stock '||suffix,'active',true,'Finished Goods Area') returning id into location;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,pack_size_qty,pack_size_uom,storage_location_id)
    values('QA Rank Pack','QA-RANK-'||suffix,'active','Pack','Packs',0,120,'g',location) returning id into sku;

  settings:=jsonb_set(jsonb_set(settings,'{tiers,0,consignment_limit_packs}','10'),'{tiers,1,minimum_packs}','20');
  settings:=jsonb_set(settings,'{tiers,1,consignment_limit_packs}','70');
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings,
    operator_snapshot,published_at,published_by)
    values(programme,1,'QA Rank Policy',entity,previous_month,settings,'{}',previous_at-interval '3 days',actor)
    returning id into policy;
  select * into terms from factory_agent_programme.policies where id=policy;

  insert into factory_agent_programme.agents(programme_id,customer_id,status,tier_key,profile)
    values(programme,customer,'active',null,jsonb_build_object('kind','individual','contact_name','QA Member','email',email,'sales_channels','[]'::jsonb))
    returning id into agent;
  insert into factory_agent_programme.agents(programme_id,status,profile) values(programme,'active','{"kind":"business","contact_name":"QA Other","business_name":"QA Other"}')
    returning id into other_agent;
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
    values(programme,agent,issuer,'subject',true),(programme,other_agent,issuer,'other',true);
  term:=(public.factory_agents_admin_command(programme,'publish_agreement',null,null,jsonb_build_object(
    'title','QA nonbinding terms','terms','Fixture only','effective_from',factory_agent_programme.business_day(now_at)))->>'id')::uuid;
  perform public.factory_agent_portal_v1(slug,issuer,'subject',email,'accept_agreement',
    jsonb_build_object('agreement_id',term,'accepted',true));
  assert public.factory_agent_portal_v1(slug,issuer,'subject',email,'session')->>'state'='active';
  perform public.factory_agent_portal_v1(slug,issuer,'other','other@example.test','accept_agreement',
    jsonb_build_object('agreement_id',term,'accepted',true));

  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,mode,number,policy_id,quantity,amount,
    submission_request,submission_input,created_at,updated_at)
    values(programme,agent,customer,'consignment','QA-C-'||suffix,policy,30,300,gen_random_uuid(),'{}',previous_at,previous_at) returning id into stock_request;
  insert into factory_agent_programme.trade_order_items(order_id,sku_id,quantity,unit_price,price_snapshot)
    values(stock_request,sku,30,10,'{"product":{"qualifying_packs_per_unit":1}}') returning id into stock_line;
  insert into factory_agent_programme.trade_settlements(programme_id,agent_id,number,status,amount,due_date,created_at,created_by,settled_at)
    values(programme,agent,'QA-SET-'||suffix,'settled',300,previous_month+5,previous_at,actor,previous_at) returning id into settlement;
  insert into factory_agent_programme.trade_events(order_id,kind,status,amount,settlement_id,created_at,reviewed_at,reviewed_by)
    values(stock_request,'sale','approved',300,settlement,previous_at,previous_at,actor) returning id into a_sale;
  insert into factory_agent_programme.trade_event_items(event_id,order_item_id,quantity) values(a_sale,stock_line,30);

  assert factory_agent_programme.closed_membership_rank_volume(programme,agent,previous_month)=30;
  select * into member from factory_agent_programme.agents where id=agent;
  assert factory_agent_programme.effective_membership_rank(member,terms,now_at)->>'key'='silver';
  assert factory_agent_programme.effective_membership_rank(member,terms,previous_at)->>'key'='starter';
  assert factory_agent_programme.effective_membership_rank(member,terms,now_at)->>'rank_effective_from'=month_start::text;
  assert (factory_agent_programme.trade_require_membership(programme,agent,clock_timestamp())).tier_key='silver';
  result:=public.factory_agent_portal_v1(slug,issuer,'subject',email,'policy');
  assert result#>>'{tier,key}'='silver' and result#>>'{rank_progress,qualifying_packs}'='0';
  assert public.factory_agents_admin_member_details(programme,agent)#>>'{effective_rank,key}'='silver';

  begin
    perform public.factory_agents_admin_command(programme,'update',agent,1,'{"tier_key":"platinum","consignment_limit_packs":999}');
    raise exception 'Manual rank and cap editing still available.';
  exception when invalid_parameter_value then null; end;
  assert public.factory_agents_admin_command(programme,'consignment_approve',agent,1)->>'status'='approved';
  assert public.factory_agent_portal_v1(slug,issuer,'subject',email,'policy')->>'consignment_limit_packs'='70';
  data:=public.factory_agents_registered(programme,1,'','{"membership":"active","rank":"silver","consignment":"approved"}');
  assert data->>'total'='1' and data#>>'{summary,active}'='2' and data#>>'{summary,consignment_approved}'='1';

  -- Preserve explicit grandfathered caps and existing exposure when a limit falls.
  select * into member from factory_agent_programme.agents where id=agent;
  member.legacy_consignment_cap_packs:=20;
  assert factory_agent_programme.consignment_price_limit(member,terms.settings,
    factory_agent_programme.effective_membership_rank(member,terms,now_at))=20;
  begin
    perform factory_agent_programme.trade_check_consignment(member,terms,1,now_at);
    raise exception 'Replenishment was allowed above the retained cap.';
  exception when object_not_in_prerequisite_state then
    assert sqlerrm like '%exposure limit%';
  end;
  assert (select status='settled' and amount=300 from factory_agent_programme.trade_settlements where id=settlement);

  assert public.factory_agents_admin_command(programme,'consignment_suspend',agent,2,'{"reason":"QA consignment only"}')->>'status'='suspended';
  assert public.factory_agent_portal_v1(slug,issuer,'subject',email,'session')->>'state'='active';
  result:=public.factory_agent_portal_v1(slug,issuer,'subject',email,'policy');
  assert result->'available_modes' ? 'wholesale' and not (result->'available_modes' ? 'consignment');
  insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,status,lines,subtotal,created_by,approved_at,approved_by)
    values(programme,agent,previous_month,'rebate','approved','[]',12,actor,now_at,actor) returning id into earnings;
  insert into factory_agent_programme.trade_settlements(programme_id,agent_id,number,amount,due_date,payment_instructions,created_by)
    values(programme,agent,'QA-DUE-'||suffix,75,month_start+14,'QA bank instructions',actor) returning id into issued_statement;

  assert public.factory_agents_admin_command(programme,'suspend',agent,3,'{"reason":"QA suspension"}')->>'status'='suspended';
  assert public.factory_agent_portal_v1(slug,issuer,'subject',email,'session')->>'state'='suspended';
  assert public.factory_agent_portal_v1(slug,issuer,'subject',email,'policy')->'available_modes'='[]';
  assert public.factory_agentship_portal(slug,issuer,'subject',email,'workspace','overview') ? 'earnings';
  assert public.factory_agentship_portal(slug,issuer,'subject',email,'trade','consignment_detail',jsonb_build_object('id',stock_request))->>'id'=stock_request::text;
  assert public.factory_agentship_portal(slug,issuer,'subject',email,'earnings','earnings_statement',jsonb_build_object('id',earnings))->>'amount'='12.00';
  assert public.factory_agentship_portal(slug,issuer,'subject',email,'trade','consignment_settlement_detail',
    jsonb_build_object('id',issued_statement))->>'id'=issued_statement::text;

  for data in select jsonb_build_object('scope','trade','action',action)
    from unnest(array['checkout_quote','order_submit','consignment_request','consignment_sale_declare','retail_submit']) action
    union all select '{"scope":"earnings","action":"referral_link"}'::jsonb loop
    begin
      perform public.factory_agentship_portal(slug,issuer,'subject',email,data->>'scope',data->>'action');
      raise exception 'Suspended membership passed authorization for %',data;
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    perform factory_agent_programme.trade_require_membership(programme,agent,clock_timestamp());
    raise exception 'Staff or storefront workflow could create new trade for a suspended member.';
  exception when insufficient_privilege then null; end;
  assert public.factory_agents_admin_command(programme,'reactivate',agent,4)->>'status'='active';
  assert (select consignment_approval from factory_agent_programme.agents where id=agent)='suspended';
  begin
    perform public.factory_agents_admin_command(programme,'terminate',agent,5,'{"reason":"QA termination"}');
    raise exception 'Termination ignored explicit confirmation.';
  exception when invalid_parameter_value then null; end;
  assert public.factory_agents_admin_command(programme,'terminate',agent,5,'{"reason":"QA termination","confirmed":true}')->>'status'='terminated';
  assert public.factory_agent_portal_v1(slug,issuer,'subject',email,'session')->>'state'='terminated';
  assert public.factory_agentship_portal(slug,issuer,'subject',email,'trade','consignment_cancel',
    jsonb_build_object('id',stock_request,'request_id',gen_random_uuid()))->>'status'='cancelled';
  assert public.factory_agentship_portal(slug,issuer,'subject',email,'earnings','earnings_statement',jsonb_build_object('id',earnings))->>'id'=earnings::text;
  assert exists(select from public.audit_logs where action='factory_agents_terminate' and metadata->>'record_id'=agent::text
    and metadata->>'reason'='QA termination');
  begin
    perform public.factory_agentship_portal(slug,issuer,'other','other@example.test','earnings','earnings_statement',jsonb_build_object('id',earnings));
    raise exception 'Another membership read earnings evidence.';
  exception when insufficient_privilege or no_data_found then null; end;
end $$;
select 'PASS: effective rank rollover, authoritative limits, history, payout access and restricted trade' as effective_membership;
rollback;
