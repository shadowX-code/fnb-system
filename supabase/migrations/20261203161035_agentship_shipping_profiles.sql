set local lock_timeout='3s';
-- Unedited profiles inherit the exact legacy rule. Pickup and historical snapshots stay in place.
alter table factory_agent_programme.fulfilment_settings
  add column shipping_profiles jsonb,
  add column shipping_weights jsonb not null default '{}';

create function factory_agent_programme.shipping_regions()
returns text[] language sql immutable set search_path=pg_catalog,pg_temp as $$
  select array['west_malaysia','sabah','sarawak','labuan'];
$$;

create function factory_agent_programme.shipping_profile_key(p_mode text)
returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when p_mode in ('direct','referral','retail') then 'retail'
    when p_mode in ('wholesale','consignment','dropshipping') then p_mode end;
$$;

create function factory_agent_programme.legacy_shipping_profiles(p_rule text,p_rate numeric)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  select jsonb_object_agg(profile,jsonb_build_object('rule',coalesce(p_rule,'unavailable'),
    'regions',(select jsonb_object_agg(region,jsonb_strip_nulls(jsonb_build_object(
      'enabled',p_rule is not null,'rate',p_rate))) from unnest(factory_agent_programme.shipping_regions()) region)))
  from unnest(array['retail','wholesale','consignment','dropshipping']) profile;
$$;

create function factory_agent_programme.shipping_region(p_address jsonb)
returns text language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare
  state text := lower(btrim(p_address->>'state'));
  postcode int := (p_address->>'postcode')::int;
  postcode_region text := case
    when postcode between 1000 and 86999 then 'west_malaysia'
    when postcode between 87000 and 87999 then 'labuan'
    when postcode between 88000 and 91999 then 'sabah'
    when postcode between 93000 and 98999 then 'sarawak' end;
  region text := case
    when state='sabah' then 'sabah'
    when state='sarawak' then 'sarawak'
    when state in ('labuan','wp labuan','w.p. labuan','wilayah persekutuan labuan') then 'labuan'
    when state in ('johor','kedah','kelantan','kuala lumpur','wp kuala lumpur','w.p. kuala lumpur','wilayah persekutuan kuala lumpur',
      'melaka','malacca','negeri sembilan','pahang','perak','perlis','pulau pinang','penang','putrajaya','wp putrajaya',
      'w.p. putrajaya','wilayah persekutuan putrajaya','selangor','terengganu') then 'west_malaysia' end;
begin
  if region is null or region is distinct from postcode_region then
    raise exception using errcode='22023',message='Check that the Malaysian postcode and state are in the same shipping region.';
  end if;
  return region;
end;
$$;

create function factory_agent_programme.validate_shipping_profile(p_profile jsonb)
returns void language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare
  rule text := p_profile->>'rule';
  regions jsonb := p_profile->'regions';
  offer jsonb := nullif(p_profile->'free_shipping','null'::jsonb);
  region text;
  rate jsonb;
