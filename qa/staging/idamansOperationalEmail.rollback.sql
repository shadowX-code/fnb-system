-- Staging only. Verify workflow events, scoped links and outbox claims without sending.
begin;
set local lock_timeout='5s';
do $$
declare
  programme uuid;
  entity uuid;
  agent uuid;
  sku uuid;
  direct_order uuid;
  referred_order uuid;
  drop_order uuid;
  link text;
  guest_token text;
  recipient_token text;
  input jsonb;
  request jsonb;
  receipt jsonb;
  quote jsonb;
  jobs jsonb;
  snapshot jsonb;
  payment uuid;
  status jsonb;
begin
  select g.id,p.legal_entity_id into strict programme,entity from factory_agent_programme.programmes g
    cross join lateral factory_agent_programme.applicable_policy(g.id,clock_timestamp()) p where g.slug='idamans';
  select l.agent_id,l.code into strict agent,link from factory_agent_programme.referral_links l
    join factory_agent_programme.agents a on a.id=l.agent_id and a.status='active'
    where l.programme_id=programme limit 1;
  update transactional_mail.channels set capture_enabled=true,legal_entity_id=entity,capture_until=now()+interval '10 minutes' where brand='idamans';

  receipt:=public.factory_agent_referral_storefront('idamans',null,'catalogue','{"online_only":true}');
  sku:=(receipt#>>'{items,0,sku_id}')::uuid;
  input:=jsonb_build_object('online_only',true,'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
    'fulfilment',jsonb_build_object('method','pickup'));
  quote:=public.factory_agent_referral_storefront('idamans',null,'quote',input);
  request:=input||jsonb_build_object('quote_token',quote->>'token','request_id',gen_random_uuid(),
    'lookup_token',repeat('6',64),'customer',jsonb_build_object('name','Isolated Idamans Mail QA','email','mail-qa@example.invalid','phone','0120000000'));
  receipt:=public.factory_agent_referral_storefront('idamans',null,'submit',request);
  direct_order:=(receipt->>'order_id')::uuid;
  assert receipt->>'status'='approved','Eligible direct fixture confirmed';
  assert (select count(*) from transactional_mail.outbox q where q.context_order_id=direct_order and q.topic='order_confirmed')=1,'One buyer confirmation';
  perform public.factory_agent_referral_storefront('idamans',null,'submit',request);
  assert (select count(*) from transactional_mail.outbox q where q.context_order_id=direct_order and q.topic='order_confirmed')=1,'Replay does not enqueue';
  guest_token:=transactional_mail.tracking_token(direct_order,'guest');
  assert guest_token is not null and guest_token<>repeat('6',64),'Email grant is separate';
  status:=public.factory_agent_referral_storefront('idamans',null,'status',jsonb_build_object('order_id',direct_order,'lookup_token',guest_token));
  assert status->>'order_id'=direct_order::text,'Canonical receipt accepts mail grant';
  begin
    perform public.factory_agent_referral_storefront('idamans',null,'status',jsonb_build_object('order_id',direct_order,'lookup_token',
      transactional_mail.tracking_token(direct_order,'delivery')));
    raise exception 'Delivery grant opened a financial receipt';
  exception when no_data_found then null; end;

  quote:=public.factory_agent_referral_storefront('idamans',link,'quote',input);
  request:=request||jsonb_build_object('quote_token',quote->>'token','request_id',gen_random_uuid(),'lookup_token',repeat('7',64));
  receipt:=public.factory_agent_referral_storefront('idamans',link,'submit',request);
  referred_order:=(receipt->>'order_id')::uuid;
  assert not exists(select from transactional_mail.outbox where context_order_id=referred_order and subject_id is not null),
    'Attribution does not expose the buyer receipt to an affiliate';
  assert public.factory_agent_referral_storefront('idamans',link,'status',jsonb_build_object('order_id',referred_order,
    'lookup_token',transactional_mail.tracking_token(referred_order,'guest')))->>'source'='referral','Affiliate guest receipt preserves attribution';

  input:=jsonb_build_object('mode','dropshipping','payment_method','bank_transfer',
    'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
    'fulfilment',jsonb_build_object('method','delivery','recipient_email',' Recipient-QA@example.invalid ',
      'address',jsonb_build_object('recipient','Recipient QA','phone','0120000000','line1','1 Jalan Ujian','city','Petaling Jaya','state','Selangor','postcode','46000')));
  quote:=factory_agent_programme.checkout_quote(programme,'idamans',agent,input);
  request:=input||jsonb_build_object('request_id',gen_random_uuid(),'quote_token',quote->>'token');
  receipt:=factory_agent_programme.trade_call(programme,agent,null,'order_submit',request);
  drop_order:=(receipt->>'id')::uuid;
  select f.snapshot into snapshot from factory_agent_programme.trade_fulfilments f where f.order_id=drop_order;
  assert snapshot->>'recipient_email'='recipient-qa@example.invalid','Recipient email is private and snapshotted';
  assert not exists(select from transactional_mail.outbox where context_order_id=drop_order and delivery_order_id is not null),'No recipient financial mail';
  perform transactional_mail.enqueue_idamans_event(programme,entity,agent,null,drop_order,'shipment','dispatched',drop_order,'');
  perform transactional_mail.enqueue_idamans_event(programme,entity,agent,null,drop_order,'shipment','dispatched',drop_order,'');
  assert (select count(*) from transactional_mail.outbox where delivery_order_id=drop_order)=1,'One recipient shipment per milestone';
  recipient_token:=transactional_mail.tracking_token(drop_order,'delivery');
  status:=public.factory_agentship_recipient_delivery(drop_order,recipient_token);
  assert status ? 'status' and status - array['reference','status','carrier','tracking_reference','delivered_at','items']='{}', 'Delivery token returns safe projection';
  assert public.factory_agentship_recipient_delivery(drop_order,transactional_mail.tracking_token(drop_order,'guest')) is null,
    'Financial and delivery token purposes cannot be interchanged';
  assert public.factory_agentship_recipient_delivery(direct_order,recipient_token) is null, 'Token bound to its original order';

  update factory_agent_programme.trade_orders set payment_due_at=now()+interval '2 hours' where id in (direct_order,drop_order);
  assert transactional_mail.needs_payment_reminder(drop_order,now()),'Reminder waits for actionable payment';
  perform transactional_mail.queue_due_reminders();
  perform transactional_mail.queue_due_reminders();
  assert (select count(*) from transactional_mail.outbox where context_order_id=drop_order and topic='payment_reminder')=1,'Single reminder';
  insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence)
    values(programme,drop_order,gen_random_uuid(),'submitted','QA-slip','QA only') returning id into payment;
  assert not transactional_mail.needs_payment_reminder(drop_order,now()),'Pending evidence suppresses reminder';
  assert not exists(select from transactional_mail.outbox where context_order_id=drop_order and topic='payment_result'),'Submission is not confirmation';

  jobs:=public.transactional_email_claim();
  assert exists(select from jsonb_array_elements(jobs) x where x->>'order_id'=direct_order::text and x->>'audience'='guest'
    and x->>'tracking_token'=guest_token),'Worker receives exact guest grant for the checkout';
  assert not exists(select from jsonb_array_elements(jobs) x where x->>'audience'='agent' and x->>'tracking_token' is not null),'Agent jobs use authenticated links';
  assert not has_function_privilege('anon','public.transactional_email_claim()','EXECUTE')
    and not has_table_privilege('authenticated','transactional_mail.tracking_grants','SELECT'),'Private grants and claim protected';
end
$$;
select 'Direct/Affiliate capture, Dropshipping split, tracking secrets, dedup and reminder checks passed' as result;
rollback;
