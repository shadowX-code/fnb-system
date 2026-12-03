-- Admin-only reporting projection. Keep transaction, settlement and Agent Portal reads unchanged.
create function factory_agent_programme.admin_overview_monthly(p_programme uuid,p_month text,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with period as (
  select factory_agent_programme.earnings_period(nullif(p_month,''),p_at) as month
), months as (
  select m::date as month from period p
  cross join lateral generate_series(p.month-interval '5 months',p.month::timestamp,interval '1 month') m
), first_policy as (
  select date_trunc('month',min(effective_from)::timestamp)::date as month
  from factory_agent_programme.policies where programme_id=p_programme and published_at is not null
), channels(mode,position) as (
  values ('wholesale',1),('consignment',2),('dropshipping',3),('direct',4),('referral',5)
), bounds as (
  select (p.month-interval '5 months') at time zone 'Asia/Kuala_Lumpur' as starts,
         (p.month+interval '1 month') at time zone 'Asia/Kuala_Lumpur' as ends
  from period p
), facts as materialized (
  -- Agent channels already account for delivery, payment, returns, and settled consignment sales.
  select f.agent_id,f.mode,f.eligible_at,f.quantity_packs,f.net_product_amount
  from factory_agent_programme.trade_earnings f cross join bounds b
  where f.programme_id=p_programme and f.eligible_at>=b.starts and f.eligible_at<b.ends
  union all
  -- Direct storefront orders have no Agent. The unique verified payment and item snapshot
  -- give one row per retained product line with the same completion basis as affiliate orders.
  select o.agent_id,o.mode,greatest(o.delivered_at,p.reviewed_at),
    i.quantity-coalesce(r.packs,0),(i.quantity-coalesce(r.packs,0))*i.unit_price
  from factory_agent_programme.trade_orders o
  join factory_agent_programme.trade_order_items i on i.order_id=o.id
  join factory_agent_programme.trade_payments p on p.order_id=o.id and p.status='verified'
  cross join bounds b
  left join lateral (
    select sum(j.quantity) as packs from factory_agent_programme.trade_event_items j
    join factory_agent_programme.trade_events e on e.id=j.event_id
    where j.order_item_id=i.id and e.kind='return' and e.status='approved'
  ) r on true
  where o.programme_id=p_programme and o.mode='direct' and o.status='delivered' and o.delivered_at is not null
    and greatest(o.delivered_at,p.reviewed_at)>=b.starts and greatest(o.delivered_at,p.reviewed_at)<b.ends
    and i.quantity>coalesce(r.packs,0)
), sales as (
  select date_trunc('month',eligible_at at time zone 'Asia/Kuala_Lumpur')::date as month,mode,
    sum(quantity_packs) packs,sum(net_product_amount) net_sales
  from facts group by 1,2
), month_status as (
  select p.month, (p.month>=fp.month or exists(select from sales s where s.month=p.month)) is true as available
  from period p cross join first_policy fp
), reward_kinds(kind) as (values ('commission'),('rebate')), statements as materialized (
  select s.agent_id,s.kind,s.status,(factory_agent_programme.earnings_statement_json(s.id)->>'amount')::numeric amount
  from factory_agent_programme.earnings_statements s cross join period p
  where s.programme_id=p_programme and s.period_start=p.month and s.status in ('approved','settled')
    and s.kind in ('commission','rebate')
), agents_with_sales as (
  select distinct f.agent_id from facts f cross join period p
  where f.agent_id is not null and f.eligible_at>=p.month::timestamp at time zone 'Asia/Kuala_Lumpur'
), estimates as (
  select k.kind,coalesce(sum(l.amount),0) amount from reward_kinds k cross join period p
  join agents_with_sales a on true
  cross join lateral factory_agent_programme.earnings_source_lines(p_programme,a.agent_id,p.month,k.kind) l
  where not exists(select from statements s where s.agent_id=a.agent_id and s.kind=k.kind)
  group by k.kind
), reward_totals as (
  select k.kind,jsonb_build_object('estimated',coalesce((select amount from estimates e where e.kind=k.kind),0),
    'approved',coalesce(sum(s.amount) filter(where s.status='approved'),0),
    'paid',coalesce(sum(s.amount) filter(where s.status='settled' and s.amount>0),0),
    'reconciled',coalesce(sum(s.amount) filter(where s.status='settled' and s.amount<=0),0)) as breakdown
  from reward_kinds k left join statements s using(kind) group by k.kind
), effective_policy as (
  select (factory_agent_programme.applicable_policy(p_programme,p_at)).settings as settings
), ranks as (
  select t.rank->>'key' key,t.rank->>'name' name,(t.rank->>'minimum_packs')::numeric threshold
  from effective_policy p cross join lateral jsonb_array_elements(p.settings->'tiers') t(rank)
), membership as (
  select coalesce(r.key,'unassigned') key,coalesce(r.name,'Unmapped rank') name,r.threshold,
    count(*) agents
  from factory_agent_programme.agents a
  left join ranks r on r.key=a.tier_key or (a.tier_key is null and r.threshold=0)
  where a.programme_id=p_programme and a.status='active'
  group by 1,2,3
), counts as (
  select factory_agent_programme.trade_read(p_programme,null,'trade_overview','{}') data,
    factory_agent_programme.settlement_workspace(p_programme,'consignment','{}',p_at)->'summary' consignment,
    factory_agent_programme.settlement_workspace(p_programme,'rewards','{}',p_at)->'summary' rewards
), consignment_work as (
  select count(*) filter(where o.status='submitted') requests,
    count(*) filter(where exists(
      select from factory_agent_programme.trade_events e where e.order_id=o.id and e.status='submitted' and e.kind='sale')) sales,
    count(*) filter(where exists(
      select from factory_agent_programme.trade_events e where e.order_id=o.id and e.status='submitted' and e.kind in ('return','damage','loss'))) adjustments
  from factory_agent_programme.trade_orders o where o.programme_id=p_programme and o.mode='consignment'
)
select jsonb_build_object(
  'month',to_char(p.month,'YYYY-MM'),'period_available',p.available,
  'as_of',factory_agent_programme.business_day(p_at),
  'net_sales',case when p.available then coalesce((select sum(s.net_sales) from sales s where s.month=p.month),0) end,
  'completed_packs',case when p.available then coalesce((select sum(s.packs) from sales s where s.month=p.month),0) end,
  'active_agents',c.data->'active_agents',
  'outstanding_consignment',c.consignment->'outstanding',
  'consignment_exposure_packs',c.data->'consignment_exposure_packs',
  'overdue_consignment',c.consignment->'overdue',
  'expiring_lots',c.data->'expiring_lots','expired_lots',c.data->'expired_lots',
  'consignment_requests',w.requests,'consignment_sales',w.sales,'consignment_adjustments',w.adjustments,
  'overdue_statements',c.consignment->'overdue_count','reward_drafts',c.rewards->'draft_count',
  'rewards',(select jsonb_object_agg(kind,breakdown) from reward_totals),
  'ranks',case when exists(select from ranks) then
    coalesce((select jsonb_agg(to_jsonb(m) order by threshold nulls last,name) from membership m),'[]'::jsonb) end,
  'order_queues',(select jsonb_object_agg(ch.mode, factory_agent_programme.admin_order_workspace(
    p_programme,null,jsonb_build_object('mode',ch.mode,'limit',1))->'summary') from channels ch where ch.mode<>'consignment'),
  'channels',(select jsonb_agg(jsonb_build_object('mode',ch.mode,
    'completed_packs',case when p.available then coalesce(s.packs,0) end,
    'net_sales',case when p.available then coalesce(s.net_sales,0) end) order by ch.position)
    from channels ch left join sales s on s.mode=ch.mode and s.month=p.month),
  'trend',(select jsonb_agg(jsonb_build_object('month',to_char(m.month,'YYYY-MM'),
    'net_sales',case when m.month>=fp.month or t.net_sales is not null then coalesce(t.net_sales,0) end) order by m.month)
    from months m cross join first_policy fp
    left join lateral (select sum(net_sales) net_sales from sales s where s.month=m.month) t on true)
)
from month_status p cross join counts c cross join consignment_work w
$$;

revoke all on function factory_agent_programme.admin_overview_monthly(uuid,text,timestamptz)
from public,anon,authenticated,service_role;

do $$
declare
  trade text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
  settlements text:=pg_get_functiondef('factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz)'::regprocedure);
  overview_anchor text:=$old$  elsif p_action='trade_overview' then$old$;
  filters_anchor text:=$old$        and (p_action<>'order_list' or p_data->>'status' is null or status=p_data->>'status') and (mode='consignment')=(p_action='consignment_list') and (v_mode is null or mode=v_mode)
        and (v_after is null or (created_at,id)<(v_after_at,v_after))$old$;
  overdue_anchor text:=$old$    'overdue',coalesce(sum(amount) filter(where status='outstanding' and period<factory_agent_programme.business_day(p_at)),0),$old$;
  statement_filter_anchor text:=$old$  where (f.status is null or r.status=f.status)$old$;
begin
  if strpos(trade,overview_anchor)=0 or strpos(trade,filters_anchor)=0
    or strpos(settlements,overdue_anchor)=0 or strpos(settlements,statement_filter_anchor)=0 then
    raise exception 'Unexpected Agentship reporting projection';
  end if;
  execute replace(replace(trade,overview_anchor,$new$  elsif p_action='trade_overview' and v_admin and p_data ? 'month' then
    return factory_agent_programme.admin_overview_monthly(p_programme,p_data->>'month',v_now);
  elsif p_action='trade_overview' then$new$),filters_anchor,$new$        and (p_action<>'order_list' or p_data->>'status' is null or status=p_data->>'status') and (mode='consignment')=(p_action='consignment_list') and (v_mode is null or mode=v_mode)
        and (not v_admin or p_action<>'consignment_list' or (
          (nullif(p_data->>'status','') is null or status=p_data->>'status')
          and (nullif(btrim(p_data->>'search'),'') is null or strpos(lower(concat_ws(' ',number,
            (select customer_name from public.factory_customers c where c.id=trade_orders.customer_id),
            (select concat_ws(' ',a.profile->>'contact_name',a.profile->>'business_name') from factory_agent_programme.agents a where a.id=trade_orders.agent_id))),
            lower(btrim(p_data->>'search')))>0)
          and case p_data->>'queue'
            when 'sales' then exists(select from factory_agent_programme.trade_events e where e.order_id=trade_orders.id and e.status='submitted' and e.kind='sale')
            when 'adjustments' then exists(select from factory_agent_programme.trade_events e where e.order_id=trade_orders.id and e.status='submitted' and e.kind in ('return','damage','loss'))
            else true end
        ))
        and (v_after is null or (created_at,id)<(v_after_at,v_after))$new$);
  execute replace(replace(settlements,overdue_anchor,overdue_anchor||$new$
    'overdue_count',count(*) filter(where status='outstanding' and period<factory_agent_programme.business_day(p_at) and amount>0),$new$),
    statement_filter_anchor,$new$  where (f.status is null or r.status=f.status or (
    p_family='consignment' and f.status='overdue' and r.status='outstanding'
    and r.period<factory_agent_programme.business_day(p_at) and r.amount>0))$new$);
end
$$;
