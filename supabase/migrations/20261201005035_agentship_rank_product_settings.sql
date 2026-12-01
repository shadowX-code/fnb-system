-- Existing policies and order evidence stay byte-for-byte intact. A new SKU
-- mapping describes qualification per physical Finished Goods sale unit.
create function factory_agent_programme.rank_price_terms(settings jsonb, rank jsonb, overrides jsonb, retail numeric, mode text)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  with effective as (
    select coalesce(rank->'pricing_rules'->mode,
      case when rank->'pricing_percent' ? mode then jsonb_build_object('kind','percentage','value',rank->'pricing_percent'->mode) end) rule
  )
  select case when rule is null or overrides ? mode then factory_agent_programme.price_terms(settings,overrides,retail,mode)
    else factory_agent_programme.price_terms(settings,jsonb_build_object(mode,rule),retail,mode)
      || jsonb_build_object('rule_source','rank_override') end from effective;
$$;

create function public.factory_agent_programme_rank_preview(p_policy uuid,p_sku uuid,p_draft jsonb default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare policy factory_agent_programme.policies; settings jsonb; product jsonb;
begin
  perform factory_agent_programme.require_admin(false);
  select * into strict policy from factory_agent_programme.policies where id=p_policy;
  settings:=policy.settings;
  if p_draft is not null then
    perform factory_agent_programme.require_admin(true);
    if policy.published_at is not null or jsonb_typeof(p_draft->'tiers') is distinct from 'array'
      or jsonb_typeof(p_draft->'products') is distinct from 'array' then
      raise exception using errcode='22023',message='Preview edits on an editable draft.';
    end if;
    settings:=p_draft;
  end if;
  if policy.published_at is null then
    select t into product from jsonb_array_elements(settings->'products') t where t->>'sku_id'=p_sku::text;
  else
    select jsonb_build_object('reference_price',i.reference_price,'overrides',i.overrides) into product
    from factory_agent_programme.policy_products i where i.policy_id=p_policy and i.sku_id=p_sku;
  end if;
  if product is null then raise exception using errcode='22023',message='Choose an enrolled product.'; end if;
  return (select jsonb_object_agg(rank->>'key',(
    select jsonb_object_agg(mode,factory_agent_programme.rank_price_terms(settings,rank,product->'overrides',
      case when factory_agent_programme.valid_number(product->'reference_price',0.01,9999999999.99,2) then (product->>'reference_price')::numeric end,mode))
    from unnest(array['wholesale','consignment','referral']) mode
  )) from jsonb_array_elements(settings->'tiers') rank);
end $$;

create function factory_agent_programme.pack_configuration(s public.factory_finished_goods)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
 select jsonb_build_object('inventory_units_per_pack',1,'inventory_packaging_type',s.packaging_type,
   'net_quantity',s.pack_size_qty,'net_uom',s.pack_size_uom,'base_quantity',s.base_qty,'base_uom',s.base_uom);
$$;

create function factory_agent_programme.sale_unit_available(slug text,snapshot jsonb,s public.factory_finished_goods)
returns boolean language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case when snapshot ? 'qualifying_packs_per_unit' then snapshot @> factory_agent_programme.pack_configuration(s)
   else slug <> 'idamans' or (snapshot->>'sachets_per_pack'='6' and factory_agent_programme.is_idamans_retail_pack(s)) end;
$$;

create function factory_agent_programme.qualifying_volume(units numeric,price_snapshot jsonb)
returns numeric language sql immutable set search_path=pg_catalog,pg_temp as $$
 select units * coalesce((price_snapshot#>>'{product,qualifying_packs_per_unit}')::numeric,1);
$$;

-- Guard every edit to an existing authority against unexpected definition drift.
create function pg_temp.patch_agentship(owner regprocedure, old_fragment text, new_fragment text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(owner);
begin
  if strpos(definition,old_fragment)=0 then raise exception 'Unexpected Agentship definition: %',owner; end if;
  execute replace(definition,old_fragment,new_fragment);
end $$;

select pg_temp.patch_agentship('public.factory_agent_programme_admin_read()',
$old$'idamans_retail_pack', factory_agent_programme.is_idamans_retail_pack(factory_finished_goods))$old$,
$new$'idamans_retail_pack', factory_agent_programme.is_idamans_retail_pack(factory_finished_goods)) || factory_agent_programme.pack_configuration(factory_finished_goods)$new$);

select pg_temp.patch_agentship('public.factory_agent_programme_admin_read()',
$old$jsonb_build_object('product_snapshots',$old$,
$new$jsonb_build_object('agent_referral_active',factory_agent_programme.referral_enabled(p.id,statement_timestamp()),'product_snapshots',$new$);

select pg_temp.patch_agentship('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)',
$old$if v_tier->'pricing_percent' ? p_mode and not (v_product.overrides ? p_mode) then
     v_terms:=factory_agent_programme.price_terms(v_policy.settings,jsonb_build_object(p_mode,jsonb_build_object(
       'kind','percentage','value',v_tier->'pricing_percent'->p_mode)),v_product.reference_price,p_mode)
       ||jsonb_build_object('rule_source','rank_override');
   else
     v_terms:=factory_agent_programme.price_terms(v_policy.settings,v_product.overrides,v_product.reference_price,p_mode);
   end if;$old$,
$new$v_terms:=factory_agent_programme.rank_price_terms(v_policy.settings,v_tier,v_product.overrides,v_product.reference_price,p_mode);$new$);

select pg_temp.patch_agentship('factory_agent_programme.validate_settings(jsonb)',
$old$tier jsonb; mode text;$old$,
$new$tier jsonb; mode text; product jsonb;$new$);

select pg_temp.patch_agentship('factory_agent_programme.validate_settings(jsonb)',
$old$ if p_settings ? 'agent_referral' then$old$,
$new$ for product in select value from jsonb_array_elements(p_settings->'products') loop
   if product ? 'qualifying_packs_per_unit' and not factory_agent_programme.valid_number(product->'qualifying_packs_per_unit',0,100000,4) then
     raise exception using errcode='22023',message='Enter qualifying packs per sale unit (0 to 100,000, up to four decimal places).';
   end if;
 end loop;
 original:=jsonb_set(original,'{products}',coalesce((select jsonb_agg(value-'qualifying_packs_per_unit' order by ordinality)
   from jsonb_array_elements(p_settings->'products') with ordinality),'[]'));
 for tier in select value from jsonb_array_elements(p_settings->'tiers') loop
   if tier ? 'pricing_rules' then
     if jsonb_typeof(tier->'pricing_rules') is distinct from 'object' or (tier->'pricing_rules')-array['wholesale','consignment','referral']<>'{}'::jsonb then
       raise exception using errcode='22023',message='Choose a supported rank pricing mode.';
     end if;
     for mode in select jsonb_object_keys(tier->'pricing_rules') loop
       if tier->'pricing_percent' ? mode then raise exception using errcode='22023',message='Choose one rule per rank and channel.'; end if;
       perform factory_agent_programme.validate_rule(tier->'pricing_rules'->mode);
     end loop;
   end if;
 end loop;
 original:=jsonb_set(original,'{tiers}',coalesce((select jsonb_agg(value-'pricing_rules' order by ordinality)
   from jsonb_array_elements(p_settings->'tiers') with ordinality),'[]'));
 if p_settings ? 'agent_referral' then$new$);

select pg_temp.patch_agentship('factory_agent_programme.validate_settings(jsonb)',
$old$jsonb_array_elements(p_settings->'tiers') with ordinality));$old$,
$new$jsonb_array_elements(original->'tiers') with ordinality));$new$);

