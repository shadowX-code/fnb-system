-- Optional, per-channel policy overrides. Existing policy rows and payment snapshots stay intact.
create function factory_agent_programme.payment_method_policy()
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  select '{
    "inherited":{
      "wholesale":["bank_transfer"],"consignment":["bank_transfer"],
      "referral":["online","bank_transfer"],"dropshipping":["bank_transfer","online"]
    },
    "proposed":{
      "wholesale":["bank_transfer"],"consignment":["bank_transfer"],
      "referral":["online"],"dropshipping":["bank_transfer","online"]
    }
  }'::jsonb
$$;

create function factory_agent_programme.allowed_payment_methods(p_settings jsonb,p_channel text)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  select coalesce(p_settings->'payment_methods'->p_channel,
    factory_agent_programme.payment_method_policy()->'inherited'->p_channel,'[]'::jsonb)
$$;

create function factory_agent_programme.validate_payment_methods(p_methods jsonb)
returns void language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare entry record; supported jsonb:=factory_agent_programme.payment_method_policy()->'inherited';
begin
  if p_methods is null then return; end if;
  if jsonb_typeof(p_methods) is distinct from 'object' or p_methods-array['wholesale','consignment','referral','dropshipping']<>'{}' then
    raise exception using errcode='22023',message='Choose supported payment methods for each Agentship channel.';
  end if;
  for entry in select key,value from jsonb_each(p_methods) loop
    if jsonb_typeof(entry.value) is distinct from 'array' then
      raise exception using errcode='22023',message='Use a list of payment methods for each Agentship channel.';
    end if;
    if not (supported->entry.key @> entry.value) or jsonb_array_length(entry.value)<>
      (select count(distinct method) from jsonb_array_elements(entry.value) method) then
      raise exception using errcode='22023',message='A payment method is unsupported or repeated for this channel.';
    end if;
  end loop;
end
$$;

create function factory_agent_programme.retail_online_integration(p_policy uuid,p_channel text)
returns uuid language sql stable set search_path=pg_catalog,pg_temp as $$
  select feedx_integrations.payment_options(p.id) from factory_agent_programme.policies p
  where p.id=p_policy and (p_channel='direct' or
    (p_channel='referral' and factory_agent_programme.allowed_payment_methods(p.settings,'referral') ? 'online'))
$$;

create or replace function factory_agent_programme.referral_payment_terms(p_policy uuid,p_offline text)
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce('online:'||factory_agent_programme.retail_online_integration(p.id,'referral'),
    case when factory_agent_programme.allowed_payment_methods(p.settings,'referral') ? 'bank_transfer'
      and nullif(btrim(p_offline),'') is not null then p_offline end)
  from factory_agent_programme.policies p where p.id=p_policy
$$;

-- Check the legacy bank routes at entry. Issued settlements and existing orders continue to use their snapshots.
create function factory_agent_programme.assert_bank_payment_method(p_settings jsonb,p_channel text,p_instructions text)
returns void language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
  if not coalesce(p_settings->'payment_methods' ? p_channel,false) then return; end if;
  if not (factory_agent_programme.allowed_payment_methods(p_settings,p_channel) ? 'bank_transfer') then
    raise exception using errcode='PT409',message=case p_channel
      when 'referral' then 'Bank Transfer is unavailable for staff-assisted Customer Referral. Check the Public Shop or this channel’s payment settings.'
      when 'consignment' then 'Consignment needs a permitted settlement payment method before new stock requests can be placed.'
      else 'Bank Transfer is disabled for Wholesale in the applicable policy.' end,hint='checkout_payment_unavailable';
  end if;
  if p_channel<>'consignment' and nullif(btrim(p_instructions),'') is null then
    raise exception using errcode='PT409',message='Bank Transfer instructions are missing. Contact the programme operator.',hint='checkout_payment_unavailable';
  end if;
end
$$;

