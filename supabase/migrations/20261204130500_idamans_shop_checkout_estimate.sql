-- Share the existing delivery calculation between a priced region and a fully validated address.
create function factory_agent_programme.delivery_pricing(
  p_settings factory_agent_programme.fulfilment_settings,p_mode text,p_destination jsonb,p_lines jsonb
) returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  profile_key text := factory_agent_programme.shipping_profile_key(p_mode);
  profile jsonb := p_settings.shipping_profiles->profile_key;
  grams numeric;
begin
  if profile is null then
    return jsonb_build_object('delivery_rule',p_settings.delivery_rule,'delivery_fee',
      case p_settings.delivery_rule when 'free' then 0 when 'fixed' then p_settings.fixed_fee end);
  end if;
  if profile->>'rule'='weight' then
    select case when count(*)=count(weight) then sum(weight*(line->>'quantity')::int) end into grams
    from jsonb_array_elements(p_lines->'items') line
    cross join lateral (select (p_settings.shipping_weights->>(line->>'sku_id'))::numeric weight) w;
  end if;
  return factory_agent_programme.shipping_price(profile,factory_agent_programme.shipping_region(p_destination),
    (p_lines->>'amount')::numeric,(p_lines->>'quantity')::int,grams)
    || jsonb_build_object('shipping_profile',profile_key);
end;
$$;

create function feedx_integrations.checkout_hosted_fpx(p_integration uuid)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(
    select from feedx_integrations.payment_integrations i
    cross join lateral jsonb_array_elements(i.method_catalog->'methods') method
    where i.id=p_integration and i.provider='billplz' and i.enabled and i.verified_at is not null
      and i.methods_discovered_at>statement_timestamp()-interval '24 hours'
      and lower(method->>'code') in ('fpx','fpxb2b1') and method->'active'='true'::jsonb
  );
$$;

revoke all on function factory_agent_programme.delivery_pricing(factory_agent_programme.fulfilment_settings,text,jsonb,jsonb),
  feedx_integrations.checkout_hosted_fpx(uuid) from public,anon,authenticated,service_role;

create function pg_temp.patch_shop_quote(target regprocedure, previous text, replacement text)
returns void language plpgsql as $$
declare definition text := pg_get_functiondef(target);
begin
  if strpos(definition,previous)=0 then raise exception 'Missing shop checkout migration anchor in %',target; end if;
  execute replace(definition,previous,replacement);
end;
$$;

select pg_temp.patch_shop_quote('factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb,jsonb)',
$old$  if profile is null then
    -- Keep the legacy fee and quote-token shape for unedited profiles.
    quote:=jsonb_build_object('delivery_rule',settings.delivery_rule,'delivery_fee',
      case settings.delivery_rule when 'free' then 0 when 'fixed' then settings.fixed_fee end);
  else
    if profile->>'rule'='weight' then
      select case when count(*)=count(weight) then sum(weight*(line->>'quantity')::int) end into grams
      from jsonb_array_elements(p_quote->'items') line
      cross join lateral (select (settings.shipping_weights->>(line->>'sku_id'))::numeric weight) w;
    end if;
    quote:=factory_agent_programme.shipping_price(profile,factory_agent_programme.shipping_region(address),
      (p_quote->>'amount')::numeric,(p_quote->>'quantity')::int,grams)
      || jsonb_build_object('shipping_profile',profile_key);
  end if;$old$,
$new$  quote:=factory_agent_programme.delivery_pricing(settings,p_mode,address,p_quote);$new$);

select pg_temp.patch_shop_quote('factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb,jsonb)',
$old$  quote jsonb;
  grams numeric;$old$,
$new$  quote jsonb;$new$);

select pg_temp.patch_shop_quote('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)',
$old$  shortages jsonb;$old$,
$new$  shortages jsonb;
  estimate_only boolean := coalesce(p_data->'estimate_only'='true'::jsonb,false);
  delivery_input jsonb := p_data->'fulfilment';
  destination jsonb := delivery_input->'address';
  settings factory_agent_programme.fulfilment_settings;$new$);

select pg_temp.patch_shop_quote('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)',
$old$  shipping:=factory_agent_programme.resolve_fulfilment(p_policy.programme_id,p_agent.id,mode,p_data->'fulfilment',lines);
  fee:=(shipping->>'delivery_fee')::numeric;
  p_agent.customer_id:=p_customer;
  token:=factory_agent_programme.fulfilment_token(factory_agent_programme.checkout_token(
    p_policy,p_agent,mode,lines->'items',p_instructions,p_at),shipping);$old$,
$new$  if estimate_only and delivery_input->>'method'='delivery' then
    if jsonb_typeof(destination) is distinct from 'object' or destination-array['postcode','state']<>'{}'::jsonb
       or jsonb_typeof(destination->'postcode') is distinct from 'string'
       or jsonb_typeof(destination->'state') is distinct from 'string'
       or coalesce(destination->>'postcode','')!~'^[0-9]{5}$'
       or coalesce(length(btrim(destination->>'state')),0) not between 1 and 80 then
      raise exception using errcode='22023',message='Enter a Malaysian postcode and state to estimate shipping.';
    end if;
    perform factory_agent_programme.shipping_region(destination);
    if factory_agent_programme.fulfilment_options(p_policy.programme_id,null,mode)->>'delivery' is null then
      raise exception using errcode='22023',message='Delivery is not available for this sales channel.';
    end if;
    select * into settings from factory_agent_programme.fulfilment_settings where programme_id=p_policy.programme_id;
    shipping:=jsonb_build_object('method','delivery')
      ||factory_agent_programme.delivery_pricing(settings,mode,destination,lines);
  else
    shipping:=factory_agent_programme.resolve_fulfilment(p_policy.programme_id,p_agent.id,mode,delivery_input,lines);
  end if;
  fee:=(shipping->>'delivery_fee')::numeric;
  if not estimate_only then
    p_agent.customer_id:=p_customer;
    token:=factory_agent_programme.fulfilment_token(factory_agent_programme.checkout_token(
      p_policy,p_agent,mode,lines->'items',p_instructions,p_at),shipping);
  end if;$new$);

select pg_temp.patch_shop_quote('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)',
$old$  return jsonb_build_object('token',token,'product_subtotal',lines->'amount','delivery_fee',fee,$old$,
$new$  return (case when estimate_only then '{}'::jsonb else jsonb_build_object('token',token) end)
    ||jsonb_build_object('product_subtotal',lines->'amount','delivery_fee',fee,$new$);

select pg_temp.patch_shop_quote('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$      'payment_method',
      case when v_online_integration is not null then 'online'$old$,
$new$      'hosted_fpx',coalesce(online_only,false) and feedx_integrations.checkout_hosted_fpx(v_online_integration),
      'payment_method',
      case when v_online_integration is not null then 'online'$new$);