select pg_temp.patch_agentship('public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb)',
$old$perform factory_agent_programme.validate_settings(v_settings);$old$,
$new$perform factory_agent_programme.validate_settings(v_settings);
      if exists (select from jsonb_array_elements(v_settings->'products') product
        where not exists (select from jsonb_array_elements(v_policy.settings->'products') previous where previous->>'sku_id'=product->>'sku_id')
          and not exists (select from public.factory_finished_goods sku where sku.id=(product->>'sku_id')::uuid and sku.status='active')) then
        raise exception using errcode='22023',message='Enrol an active Finished Goods SKU.';
      end if;
      if exists (select from jsonb_array_elements(v_settings->'products') product
        where not product ? 'qualifying_packs_per_unit' and not exists (
          select from jsonb_array_elements(v_policy.settings->'products') previous
          where previous->>'sku_id'=product->>'sku_id' and not previous ? 'qualifying_packs_per_unit')) then
        raise exception using errcode='22023',message='Specify qualifying packs per sale unit for each new product.';
      end if;$new$);

select pg_temp.patch_agentship('public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb)',
$old$and coalesce(i->'overrides'->m.mode, v_policy.settings->'defaults'->m.mode)->>'kind' = 'percentage'$old$,
$new$and exists(select from jsonb_array_elements(v_policy.settings->'tiers') rank
            where factory_agent_programme.rank_price_terms(v_policy.settings,rank,i->'overrides',null,m.mode)->>'status'='reference_price_required')$new$);

