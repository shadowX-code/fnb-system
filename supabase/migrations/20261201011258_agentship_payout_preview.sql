-- Both issued statements and hypothetical single-line estimates round at the line.
create function factory_agent_programme.settlement_line_amount(kind text, units numeric, net_amount numeric, rate numeric)
returns numeric language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when kind='commission' then round(units*rate,2) else round(net_amount*rate/100,2) end;
$$;
revoke all on function factory_agent_programme.settlement_line_amount(text,numeric,numeric,numeric) from public,anon,authenticated,service_role;

do $$
declare definition text:=pg_get_functiondef('factory_agent_programme.earnings_source_lines(uuid,uuid,date,text)'::regprocedure);
  original text:=$line$case when p_kind='commission' then round(r.quantity_packs*r.earned_rate,2)
         else round(r.net_product_amount*r.earned_rate/100,2) end$line$;
begin
  if strpos(definition,original)=0 then raise exception 'Review the current settlement line calculation'; end if;
  execute replace(definition,original,'factory_agent_programme.settlement_line_amount(p_kind,r.quantity_packs,r.net_product_amount,r.earned_rate)');
end $$;

create function public.factory_agent_programme_payout_preview(p_policy uuid,p_sku uuid,p_channel text,p_quantity integer,p_draft jsonb default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  prices jsonb;
  policy factory_agent_programme.policies;
  settings jsonb;
  product jsonb;
  retail numeric;
  eligible boolean;
  volume numeric;
  monthly_rank jsonb;
  basis text;
  comparison jsonb;
begin
  -- Checks both the read permission and, for unsaved input, draft scope and management permission.
  prices:=public.factory_agent_programme_rank_preview(p_policy,p_sku,p_draft);
  if p_channel is null or p_channel not in ('wholesale','consignment','referral') or p_quantity is null or p_quantity not between 1 and 100000 then
    raise exception using errcode='22023',message='Select a channel and a whole quantity between 1 and 100,000.';
  end if;
  select * into strict policy from factory_agent_programme.policies where id=p_policy;
  settings:=coalesce(p_draft,policy.settings);
  if policy.published_at is null then
    select t into strict product from jsonb_array_elements(settings->'products') t where t->>'sku_id'=p_sku::text;
    if factory_agent_programme.valid_number(product->'reference_price',0.01,9999999999.99,2) then retail:=(product->>'reference_price')::numeric; end if;
  else
    select i.sku_snapshot,i.reference_price into strict product,retail from factory_agent_programme.policy_products i where i.policy_id=p_policy and i.sku_id=p_sku;
  end if;
  eligible:=p_channel<>'referral' or (settings->>'referral_rebate')::boolean;
  basis:=coalesce(settings->>'rebate_tier_basis','monthly_volume');
  if not eligible then volume:=0;
  elsif not product ? 'qualifying_packs_per_unit' or factory_agent_programme.valid_number(product->'qualifying_packs_per_unit',0,100000,4) then
    volume:=factory_agent_programme.qualifying_volume(p_quantity,jsonb_build_object('product',product));
  end if;
  if not exists(select from jsonb_array_elements(settings->'tiers') t where not factory_agent_programme.valid_number(t->'minimum_packs',0,2147483647,0)) then
    monthly_rank:=factory_agent_programme.earnings_tier(settings,volume);
  end if;

  with terms as (
    select rank->>'key' rank_key, prices->(rank->>'key')->p_channel price,
      case when not eligible then 0 when basis='transaction_tier' then (rank->>'rebate_percent')::numeric
        else (monthly_rank->>'rebate_percent')::numeric end rate,
      case when prices->(rank->>'key')->p_channel->>'status'<>'priced' then prices->(rank->>'key')->p_channel->>'status'
        when p_channel='consignment' and coalesce((rank->>'consignment_limit_packs')::numeric,0)<=0 then 'rank_consignment_disabled'
        when p_channel='referral' and retail is null then 'reference_price_required'
        when p_channel='referral' and (prices->(rank->>'key')->p_channel->>'unit_amount')::numeric>retail then 'commission_exceeds_retail'
        else 'priced' end status
    from jsonb_array_elements(settings->'tiers') rank
  ), amounts as (
    select t.*,n.label,retail*n.units gross,(price->>'unit_amount')::numeric*n.units channel_amount,
      case when p_channel='referral' then retail else (price->>'unit_amount')::numeric end*n.units company_sales,
      case when p_channel='referral' then factory_agent_programme.settlement_line_amount('commission',n.units,null,(price->>'unit_amount')::numeric) else 0 end commission
    from terms t cross join (values ('unit',1),('total',p_quantity)) n(label,units)
  ), breakdown as (
    select a.*,case when p_channel='referral' then 0 else gross-company_sales end margin,
      case when not eligible then 0 else factory_agent_programme.settlement_line_amount('rebate',null,company_sales,rate) end rebate
    from amounts a
  ), by_rank as (
    select rank_key,jsonb_build_object('status',status,
      'source',price->>'rule_source','rate',rate,'amounts',jsonb_object_agg(label,
        case when status='priced' then jsonb_build_object(
          'retail',gross,'channel_amount',channel_amount,'margin',margin,'rebate',rebate,
          'payout',commission+rebate,'earnings',margin+commission+rebate,'proceeds',company_sales-commission-rebate) end)) details
    from breakdown group by rank_key,price,status,rate
  ) select jsonb_object_agg(rank_key,details) into comparison from by_rank;
  return jsonb_build_object('basis',basis,'qualifying_packs',volume,'monthly_rank',monthly_rank->>'name',
    'rebate_eligible',eligible,'reference_price',retail,'ranks',comparison);
end $$;
revoke all on function public.factory_agent_programme_payout_preview(uuid,uuid,text,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_programme_payout_preview(uuid,uuid,text,integer,jsonb) to authenticated;
