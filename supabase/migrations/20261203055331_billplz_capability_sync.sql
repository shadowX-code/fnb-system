-- Keep current direct-routing preferences and make future capabilities opt-in.
alter table feedx_integrations.payment_integrations
  add column methods_sync_claim uuid,
  add column methods_sync_attempted_at timestamptz,
  add column methods_sync_failed_at timestamptz;

update feedx_integrations.payment_integrations i set checkout_gateway_codes=array(
  select distinct option->>'code' from jsonb_array_elements(coalesce(i.method_catalog->'checkout','[]')) option
  where option->>'code' is not null order by 1
) where i.checkout_gateway_codes is null;

alter table feedx_integrations.payment_integrations
  alter column checkout_gateway_codes set default '{}',
  alter column checkout_gateway_codes set not null;

create function feedx_integrations.due_payment_capabilities()
returns setof uuid language sql stable set search_path=pg_catalog,pg_temp as $$
  select i.id from feedx_integrations.payment_integrations i
  join public.legal_entities e on e.id=i.legal_entity_id and e.is_active
  where i.environment='staging' and i.verified_at is not null
    and (i.methods_discovered_at is null or i.methods_discovered_at<=statement_timestamp()-interval '6 hours')
    and (i.methods_sync_attempted_at is null or i.methods_sync_attempted_at<=statement_timestamp()-interval '30 minutes')
  order by i.methods_discovered_at nulls first,i.id limit 4
$$;
revoke all on function feedx_integrations.due_payment_capabilities() from public,anon,authenticated,service_role;

create function pg_temp.patch_capability(target regprocedure, previous text, next text)
returns void language plpgsql as $$
declare source text:=pg_get_functiondef(target);
begin
  if strpos(source,previous)=0 then raise exception 'Missing Billplz capability anchor in %.',target; end if;
  execute replace(source,previous,next);
end
$$;

select pg_temp.patch_capability('feedx_integrations.checkout_methods(uuid)',
$old$      and (i.checkout_gateway_codes is null or option.value->>'code'=any(i.checkout_gateway_codes))$old$,
$new$      and i.method_catalog->'gateways_verified'='true'::jsonb
      and option.value->>'code'=any(i.checkout_gateway_codes)$new$);

select pg_temp.patch_capability('public.feedx_payment_admin(text,jsonb)',
$old$        'checkout_gateway_codes',i.checkout_gateway_codes)$old$,
$new$        'checkout_gateway_codes',i.checkout_gateway_codes,'methods_sync_failed_at',i.methods_sync_failed_at)$new$);

select pg_temp.patch_capability('public.feedx_payment_admin(text,jsonb)',
$old$        checkout_gateway_codes=case when merchant_reference=merchant then checkout_gateway_codes end,$old$,
$new$        checkout_gateway_codes=case when merchant_reference=merchant then checkout_gateway_codes else '{}' end,
        methods_sync_claim=null,methods_sync_attempted_at=null,methods_sync_failed_at=null,$new$);

select pg_temp.patch_capability('public.feedx_payment_admin(text,jsonb)',
$old$      where jsonb_typeof(selected)<>'string' or not exists(
        select from jsonb_array_elements(entry.method_catalog->'checkout') option where option->'code'=selected))$old$,
$new$      where jsonb_typeof(selected)<>'string' or (
        not ((selected#>>'{}')=any(entry.checkout_gateway_codes)) and (
          entry.method_catalog->'gateways_verified' is distinct from 'true'::jsonb or not exists(
            select from jsonb_array_elements(entry.method_catalog->'checkout') option where option->'code'=selected))))$new$);

select pg_temp.patch_capability('public.feedx_payment_worker(text,jsonb)',
$old$  elsif p_action='methods_finish' then$old$,
$new$  elsif p_action='methods_due' then
    return (select coalesce(jsonb_agg(due),'[]') from feedx_integrations.due_payment_capabilities() due);
  elsif p_action='methods_begin' then
    update feedx_integrations.payment_integrations i set methods_sync_claim=gen_random_uuid(),methods_sync_attempted_at=clock_timestamp()
    where i.id=merchant_id and i.environment='staging' and i.verified_at is not null
      and exists(select from public.legal_entities e where e.id=i.legal_entity_id and e.is_active)
      and (i.methods_sync_claim is null or i.methods_sync_attempted_at<clock_timestamp()-interval '2 minutes')
      and (p_data->>'revision' is null or i.revision=(p_data->>'revision')::integer)
      and (p_data->>'only_if_due' is distinct from 'true' or (
        (i.methods_discovered_at is null or i.methods_discovered_at<=clock_timestamp()-interval '6 hours')
        and (i.methods_sync_attempted_at is null or i.methods_sync_attempted_at<=clock_timestamp()-interval '30 minutes')))
    returning * into integration;
    return jsonb_build_object('claim',integration.methods_sync_claim,'revision',integration.revision);
  elsif p_action='methods_fail' then
    update feedx_integrations.payment_integrations i set methods_sync_failed_at=clock_timestamp(),methods_sync_claim=null
      where i.id=merchant_id and i.methods_sync_claim=(p_data->>'claim')::uuid;
    return '{}'::jsonb;
  elsif p_action='methods_finish' then$new$);

select pg_temp.patch_capability('public.feedx_payment_worker(text,jsonb)',
$old$      or octet_length((p_data->'catalog')::text)>32000$old$,
$new$      or p_data#>'{catalog,gateways_verified}' is distinct from 'true'::jsonb
      or octet_length((p_data->'catalog')::text)>32000$new$);

select pg_temp.patch_capability('public.feedx_payment_worker(text,jsonb)',
$old$      set method_catalog=p_data->'catalog',methods_discovered_at=clock_timestamp()
      where id=merchant_id and environment='staging' and revision=(p_data->>'revision')::integer;$old$,
$new$      set method_catalog=p_data->'catalog',methods_discovered_at=clock_timestamp(),
        methods_sync_failed_at=null,methods_sync_claim=null
      where id=merchant_id and environment='staging' and revision=(p_data->>'revision')::integer
        and methods_sync_claim=(p_data->>'claim')::uuid;$new$);

-- Reuse the existing single-use, Staging-only worker claim and scheduler.
select pg_temp.patch_capability('feedx_integrations.queue_payment_reconciliation()',
$old$    or (state='creating' and coalesce(checked_at,created_at)<clock_timestamp()-interval '2 minutes')) then return; end if;$old$,
$new$    or (state='creating' and coalesce(checked_at,created_at)<clock_timestamp()-interval '2 minutes'))
    and not exists(select from feedx_integrations.due_payment_capabilities()) then return; end if;$new$);