create or replace function factory_agent_programme.check_rank_references() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if exists (select from jsonb_array_elements(new.settings->'products') item
   cross join jsonb_array_elements(new.settings->'tiers') rank
   cross join unnest(array['wholesale','consignment','referral']) mode
   where item->>'reference_price' is null and factory_agent_programme.rank_price_terms(
     new.settings,rank,item->'overrides',null,mode)->>'status'='reference_price_required') then
   raise exception using errcode='22023',message='Percentage pricing requires a product reference price.';
 end if;
 return new;
end $$;

select pg_temp.patch_agentship('factory_agent_programme.freeze_programme_pack()',
$old$  new.sku_snapshot := new.sku_snapshot || jsonb_build_object('inventory_units_per_pack',1,
    'inventory_packaging_type',v_sku.packaging_type,'net_quantity',v_sku.pack_size_qty,'net_uom',v_sku.pack_size_uom,
    'base_quantity',v_sku.base_qty,'base_uom',v_sku.base_uom);
  if v_slug='idamans' then
$old$,
$new$  select product into strict v_settings from jsonb_array_elements(v_settings->'products') product where product->>'sku_id'=new.sku_id::text;
  new.sku_snapshot:=new.sku_snapshot || factory_agent_programme.pack_configuration(v_sku);
  if v_settings ? 'qualifying_packs_per_unit' then
    if not factory_agent_programme.valid_number(v_settings->'qualifying_packs_per_unit',0,100000,4) then
      raise exception using errcode='22023',message='Confirm the qualifying volume for this product.';
    end if;
    new.sku_snapshot:=new.sku_snapshot || jsonb_build_object('qualifying_packs_per_unit',v_settings->'qualifying_packs_per_unit');
  end if;
  if v_slug='idamans' and (not v_settings ? 'qualifying_packs_per_unit' or v_settings->'retail_pack_confirmed'='true'::jsonb) then
$new$);

select pg_temp.patch_agentship('factory_agent_programme.freeze_programme_pack()',
$old$or not exists (
      select from jsonb_array_elements(v_settings->'products') s
      where s->>'sku_id'=new.sku_id::text and s->'retail_pack_confirmed'='true'::jsonb
    )$old$,
$new$or v_settings->'retail_pack_confirmed' is distinct from 'true'::jsonb$new$);

select pg_temp.patch_agentship('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
$old$(p_slug<>'idamans' or (i.sku_snapshot->>'sachets_per_pack'='6' and factory_agent_programme.is_idamans_retail_pack(s)))$old$,
$new$factory_agent_programme.sale_unit_available(p_slug,i.sku_snapshot,s)$new$);

select pg_temp.patch_agentship('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$(p_slug<>'idamans' or (factory_agent_programme.is_idamans_retail_pack(f) and i.sku_snapshot->>'sachets_per_pack'='6'))$old$,
$new$factory_agent_programme.sale_unit_available(p_slug,i.sku_snapshot,f)$new$);

select pg_temp.patch_agentship('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$cross join lateral (select factory_agent_programme.price_terms(v_policy.settings,i.overrides,i.reference_price,'referral') terms) price$old$,
$new$join factory_agent_programme.agents member on member.programme_id=v_programme and member.id=v_link.agent_id
        cross join lateral jsonb_array_elements(v_policy.settings->'tiers') rank
        cross join lateral (select factory_agent_programme.rank_price_terms(v_policy.settings,rank,i.overrides,i.reference_price,'referral') terms) price$new$);

