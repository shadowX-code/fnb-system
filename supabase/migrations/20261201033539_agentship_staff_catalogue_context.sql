create or replace function factory_agent_programme.assisted_trade_options(p_programme uuid,p_data jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  member factory_agent_programme.agents;
  policy factory_agent_programme.policies;
  rank_terms jsonb;
  at_time timestamptz := clock_timestamp();
  channel text := p_data->>'mode';
  ceiling integer;
  exposure numeric;
  products jsonb;
begin
  policy := factory_agent_programme.applicable_policy(p_programme,at_time);
  if p_data->>'agent_id' is null then
    return jsonb_build_object('policy_available',policy.id is not null,'agents',coalesce((select jsonb_agg(to_jsonb(a) order by a.name,a.id) from (
      select id,coalesce(nullif(profile->>'business_name',''),profile->>'contact_name',id::text) name
      from factory_agent_programme.agents where programme_id=p_programme and status='active'
      and position(lower(coalesce(p_data->>'search','')) in lower(concat_ws(' ',profile->>'business_name',profile->>'contact_name',profile->>'email')))>0
      order by name,id limit 100) a),'[]'));
  end if;
  if policy.id is null then
    return jsonb_build_object('state','no_effective_policy','products','[]'::jsonb);
  end if;
  begin
    member := factory_agent_programme.trade_require_membership(p_programme,(p_data->>'agent_id')::uuid,at_time);
  exception when insufficient_privilege then
    return jsonb_build_object('state','membership_required','products','[]'::jsonb);
  end;
  if channel is null or channel not in ('wholesale','consignment','referral') then raise exception 'Choose a sales channel.'; end if;
  select t into rank_terms from jsonb_array_elements(policy.settings->'tiers') t where
    t->>'key'=member.tier_key or (member.tier_key is null and (t->>'minimum_packs')::numeric=0);
  ceiling := factory_agent_programme.consignment_price_limit(member,policy.settings,rank_terms);
  select quantity into exposure from factory_agent_programme.trade_exposure where programme_id=p_programme and agent_id=member.id;
  select coalesce(jsonb_agg(jsonb_build_object('sku_id',i.sku_id,'name',s.product_name,'code',s.product_code,
    'unit_price',case when channel='referral' then i.reference_price else (rate->>'unit_amount')::numeric end)
    order by s.product_name,s.id),'[]') into products
    from factory_agent_programme.policy_products i join public.factory_finished_goods s on s.id=i.sku_id and s.status='active'
    join factory_agent_programme.programmes g on g.id=p_programme
    cross join lateral factory_agent_programme.rank_price_terms(policy.settings,rank_terms,i.overrides,i.reference_price,channel) rate
    where i.policy_id=policy.id and factory_agent_programme.sale_unit_available(g.slug,i.sku_snapshot,s)
    and rate->>'status'='priced' and (channel<>'consignment' or ceiling>0)
    and (channel<>'referral' or (i.reference_price>0 and (rate->>'unit_amount')::numeric<=i.reference_price));
  return jsonb_build_object('state','ready','policy_version',policy.version,
    'minimum_wholesale_packs',(policy.settings->>'minimum_wholesale_packs')::integer,'products',products,'rank',rank_terms->>'name','approval',member.consignment_approval,
    'limit',ceiling,'exposure',coalesce(exposure,0),'headroom',greatest(0,ceiling-coalesce(exposure,0)));
end $$;
