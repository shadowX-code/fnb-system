-- Existing purchase/settlement evidence is sufficient for a potential margin.
-- Retail evidence verifies quantities and references, but has no verified resale amount.
create function factory_agent_programme.agent_earnings_workspace(
  p_programme uuid,p_agent uuid,p_period date,p_at timestamptz
) returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with periods as materialized (
  select mon::date period,
    least(p_at,((mon+interval '1 month') at time zone 'Asia/Kuala_Lumpur')-interval '1 microsecond') as period_as_of
  from generate_series(p_period-interval '5 month',p_period,interval '1 month') mon
), facts as materialized (
  select date_trunc('month',f.eligible_at at time zone 'Asia/Kuala_Lumpur')::date as period,f.mode,
    f.quantity_packs,f.net_product_amount,(f.price_snapshot->>'reference_price')::numeric as retail_price
  from factory_agent_programme.trade_earnings f
  where f.programme_id=p_programme and f.agent_id=p_agent and f.mode in ('wholesale','consignment') and f.quantity_packs>0
    and f.eligible_at>=((p_period-interval '5 month') at time zone 'Asia/Kuala_Lumpur')
    and f.eligible_at<((p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur')
), margins as materialized (
  select f.period,f.mode,sum(f.quantity_packs) as packs,
    coalesce(sum(f.quantity_packs) filter(where f.retail_price is null),0) as unpriced_packs,
    sum(round(f.retail_price*f.quantity_packs-f.net_product_amount,2)) as estimate
  from facts f group by f.period,f.mode
), rewards as materialized (
  select m.period,k.kind,coalesce(s.value->>'status','estimate') status,
    coalesce((s.value->>'amount')::numeric,
      (select sum((line->>'amount')::numeric) from jsonb_array_elements(factory_agent_programme.earnings_snapshot(
        p_programme,p_agent,m.period,k.kind)) line),0) as amount
  from periods m
  left join lateral factory_agent_programme.applicable_policy(p_programme,m.period_as_of) pol on true
  cross join (values ('commission'),('rebate'),('agent_referral')) k(kind)
  left join lateral (
    select factory_agent_programme.earnings_statement_json(st.id) as value
    from factory_agent_programme.earnings_statements st
    where st.programme_id=p_programme and st.agent_id=p_agent and st.period_start=m.period and st.kind=k.kind
      and st.status in ('approved','settled')
  ) s on true
  where k.kind<>'agent_referral' or factory_agent_programme.referral_enabled(pol.id,m.period_as_of)
), monthly as (
  select m.period,
    coalesce((select sum(g.estimate) from margins g where g.period=m.period),0) as resale_estimate,
    coalesce((select sum(r.amount) from rewards r where r.period=m.period),0) as company_rewards
  from periods m
), qualifying as (
  select l.mode,sum(factory_agent_programme.qualifying_volume(l.quantity_packs,f.price_snapshot)) packs
  from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,'rebate') l
  join factory_agent_programme.trade_earnings f on
    (f.programme_id,f.agent_id,f.source_id,f.mode)=(p_programme,p_agent,l.source_id,l.mode)
  group by l.mode
), verified as (
  select coalesce(sum(e.quantity_packs),0) packs
  from factory_agent_programme.retail_evidence e
  join factory_agent_programme.retail_receipts r on r.id=e.source_id
  where e.programme_id=p_programme and e.agent_id=p_agent and r.sold_on>=p_period and r.sold_on<p_period+interval '1 month'
)
select jsonb_build_object('estimated_total',m.resale_estimate+m.company_rewards,'sales_margin_estimate',m.resale_estimate,
  'company_rewards',m.company_rewards,
  'estimated_rewards',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='estimate'),
  'approved_pending_payout',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='approved'),
  'payout_received',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='settled'),
  'margins',(select jsonb_object_agg(k.mode,jsonb_build_object('estimate',g.estimate,'packs',coalesce(g.packs,0),
    'unpriced_packs',coalesce(g.unpriced_packs,0),'verified_actual',null,
    'verified_resale_packs',case when k.mode='wholesale' then v.packs else coalesce(g.packs,0) end))
    from (values ('wholesale'),('consignment')) k(mode) cross join verified v
    left join margins g on g.period=p_period and g.mode=k.mode),
  'rewards',(select coalesce(jsonb_object_agg(r.kind,jsonb_build_object('amount',r.amount,'status',r.status)),'{}')
    from rewards r where r.period=p_period),
  'qualifying_packs',(select coalesce(jsonb_object_agg(q.mode,q.packs),'{}') from qualifying q),
  'trend',(select jsonb_agg(jsonb_build_object('month',to_char(t.period,'YYYY-MM'),'estimate',t.resale_estimate+t.company_rewards,
    'sales_margin_estimate',t.resale_estimate,'company_rewards',t.company_rewards) order by t.period) from monthly t))
from monthly m where m.period=p_period
$$;

revoke all on function factory_agent_programme.agent_earnings_workspace(uuid,uuid,date,timestamptz)
from public,anon,authenticated,service_role;

do $$
declare
  earnings text:=pg_get_functiondef('factory_agent_programme.earnings_command(uuid,uuid,text,jsonb)'::regprocedure);
  staff text:=pg_get_functiondef('public.factory_agentship_trade_admin(uuid,text,jsonb)'::regprocedure);
  earnings_anchor text:=$anchor$ return result||jsonb_build_object('policy_available'$anchor$;
  staff_anchor text:=$anchor$    return factory_agent_programme.assisted_trade_options(p_programme,p_data);$anchor$;
begin
  if strpos(earnings,earnings_anchor)=0 or strpos(staff,staff_anchor)=0 then
    raise exception 'Unexpected earnings or staff trade definition.';
  end if;
  execute replace(earnings,earnings_anchor,$body$ if p_data->'workspace'='true'::jsonb then
   result:=result||jsonb_build_object(
     'workspace',factory_agent_programme.agent_earnings_workspace(p_programme,p_agent,period,at_time),
     'statements',coalesce((select jsonb_agg(factory_agent_programme.earnings_statement_json(s.id) order by s.kind)
       from factory_agent_programme.earnings_statements s
       where s.programme_id=p_programme and s.agent_id=p_agent and s.period_start=period
         and s.status in ('approved','settled')),'[]'::jsonb));
 end if;
 return result||jsonb_build_object('policy_available'$body$);
  execute replace(staff,staff_anchor,$body$    return factory_agent_programme.assisted_trade_options(p_programme,p_data)
      || case when nullif(p_data->>'agent_id','') is not null then
        jsonb_build_object('addresses',factory_agent_programme.fulfilment_options(p_programme,(p_data->>'agent_id')::uuid)->'addresses')
        else '{}'::jsonb end;$body$);
end;
$$;

notify pgrst,'reload schema';
