-- Run against FeedX Staging only. Customer, policy, stock, orders and Contacts fixtures roll back.
begin;
do $$
declare
  actor uuid;
  actor_auth uuid;
  programme uuid;
  entity uuid;
  policy uuid;
  agreement uuid;
  customer uuid;
  agent uuid;
  other_agent uuid;
  location uuid;
  sku uuid;
  contact_id uuid:=gen_random_uuid();
  second_address_id uuid:=gen_random_uuid();
  request_id uuid:=gen_random_uuid();
  first_order uuid;
  repeat_order uuid;
  today date:=factory_agent_programme.business_day(clock_timestamp());
  suffix text:=left(gen_random_uuid()::text,8);
  slug text:='qa-contacts-'||suffix;
  issuer text:='https://qa-contacts.example.test/auth/v1';
  owner_email text:='qa-owner-'||suffix||'@example.test';
  other_email text:='qa-other-'||suffix||'@example.test';
  recipient_email text:='qa-recipient-'||suffix||'@example.test';
  settings jsonb:=factory_agent_programme.defaults();
  first_address jsonb;
  second_address jsonb;
  body jsonb;
  detail jsonb;
  address jsonb;
  quote jsonb;
  intent jsonb;
  order_response jsonb;
  command text;
  personal_id uuid;
  personal jsonb:='{"recipient":"QA Agent","phone":"0123456789","line1":"1 QA Home","postcode":"50000","city":"Kuala Lumpur","state":"Kuala Lumpur"}';
  address_change jsonb;
