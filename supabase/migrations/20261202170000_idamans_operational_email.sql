-- Operational email remains off until the channel is explicitly configured. Auth keeps its own switch.
alter table transactional_mail.channels
  add column legal_entity_id uuid references public.legal_entities(id),
  add column capture_until timestamptz;
alter table transactional_mail.outbox
  add column legal_entity_id uuid references public.legal_entities(id),
  add column delivery_order_id uuid references factory_agent_programme.trade_orders(id) on delete cascade,
  add column context_order_id uuid references factory_agent_programme.trade_orders(id) on delete cascade,
  add column event_key text,
  add column diagnostic text;
alter table transactional_mail.outbox drop constraint mail_exactly_one_recipient;
alter table transactional_mail.outbox add constraint mail_exactly_one_recipient
  check (num_nonnulls(subject_id,guest_order_id,delivery_order_id)=1);
drop index transactional_mail.mail_guest_order_topic_once;
create index mail_order_topic_context on transactional_mail.outbox(context_order_id,topic) where context_order_id is not null;
create unique index mail_event_once on transactional_mail.outbox(brand,event_key) where event_key is not null;

-- Only the trusted worker can derive the two non-interchangeable link purposes.
-- The ledger and browser order records retain no recoverable mail bearer.
create table transactional_mail.tracking_grants (
  order_id uuid primary key references factory_agent_programme.trade_orders(id) on delete cascade,
  seed bytea not null default extensions.gen_random_bytes(32) check (octet_length(seed)=32)
);
alter table transactional_mail.tracking_grants enable row level security;
revoke all on transactional_mail.tracking_grants from public,anon,authenticated,service_role;

create function transactional_mail.tracking_token(p_order uuid,p_audience text)
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select encode(extensions.hmac(convert_to('idamans/mail/'||p_audience||'/'||p_order,'UTF8'),g.seed,'sha256'),'hex')
  from transactional_mail.tracking_grants g where g.order_id=p_order and p_audience in ('guest','delivery')
$$;

create function transactional_mail.active_entity(p_programme uuid,p_at timestamptz)
returns uuid language sql stable set search_path=pg_catalog,pg_temp as $$
  select p.legal_entity_id from factory_agent_programme.applicable_policy(p_programme,p_at) p
$$;

create function transactional_mail.capture_is_open(p_entity uuid)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce((select capture_enabled and (capture_until is null or capture_until>now())
    and legal_entity_id=p_entity and auth_issuer='https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1'
    from transactional_mail.channels where brand='idamans'),false)
$$;

create function transactional_mail.enqueue_idamans_event(
  p_programme uuid,p_entity uuid,p_agent uuid,p_application uuid,p_order uuid,
  p_topic text,p_state text,p_source uuid,p_occurrence text
) returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_mode text;
  v_identity uuid;
  v_key text:=jsonb_build_array(p_topic,p_state,p_source,p_occurrence)::text;
begin
  if not transactional_mail.capture_is_open(p_entity) then return; end if;
  if not exists(select from factory_agent_programme.programmes where id=p_programme and slug='idamans') then return; end if;
  select mode into v_mode from factory_agent_programme.trade_orders where programme_id=p_programme and id=p_order;
  if v_mode in ('direct','referral') then
    if exists(select from factory_agent_programme.trade_orders t
      where t.id=p_order and nullif(btrim(t.customer_snapshot->>'email'),'') is not null) then
      insert into transactional_mail.tracking_grants(order_id) values(p_order) on conflict do nothing;
      insert into transactional_mail.outbox(brand,legal_entity_id,guest_order_id,context_order_id,topic,state,source_id,event_key)
        values('idamans',p_entity,p_order,p_order,p_topic,p_state,p_source,v_key||':guest') on conflict do nothing;
    end if;
    return; -- An Affiliate never receives the buyer's messages or receipt link.
  end if;

  if v_mode='dropshipping' and p_topic='shipment' and p_state in ('dispatched','delivered') and
    exists(select from factory_agent_programme.trade_fulfilments f
      where f.order_id=p_order and f.snapshot->>'method'='delivery' and f.snapshot->>'recipient_email' is not null) then
    insert into transactional_mail.tracking_grants(order_id) values(p_order) on conflict do nothing;
    insert into transactional_mail.outbox(brand,legal_entity_id,delivery_order_id,context_order_id,topic,state,source_id,event_key)
      values('idamans',p_entity,p_order,p_order,p_topic,p_state,p_source,v_key||':delivery') on conflict do nothing;
  end if;

  select u.id into v_identity
  from factory_agent_programme.applications a
  join auth.users u on u.id::text=a.subject
  where a.programme_id=p_programme
    and a.id=coalesce(p_application,(select application_id from factory_agent_programme.agents where id=p_agent and programme_id=p_programme))
    and a.issuer='https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1'
    and u.email_confirmed_at is not null and u.role='feedx_portal_agent'
    and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' and u.raw_app_meta_data->>'feedx_agent_programme'='idamans';
  if v_identity is not null then
    insert into transactional_mail.outbox(brand,legal_entity_id,subject_id,context_order_id,topic,state,source_id,event_key)
      values('idamans',p_entity,v_identity,p_order,p_topic,p_state,p_source,v_key||':agent') on conflict do nothing;
  end if;