begin
  if jsonb_typeof(p_profile) is distinct from 'object' or p_profile-array['rule','regions','free_shipping']<>'{}'::jsonb
    or rule is null or rule not in ('unavailable','free','fixed','quantity','weight','manual')
    or jsonb_typeof(regions) is distinct from 'object' or regions-factory_agent_programme.shipping_regions()<>'{}'::jsonb then
    raise exception using errcode='22023',message='Choose a valid shipping rule and regional availability.';
  end if;
  foreach region in array factory_agent_programme.shipping_regions() loop
    rate:=regions->region;
    if jsonb_typeof(rate) is distinct from 'object' or rate-array['enabled','rate']<>'{}'::jsonb
      or jsonb_typeof(rate->'enabled') is distinct from 'boolean' then
      raise exception using errcode='22023',message='Set availability for all four shipping regions.';
    end if;
    if rule in ('fixed','quantity','weight') and rate->'enabled'='true'::jsonb
      and not coalesce(factory_agent_programme.valid_number(rate->'rate',0.01,999999,2),false) then
      raise exception using errcode='22023',message='Enter a positive rate for every enabled shipping region.';
    end if;
  end loop;
  if offer is null then return; end if;
  if jsonb_typeof(offer) is distinct from 'object' or offer-array['basis','threshold','regions','max_subsidy']<>'{}'::jsonb
    or rule not in ('fixed','quantity','weight','manual')
    or offer->>'basis' is null or offer->>'basis' not in ('subtotal','packs')
    or not coalesce(factory_agent_programme.valid_number(offer->'threshold',0.01,99999999,
      case when offer->>'basis'='packs' then 0 else 2 end),false)
    or (offer->>'max_subsidy' is not null and not coalesce(factory_agent_programme.valid_number(offer->'max_subsidy',0.01,999999,2),false))
    or jsonb_typeof(offer->'regions') is distinct from 'array' then
    raise exception using errcode='22023',message='Enter a valid free-shipping threshold, eligible regions and optional maximum subsidy.';
  end if;
  if jsonb_array_length(offer->'regions') not between 1 and 4 or exists (
    select from jsonb_array_elements_text(offer->'regions') o
    where o is null or not o=any(factory_agent_programme.shipping_regions()) or (regions->o->'enabled') is distinct from 'true'::jsonb
  ) or (select count(distinct o) from jsonb_array_elements_text(offer->'regions') o) <> jsonb_array_length(offer->'regions') then
    raise exception using errcode='22023',message='Select enabled, distinct regions for the free-shipping offer.';
  end if;
end;
$$;

create function factory_agent_programme.shipping_price(p_profile jsonb,p_region text,p_subtotal numeric,p_packs int,p_grams numeric)
returns jsonb language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare
  rule text := p_profile->>'rule';
  area jsonb := p_profile->'regions'->p_region;
  offer jsonb := p_profile->'free_shipping';
  rate numeric := (area->>'rate')::numeric;
  base numeric;
  fee numeric;
  discount numeric;
  needed numeric;
  maximum numeric := (offer->>'max_subsidy')::numeric;
  progress jsonb;
begin
  if rule is null or rule='unavailable' or area->'enabled' is distinct from 'true'::jsonb then
    raise exception using errcode='22023',message='Shipping is unavailable for this destination and sales channel.';
  end if;
  if rule in ('fixed','quantity','weight') and (rate is null or rate<=0) then
    raise exception using errcode='22023',message='A shipping rate has not been configured for this destination.';
  end if;
  if rule='weight' and (p_grams is null or p_grams<=0) then
    raise exception using errcode='22023',message='A shipping weight is missing for one or more products. Contact Idamans or choose pickup where available.';
  end if;
  base:=case rule when 'free' then 0 when 'fixed' then rate when 'quantity' then rate*p_packs
    when 'weight' then rate*ceil(p_grams/1000) end;
  if base>999999 then
    raise exception using errcode='22023',message='The shipping quote is above the supported amount. Contact Idamans.';
  end if;
  fee:=base;
  if (offer->'regions') ? p_region then
    needed:=greatest(0,(offer->>'threshold')::numeric-
      case offer->>'basis' when 'packs' then p_packs else p_subtotal end);
    if base is not null and needed=0 then
      discount:=least(base,coalesce(maximum,base));
      fee:=base-discount;
    end if;
    progress:=jsonb_build_object('basis',offer->'basis','threshold',offer->'threshold',
      'remaining',needed,'qualified',needed=0,'max_subsidy',maximum,'discount',discount);
  end if;
  return jsonb_build_object('delivery_rule',rule,'delivery_fee',fee,'shipping_base',base,'shipping_region',p_region)
    || case when rule='weight' then jsonb_build_object('shipping_weight_grams',p_grams) else '{}'::jsonb end
    || case when progress is not null then jsonb_build_object('free_shipping',progress) else '{}'::jsonb end;