create or replace function factory_agent_programme.dropshipping_payment_methods(p_policy uuid,p_instructions text)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(available.method order by available.method),'[]') from factory_agent_programme.policies p
  cross join lateral (values
    ('bank_transfer',nullif(btrim(p_instructions),'') is not null),
    ('online',feedx_integrations.payment_options(p.id) is not null)
  ) available(method,configured)
  where p.id=p_policy and available.configured
    and factory_agent_programme.allowed_payment_methods(p.settings,'dropshipping') ? available.method
$$;

revoke all on function factory_agent_programme.payment_method_policy(),
  factory_agent_programme.allowed_payment_methods(jsonb,text),factory_agent_programme.validate_payment_methods(jsonb),
  factory_agent_programme.retail_online_integration(uuid,text),
  factory_agent_programme.assert_bank_payment_method(jsonb,text,text)
from public,anon,authenticated,service_role;

create function pg_temp.patch_channel_payments(target regprocedure,previous text,replacement text)
returns void language plpgsql as $$
declare source text:=pg_get_functiondef(target);
begin
  if strpos(source,previous)=0 then raise exception 'Missing channel payment anchor in %',target; end if;
  execute replace(source,previous,replacement);
end
$$;

select pg_temp.patch_channel_payments('factory_agent_programme.validate_settings(jsonb)',
$old$'referral_rank_qualification','dropshipping'];$old$,
$new$'referral_rank_qualification','dropshipping','payment_methods'];$new$);
select pg_temp.patch_channel_payments('factory_agent_programme.validate_settings(jsonb)',
$old$begin
 if p_settings ? 'dropshipping'$old$,
$new$begin
 perform factory_agent_programme.validate_payment_methods(p_settings->'payment_methods');
 if p_settings ? 'dropshipping'$new$);
select pg_temp.patch_channel_payments('public.factory_agent_programme_admin_read()',
$old$'today', v_today,$old$,
$new$'today', v_today,'payment_method_policy',factory_agent_programme.payment_method_policy(),$new$);

select pg_temp.patch_channel_payments('factory_agent_programme.checkout_quote(uuid,text,uuid,jsonb)',
$old$  if v_mode='dropshipping' then
    v_instructions:=factory_agent_programme.dropshipping_payment_terms(v_policy.id,v_agent,p_data->>'payment_method',v_instructions);
  end if;$old$,
$new$  if v_mode='dropshipping' then
    v_instructions:=factory_agent_programme.dropshipping_payment_terms(v_policy.id,v_agent,p_data->>'payment_method',v_instructions);
  else
    perform factory_agent_programme.assert_bank_payment_method(v_policy.settings,v_mode,v_instructions);
  end if;$new$);

select pg_temp.patch_channel_payments('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$    v_online_integration:=feedx_integrations.payment_options(v_policy.id);
    v_instructions:=coalesce('online:'||v_online_integration,v_instructions);
  end if;$old$,
$new$    v_online_integration:=factory_agent_programme.retail_online_integration(v_policy.id,p_mode);
    if v_online_integration is not null then
      v_instructions:='online:'||v_online_integration;
    elsif p_mode='direct' or p_input->>'online_only'='true' then
      raise exception using errcode='PT409',message='Online Payment is unavailable for this checkout.',hint='storefront_setup_required';
    else
      perform factory_agent_programme.assert_bank_payment_method(v_policy.settings,p_mode,v_instructions);
    end if;
  else
    perform factory_agent_programme.assert_bank_payment_method(v_policy.settings,p_mode,v_instructions);
  end if;$new$);

