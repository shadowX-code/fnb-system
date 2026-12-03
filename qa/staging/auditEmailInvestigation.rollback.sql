-- FeedX Staging only. These synthetic receipts and source transactions never commit or send.
begin;
set local lock_timeout='5s';
do $$
<<audit_fixture>>
declare
  programme uuid;
  sku text;
  quote jsonb;
  request jsonb;
  order_id uuid;
  q_id uuid;
  lease_id uuid:=gen_random_uuid();
  provider text:='fixture-retained-mail-'||gen_random_uuid();
  viewer uuid;
  agent_subject uuid;
  version_id uuid;
begin
  select g.id,p.id into strict programme,version_id from factory_agent_programme.programmes g
    cross join lateral factory_agent_programme.applicable_policy(g.id,clock_timestamp()) p where g.slug='idamans';
  sku:=public.factory_agent_referral_storefront('idamans',null,'catalogue','{"online_only":true}')#>>'{items,0,sku_id}';
  request:=jsonb_build_object('online_only',true,'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
    'fulfilment',jsonb_build_object('method','pickup'));
  quote:=public.factory_agent_referral_storefront('idamans',null,'quote',request);
  order_id:=(public.factory_agent_referral_storefront('idamans',null,'submit',request||jsonb_build_object(
    'quote_token',quote->>'token','request_id',gen_random_uuid(),'lookup_token',encode(extensions.gen_random_bytes(32),'hex'),
    'customer',jsonb_build_object('name','Rollback-only audit check','email','audit-fixture@example.invalid','phone','0120000000')))->>'order_id')::uuid;
  update transactional_mail.outbox q set lease=lease_id,attempts=1
    where q.context_order_id=audit_fixture.order_id and q.topic='order_confirmed' returning q.id into strict q_id;
  perform public.transactional_email_ack(q_id,lease_id,'accepted',provider,null);
  perform public.transactional_email_event('signed-simulation-'||provider,provider,'email.delivered',now());

  -- Preserve the fixture's canonical storage cleanup sequence.
  delete from factory_agent_programme.earnings_notices e where e.order_id=audit_fixture.order_id;
  delete from factory_agent_programme.referral_checkouts c where c.order_id=audit_fixture.order_id;
  delete from factory_agent_programme.trade_fulfilments f where f.order_id=audit_fixture.order_id;
  delete from factory_agent_programme.trade_order_items i where i.order_id=audit_fixture.order_id;
  delete from factory_agent_programme.trade_orders o where o.id=audit_fixture.order_id;

  assert exists(select from transactional_mail.monitor_evidence e where e.provider_id=provider
    and e.status='delivered' and e.audience='buyer' and e.reference like 'ID-%');
  assert exists(select from transactional_mail.outbox q where q.id=q_id and q.context_order_id is null and q.guest_order_id is null);
  assert exists(select from transactional_mail.outbox q where q.order_reference=(select e.reference from transactional_mail.monitor_evidence e where e.provider_id=provider)
    and q.topic='order_received' and q.finished and q.diagnostic='source_deleted');
  assert not exists(select from transactional_mail.tracking_grants g where g.order_id=audit_fixture.order_id);
  assert (select count(*) from transactional_mail.monitor_evidence e
    where e.reference in ('ID-759','AG-D-760') and e.status='delivered')=2;
  assert exists(select from transactional_mail.monitor_evidence e where e.stream='auth' and e.brand='feedx');
  assert not has_function_privilege('anon','public.transactional_email_admin_monitor(jsonb)','EXECUTE');

  select e.auth_user_id into strict viewer from public.employees e join public.roles r on r.id=e.role_id
    where e.access_state='active' and e.enable_system_login and coalesce(e.is_active,true) and lower(r.name) in ('owner','admin')
    and e.auth_user_id is not null limit 1;
  select u.id into strict agent_subject from auth.users u where u.role='feedx_portal_agent' and u.email_confirmed_at is not null limit 1;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  perform set_config('mail_monitor_qa.agent',agent_subject::text,true);
  perform set_config('mail_monitor_qa.programme',programme::text,true);
  perform set_config('mail_monitor_qa.version',version_id::text,true);
end
$$;
set local role authenticated;
do $$
declare report jsonb;
begin
  report:=public.transactional_email_admin_monitor('{"search":"ID-759","status":"delivered","brand":"idamans"}');
  assert report->>'matched'='1';
  assert not exists(select from public.list_system_audit_events('system','factory_agentship_',0) where module='factory_agentship');
  assert exists(select from public.list_system_audit_events('business','factory_agentship_',0) where module='factory_agentship');
  assert exists(select from public.factory_agentship_audit_history(current_setting('mail_monitor_qa.programme')::uuid,
    'programme',current_setting('mail_monitor_qa.version')::uuid));
  perform set_config('request.jwt.claim.sub',current_setting('mail_monitor_qa.agent'),true);
  begin
    perform public.transactional_email_admin_monitor();
    raise exception 'Scoped Agent was able to read admin receipt data';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.factory_agentship_audit_history(current_setting('mail_monitor_qa.programme')::uuid,'programme',null);
    raise exception 'Scoped Agent was able to read Admin audit data';
  exception when insufficient_privilege then null;
  end;
end
$$;
select 'Archived and new signed evidence, detached source, Auth history, audit filters and role boundaries verified' as result;
rollback;