select pg_temp.patch_agentship('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$where i.policy_id=v_policy.id and i.reference_price>0$old$,
$new$where (rank->>'key'=member.tier_key or (member.tier_key is null and (rank->>'minimum_packs')::numeric=0))
          and i.policy_id=v_policy.id and i.reference_price>0$new$);

select pg_temp.patch_agentship('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
$old$(g.slug<>'idamans' or (i.sku_snapshot->>'sachets_per_pack'='6' and factory_agent_programme.is_idamans_retail_pack(s)))$old$,
$new$factory_agent_programme.sale_unit_available(g.slug,i.sku_snapshot,s)$new$);

select pg_temp.patch_agentship('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$if not found or (v_slug='idamans' and not factory_agent_programme.is_idamans_retail_pack(v_sku)) then$old$,
$new$if not found then$new$);

select pg_temp.patch_agentship('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$if v_slug='idamans' and v_snapshot#>>'{product,sachets_per_pack}' is distinct from '6' then$old$,
$new$if not coalesce(factory_agent_programme.sale_unit_available(v_slug,v_snapshot->'product',v_sku),false) then$new$);

select pg_temp.patch_agentship('factory_agent_programme.earnings_source_lines(uuid,uuid,date,text)',
$old$sum(f.quantity_packs) over ()$old$,
$new$sum(factory_agent_programme.qualifying_volume(f.quantity_packs,f.price_snapshot)) over ()$new$);

select pg_temp.patch_agentship('factory_agent_programme.earnings_progress(uuid,uuid,date,timestamptz)',
$old$coalesce(sum(quantity_packs),0) packs,coalesce(sum(net_product_amount),0) product_amount,
    coalesce(sum(amount),0) estimated from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,'rebate')$old$,
$new$coalesce(sum(factory_agent_programme.qualifying_volume(l.quantity_packs,f.price_snapshot)),0) packs,
    coalesce(sum(l.net_product_amount),0) product_amount, coalesce(sum(l.amount),0) estimated
    from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,'rebate') l
    join factory_agent_programme.trade_earnings f on f.programme_id=p_programme and f.agent_id=p_agent and f.source_id=l.source_id and f.mode=l.mode$new$);

select pg_temp.patch_agentship('factory_agent_programme.verified_personal_packs(uuid,uuid,date)',
$old$eligible_at,quantity_packs from$old$,
$new$eligible_at,factory_agent_programme.qualifying_volume(quantity_packs,price_snapshot) quantity_packs from$new$);

select pg_temp.patch_agentship('factory_agent_programme.earnings_command(uuid,uuid,text,jsonb)',
$old$mon,sum(quantity_packs) packs$old$,
$new$mon,sum(factory_agent_programme.qualifying_volume(quantity_packs,price_snapshot)) packs$new$);

select pg_temp.patch_agentship('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
$old$verified numeric:=0;$old$,
$new$factor numeric; verified numeric:=0;$new$);

select pg_temp.patch_agentship('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
$old$select i.reference_price into reference$old$,
$new$select i.reference_price,coalesce((i.sku_snapshot->>'qualifying_packs_per_unit')::numeric,1) into reference,factor$new$);

select pg_temp.patch_agentship('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
$old$ rank:=factory_agent_programme.earnings_tier$old$,
$new$ rank_packs:=rank_packs*factor;
 rank:=factory_agent_programme.earnings_tier$new$);

select pg_temp.patch_agentship('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
$old$c+r+verified$old$,
$new$((c+r+verified)*factor)$new$);

revoke all on function factory_agent_programme.rank_price_terms(jsonb,jsonb,jsonb,numeric,text),
  factory_agent_programme.pack_configuration(public.factory_finished_goods),
  factory_agent_programme.sale_unit_available(text,jsonb,public.factory_finished_goods),
  factory_agent_programme.qualifying_volume(numeric,jsonb),
  public.factory_agent_programme_rank_preview(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_programme_rank_preview(uuid,uuid,jsonb) to authenticated;