end
$$;

-- Maintain one semantic event capture trigger per authoritative table.
drop trigger queue_public_shop_order on factory_agent_programme.trade_orders;
drop trigger queue_public_shop_payment on factory_agent_programme.trade_payments;

create or replace function transactional_mail.enqueue_agent_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_topic text;
  v_state text:=new.status;
  v_programme uuid;
  v_entity uuid;
  v_agent uuid;
  v_app uuid;
  v_order factory_agent_programme.trade_orders;
  v_occurrence text:='';
begin
  if tg_op='UPDATE' and old.status is not distinct from new.status then return new; end if;
  if not exists(select from transactional_mail.channels where brand='idamans' and capture_enabled
    and (capture_until is null or capture_until>now())) then return new; end if;
  case tg_table_name
    when 'applications' then
      v_programme:=new.programme_id; v_app:=new.id; v_topic:='application';
      v_occurrence:=new.revision::text;
    when 'agents' then
      if v_state not in ('active','suspended','terminated') then return new; end if;
      v_programme:=new.programme_id; v_agent:=new.id; v_topic:='membership';
      v_occurrence:=new.updated_at::text;
    when 'trade_orders' then
      v_order:=new;
      v_topic:=case
        when v_state='submitted' then 'order_received'
        when v_state='approved' then 'order_confirmed'
        when v_state in ('rejected','cancelled','expired') then 'order_closed'
        when v_state in ('dispatched','delivered') and new.mode<>'consignment' then 'shipment'
        when v_state in ('dispatched','received') and new.mode='consignment' then 'consignment_stock'
      end;
      if v_topic is null then return new; end if;
    when 'trade_payments' then
      if v_state not in ('verified','rejected') or new.order_id is null then return new; end if;
      select * into v_order from factory_agent_programme.trade_orders where id=new.order_id and programme_id=new.programme_id;
      v_topic:='payment_result';
    when 'trade_events' then
      if new.kind<>'refund' or v_state<>'approved' then return new; end if;
      select * into v_order from factory_agent_programme.trade_orders where id=new.order_id;
      v_topic:='refund';
    when 'trade_settlements' then
      if v_state not in ('outstanding','settled') then return new; end if;
      v_programme:=new.programme_id; v_agent:=new.agent_id; v_topic:='consignment_statement';
      select case when count(distinct p.legal_entity_id)=1 then min(p.legal_entity_id::text)::uuid end into v_entity
      from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
      join factory_agent_programme.policies p on p.id=o.policy_id
      where e.settlement_id=new.id;
      -- Sales are linked just after statement insertion. Dispatch rechecks the final source entities.
    when 'earnings_statements' then
      if new.kind not in ('rebate','commission') or v_state<>'settled' then return new; end if;
      v_programme:=new.programme_id; v_agent:=new.agent_id; v_topic:='reward_paid';
      v_state:=new.kind;
      select min(pol.legal_entity_id::text)::uuid into v_entity
      from jsonb_array_elements(new.lines) line join factory_agent_programme.policies pol
        on pol.programme_id=new.programme_id and pol.version::text=line->>'policy_version'
      having count(distinct pol.legal_entity_id)=1;
      if v_entity is null and exists(select from jsonb_array_elements(new.lines) line where line ? 'policy_version') then
        return new;
      end if;
    else return new;
  end case;
  if v_order.id is not null then
    v_agent:=v_order.agent_id; v_programme:=v_order.programme_id;
    select legal_entity_id into v_entity from factory_agent_programme.policies where id=v_order.policy_id and programme_id=v_programme;
  end if;
  v_entity:=coalesce(v_entity,transactional_mail.active_entity(v_programme,clock_timestamp()));
  perform transactional_mail.enqueue_idamans_event(v_programme,v_entity,v_agent,v_app,v_order.id,v_topic,v_state,new.id,v_occurrence);
  return new;
end
$$;

