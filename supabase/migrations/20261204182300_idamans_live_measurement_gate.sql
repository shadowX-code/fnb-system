-- Keep the Live subscriber dormant until a separately approved entity and effective time are recorded.
create table idamans_measurement.live_gate (
  singleton boolean primary key default true check (singleton),
  legal_entity_id uuid not null references public.legal_entities(id),
  enabled_from timestamptz
);
alter table idamans_measurement.live_gate enable row level security;
revoke all on table idamans_measurement.live_gate from public, anon, authenticated, service_role;

create or replace view idamans_measurement.eligible with (security_invoker = true) as
select o.id as order_id, c.session_id, c.agent, o.amount as product_subtotal, f.delivery_fee,
       a.paid_at, v.provider, i.environment::text as environment
from idamans_measurement.orders c
join idamans_measurement.sessions s on s.id = c.session_id and s.expires_at > now()
join factory_agent_programme.trade_orders o on o.id = c.order_id
join factory_agent_programme.programmes g on g.id = o.programme_id and g.slug = 'idamans'
join factory_agent_programme.trade_fulfilments f on f.order_id = o.id and f.delivery_fee is not null
join factory_agent_programme.trade_payments p on p.order_id = o.id
  and p.status = 'verified' and p.method = 'online'
join feedx_integrations.payment_attempts a on a.id = p.provider_attempt_id and a.order_id = o.id
  and a.state = 'paid' and a.currency = 'MYR' and a.received_amount_minor = a.amount_minor
  and a.amount_minor = p.amount * 100 and p.amount = o.amount + f.delivery_fee
join feedx_integrations.payment_integrations i on i.id = a.integration_id
  and o.online_payment_integration_id = i.id and i.provider = 'billplz'
left join idamans_measurement.live_gate gate on i.environment = 'production' and i.legal_entity_id = gate.legal_entity_id
left join public.legal_entities entity on entity.id = gate.legal_entity_id and entity.is_active
cross join lateral (values
  ('ga4', s.analytics_since is not null and s.analytics_since <= o.created_at),
  ('meta', s.marketing_since is not null and s.marketing_since <= o.created_at and c.agent is not null)
) v(provider, permitted)
where v.permitted and (i.environment = 'staging' or (
    i.environment = 'production' and entity.id is not null
    and gate.enabled_from <= o.created_at and gate.enabled_from <= now()
    and case v.provider when 'ga4' then s.analytics_since else s.marketing_since end >= gate.enabled_from
  )) and o.mode in ('direct', 'referral')
  and a.paid_at >= greatest(o.created_at, now() - interval '23 hours') and a.paid_at <= now();

