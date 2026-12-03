-- A provider collection and an integration's checkout preferences both control quick payment methods.
alter table feedx_integrations.payment_integrations add column method_catalog jsonb
  check (method_catalog is null or jsonb_typeof(method_catalog)='object');
alter table feedx_integrations.payment_integrations add column methods_discovered_at timestamptz;
alter table feedx_integrations.payment_integrations add column checkout_gateway_codes text[];
alter table feedx_integrations.payment_attempts add column gateway_code text
  check (gateway_code is null or gateway_code~'^[A-Za-z0-9_-]{2,48}$');

create function feedx_integrations.checkout_methods(p_integration uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce((
    select jsonb_agg(option.value order by option.ordinality)
    from feedx_integrations.payment_integrations i
    cross join lateral jsonb_array_elements(i.method_catalog->'checkout') with ordinality option
    where i.id=p_integration and i.environment='staging' and i.enabled and i.verified_at is not null
      and i.methods_discovered_at > statement_timestamp()-interval '24 hours'
      and (i.checkout_gateway_codes is null or option.value->>'code'=any(i.checkout_gateway_codes))
  ),'[]'::jsonb)
$$;
revoke all on function feedx_integrations.checkout_methods(uuid) from public,anon,authenticated,service_role;

create function pg_temp.patch_gateway(target regprocedure, previous text, next text)
returns void language plpgsql as $$
declare source text:=pg_get_functiondef(target);
begin
  if strpos(source,previous)=0 then raise exception 'Missing payment method migration anchor in %.',target; end if;
  execute replace(source,previous,next);
end
$$;

select pg_temp.patch_gateway('public.feedx_payment_admin(text,jsonb)',
$old$'enabled',coalesce(i.enabled,false),'verified_at',i.verified_at,'revision',i.revision)$old$,
$new$'enabled',coalesce(i.enabled,false),'verified_at',i.verified_at,'revision',i.revision,
        'method_catalog',i.method_catalog,'methods_discovered_at',i.methods_discovered_at,
        'checkout_gateway_codes',i.checkout_gateway_codes)$new$);
select pg_temp.patch_gateway('public.feedx_payment_admin(text,jsonb)',
$old$update feedx_integrations.payment_integrations set merchant_reference=merchant,enabled=false,verified_at=null,revision=revision+1$old$,
$new$update feedx_integrations.payment_integrations set merchant_reference=merchant,enabled=false,verified_at=null,
        method_catalog=null,methods_discovered_at=null,
        checkout_gateway_codes=case when merchant_reference=merchant then checkout_gateway_codes end,
        revision=revision+1$new$);
select pg_temp.patch_gateway('public.feedx_payment_admin(text,jsonb)',
$old$  elsif p_action='enable' and$old$,
$new$  elsif p_action='save_methods' and entry.id is not null then
    if jsonb_typeof(p_data->'codes') is distinct from 'array' or jsonb_array_length(p_data->'codes')>100 then
      raise exception using errcode='22023',message='Choose payment methods from the discovered list.';
    end if;
    if entry.methods_discovered_at is null or entry.methods_discovered_at <= statement_timestamp()-interval '24 hours' then
      raise exception using errcode='55000',message='Refresh Billplz payment methods before saving.';
    end if;
    if exists(select from jsonb_array_elements(p_data->'codes') selected
      where jsonb_typeof(selected)<>'string' or not exists(
        select from jsonb_array_elements(entry.method_catalog->'checkout') option where option->'code'=selected))
    then raise exception using errcode='22023',message='A selected gateway is no longer available for this collection.'; end if;
    update feedx_integrations.payment_integrations set
      checkout_gateway_codes=array(select distinct jsonb_array_elements_text(p_data->'codes') order by 1),
      revision=revision+1 where id=entry.id returning * into entry;
  elsif p_action='enable' and$new$);

select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$  new_attempt boolean:=false;$old$,
$new$  new_attempt boolean:=false;
  eligible_gateway text;$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$    select * into attempt from feedx_integrations.payment_attempts where order_id=trade_order.id for update;$old$,
$new$    select option->>'code' into eligible_gateway from jsonb_array_elements(feedx_integrations.checkout_methods(integration.id)) option
      where option->>'code'=p_data->>'gateway_code';
    select * into attempt from feedx_integrations.payment_attempts where order_id=trade_order.id for update;$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$insert into feedx_integrations.payment_attempts(integration_id,order_id,amount_minor,currency,merchant_reference)
        values(integration.id,trade_order.id,minor,'MYR',integration.merchant_reference)$old$,
$new$insert into feedx_integrations.payment_attempts(integration_id,order_id,amount_minor,currency,merchant_reference,gateway_code)
        values(integration.id,trade_order.id,minor,'MYR',integration.merchant_reference,eligible_gateway)$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$set state='creating',checked_at=clock_timestamp()$old$,
$new$set state='creating',checked_at=clock_timestamp(),gateway_code=eligible_gateway$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$return jsonb_build_object('state',attempt.state,'hosted_url',$old$,
$new$return jsonb_build_object('state',attempt.state,'direct',eligible_gateway is not null and eligible_gateway=attempt.gateway_code,'hosted_url',$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$  elsif p_action in ('inspect','test','test_finish') then$old$,
$new$  elsif p_action='methods_finish' then
    if jsonb_typeof(p_data->'catalog') is distinct from 'object'
      or jsonb_typeof(p_data#>'{catalog,methods}') is distinct from 'array'
      or jsonb_typeof(p_data#>'{catalog,checkout}') is distinct from 'array'
      or octet_length((p_data->'catalog')::text)>32000 then
      raise exception using errcode='22023',message='Provider payment methods are invalid.';
    end if;
    update feedx_integrations.payment_integrations
      set method_catalog=p_data->'catalog',methods_discovered_at=clock_timestamp()
      where id=merchant_id and environment='staging' and revision=(p_data->>'revision')::integer;
    if not found then raise exception using errcode='40001'; end if;
    return p_data->'catalog';
  elsif p_action in ('inspect','test','test_finish') then$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$'revision',integration.revision,'amount_minor',$old$,
$new$'revision',integration.revision,'gateway_code',attempt.gateway_code,'amount_minor',$new$);
select pg_temp.patch_gateway('public.feedx_payment_worker(text,jsonb)',
$old$'payment_id',verified_payment,'provider_id',bill_id,'amount_minor',settled_amount,'currency',attempt.currency));$old$,
$new$'payment_id',verified_payment,'provider_id',bill_id,'amount_minor',settled_amount,'currency',attempt.currency,
          'confirmation_source',case p_data->>'confirmation_source' when 'signed_callback' then 'signed_callback'
            when 'reconciliation' then 'reconciliation' end));$new$);

select pg_temp.patch_gateway('factory_agent_programme.customer_referral_receipt(uuid)',
$old$'online_payment_status',case$old$,
$new$'payment_methods',feedx_integrations.checkout_methods(o.online_payment_integration_id),
      'online_payment_status',case$new$);
select pg_temp.patch_gateway('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$'currency','MYR','fulfilment',v_shipping,'payment_method',$old$,
$new$'currency','MYR','fulfilment',v_shipping,'payment_methods',
      case when coalesce(online_only,false) then feedx_integrations.checkout_methods(feedx_integrations.payment_options(v_policy.id)) else '[]'::jsonb end,
      'payment_method',$new$);

notify pgrst,'reload schema';