-- Only a fresh structured storefront submission uses the online-only requirement. Retries return
-- their existing checkout above the policy/availability checks, including those from earlier releases.
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_readiness jsonb;$old$,
$new$  v_readiness jsonb;
  v_online_integration uuid;
  v_payment_terms text;$new$);
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_readiness:=factory_agent_programme.storefront_readiness(v_programme,v_now);$old$,
$new$  v_online_integration:=factory_agent_programme.retail_online_integration(v_policy.id,v_mode);
  v_payment_terms:=case when v_mode='direct' then 'online:'||v_online_integration
    else factory_agent_programme.referral_payment_terms(v_policy.id,v_terms.payment_instructions) end;
  v_readiness:=factory_agent_programme.storefront_readiness(v_programme,v_now);$new$);
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$feedx_integrations.payment_options(v_policy.id)$old$,$new$v_online_integration$new$);
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$    and v_readiness->>'payment'='true'$old$,
$new$    and v_payment_terms is not null$new$);
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$factory_agent_programme.referral_payment_terms(v_policy.id,v_terms.payment_instructions),p_data,v_now$old$,
$new$v_payment_terms,p_data,v_now$new$);
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$case when v_online_integration is not null then 'online' else 'bank_transfer' end,$old$,
$new$case when v_online_integration is not null then 'online' when v_payment_terms is not null and not coalesce(online_only,false) then 'bank_transfer' end,$new$);
select pg_temp.patch_channel_payments('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$jsonb_build_object('fulfilment',v_fulfilment,'quote_token',v_quote)$old$,
$new$jsonb_build_object('fulfilment',v_fulfilment,'quote_token',v_quote)
      || case when online_only then jsonb_build_object('online_only',true) else '{}'::jsonb end$new$);

-- The Admin Referral setup projection uses the same capability and policy intersection.
select pg_temp.patch_channel_payments('factory_agent_programme.storefront_readiness(uuid,timestamptz)',
$old$feedx_integrations.payment_options(pol.id) is not null$old$,
$new$factory_agent_programme.retail_online_integration(pol.id,'referral') is not null$new$);
select pg_temp.patch_channel_payments('factory_agent_programme.storefront_readiness(uuid,timestamptz)',
$old$'payment',factory_agent_programme.retail_online_integration(pol.id,'referral') is not null or exists$old$,
$new$'payment',factory_agent_programme.retail_online_integration(pol.id,'referral') is not null or
      factory_agent_programme.allowed_payment_methods(pol.settings,'referral') ? 'bank_transfer' and exists$new$);

select pg_temp.patch_channel_payments('factory_agent_programme.assisted_trade_options(uuid,jsonb)',
$old$  select t into rank_terms$old$,
$new$  if channel in ('wholesale','consignment','referral') then
    begin
      perform factory_agent_programme.assert_bank_payment_method(policy.settings,channel,
        (select payment_instructions from factory_agent_programme.trade_terms where programme_id=p_programme));
    exception when sqlstate 'PT409' then
      return jsonb_build_object('state','payment_unavailable','message',sqlerrm,'products','[]'::jsonb);
    end;
  end if;
  select t into rank_terms$new$);

-- A Legal Entity-scoped read through the existing Payment Integrations RBAC. No merchant references,
-- recent transactions, credentials or Vault identifiers are returned to the settings summary.
select pg_temp.patch_channel_payments('public.feedx_payment_admin(text,jsonb)',
$old$feedx_integrations.payment_admin_allowed(p_action <> 'list')$old$,
$new$feedx_integrations.payment_admin_allowed(p_action not in ('list','summary'))$new$);
select pg_temp.patch_channel_payments('public.feedx_payment_admin(text,jsonb)',
$old$  if p_action in ('list','authorize') then$old$,
$new$  if p_action='summary' then
    return (select jsonb_build_object('provider',i.provider,'environment',coalesce(i.environment,'staging'),
      'status',case when i.id is null then 'unconfigured' when not e.is_active then 'inactive_entity'
        when i.verified_at is null then 'unverified' when i.enabled then 'enabled' else 'verified' end,
      'hosted_payment',coalesce(e.is_active and i.enabled and i.verified_at is not null,false),
      'available_groups',case when e.is_active then coalesce((select jsonb_agg(distinct choice->>'group')
        from jsonb_array_elements(feedx_integrations.checkout_methods(i.id)) choice),'[]') else '[]'::jsonb end,
      'methods_discovered_at',i.methods_discovered_at)
      from public.legal_entities e left join feedx_integrations.payment_integrations i
        on i.legal_entity_id=e.id and i.environment='staging' and i.provider='billplz'
      where e.id=entity);
  end if;
  if p_action in ('list','authorize') then$new$);

notify pgrst,'reload schema';
