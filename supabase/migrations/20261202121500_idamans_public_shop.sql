-- Direct retail and Customer Referral share the existing Factory sales lifecycle.
alter table factory_agent_programme.trade_orders alter column agent_id drop not null;
alter table factory_agent_programme.referral_checkouts alter column agent_id drop not null;
do $$
declare item record;
begin
  for item in select conname from pg_constraint
    where conrelid='factory_agent_programme.trade_orders'::regclass and contype='c'
      and (pg_get_constraintdef(oid) like '%customer_snapshot%' or pg_get_constraintdef(oid) like '%mode = ANY%')
  loop
    execute format('alter table factory_agent_programme.trade_orders drop constraint %I',item.conname);
  end loop;
end
$$;
alter table factory_agent_programme.trade_orders
  add constraint trade_orders_sales_mode_check check (mode in ('wholesale','consignment','referral','direct')),
  add constraint trade_orders_buyer_check check ((mode in ('referral','direct'))=(customer_snapshot is not null)),
  add constraint trade_orders_agent_attribution_check check ((mode='direct')=(agent_id is null));
alter table factory_agent_programme.trade_fulfilments add column carrier_name text check (length(carrier_name) between 1 and 80);
alter table factory_agent_programme.trade_fulfilments add column tracking_reference text check (length(tracking_reference) between 1 and 100);
create index trade_orders_direct_due_idx on factory_agent_programme.trade_orders(payment_due_at,id)
  where mode='direct' and status='approved' and dispatch_id is null and payment_due_at is not null;

create temp table public_shop_definitions (target regprocedure primary key, definition text not null) on commit drop;

create function pg_temp.patch_public_shop(target regprocedure, original text, updated text)
returns void language plpgsql as $$
declare source text;
begin
  select d.definition into source from public_shop_definitions d where d.target=$1;
  source:=coalesce(source,pg_get_functiondef(target));
  if strpos(source,original)=0 then raise exception 'Missing Public Shop anchor in % (%).',target,original; end if;
  insert into public_shop_definitions values(target,replace(source,original,updated))
    on conflict on constraint public_shop_definitions_pkey do update set definition=excluded.definition;
end
$$;

select pg_temp.patch_public_shop('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)',
$old$p_mode not in ('wholesale','consignment','referral')$old$,$new$p_mode not in ('wholesale','consignment','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)',
$old$  select t into v_tier from$old$,
$new$  if p_mode='direct' then
    v_terms:=jsonb_build_object('unit_amount',v_product.reference_price,'rule_source','reference_retail_price');
  else
  select t into v_tier from$new$);
select pg_temp.patch_public_shop('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)',
$old$v_product.reference_price,p_mode);$old$,$new$v_product.reference_price,p_mode);
  end if;$new$);
select pg_temp.patch_public_shop('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)',
$old$'rebate_percent', case when$old$,$new$'rebate_percent', case when p_mode='direct' then 0 when$new$);
select pg_temp.patch_public_shop('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)',
$old$when 'consignment' then 'confirmed_sale_and_settlement' else$old$,$new$when 'consignment' then 'confirmed_sale_and_settlement' when 'direct' then 'excluded' else$new$);
select pg_temp.patch_public_shop('factory_agent_programme.checkout_lines(uuid,text,text,text,jsonb,timestamptz)',
$old$    v_amount := v_amount + v_quantity*v_unit;$old$,
$new$    if p_mode='direct' and coalesce(v_unit,0)<=0 then
      raise exception using errcode='P0002',message='The retail price is unavailable.';
    end if;
    v_amount := v_amount + v_quantity*v_unit;$new$);

