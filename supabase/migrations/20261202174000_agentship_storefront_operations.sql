-- Project checkout readiness using named checks and the same channel-specific
-- online payment capability used by the integrated Public Shop.
create function factory_agent_programme.storefront_online_status(p_programme uuid,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object(
    'checks',checks.value,
    'channels',jsonb_object_agg(channel.mode,jsonb_build_object(
      'available',blocker.reason is null,
      'blocker',blocker.reason
    ))
  )
  from factory_agent_programme.programmes programme
  cross join lateral factory_agent_programme.storefront_readiness(programme.id,p_at) checks(value)
  left join lateral factory_agent_programme.applicable_policy(programme.id,p_at) policy on true
  cross join (values ('direct'),('referral')) channel(mode)
  cross join lateral (select case
    when checks.value->>'policy' is distinct from 'true' then 'policy'
    when checks.value->>'retail_customer' is distinct from 'true' then 'retail_customer'
    when checks.value->>'products' is distinct from 'true' then 'products'
    when checks.value->>'delivery_or_pickup' is distinct from 'true' then 'delivery_or_pickup'
    when factory_agent_programme.retail_online_integration(policy.id,channel.mode) is null then 'online_payment'
  end) blocker(reason)
  where programme.id=p_programme
  group by checks.value
$$;

create function public.factory_agentship_storefront_admin(p_programme uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
  if public.current_user_has_permission('factory_agent_programme.view') then
    perform factory_agent_programme.require_admin(false);
  else
    perform factory_agent_programme.require_agent_admin(false);
  end if;
  return (
    select factory_agent_programme.storefront_online_status(p.id,statement_timestamp()) ||
      jsonb_build_object('customer_id',c.id,'customer_name',c.customer_name,'customer_code',c.customer_code)
    from factory_agent_programme.programmes p
    left join factory_agent_programme.referral_settings s on s.programme_id=p.id
    left join public.factory_customers c on c.id=s.customer_id
    where p.id=p_programme
  );
end
$$;

create function factory_agent_programme.affiliate_storefront_blocker(p_programme uuid,p_agent uuid,p_at timestamptz)
returns text language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
  perform factory_agent_programme.trade_require_membership(p_programme,p_agent,p_at);
  return factory_agent_programme.storefront_online_status(p_programme,p_at)#>>'{channels,referral,blocker}';
exception when insufficient_privilege then
  return 'membership';
end
$$;

-- Preserve the existing dashboard field and report a machine-readable reason.
do $$
declare
  definition text := pg_get_functiondef('factory_agent_programme.customer_referral_performance(uuid,uuid,date)'::regprocedure);
  previous text := $old$  'shop_ready',(select count(*)=5 and bool_and(e.value='true'::jsonb)
    from jsonb_each(factory_agent_programme.storefront_readiness(p_programme,statement_timestamp())) e),$old$;
begin
  if strpos(definition,previous)=0 or strpos(definition,'from summary s')=0 then
    raise exception 'Missing Affiliate readiness anchors';
  end if;
  definition := replace(definition,previous,
    $new$  'shop_ready',shop.blocker is null,
  'shop_blocker',shop.blocker,$new$);
  execute replace(definition,'from summary s',
    $new$from summary s
cross join lateral factory_agent_programme.affiliate_storefront_blocker(p_programme,p_agent,statement_timestamp()) shop(blocker)$new$);
end
$$;

revoke all on function factory_agent_programme.storefront_online_status(uuid,timestamptz),
  factory_agent_programme.affiliate_storefront_blocker(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;
revoke all on function public.factory_agentship_storefront_admin(uuid) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_storefront_admin(uuid) to authenticated;