create or replace function public.idamans_measurement_workload(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  browser uuid := (p_data->>'session')::uuid;
  result jsonb;
  scope text := coalesce(p_data->>'environment', 'staging');
  live_from timestamptz;
  live_entity uuid;
begin
  if scope not in ('staging','production') then raise exception using errcode='22023'; end if;
  if scope = 'production' then
    select g.enabled_from, g.legal_entity_id into live_from, live_entity
      from idamans_measurement.live_gate g
      join public.legal_entities e on e.id = g.legal_entity_id and e.is_active
      where g.enabled_from <= now();
    if live_from is null then raise exception using errcode='P0002'; end if;
  end if;
  if p_action = 'choice' then
    if jsonb_typeof(p_data->'analytics') is distinct from 'boolean'
       or jsonb_typeof(p_data->'marketing') is distinct from 'boolean' then
      raise exception using errcode='22023';
    end if;
    insert into idamans_measurement.sessions as s (id, analytics_since, marketing_since, expires_at)
    values (browser, case when (p_data->>'analytics')::boolean then now() end,
      case when (p_data->>'marketing')::boolean then now() end, now() + interval '180 days')
    on conflict (id) do update set
      analytics_since = case when excluded.analytics_since is not null
        then coalesce(case when s.expires_at > now() and (live_from is null or s.analytics_since >= live_from) then s.analytics_since end, now()) end,
      marketing_since = case when excluded.marketing_since is not null
        then coalesce(case when s.expires_at > now() and (live_from is null or s.marketing_since >= live_from) then s.marketing_since end, now()) end,
      expires_at = excluded.expires_at;
    return '{}'::jsonb;
  elsif p_action = 'consent' then
    select jsonb_build_object(
      'analytics', analytics_since is not null and (live_from is null or analytics_since >= live_from),
      'marketing', marketing_since is not null and (live_from is null or marketing_since >= live_from))
      into result from idamans_measurement.sessions where id = browser and expires_at > now();
    return coalesce(result, '{}'::jsonb);
  elsif p_action = 'link' then
    insert into idamans_measurement.orders(order_id, session_id, agent)
      select o.id, browser, case when s.marketing_since is not null
          and length(p_data->>'agent') <= 312
          and p_data->>'agent' ~ '^Mozilla/5\.0 [A-Za-z0-9 .;/()+_,:-]{20,}$'
          then p_data->>'agent' end
      from factory_agent_programme.trade_orders o
      join factory_agent_programme.programmes g on g.id = o.programme_id and g.slug = 'idamans'
      join idamans_measurement.sessions s on s.id = browser and s.expires_at > now()
      where o.id = (p_data->>'order')::uuid and o.submission_request = (p_data->>'request_id')::uuid
        and o.created_at >= now() - interval '15 minutes'
        and o.mode in ('direct', 'referral') and o.online_payment_integration_id is not null
        and (s.analytics_since <= o.created_at or s.marketing_since <= o.created_at)
        and (scope = 'staging' or (
          o.created_at >= live_from and (s.analytics_since >= live_from or s.marketing_since >= live_from)
          and exists (select from feedx_integrations.payment_integrations i
            where i.id = o.online_payment_integration_id and i.environment = 'production'
              and i.legal_entity_id = live_entity and i.provider = 'billplz')
        ))
      on conflict (order_id) do nothing;
    return '{}'::jsonb;
  elsif p_action = 'claim' then
    insert into idamans_measurement.deliveries(order_id, provider)
      select e.order_id, e.provider from idamans_measurement.eligible e
      where e.environment = scope and (p_data->'providers') ? e.provider
      on conflict (order_id, provider) do nothing;
    with due as (
      select d.order_id, d.provider from idamans_measurement.deliveries d
      join idamans_measurement.eligible e on e.order_id = d.order_id and e.provider = d.provider
      where e.environment = scope and d.delivered_at is null and d.next_at <= now() and (p_data->'providers') ? d.provider
      order by d.next_at limit 4 for update of d skip locked
    ), claimed as (
      update idamans_measurement.deliveries d
      set lease = gen_random_uuid(), next_at = now() + interval '2 minutes', attempts = attempts + 1
      from due where d.order_id = due.order_id and d.provider = due.provider returning d.*
    )
    select jsonb_agg(jsonb_build_object(
      'provider', c.provider, 'lease', c.lease, 'session', e.session_id, 'agent', e.agent,
      'paid_at', e.paid_at, 'order_id', c.order_id, 'payment_status', 'verified',
      'product_subtotal', e.product_subtotal, 'delivery_fee', e.delivery_fee,
      'items', (select jsonb_agg(jsonb_build_object('sku_id', t.sku_id, 'unit_price', t.unit_price, 'quantity', t.quantity)
        order by t.sku_id) from factory_agent_programme.trade_order_items t where t.order_id = c.order_id)
    )) into result
    from claimed c join idamans_measurement.eligible e
      on e.order_id = c.order_id and e.provider = c.provider and e.environment = scope;
    return coalesce(result, '[]'::jsonb);
  elsif p_action = 'authorize' and scope = 'production' then
    return to_jsonb(exists (select from idamans_measurement.deliveries d
      join idamans_measurement.eligible e on e.order_id = d.order_id and e.provider = d.provider
      where e.environment = scope and d.lease = (p_data->>'lease')::uuid
        and d.delivered_at is null and d.next_at > now()));
  elsif p_action = 'finish' then
    update idamans_measurement.deliveries
    set delivered_at = case when (p_data->>'delivered')::boolean then now() end,
      next_at = now() + least(interval '1 hour', interval '2 minutes' * attempts), lease = null
    where lease = (p_data->>'lease')::uuid and exists (
      select from factory_agent_programme.trade_orders o
      join feedx_integrations.payment_integrations i on i.id = o.online_payment_integration_id
      where o.id = idamans_measurement.deliveries.order_id and i.environment = scope
        and (scope = 'staging' or i.legal_entity_id = live_entity)
    );
    return '{}'::jsonb;
  end if;
  raise exception using errcode='22023';
end;
$$;
revoke all on function public.idamans_measurement_workload(text, jsonb) from public, anon, authenticated;
grant execute on function public.idamans_measurement_workload(text, jsonb) to service_role;

create or replace function public.idamans_measurement_storefront_submit(p_slug text, p_code text, p_data jsonb, p_context jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  receipt jsonb;
begin
  if p_slug is distinct from 'idamans' then raise exception using errcode='22023'; end if;
  receipt := public.factory_agent_referral_storefront(p_slug, p_code, 'submit', p_data);
  if receipt ? 'order_id' then
    begin
      perform public.idamans_measurement_workload('link', jsonb_build_object(
        'order', receipt->>'order_id', 'request_id', p_data->>'request_id',
        'session', p_context->>'session', 'agent', p_context->>'agent', 'environment', p_context->>'environment'
      ));
    exception when others then
      raise warning 'Idamans purchase measurement link unavailable [%]', sqlstate;
    end;
  end if;
  return receipt;
end;
$$;
revoke all on function public.idamans_measurement_storefront_submit(text,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.idamans_measurement_storefront_submit(text,text,jsonb,jsonb) to service_role;

notify pgrst, 'reload schema';