create function transactional_mail.needs_payment_reminder(p_order uuid,p_at timestamptz)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(
    select from factory_agent_programme.trade_orders o
    where o.id=p_order and o.mode in ('direct','referral','wholesale','dropshipping') and o.status='approved'
      and o.payment_due_at>p_at and o.payment_due_at<=p_at+interval '4 hours'
      and not exists(select from factory_agent_programme.trade_payments p where p.order_id=o.id and p.status in ('submitted','verified'))
      and not exists(select from feedx_integrations.payment_attempts a where a.order_id=o.id
        and a.state in ('creating','uncertain','review','paid'))
  )
$$;

create function transactional_mail.queue_due_reminders()
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare entry record;
begin
  for entry in
    select o.*,p.legal_entity_id from factory_agent_programme.trade_orders o
    join factory_agent_programme.programmes g on g.id=o.programme_id and g.slug='idamans'
    join factory_agent_programme.policies p on p.id=o.policy_id
    where o.status='approved' and o.payment_due_at>now() and o.payment_due_at<=now()+interval '4 hours'
      and transactional_mail.capture_is_open(p.legal_entity_id)
      and transactional_mail.needs_payment_reminder(o.id,now())
      and not exists(select from transactional_mail.outbox q
        where q.context_order_id=o.id and q.topic='payment_reminder' and q.state='due')
    order by o.payment_due_at,o.id limit 40
  loop
    perform transactional_mail.enqueue_idamans_event(entry.programme_id,entry.legal_entity_id,entry.agent_id,null,
      entry.id,'payment_reminder','due',entry.id,'');
  end loop;
end
$$;

create or replace function public.transactional_email_claim() returns jsonb language plpgsql
security definer set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
  perform transactional_mail.queue_due_reminders();
  update transactional_mail.outbox set finished=true,outcome='expired',diagnostic='retry_window_elapsed',lease=null
    where not finished and (created_at<now()-interval '1 day' or attempts>=8) and next_at<=now();
  with due as (
    select o.id from transactional_mail.outbox o where not o.finished and o.next_at<=now()
      and transactional_mail.capture_is_open(o.legal_entity_id)
    order by o.next_at,o.id limit 8 for update of o skip locked
  ), claimed as (
    update transactional_mail.outbox o set lease=gen_random_uuid(),attempts=attempts+1,
      first_attempt=coalesce(first_attempt,now()),next_at=now()+interval '3 minutes'
    from due where o.id=due.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',q.id,'lease',q.lease,'brand',q.brand,'topic',q.topic,'state',q.state,
    'audience',case when q.guest_order_id is not null then 'guest' when q.delivery_order_id is not null then 'delivery' else 'agent' end,
    'order_id',o.id,'order_number',o.number,'mode',o.mode,'delivery_method',f.snapshot->>'method',
    'related_id',q.source_id,
    'obsolete',case
      when q.topic='payment_reminder' then not transactional_mail.needs_payment_reminder(o.id,now())
      when q.topic='order_received' then o.status is distinct from 'submitted'
      when q.topic='consignment_statement' then exists(select from factory_agent_programme.trade_events e
        join factory_agent_programme.trade_orders sale on sale.id=e.order_id join factory_agent_programme.policies pol on pol.id=sale.policy_id
        where e.settlement_id=q.source_id and pol.legal_entity_id is distinct from q.legal_entity_id)
      else false end,
    'referral',case when q.guest_order_id is not null and o.mode='referral' then l.code end,
    'tracking_token',case
      when q.guest_order_id is not null and checkout.order_id is not null then transactional_mail.tracking_token(o.id,'guest')
      when q.delivery_order_id is not null and o.mode='dropshipping' then transactional_mail.tracking_token(o.id,'delivery') end,
    'email',case
      when q.guest_order_id is not null and checkout.order_id is not null then o.customer_snapshot->>'email'
      when q.delivery_order_id is not null and o.mode='dropshipping' then f.snapshot->>'recipient_email'
      when u.email_confirmed_at is not null and u.role='feedx_portal_agent' and u.deleted_at is null
        and coalesce(u.banned_until,'-infinity')<=now() and u.raw_app_meta_data->>'feedx_agent_programme'=q.brand
        and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' then u.email end
  )),'[]') into result
  from claimed q left join auth.users u on u.id=q.subject_id
  left join factory_agent_programme.trade_orders o on o.id=q.context_order_id
  left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
  left join factory_agent_programme.referral_checkouts checkout on checkout.order_id=q.guest_order_id
  left join factory_agent_programme.referral_links l on l.programme_id=o.programme_id and l.agent_id=o.agent_id;
  return result;
end
$$;

