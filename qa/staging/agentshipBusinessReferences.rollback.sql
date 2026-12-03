-- FeedX Staging only. All fixture rows and issued counters roll back.
begin;
do $$
declare
  programme uuid;
  actor uuid;
  actor_auth uuid;
  agent uuid;
  person uuid;
  policy uuid;
  entity uuid;
  order_id uuid;
  rental_id uuid;
  payout_a uuid;
  payout_b uuid;
  payment_id uuid;
  credit_id uuid;
  app uuid;
  new_app uuid;
  draft uuid;
  settlement_id uuid;
  report_id uuid;
  result jsonb;
  reference text;
  prefix text;
  fixture_suffix text:=left(gen_random_uuid()::text,8);
  numbered_day date:=date '2084-04-03';
  period date:=(date_trunc('month',clock_timestamp() at time zone 'Asia/Kuala_Lumpur')-interval '1 month')::date;
  slug text:='qa-business-references-'||fixture_suffix;
  issuer text:='https://references.example.test';
  legacy_no text:='AG-W-'||nextval('factory_agent_programme.trade_order_number');
  application_code text;
  agent_code text;
  number_one text;
  number_two text;
begin
  assert not has_table_privilege('authenticated','factory_agent_programme.permanent_references','select');
  assert not has_function_privilege('anon','factory_agent_programme.issue_business_reference(text,date)','execute');
  assert not has_function_privilege('service_role','factory_agent_programme.issue_permanent_reference(text,integer)','execute');
  assert factory_agent_programme.business_day(timestamptz '2084-04-02 16:01:00+00')=numbered_day;

  foreach prefix in array array['WS','CS','DS','OS','AS','SR','CR','RT','PM','RF','CA','IC','BC'] loop
    assert factory_agent_programme.issue_business_reference(prefix,numbered_day)=prefix||'-840403-01';
    assert factory_agent_programme.issue_business_reference(prefix,numbered_day)=prefix||'-840403-02';
    assert factory_agent_programme.issue_business_reference(prefix,numbered_day+1)=prefix||'-840404-01';
  end loop;
  foreach prefix in array array['ST','RP'] loop
    assert factory_agent_programme.issue_business_reference(prefix,numbered_day)=prefix||'-8404-01';
    assert factory_agent_programme.issue_business_reference(prefix,numbered_day+15)=prefix||'-8404-02';
    assert factory_agent_programme.issue_business_reference(prefix,numbered_day+30)=prefix||'-8405-01';
  end loop;
  for step in 3..101 loop
    reference:=factory_agent_programme.issue_business_reference('DS',numbered_day);
    if step=100 then assert reference='DS-840403-100'; end if;
  end loop;
  assert reference='DS-840403-101';
  begin
    assert factory_agent_programme.issue_business_reference('WS',numbered_day)='WS-840403-03';
    raise sqlstate 'P1234';
  exception when sqlstate 'P1234' then null;
  end;
  assert factory_agent_programme.issue_business_reference('WS',numbered_day)='WS-840403-03';
  number_one:=factory_agent_programme.issue_permanent_reference('AG',5);
  number_two:=factory_agent_programme.issue_permanent_reference('AG',5);
  assert number_one ~ '^AG-[1-9][0-9]{4}$' and number_two ~ '^AG-[1-9][0-9]{4}$' and number_one<>number_two;

  select e.id,e.auth_user_id into strict actor,actor_auth from public.employees e join public.roles r on r.id=e.role_id
    where e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
      and e.auth_user_id is not null and lower(e.employment_status)='active' and lower(r.name) in ('owner','admin')
    order by e.id limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_auth,'role','authenticated')::text,true);
  insert into factory_agent_programme.programmes(slug) values(slug) returning id into programme;
  insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values('QA References '||fixture_suffix,'QA-REF-'||fixture_suffix,'QA only',actor,actor) returning id into entity;
  insert into public.factory_customers(customer_name,email,status)
    values('QA Agent '||fixture_suffix,'qa-reference-'||fixture_suffix||'@example.test','active') returning id into person;
  insert into factory_agent_programme.policies(programme_id,version,name,legal_entity_id,effective_from,settings,operator_snapshot,published_at,published_by)
    values(programme,1,'QA References',entity,period,factory_agent_programme.defaults(),'{}',period at time zone 'Asia/Kuala_Lumpur',actor)
    returning id into policy;

  insert into factory_agent_programme.applications(programme_id,issuer,subject,profile)
    values(programme,issuer,'qa','{"kind":"individual","contact_name":"QA Agent","email":"reference@example.test"}')
    returning id,reference_code into app,application_code;
  insert into factory_agent_programme.agents(programme_id,customer_id,application_id)
    values(programme,person,app) returning id,reference_code into agent,agent_code;
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled) values(programme,agent,issuer,'qa',true);
  assert application_code ~ '^APP-[1-9][0-9]{3}$' and agent_code ~ '^AG-[1-9][0-9]{3}$';
  assert public.factory_agent_portal_v1(slug,issuer,'qa','reference@example.test','application')->>'application_code'=application_code;
  assert public.factory_agent_portal_v1(slug,issuer,'qa','reference@example.test','profile')->>'agent_code'=agent_code;
  assert public.factory_agents_admin_read(programme,'applications',1,application_code)#>>'{rows,0,id}'=app::text;
  assert factory_agent_programme.registered_agent_workspace(programme,1,agent_code,'{}')#>>'{rows,0,id}'=agent::text;
  assert factory_agent_programme.registered_agent_workspace(programme,1,left(agent::text,8),'{}')#>>'{rows,0,id}'=agent::text;
  begin
    update factory_agent_programme.agents set reference_code=number_one where id=agent;
    raise exception 'Permanent agent code could be overwritten.';
  exception when object_not_in_prerequisite_state then null; end;

  insert into factory_agent_programme.applications(programme_id,issuer,subject,profile)
    values(programme,issuer,'unused','{}') returning id,reference_code into new_app,reference;
  delete from factory_agent_programme.applications where id=new_app;
  assert exists(select from factory_agent_programme.permanent_references r where r.code=reference);

  -- The legacy display reference and UUID still resolve in Orders and Warehouse.
  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,mode,number,policy_id,quantity,amount,
    submission_request,submission_input,created_at,updated_at)
    values(programme,agent,person,'wholesale',legacy_no,policy,1,10,gen_random_uuid(),'{}',now(),now()) returning id into order_id;
  assert factory_agent_programme.admin_order_workspace(programme,null,jsonb_build_object('search',legacy_no))#>>'{items,0,id}'=order_id::text;
  assert public.factory_agentship_fulfilment('detail',null,jsonb_build_object('reference',legacy_no))->>'number'=legacy_no;
  insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,reference,evidence,amount,paid_on,submitted_at)
    values(programme,order_id,gen_random_uuid(),'QA external bank receipt','QA evidence',10,numbered_day,numbered_day::timestamp at time zone 'Asia/Kuala_Lumpur')
    returning id,reference_code into payment_id,reference;
  assert reference='PM-840403-03';
  assert factory_agent_programme.agent_payment_evidence_history(programme,order_id,null)#>>'{0,reference}'='QA external bank receipt';
  assert public.factory_agentship_payment_monitor('list',jsonb_build_object('legal_entity_id',entity,'month','2084-04','search',reference))
    #>>'{items,0,id}'=payment_id::text;

  insert into factory_agent_programme.trade_events(order_id,kind,created_at)
    values(order_id,'return',numbered_day at time zone 'Asia/Kuala_Lumpur') returning reference_code into reference;
  assert reference='RT-840403-03';
  assert factory_agent_programme.admin_order_workspace(programme,null,jsonb_build_object('search',reference))#>>'{items,0,id}'=order_id::text;
  insert into factory_agent_programme.trade_events(order_id,kind,created_at)
    values(order_id,'refund',numbered_day at time zone 'Asia/Kuala_Lumpur') returning reference_code into reference;
  assert reference='RF-840403-03';

  insert into factory_agent_programme.membership_change_requests(id,programme_id,agent_id,kind,proposed,previous_identity,evidence_mime,evidence,requested_at)
    values(gen_random_uuid(),programme,agent,'identity','{}','{}','application/pdf','\x255044462d312e34205141210a'::bytea,numbered_day::timestamp at time zone 'Asia/Kuala_Lumpur')
    returning id,reference_code into credit_id,reference;
  assert reference='IC-840403-03';
  assert public.factory_agents_admin_read(programme,'changes',1,reference)#>>'{rows,0,id}'=credit_id::text;
  insert into factory_agent_programme.membership_change_requests(id,programme_id,agent_id,kind,proposed,evidence_mime,evidence,requested_at)
    values(gen_random_uuid(),programme,agent,'bank','{}','application/pdf','\x255044462d312e34205141210a'::bytea,numbered_day::timestamp at time zone 'Asia/Kuala_Lumpur')
    returning reference_code into reference;
  assert reference='BC-840403-03';

  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,mode,number,policy_id,quantity,amount,
    submission_request,submission_input,created_at,updated_at)
    values(programme,agent,person,'consignment','QA-C-'||fixture_suffix,policy,1,10,gen_random_uuid(),'{}',now(),now()) returning id into rental_id;
  insert into factory_agent_programme.trade_events(order_id,kind,status,amount,due_date,reviewed_at,reviewed_by,sold_on,sale_reference)
    values(rental_id,'sale','approved',10,numbered_day,now(),actor,numbered_day-7,'QA sale '||fixture_suffix) returning id into report_id;
  insert into factory_agent_programme.consignment_statement_drafts(programme_id,agent_id,event_ids,due_date,status,approved_at,approved_by,created_by)
    values(programme,agent,array[report_id],numbered_day,'approved',now(),actor,actor) returning id,reference_code into draft,number_one;
  assert number_one='ST-8404-03';
  settlement_id:=factory_agent_programme.trade_create_statement(programme,jsonb_build_object(
    'agent_id',agent,'event_ids',array[report_id],'request_id',draft),actor);
  assert (select number from factory_agent_programme.trade_settlements where id=settlement_id)=number_one;

  insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,lines,subtotal,created_by)
    values(programme,agent,period,'rebate','[]',0,actor) returning id into payout_a;
  insert into factory_agent_programme.earnings_adjustments(statement_id,request_id,amount,reason,created_at,created_by)
    values(payout_a,gen_random_uuid(),-1,'QA return adjustment',numbered_day::timestamp at time zone 'Asia/Kuala_Lumpur',actor)
    returning reference_code into reference;
  assert reference='CA-840403-03';
  update factory_agent_programme.earnings_statements set status='approved',approved_at=now(),approved_by=actor where id=payout_a;
  insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,lines,subtotal,created_by,status,approved_at,approved_by)
    values(programme,agent,period,'commission','[]',1,actor,'approved',now(),actor) returning id into payout_b;
  result:=factory_agent_programme.record_reward_transfer(programme,actor,jsonb_build_object(
    'agent_id',agent,'month',to_char(period,'YYYY-MM'),'amount',0,'reference','QA external transfer '||fixture_suffix,'ids',array[payout_a,payout_b]));
  assert result->>'status'='settled';
  number_one:=factory_agent_programme.earnings_statement_json(payout_a)->>'payout_reference';
  number_two:=factory_agent_programme.earnings_statement_json(payout_b)->>'payout_reference';
  assert number_one is not null and number_one=number_two and number_one ~ ('^RP-'||to_char(period,'YYMM')||'-[0-9]{2,}$');
  assert factory_agent_programme.reward_payout_months(programme,jsonb_build_object('search',number_one))#>>'{items,0,payout_references,0}'=number_one;
end;
$$;
rollback;
select true as agentship_reference_workflows_verified;