end;
$$;

create function factory_agent_programme.fulfilment_options(p_programme uuid,p_agent uuid,p_mode text)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
select jsonb_build_object(
  'delivery',case when profile is null then case when s.delivery_rule is not null then
    jsonb_build_object('rule',s.delivery_rule,'fixed_fee',s.fixed_fee) end
  when profile->>'rule'<>'unavailable' and exists(select from jsonb_each(profile->'regions') r where r.value->'enabled'='true'::jsonb)
    then jsonb_strip_nulls(jsonb_build_object('rule',profile->'rule','free_shipping',profile->'free_shipping')) end,
  'pickup',case when s.pickup_enabled and p_mode is distinct from 'dropshipping' then
    jsonb_build_object('name',s.pickup_name,'address',s.pickup_address,'hours',s.pickup_hours,
      'contact',s.pickup_contact,'instructions',s.pickup_instructions) end,
  'addresses',case when p_agent is not null then coalesce((select jsonb_agg(a.address order by a.last_used_at desc)
    from (select address,last_used_at from factory_agent_programme.saved_delivery_addresses
      where programme_id=p_programme and agent_id=p_agent order by last_used_at desc limit 10) a),'[]'::jsonb)
    else '[]'::jsonb end)
from (values(p_programme)) g(programme_id)
left join factory_agent_programme.fulfilment_settings s using(programme_id)
cross join lateral (select s.shipping_profiles->factory_agent_programme.shipping_profile_key(p_mode) profile) cfg;
$$;

-- Two-argument callers are the retail storefront and its readiness checks.
create or replace function factory_agent_programme.fulfilment_options(p_programme uuid,p_agent uuid default null)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select factory_agent_programme.fulfilment_options(p_programme,p_agent,'retail');
$$;