create function public.transactional_email_ack(p_id uuid,p_lease uuid,p_outcome text,p_provider text,p_diagnostic text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if p_outcome not in ('accepted','retry','failed','suppressed')
    or ((p_outcome='accepted')<>(p_provider is not null))
    or (p_diagnostic is not null and p_diagnostic not in (
      'invalid_recipient','not_approved','event_obsolete','invalid_template','provider_unavailable','provider_rate_limit',
      'provider_rejected','provider_conflict','provider_unauthorized','provider_network')) then
      raise exception 'Invalid delivery result';
  end if;
  update transactional_mail.outbox set lease=null,outcome=p_outcome,diagnostic=p_diagnostic,
    finished=p_outcome<>'retry',provider_id=p_provider,
    next_at=now()+make_interval(mins=>least(90,2^attempts)::integer)
    where id=p_id and lease=p_lease and not finished;
end
$$;
create or replace function public.transactional_email_ack(p_id uuid,p_lease uuid,p_outcome text,p_provider text)
returns void language sql security definer set search_path=pg_catalog,pg_temp as $$
  select public.transactional_email_ack(p_id,p_lease,p_outcome,p_provider,null)
$$;

create function pg_temp.patch_idamans_mail(target regprocedure,anchor text,replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,anchor)=0 then raise exception 'Missing Idamans mail anchor in %',target; end if;
  execute replace(definition,anchor,replacement);
end
$$;

-- Original checkout tokens and owner-generated recipient links remain valid.
select pg_temp.patch_idamans_mail('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$and c.lookup_hash=v_token_hash$old$,
$new$and (c.lookup_hash=v_token_hash or p_data->>'lookup_token'=transactional_mail.tracking_token(c.order_id,'guest'))$new$);
select pg_temp.patch_idamans_mail('public.factory_agentship_recipient_delivery(uuid,text)',
$old$and f.recipient_lookup_hash=case when p_token~'^[0-9a-f]{64}$' then extensions.digest(decode(p_token,'hex'),'sha256') end$old$,
$new$and (f.recipient_lookup_hash=case when p_token~'^[0-9a-f]{64}$' then extensions.digest(decode(p_token,'hex'),'sha256') end
      or (f.snapshot->>'recipient_email' is not null and p_token=transactional_mail.tracking_token(o.id,'delivery')))$new$);

-- Keep the optional email in the original fulfilment snapshot. It can never be saved to the Agent address book.
select pg_temp.patch_idamans_mail('factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb)',
$old$  rule text;
begin$old$,
$new$  rule text;
  recipient_email text:=nullif(lower(btrim(p_input->>'recipient_email')),'');
begin
  if p_input ? 'recipient_email' and (p_mode<>'dropshipping' or method is distinct from 'delivery'
    or jsonb_typeof(p_input->'recipient_email') is distinct from 'string'
    or recipient_email is null or length(recipient_email)>254
    or recipient_email!~'^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$') then
    raise exception using errcode='22023',message='Enter a valid customer delivery email or leave it blank.';
  end if;$new$);
select pg_temp.patch_idamans_mail('factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb)',
$old$case rule when 'free' then 0 when 'fixed' then (options#>>'{delivery,fixed_fee}')::numeric end);$old$,
$new$case rule when 'free' then 0 when 'fixed' then (options#>>'{delivery,fixed_fee}')::numeric end)
    || case when recipient_email is not null then jsonb_build_object('recipient_email',recipient_email) else '{}'::jsonb end;$new$);

create function transactional_mail.operational_tick()
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare worker text;
begin
  if not exists(select from transactional_mail.channels c where c.brand='idamans'
    and transactional_mail.capture_is_open(c.legal_entity_id)) then return; end if;
  select decrypted_secret into worker from vault.decrypted_secrets where name='feedx_staging_transactional_email_worker';
  if worker is null then return; end if;
  perform net.http_post(
    url:='https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/dispatch',
    headers:=jsonb_build_object('Authorization','Bearer '||worker,'Content-Type','application/json'),
    body:='{}'::jsonb, timeout_milliseconds:=20000);
end
$$;
select cron.schedule('feedx_staging_operational_email','* * * * *','select transactional_mail.operational_tick()');

revoke all on function transactional_mail.tracking_token(uuid,text),transactional_mail.active_entity(uuid,timestamptz),
  transactional_mail.capture_is_open(uuid),transactional_mail.enqueue_idamans_event(uuid,uuid,uuid,uuid,uuid,text,text,uuid,text),
  transactional_mail.needs_payment_reminder(uuid,timestamptz),transactional_mail.queue_due_reminders(),transactional_mail.operational_tick(),
  public.transactional_email_ack(uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.transactional_email_ack(uuid,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';