select pg_temp.patch_public_shop('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$p_mode not in ('wholesale','consignment','referral')$old$,
$new$p_mode not in ('wholesale','consignment','referral','direct') or (p_mode='direct') is distinct from (p_agent is null)$new$);
select pg_temp.patch_public_shop('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$  v_agent := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);$old$,
$new$  if p_mode<>'direct' then v_agent:=factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now); end if;$new$);
select pg_temp.patch_public_shop('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$v_existing.agent_id<>p_agent$old$,$new$v_existing.agent_id is distinct from p_agent$new$);
select pg_temp.patch_public_shop('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$p_mode='referral'$old$,$new$p_mode in ('referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$case p_mode when 'consignment' then 'AG-C-' else 'AG-W-' end$old$,
$new$case p_mode when 'consignment' then 'AG-C-' when 'direct' then 'ID-' else 'AG-W-' end$new$);
select pg_temp.patch_public_shop('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$if v_fulfilment->>'method'='delivery' and$old$,$new$if p_agent is not null and v_fulfilment->>'method'='delivery' and$new$);

select pg_temp.patch_public_shop('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)',
$old$  shortages jsonb;$old$,$new$  shortages jsonb;
  mode text:=case when p_agent.id is null then 'direct' else 'referral' end;$new$);
select pg_temp.patch_public_shop('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)',
$old$,'referral',$old$,$new$,mode,$new$);

select pg_temp.patch_public_shop('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$  member:=factory_agent_programme.trade_require_membership(p_order.programme_id,p_order.agent_id,p_at);$old$,
$new$  if p_order.agent_id is not null then
    member:=factory_agent_programme.trade_require_membership(p_order.programme_id,p_order.agent_id,p_at);
  end if;$new$);
select pg_temp.patch_public_shop('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$if p_order.mode='referral' and not exists$old$,$new$if p_order.mode in ('referral','direct') and not exists$new$);
select pg_temp.patch_public_shop('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$  insert into factory_agent_programme.earnings_notices$old$,$new$  if p_order.agent_id is not null then
  insert into factory_agent_programme.earnings_notices$new$);
select pg_temp.patch_public_shop('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$  on conflict(order_id,title) do nothing;$old$,$new$  on conflict(order_id,title) do nothing;
  end if;$new$);
select pg_temp.patch_public_shop('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$case when p_order.mode='referral' then 'factory_agentship_customer_referral_confirmed' else$old$,
$new$case p_order.mode when 'direct' then 'factory_direct_order_confirmed' when 'referral' then 'factory_agentship_customer_referral_confirmed' else$new$);

select pg_temp.patch_public_shop('factory_agent_programme.trade_activate_stock_commitment()',$old$new.mode='referral'$old$,$new$new.mode in ('referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.trade_payment_deadline_guard()',$old$mode in ('wholesale','referral')$old$,$new$mode in ('wholesale','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',$old$o.mode in ('wholesale','referral')$old$,$new$o.mode in ('wholesale','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',
$old$    insert into factory_agent_programme.earnings_notices$old$,$new$    if candidate.agent_id is not null then
    insert into factory_agent_programme.earnings_notices$new$);
select pg_temp.patch_public_shop('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',
$old$    on conflict(order_id,title) do nothing;$old$,$new$    on conflict(order_id,title) do nothing;
    end if;$new$);
select pg_temp.patch_public_shop('factory_agent_programme.wholesale_payment_readiness(text,text,text,numeric,text,timestamptz)',
$old$p_mode in ('wholesale','referral')$old$,$new$p_mode in ('wholesale','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.wholesale_payment_readiness(text,text,text,numeric,text,timestamptz)',
$old$p_mode='referral' then 'wholesale'$old$,$new$p_mode in ('referral','direct') then 'wholesale'$new$);

select pg_temp.patch_public_shop('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$v_order.mode in ('wholesale','referral')$old$,$new$v_order.mode in ('wholesale','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$v_order.mode='referral' and v_order.payment_window_hours$old$,$new$v_order.mode in ('referral','direct') and v_order.payment_window_hours$new$);
select pg_temp.patch_public_shop('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$    v_agent := factory_agent_programme.trade_require_membership(p_programme,v_order.agent_id,p_at);
    if v_order.mode='consignment' then$old$,
$new$    if v_order.agent_id is not null then
      v_agent:=factory_agent_programme.trade_require_membership(p_programme,v_order.agent_id,p_at);
    end if;
    if v_order.mode='consignment' then$new$);
select pg_temp.patch_public_shop('factory_agent_programme.trade_review_event(factory_agent_programme.trade_orders,text,uuid,jsonb,uuid,timestamptz)',
$old$p_order.mode in ('wholesale','referral')$old$,$new$p_order.mode in ('wholesale','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$join factory_agent_programme.agents a on a.id=o.agent_id$old$,$new$left join factory_agent_programme.agents a on a.programme_id=o.programme_id and a.id=o.agent_id$new$);
select pg_temp.patch_public_shop('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$o.mode in ('wholesale','referral')$old$,$new$o.mode in ('wholesale','referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$    if v_mode is not null and v_mode not in ('wholesale','referral') then$old$,
$new$    if v_mode is not null and v_mode not in ('wholesale','referral','direct') then$new$);

-- Existing public receipts continue to scope referral lookups by beneficiary and hashed token.
select pg_temp.patch_public_shop('factory_agent_programme.referral_customer_order(uuid)',
$old$o.mode='referral'$old$,$new$o.mode in ('referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.customer_referral_receipt(uuid)',
$old$o.mode='referral'$old$,$new$o.mode in ('referral','direct')$new$);
select pg_temp.patch_public_shop('factory_agent_programme.customer_referral_receipt(uuid)',
$old$'dispatch_number',d.dispatch_no,'dispatched_at',d.completed_at,$old$,
$new$'dispatch_number',d.dispatch_no,'dispatched_at',d.completed_at,'source',o.mode,
      'carrier',f.carrier_name,'tracking_reference',f.tracking_reference,$new$);
select pg_temp.patch_public_shop('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$'fulfilment',f.snapshot,'delivery_fee',$old$,
$new$'fulfilment',f.snapshot,'carrier',f.carrier_name,'tracking_reference',f.tracking_reference,'delivery_fee',$new$);

select pg_temp.patch_public_shop('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$  elsif p_action='order_deliver' and v_admin$old$,
$new$  elsif p_action='order_tracking_update' and v_admin and v_order.mode in ('direct','referral')
    and v_order.status in ('dispatched','delivered') then
    if coalesce(length(btrim(p_data->>'carrier')),0) not between 1 and 80
      or coalesce(length(btrim(p_data->>'tracking_reference')),0) not between 1 and 100 then
      raise exception using errcode='22023',message='Enter the carrier and tracking reference.';
    end if;
    update factory_agent_programme.trade_fulfilments set
      carrier_name=btrim(p_data->>'carrier'), tracking_reference=btrim(p_data->>'tracking_reference')
    where order_id=v_id and snapshot->>'method'='delivery';
    if not found then raise exception using errcode='55000',message='Tracking requires a dispatched delivery.'; end if;
  elsif p_action='order_deliver' and v_admin$new$);

select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_quote text:=p_data->>'quote_token';$old$,
$new$  v_quote text:=p_data->>'quote_token';
  v_mode text:=case when p_code is null then 'direct' else 'referral' end;
  online_only boolean:=p_code is null or p_data->>'online_only'='true';$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$coalesce(p_code,'') !~ '^[a-f0-9]{32}$'$old$,
$new$(p_code is not null and p_code !~ '^[a-f0-9]{32}$')$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  select * into v_link from factory_agent_programme.referral_links where programme_id=v_programme and code=p_code;
  if not found then raise exception using errcode='P0002',message='Storefront unavailable.'; end if;$old$,
$new$  if v_programme is null then raise exception using errcode='P0002',message='Storefront unavailable.'; end if;
  if p_code is not null then
    select * into v_link from factory_agent_programme.referral_links where programme_id=v_programme and code=p_code;
    if not found then raise exception using errcode='P0002',message='Storefront unavailable.'; end if;
  end if;$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$c.agent_id=v_link.agent_id$old$,$new$c.agent_id is not distinct from v_link.agent_id$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$o.agent_id=v_link.agent_id and o.mode='referral'$old$,$new$o.agent_id is not distinct from v_link.agent_id and o.mode=v_mode$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$v_checkout.agent_id<>v_link.agent_id$old$,$new$v_checkout.agent_id is distinct from v_link.agent_id$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$    v_member:=factory_agent_programme.trade_require_membership(v_programme,v_link.agent_id,v_now);$old$,
$new$    if p_code is not null then
      v_member:=factory_agent_programme.trade_require_membership(v_programme,v_link.agent_id,v_now);
    end if;$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  if v_policy.id is null or v_customer_id is null or
      (v_terms.programme_id is null and feedx_integrations.payment_options(v_policy.id) is null) then$old$,
$new$  if v_policy.id is null or ((p_action<>'catalogue' or not coalesce(online_only,false)) and
      (v_customer_id is null or ((coalesce(online_only,false) or v_terms.programme_id is null)
        and feedx_integrations.payment_options(v_policy.id) is null))) then$new$);
select pg_temp.patch_public_shop('factory_agent_programme.storefront_readiness(uuid,timestamptz)',
$old$'payment',feedx_integrations.payment_options(pol.id)$old$,
$new$'online_payment',feedx_integrations.payment_options(pol.id) is not null,
    'payment',feedx_integrations.payment_options(pol.id)$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$v_readiness->>'delivery_or_pickup'='true' and v_readiness->>'payment'='true'$old$,
$new$v_customer_id is not null and v_readiness->>'delivery_or_pickup'='true'
        and v_readiness->>'payment'='true' and (not coalesce(online_only,false) or feedx_integrations.payment_options(v_policy.id) is not null)$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$        join factory_agent_programme.agents member on member.programme_id=v_programme and member.id=v_link.agent_id
        cross join lateral jsonb_array_elements(v_policy.settings->'tiers') rank
        cross join lateral (select factory_agent_programme.rank_price_terms(v_policy.settings,rank,i.overrides,i.reference_price,'referral') terms) price
        where (rank->>'key'=member.tier_key or (member.tier_key is null and (rank->>'minimum_packs')::numeric=0))
          and i.policy_id=v_policy.id and i.reference_price>0 and price.terms->>'status'='priced'
          and (price.terms->>'unit_amount')::numeric<=i.reference_price$old$,
$new$        where i.policy_id=v_policy.id and i.reference_price>0
          and (coalesce(online_only,false) or exists (
            select from jsonb_array_elements(v_policy.settings->'tiers') rank
            cross join lateral (select factory_agent_programme.rank_price_terms(v_policy.settings,rank,i.overrides,i.reference_price,'referral') terms) price
            where (rank->>'key'=v_member.tier_key or (v_member.tier_key is null and (rank->>'minimum_packs')::numeric=0))
              and price.terms->>'status'='priced' and (price.terms->>'unit_amount')::numeric<=i.reference_price
          ))$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_fulfilment:=p_data->'fulfilment';$old$,
$new$  v_fulfilment:=p_data->'fulfilment';
  if online_only and jsonb_typeof(v_fulfilment) is distinct from 'object' then
    raise exception using errcode='22023',message='Choose Shipping or Self Pickup.';
  end if;$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$referral_write_quota(v_programme,p_code,v_now)$old$,$new$referral_write_quota(v_programme,coalesce(p_code,'direct'),v_now)$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$v_link.agent_id,'referral',v_request$old$,$new$v_link.agent_id,v_mode,v_request$new$);
select pg_temp.patch_public_shop('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$values('factory_referral_checkout_submitted','factory_agents','Referral order submitted',$old$,
$new$values(case v_mode when 'direct' then 'factory_direct_checkout_submitted' else 'factory_referral_checkout_submitted' end,
      'factory_agents','Retail order submitted',$new$);

-- Reuse the trusted mail queue. A guest recipient comes from the immutable order
-- snapshot. The queue and delivery logs never carry an address or tracking bearer.
alter table transactional_mail.outbox alter column subject_id drop not null;
alter table transactional_mail.outbox add column guest_order_id uuid
  references factory_agent_programme.trade_orders(id) on delete cascade;
alter table transactional_mail.outbox add constraint mail_exactly_one_recipient
  check (num_nonnulls(subject_id,guest_order_id)=1);
create unique index mail_guest_order_topic_once on transactional_mail.outbox(guest_order_id,topic)
  where guest_order_id is not null;

create function transactional_mail.enqueue_shop_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare order_key uuid; event_topic text;
begin
  if tg_table_name='trade_payments' then
    if new.status<>'verified' or new.order_id is null then return new; end if;
    order_key:=new.order_id;
    event_topic:='shop_payment';
  else
    order_key:=new.id;
    if tg_op='INSERT' then event_topic:='shop_order';
    elsif new.status='dispatched' and old.status is distinct from new.status then event_topic:='shop_dispatch';
    else return new;
    end if;
  end if;
  insert into transactional_mail.outbox(brand,guest_order_id,topic,state,source_id)
  select g.slug,o.id,event_topic,new.status,new.id
    from factory_agent_programme.trade_orders o
    join factory_agent_programme.programmes g on g.id=o.programme_id and g.slug='idamans'
    join transactional_mail.channels c on c.brand=g.slug and c.capture_enabled
    where o.id=order_key and o.mode in ('direct','referral')
      and o.online_payment_integration_id is not null and nullif(o.customer_snapshot->>'email','') is not null
  on conflict (guest_order_id,topic) where guest_order_id is not null do nothing;
  return new;
end
$$;
revoke all on function transactional_mail.enqueue_shop_event() from public,anon,authenticated,service_role;
create trigger queue_public_shop_order after insert or update of status on factory_agent_programme.trade_orders
  for each row execute function transactional_mail.enqueue_shop_event();
create trigger queue_public_shop_payment after insert or update of status on factory_agent_programme.trade_payments
  for each row execute function transactional_mail.enqueue_shop_event();

select pg_temp.patch_public_shop('public.transactional_email_claim()',
$old$'state',o.state,'email',$old$,$new$'state',o.state,'order_number',g.order_number,'delivery_method',g.delivery_method,'email',$new$);
select pg_temp.patch_public_shop('public.transactional_email_claim()',
$old$case when u.email_confirmed_at$old$,$new$case when g.order_number is not null then g.email when u.email_confirmed_at$new$);
select pg_temp.patch_public_shop('public.transactional_email_claim()',
$old$from claimed o join auth.users u on u.id=o.subject_id;$old$,
$new$from claimed o left join auth.users u on u.id=o.subject_id
 left join lateral (
   select t.number order_number,t.customer_snapshot->>'email' email,f.snapshot->>'method' delivery_method
   from factory_agent_programme.trade_orders t
   join factory_agent_programme.programmes p on p.id=t.programme_id and p.slug=o.brand
   left join factory_agent_programme.trade_fulfilments f on f.order_id=t.id
   where o.brand='idamans' and t.id=o.guest_order_id and t.mode in ('direct','referral')
     and t.online_payment_integration_id is not null
 ) g on true;$new$);

do $$
declare definition text;
begin
  for definition in select d.definition from public_shop_definitions d loop
    execute definition;
  end loop;
end
$$;

notify pgrst,'reload schema';