create function factory_agent_programme.resolve_fulfilment(p_programme uuid,p_agent uuid,p_mode text,p_input jsonb,p_quote jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  options jsonb := factory_agent_programme.fulfilment_options(p_programme,null,p_mode);
  method text := p_input->>'method';
  address jsonb;
  settings factory_agent_programme.fulfilment_settings;
  profile_key text := factory_agent_programme.shipping_profile_key(p_mode);
  profile jsonb;
  quote jsonb;
  grams numeric;
  recipient_email text := nullif(lower(btrim(p_input->>'recipient_email')),'');
begin
  if p_input ? 'recipient_email' and (p_mode<>'dropshipping' or method is distinct from 'delivery'
    or jsonb_typeof(p_input->'recipient_email') is distinct from 'string'
    or recipient_email is null or length(recipient_email)>254
    or recipient_email!~'^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$') then
    raise exception using errcode='22023',message='Enter a valid customer delivery email or leave it blank.';
  end if;
  if p_mode='dropshipping' and (method is distinct from 'delivery' or p_input ? 'save_address') then
    raise exception using errcode='22023',message='Dropshipping requires the recipient’s delivery address. It cannot be saved as an agent address.';
  end if;
  select * into settings from factory_agent_programme.fulfilment_settings where programme_id=p_programme;
  profile:=settings.shipping_profiles->profile_key;
  if p_input is null and (settings.programme_id is null or (p_mode='referral' and profile is null)) then
    return null;
  end if;
  if jsonb_typeof(p_input) is distinct from 'object' or method is null or method not in ('delivery','pickup') then
    raise exception using errcode='22023',message='Choose Delivery or Self Pickup.';
  end if;
  if method='pickup' then
    if options->>'pickup' is null then raise exception using errcode='22023',message='Self Pickup is not available for this programme.'; end if;
    return jsonb_build_object('method','pickup','pickup',options->'pickup','delivery_fee',0);
  end if;
  if options->>'delivery' is null then
    raise exception using errcode='22023',message='Delivery is not available for this sales channel.';
  end if;
  address:=factory_agent_programme.normalize_shipping_address(p_input->'address');
  if profile is null then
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
  end if;
  return jsonb_build_object('method','delivery','address',address)||quote
    || case when recipient_email is not null then jsonb_build_object('recipient_email',recipient_email) else '{}'::jsonb end;
end;
$$;

-- Manual quotations retain the promised threshold and cap from the order snapshot.
-- Record the staff-entered base alongside the confirmed buyer charge.
create or replace function factory_agent_programme.confirm_delivery_fee(p_order uuid,p_fee jsonb,p_actor uuid,p_at timestamptz)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare base numeric;
begin
  if not coalesce(factory_agent_programme.valid_number(p_fee,0,999999,2),false) then
    raise exception using errcode='22023',message='Enter a valid delivery fee.';
  end if;
  base:=(p_fee#>>'{}')::numeric;
  update factory_agent_programme.trade_fulfilments
  set delivery_fee=base-case when snapshot#>>'{free_shipping,qualified}'='true'
      then least(base,coalesce((snapshot#>>'{free_shipping,max_subsidy}')::numeric,base)) else 0 end,
    snapshot=case when snapshot ? 'shipping_profile'
      then snapshot||jsonb_build_object('shipping_base',base) else snapshot end,
    confirmed_by=p_actor,confirmed_at=p_at
  where order_id=p_order and delivery_fee is null and snapshot->>'delivery_rule'='manual';
  if not found then raise exception using errcode='55000',message='There is no pending delivery fee to confirm.'; end if;
end;
$$;

create function factory_agent_programme.shipping_settings_admin(p_programme uuid,p_changes jsonb,p_actor uuid)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  current_settings factory_agent_programme.fulfilment_settings;
  key text := p_changes->>'profile_key';
  profile jsonb := p_changes->'profile';
  weights jsonb := p_changes->'shipping_weights';
  regions text[] := factory_agent_programme.shipping_regions();
  output jsonb;
begin
  if p_changes is not null and not (p_changes ? 'preview') then
    if p_actor is null then raise insufficient_privilege; end if;
    perform from factory_agent_programme.programmes where id=p_programme for update;
    select * into current_settings from factory_agent_programme.fulfilment_settings where programme_id=p_programme;
    if coalesce(current_settings.revision,0) is distinct from (p_changes->>'revision')::int then
      raise exception using errcode='55000',message='Shipping & Delivery Settings changed. Reload before saving.';
    end if;
    if key=any(array['retail','wholesale','consignment','dropshipping']) then
      perform factory_agent_programme.validate_shipping_profile(profile);
      output:=coalesce(current_settings.shipping_profiles,'{}');
      output:=jsonb_set(output,array[key],profile);
      weights:=null;
    elsif key='weights' then
      if jsonb_typeof(weights) is distinct from 'object' or octet_length(weights::text)>40000 or exists(
        select from jsonb_each(weights) w
        where not coalesce(factory_agent_programme.valid_number(w.value,1,1000000000,0),false)
          or not (current_settings.shipping_weights ? w.key or exists(
            select from factory_agent_programme.policy_products pp join factory_agent_programme.policies p on p.id=pp.policy_id
            where p.programme_id=p_programme and pp.sku_id::text=w.key))
      ) then
        raise exception using errcode='22023',message='Use verified whole-gram weights for enrolled Finished Goods packs.';
      end if;
      output:=current_settings.shipping_profiles;
    else
      raise exception using errcode='22023',message='Choose a shipping profile.';
    end if;
    insert into factory_agent_programme.fulfilment_settings(programme_id,shipping_profiles,shipping_weights,updated_by)
    values(p_programme,output,coalesce(weights,current_settings.shipping_weights,'{}'),p_actor)
    on conflict(programme_id) do update set shipping_profiles=excluded.shipping_profiles,shipping_weights=excluded.shipping_weights,
      revision=factory_agent_programme.fulfilment_settings.revision+1,updated_by=p_actor;
    insert into public.audit_logs(user_id,action,module,description,metadata)
    values(auth.uid(),'factory_agentship_fulfilment_settings','factory_agentship','Programme shipping configuration updated',
      jsonb_build_object('programme_id',p_programme,'actor_employee_id',p_actor,'profile',key));
  end if;
  if p_changes ? 'preview' then
    perform factory_agent_programme.validate_shipping_profile(profile);
    if not coalesce(p_changes->>'region'=any(regions),false)
      or not coalesce(factory_agent_programme.valid_number(p_changes->'subtotal',0,9999999999,2),false)
      or not coalesce(factory_agent_programme.valid_number(p_changes->'packs',1,5000000,0),false)
      or (p_changes->>'grams' is not null and not coalesce(factory_agent_programme.valid_number(p_changes->'grams',1,5000000000000000,0),false)) then
      raise exception using errcode='22023',message='Enter a region, discounted product subtotal, pack count and total packed weight if required.';
    end if;
    return factory_agent_programme.shipping_price(profile,p_changes->>'region',(p_changes->>'subtotal')::numeric,
      (p_changes->>'packs')::int,(p_changes->>'grams')::numeric);
  end if;
  select * into current_settings from factory_agent_programme.fulfilment_settings where programme_id=p_programme;
  return jsonb_build_object('shipping_profiles',factory_agent_programme.legacy_shipping_profiles(current_settings.delivery_rule,current_settings.fixed_fee)
      ||coalesce(current_settings.shipping_profiles,'{}'),
    'shipping_weights',coalesce(current_settings.shipping_weights,'{}'),
    'shipping_products',(select coalesce(jsonb_agg(to_jsonb(product) order by product.name,product.code),'[]')
      from (select distinct f.id,f.product_name name,f.product_code code
        from factory_agent_programme.policy_products pp join factory_agent_programme.policies p on p.id=pp.policy_id
        join public.factory_finished_goods f on f.id=pp.sku_id
        where p.programme_id=p_programme and f.status='active') product));
end;
$$;

create function pg_temp.shipping_patch(target regprocedure,old text,new text)
returns void language plpgsql as $$
declare definition text := pg_get_functiondef(target);
begin
  if strpos(definition,old)=0 then raise exception 'Shipping migration anchor missing in %: %',target,old; end if;
  execute replace(definition,old,new);
end;
$$;

select pg_temp.shipping_patch('public.factory_agentship_fulfilment_settings(uuid,jsonb)',
  $old$  if p_changes is not null then$old$,
  $new$  if p_changes ? 'preview' then
    return factory_agent_programme.shipping_settings_admin(p_programme,p_changes,actor);
  end if;
  if p_changes ? 'profile_key' then
    perform factory_agent_programme.shipping_settings_admin(p_programme,p_changes,actor);
  elsif p_changes is not null then$new$);
select pg_temp.shipping_patch('public.factory_agentship_fulfilment_settings(uuid,jsonb)',
  $old$'pickup_enabled',coalesce(current_settings.pickup_enabled,false));$old$,
  $new$'pickup_enabled',coalesce(current_settings.pickup_enabled,false))
    ||factory_agent_programme.shipping_settings_admin(p_programme,null,actor);$new$);
select pg_temp.shipping_patch('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
  $old$factory_agent_programme.resolve_fulfilment(p_programme,p_agent,p_mode,p_input->'fulfilment')$old$,
  $new$factory_agent_programme.resolve_fulfilment(p_programme,p_agent,p_mode,p_input->'fulfilment',v_quote)$new$);
select pg_temp.shipping_patch('factory_agent_programme.checkout_quote(uuid,text,uuid,jsonb)',
  $old$factory_agent_programme.resolve_fulfilment(p_programme,p_agent,v_mode,p_data->'fulfilment')$old$,
  $new$factory_agent_programme.resolve_fulfilment(p_programme,p_agent,v_mode,p_data->'fulfilment',v_quote)$new$);
select pg_temp.shipping_patch('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)',
  $old$factory_agent_programme.resolve_fulfilment(p_policy.programme_id,p_agent.id,mode,p_data->'fulfilment')$old$,
  $new$factory_agent_programme.resolve_fulfilment(p_policy.programme_id,p_agent.id,mode,p_data->'fulfilment',lines)$new$);
select pg_temp.shipping_patch('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
  $old$factory_agent_programme.fulfilment_options(p_programme,p_agent);$old$,
  $new$factory_agent_programme.fulfilment_options(p_programme,p_agent,coalesce(p_data->>'mode','wholesale'));$new$);
select pg_temp.shipping_patch('factory_agent_programme.consignment_return_methods(uuid,boolean)',
  $old$factory_agent_programme.fulfilment_options(p_programme,null)$old$,
  $new$factory_agent_programme.fulfilment_options(p_programme,null,'consignment')$new$);

-- Staff use the existing authenticated command and the same canonical quote as the portals.
select pg_temp.shipping_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
  $old$  if p_action='staff_options' then$old$,
  $new$  if p_action='staff_checkout_quote' then
    declare programme_slug text;
    begin
      select slug into programme_slug from factory_agent_programme.programmes where id=p_programme;
      if p_data->>'mode'='referral' then
        if not exists(select from factory_agent_programme.referral_links
          where programme_id=p_programme and agent_id=(p_data->>'agent_id')::uuid and code=p_data->>'referral_code') then
          raise exception using errcode='22023',message='Enter an Affiliate code that belongs to the selected Agent.';
        end if;
        return public.factory_agent_referral_storefront(programme_slug,p_data->>'referral_code','quote',p_data);
      end if;
      return factory_agent_programme.checkout_quote(p_programme,programme_slug,(p_data->>'agent_id')::uuid,p_data);
    end;
  end if;
  if p_action='staff_options' then$new$);
select pg_temp.shipping_patch('factory_agent_programme.staff_trade_write(uuid,uuid,text,jsonb,uuid)',
  $old$'lookup_token',encode(extensions.gen_random_bytes(32),'hex')));$old$,
  $new$'lookup_token',encode(extensions.gen_random_bytes(32),'hex'))
        ||case when jsonb_typeof(p_data->'fulfilment')='object' then
          jsonb_build_object('fulfilment',p_data->'fulfilment','quote_token',p_data->'quote_token') else '{}'::jsonb end);$new$);
