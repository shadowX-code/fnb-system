-- Run on FeedX Staging after the retail terms evidence migration. Nothing is committed.
begin;
set local lock_timeout = '5s';
do $$
declare
  programme uuid;
  operator uuid;
  sku uuid;
  link text;
  receipt jsonb;
  quote jsonb;
  catalogue jsonb;
  placed_order uuid;
  lookup text := repeat('4',64);
  intent jsonb;
  input jsonb;
  terms_id uuid;
  today date := factory_agent_programme.business_day(clock_timestamp());
  doc jsonb := '{"terms":"QA Terms","privacy":"QA Privacy","shipping":"QA Shipping","returns":"QA Returns"}';
begin
  select p.id, policy.legal_entity_id into strict programme,operator
  from factory_agent_programme.programmes p
  cross join lateral factory_agent_programme.applicable_policy(p.id,clock_timestamp()) policy
  where p.slug='idamans';
  assert not exists(select from factory_agent_programme.retail_terms_versions where programme_id=programme), 'QA requires unpublished retail terms';
  update transactional_mail.channels set capture_enabled=true where brand='idamans';

  catalogue:=public.factory_agent_referral_storefront('idamans',null,'catalogue','{"online_only":true}');
  assert catalogue->>'status'='ready' and not (catalogue ? 'legal_terms'), 'Existing checkout readiness';
  sku:=(catalogue#>>'{items,0,sku_id}')::uuid;
  intent:=jsonb_build_object('online_only',true,'items',jsonb_build_array(jsonb_build_object('sku_id',sku,'quantity',1)),
    'fulfilment',jsonb_build_object('method','pickup'));
  quote:=public.factory_agent_referral_storefront('idamans',null,'quote',intent);
  assert not (quote ? 'legal_terms'), 'No legal bundle before the first release';
  input:=intent||jsonb_build_object('quote_token',quote->>'token','request_id',gen_random_uuid(),
    'lookup_token',lookup,'customer',jsonb_build_object('name','Isolated Retail Terms QA','email','retail-terms@example.invalid','phone','0120000000'));
  receipt:=public.factory_agent_referral_storefront('idamans',null,'submit',input);
  assert (receipt->>'order_id') is not null and not (receipt ? 'accepted_terms'), 'Legacy evidence stays absent';

  insert into factory_agent_programme.retail_terms_versions(programme_id,legal_entity_id,version,effective_from,documents)
  values(programme,operator,'QA-v1',today,jsonb_build_object('ms',doc,'en',doc)) returning id into terms_id;

  assert public.factory_agent_referral_storefront('idamans',null,'submit',input)->>'order_id'=receipt->>'order_id',
    'A previous request replays under its original legal state';
  catalogue:=public.factory_agent_referral_storefront('idamans',null,'catalogue','{"online_only":true}');
  assert catalogue#>>'{legal_terms,id}'=terms_id::text, 'Published version is projected';
  quote:=public.factory_agent_referral_storefront('idamans',null,'quote',intent);
  assert quote#>>'{legal_terms,id}'=terms_id::text, 'Quote carries the same exact version';
  input:=input||jsonb_build_object('request_id',gen_random_uuid(),'quote_token',quote->>'token');
  begin
    perform public.factory_agent_referral_storefront('idamans',null,'submit',input);
    raise exception 'Accepted a new order without legal assent';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.factory_agent_referral_storefront('idamans',null,'submit',input||jsonb_build_object('terms_acceptance',
      jsonb_build_object('version_id',gen_random_uuid(),'locale','en')));
    raise exception 'Accepted the wrong legal version';
  exception when sqlstate 'PT409' then null; end;

  input:=input||jsonb_build_object('terms_acceptance',jsonb_build_object('version_id',terms_id,'locale','ms'));
  receipt:=public.factory_agent_referral_storefront('idamans',null,'submit',input);
  placed_order:=(receipt->>'order_id')::uuid;
  assert receipt#>>'{accepted_terms,version}'='QA-v1' and receipt#>>'{accepted_terms,locale}'='ms'
    and receipt#>>'{accepted_terms,terms}'='QA Terms' and receipt#>>'{accepted_terms,accepted_at}' is not null, 'Buyer can view exact accepted text';
  assert (select count(*) from factory_agent_programme.referral_checkouts c
    where c.order_id=placed_order and c.retail_terms_id=terms_id and c.retail_terms_locale='ms' and c.retail_terms_accepted_at is not null)=1,
    'Server records evidence exactly once';
  assert public.factory_agent_referral_storefront('idamans',null,'submit',input)->>'order_id'=placed_order::text,
    'Identical accepted submit stays idempotent';
  begin
    update factory_agent_programme.referral_checkouts c set retail_terms_locale='en' where c.order_id=placed_order;
    raise exception 'Edited immutable acceptance';
  exception when sqlstate '55000' then null; end;
  begin
    update factory_agent_programme.retail_terms_versions set version='edited' where id=terms_id;
    raise exception 'Edited an immutable release';
  exception when sqlstate '55000' then null; end;

  insert into factory_agent_programme.retail_terms_versions(programme_id,legal_entity_id,version,effective_from,documents)
  values(programme,operator,'QA-future',today+1,jsonb_build_object('ms',doc,'en',doc));
  catalogue:=public.factory_agent_referral_storefront('idamans',null,'catalogue','{"online_only":true}');
  assert catalogue#>>'{legal_terms,id}'=terms_id::text, 'Future versions stay hidden';

  select l.code into link from factory_agent_programme.referral_links l
  join factory_agent_programme.agents a on a.id=l.agent_id and a.programme_id=l.programme_id and a.status='active'
  where l.programme_id=programme order by l.created_at limit 1;
  if link is not null then
    quote:=public.factory_agent_referral_storefront('idamans',link,'quote',intent);
    input:=input||jsonb_build_object('request_id',gen_random_uuid(),'quote_token',quote->>'token');
    receipt:=public.factory_agent_referral_storefront('idamans',link,'submit',input);
    assert receipt#>>'{accepted_terms,version}'='QA-v1' and receipt->>'source'='referral', 'Affiliate order retains legal evidence and attribution';
  end if;
end;
$$;
select 'retail terms acceptance, replay, immutability and future-version checks passed' as result;
rollback;