begin
  assert not has_table_privilege('anon','factory_agent_programme.agent_contacts','select');
  assert not has_table_privilege('authenticated','factory_agent_programme.agent_contacts','insert');
  assert not has_table_privilege('service_role','factory_agent_programme.agent_contacts','select');
  assert not has_function_privilege('authenticated','public.factory_agent_portal_v1(text,text,text,text,text,jsonb)','execute');
  assert not has_function_privilege('service_role','factory_agent_programme.agent_contact(uuid,uuid,text,jsonb)','execute');
  select e.id,e.auth_user_id into strict actor,actor_auth from public.employees e join public.roles r on r.id=e.role_id
    where e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
      and e.auth_user_id is not null and lower(e.employment_status)='active' and lower(r.name) in ('owner','admin')
    order by e.id limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_auth,'role','authenticated')::text,true);
  insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values('QA Contacts '||suffix,'QA-CONTACTS-'||suffix,'QA only',actor,actor) returning id into entity;
  insert into public.factory_customers(customer_name,email,status)
    values('QA Purchasing Agent '||suffix,owner_email,'active') returning id into customer;
  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values('QA Contacts Stock '||suffix,'active',true,'Finished Goods Area') returning id into location;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,pack_size_qty,pack_size_uom,storage_location_id)
    values('QA Contacts Pack','QA-CONTACTS-'||suffix,'active','Pack','Packs',10,120,'g',location) returning id into sku;
  insert into public.factory_finished_good_batch_balances(finished_good_id,storage_location_id,source_type,opening_qty,
    current_balance,batch_no,manufacturing_date,expiry_date) values(sku,location,'adjustment',10,10,'QA-'||suffix,today,today+60);
  policy:=public.factory_agent_programme_admin_save('start',null,null,null,jsonb_build_object('slug',slug,'name','QA Contacts'));
  select id into strict programme from factory_agent_programme.programmes p where p.slug='qa-contacts-'||suffix;
  settings:=jsonb_set(settings,'{defaults,dropshipping}','{"kind":"percentage","value":15}')
    || '{"dropshipping":{"eligibility":"all_active","minimum_units":1,"payment_deadline_hours":24,"rank_qualification":true,"rebate":true}}'
    || jsonb_build_object('products',jsonb_build_array(jsonb_build_object('sku_id',sku,'qualifying_packs_per_unit',1,'reference_price',20,'overrides','{}'::jsonb)));
  perform public.factory_agent_programme_admin_save('save',programme,policy,1,
    jsonb_build_object('name','QA Contacts','legal_entity_id',entity,'effective_from',today,'settings',settings));
  perform public.factory_agent_programme_admin_save('publish',programme,policy,2);
  insert into factory_agent_programme.agents(programme_id,customer_id,status) values(programme,customer,'active') returning id into agent;
  insert into factory_agent_programme.agents(programme_id,status) values(programme,'active') returning id into other_agent;
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
    values(programme,agent,issuer,'owner',true),(programme,other_agent,issuer,'other',true);
  agreement:=(public.factory_agents_admin_command(programme,'publish_agreement',null,null,jsonb_build_object(
    'title','QA nonbinding terms','terms','Fixture only','effective_from',today))->>'id')::uuid;
  perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'accept_agreement',jsonb_build_object('agreement_id',agreement,'accepted',true));
  perform public.factory_agent_portal_v1(slug,issuer,'other',other_email,'accept_agreement',jsonb_build_object('agreement_id',agreement,'accepted',true));
  perform public.factory_agentship_fulfilment_settings(programme,'{"revision":0,"delivery_rule":"free","pickup_enabled":false}');
  insert into factory_agent_programme.trade_terms(programme_id,instructions,updated_by)
    values(programme,'QA bank instructions',actor);

  assert not has_table_privilege('authenticated','factory_agent_programme.saved_delivery_addresses','select');
  assert not has_function_privilege('service_role','factory_agent_programme.manage_delivery_address(uuid,uuid,text,jsonb)','execute');
  -- Compatibility with the pre-existing checkout address key and legacy projection.
  insert into factory_agent_programme.saved_delivery_addresses(programme_id,agent_id,address)
    values(programme,agent,personal) returning id into personal_id;
  assert factory_agent_programme.fulfilment_options(programme,agent)->'addresses'=jsonb_build_array(personal);
  detail:=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_list');
  assert detail#>>'{0,id}'=personal_id::text;
  assert detail#>'{0,address}'=personal;
  assert public.factory_agent_portal_v1(slug,issuer,'other',other_email,'contacts_my_list')='[]';
  address_change:=jsonb_build_object('id',personal_id,'revision',1,'address',personal||'{"line1":"QA new address"}');
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'other',other_email,'contacts_my_edit',address_change);
    raise exception 'Another Agent could modify a saved address';
  exception when no_data_found then null; end;
  detail:=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_edit',address_change);
  assert detail->>'revision'='2';
  assert detail=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_edit',address_change);
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_edit',
      jsonb_set(address_change,'{address,line1}','"QA stale address"'));
    raise exception 'A stale My Addresses revision was accepted';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.factory_agent_portal_v1(slug,issuer,'other',other_email,'contacts_my_remove',
    jsonb_build_object('id',personal_id,'revision',2));
  assert public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_list')=jsonb_build_array(detail);
  perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_remove',
    jsonb_build_object('id',personal_id,'revision',2));
  assert factory_agent_programme.fulfilment_options(programme,agent)->'addresses'='[]';
  detail:=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_create',
    jsonb_build_object('id',personal_id,'address',personal));
  assert detail->>'revision'='1' and detail->'address'=personal;
  assert detail=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_create',
    jsonb_build_object('id',gen_random_uuid(),'address',personal));
  assert public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_list')->'items'='[]';

  first_address:=jsonb_build_object('id',contact_id,'label','Home','line1','1 QA Home','city','Kuala Lumpur','state','Kuala Lumpur','postcode','50000');
  second_address:=first_address||jsonb_build_object('id',second_address_id,'label','Office','line1','2 QA Office');
  body:=jsonb_build_object('id',contact_id,'name','QA Recipient','phone','012 345 6789','email',recipient_email,'notes','Fixture only',
    'addresses',jsonb_build_array(first_address,second_address),'default_address_id',second_address_id);
  detail:=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_create',body);
  assert detail->>'default_address_id'=second_address_id::text;
  assert detail=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_create',body);
  assert public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_list','{"q":"0123456"}')#>>'{items,0,address_count}'='2';
  assert public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_list','{"q":"%"}')->'items'='[]';
  assert public.factory_agent_portal_v1(slug,issuer,'other',other_email,'contacts_list')->'items'='[]';
  foreach command in array array['contacts_get','contacts_edit','contacts_archive'] loop
    begin
      perform public.factory_agent_portal_v1(slug,issuer,'other',other_email,command,jsonb_build_object('id',contact_id,'revision',1));
      raise exception 'Another Agent accessed a contact through %',command;
    exception when no_data_found then null; end;
  end loop;
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_create',body||jsonb_build_object('default_address_id',gen_random_uuid()));
    raise exception 'Invalid default address was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_edit',body||'{"revision":2}');
    raise exception 'A stale contact revision was accepted';
  exception when object_not_in_prerequisite_state then null; end;

  address:=((detail#>'{addresses,1}')-array['id','label'])||jsonb_build_object('recipient',detail->>'name','phone',detail->>'phone');
  intent:=jsonb_build_object('mode','dropshipping','payment_method','bank_transfer',
    'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
    'fulfilment',jsonb_build_object('method','delivery','address',address));
  quote:=public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','checkout_quote',intent);
  assert (quote->>'amount')::numeric=17;
  order_response:=public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','order_submit',
    intent||jsonb_build_object('request_id',gen_random_uuid(),'quote_token',quote->>'token'));
  first_order:=(order_response->>'id')::uuid;
  assert order_response->>'payment_readiness'='ready_to_pay';
  assert order_response->>'number' ~ ('^DS-'||to_char(today,'YYMMDD')||'-[0-9]{2,}$');

  detail:=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_edit',body||jsonb_build_object(
    'revision',1,'name','QA Updated Recipient','default_address_id',contact_id));
  assert detail->>'revision'='2' and detail->>'default_address_id'=contact_id::text;
  address:=((detail#>'{addresses,0}')-array['id','label'])||jsonb_build_object('recipient',detail->>'name','phone',detail->>'phone');
  intent:=jsonb_set(intent,'{fulfilment,address}',address);
  quote:=public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','checkout_quote',intent);
  order_response:=public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','order_submit',
    intent||jsonb_build_object('request_id',gen_random_uuid(),'quote_token',quote->>'token'));
  repeat_order:=(order_response->>'id')::uuid;
  assert repeat_order<>first_order;
  assert public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_archive',jsonb_build_object('id',contact_id,'revision',2))->>'archived'='true';
  assert public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_list')->'items'='[]';
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_get',jsonb_build_object('id',contact_id));
    raise exception 'Archived contact was selectable';
  exception when no_data_found then null; end;
  assert (select snapshot#>>'{address,line1}'='2 QA Office' and snapshot#>>'{address,recipient}'='QA Recipient'
    and not (snapshot ? 'recipient_email') from factory_agent_programme.trade_fulfilments where order_id=first_order);
  assert (select snapshot#>>'{address,line1}'='1 QA Home' and snapshot#>>'{address,recipient}'='QA Updated Recipient'
    from factory_agent_programme.trade_fulfilments where order_id=repeat_order);

  intent:=intent||jsonb_build_object('request_id',request_id,'quote_token',quote->>'token','save_contact',jsonb_build_object('email',recipient_email));
  order_response:=public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','order_submit',intent);
  assert order_response=public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','order_submit',intent);
  detail:=public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_get',jsonb_build_object('id',request_id));
  assert detail->>'email'=recipient_email and detail#>>'{addresses,0,line1}'='1 QA Home';
  assert (select count(*) from factory_agent_programme.agent_contacts where programme_id=programme and archived_at is null)=1;
  assert (select count(*) from factory_agent_programme.trade_orders where programme_id=programme and customer_id=customer
    and customer_snapshot is null and mode='dropshipping')=3;
  assert (select not (snapshot ? 'recipient_email') from factory_agent_programme.trade_fulfilments where order_id=(order_response->>'id')::uuid);
  assert not exists(select from public.factory_customers where email=recipient_email);
  assert (select count(*)=1 and bool_and(a.id=personal_id and a.address=personal)
    from factory_agent_programme.saved_delivery_addresses a where a.programme_id=programme);

  begin
    perform public.factory_agentship_portal(slug,issuer,'owner',owner_email,'trade','order_submit',
      intent||jsonb_build_object('request_id',gen_random_uuid(),'mode','wholesale'));
    raise exception 'Wholesale accepted a recipient directory mutation';
  exception when invalid_parameter_value then null; end;
  update factory_agent_programme.agents set status='suspended' where (programme_id,id)=(programme,agent);
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_list');
    raise exception 'Suspended Agent could open the Contacts workspace';
  exception when insufficient_privilege then null; end;
  begin
    perform public.factory_agent_portal_v1(slug,issuer,'owner',owner_email,'contacts_my_list');
    raise exception 'Suspended Agent could open My Addresses';
  exception when insufficient_privilege then null; end;
end;
$$;
rollback;
select true as contacts_scope_and_repeat_checkout_passed;