select pg_temp.shipping_patch('factory_agent_programme.staff_trade_write(uuid,uuid,text,jsonb,uuid)',
  $old$jsonb_build_object('fulfilment',p_data->'fulfilment') else '{}'::jsonb end);$old$,
  $new$jsonb_build_object('fulfilment',p_data->'fulfilment') else '{}'::jsonb end
      ||case when p_data->>'quote_token' is not null then jsonb_build_object('quote_token',p_data->'quote_token') else '{}'::jsonb end);$new$);

-- Preserve the old private entry point while routing every active checkout through priced lines.
create or replace function factory_agent_programme.resolve_fulfilment(p_programme uuid,p_agent uuid,p_mode text,p_input jsonb)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select factory_agent_programme.resolve_fulfilment(p_programme,p_agent,p_mode,p_input,null);
$$;

revoke all on function factory_agent_programme.shipping_regions(),factory_agent_programme.shipping_profile_key(text),
  factory_agent_programme.legacy_shipping_profiles(text,numeric),factory_agent_programme.shipping_region(jsonb),
  factory_agent_programme.validate_shipping_profile(jsonb),factory_agent_programme.shipping_price(jsonb,text,numeric,int,numeric),
  factory_agent_programme.fulfilment_options(uuid,uuid,text),factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb,jsonb),
  factory_agent_programme.shipping_settings_admin(uuid,jsonb,uuid)
from public,anon,authenticated,service_role;
