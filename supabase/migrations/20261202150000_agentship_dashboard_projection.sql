-- Project the existing completed-and-netted trade facts independently of rank and rebate qualification.
create function factory_agent_programme.agent_dashboard_activity(p_programme uuid, p_agent uuid, p_period date)
returns jsonb language sql set search_path=pg_catalog,pg_temp as $$
  with modes(mode) as (values ('wholesale'), ('consignment'), ('dropshipping'), ('referral')),
  months as (
    select month::date as start_on
    from generate_series(p_period - interval '5 months', p_period::timestamp, interval '1 month') month
  ),
  facts as materialized (
    select f.mode, f.source_id, f.quantity_packs, f.net_product_amount,
      date_trunc('month', f.eligible_at at time zone 'Asia/Kuala_Lumpur')::date as start_on
    from factory_agent_programme.trade_earnings f
    where f.programme_id = p_programme and f.agent_id = p_agent
      and f.mode in (select mode from modes)
      and f.eligible_at >= ((p_period - interval '5 months') at time zone 'Asia/Kuala_Lumpur')
      and f.eligible_at < ((p_period + interval '1 month') at time zone 'Asia/Kuala_Lumpur')
  ),
  current_month as (
    select * from facts where start_on = p_period
  ),
  sales as (
    select m.mode, coalesce(sum(f.quantity_packs),0) as completed_packs,
      coalesce(sum(f.net_product_amount),0) as product_sales
    from modes m left join current_month f on f.mode=m.mode
    group by m.mode
  ),
  month_totals as (
    select m.start_on, coalesce(sum(f.quantity_packs),0) as packs
    from months m left join facts f on f.start_on=m.start_on
    group by m.start_on
  )
  select jsonb_build_object(
    'channels',(select jsonb_object_agg(s.mode, to_jsonb(s)-'mode') from sales s),
    'product_sales',(select coalesce(sum(s.product_sales),0) from sales s),
    'completed_orders',(select count(distinct i.order_id) from current_month f
      join factory_agent_programme.trade_order_items i on i.id=f.source_id where f.mode <> 'consignment'),
    'trend',(select jsonb_agg(jsonb_build_object('month',to_char(m.start_on,'YYYY-MM'),'packs',m.packs) order by m.start_on) from month_totals m),
    'trade',factory_agent_programme.trade_command(p_programme,p_agent,'trade_overview','{}'),
    'actionable_payment_amount',factory_agent_programme.agent_payments_workspace(p_programme,p_agent,'{"limit":1}')#>'{summary,actionable_amount}'
  );
$$;

revoke all on function factory_agent_programme.agent_dashboard_activity(uuid, uuid, date)
  from public, anon, authenticated, service_role;

-- The existing service-only Portal command verifies the active member and supplies its agent ID.
do $$
declare
  definition text:=pg_get_functiondef('factory_agent_programme.earnings_command(uuid,uuid,text,jsonb)'::regprocedure);
  anchor text:=$anchor$ return result||jsonb_build_object('policy_available'$anchor$;
begin
  if strpos(definition,anchor)=0 then
    raise exception 'Unexpected Agentship earnings dashboard definition.';
  end if;
  execute replace(definition,anchor,$projection$ if p_data->'dashboard'='true'::jsonb then
   result:=result||jsonb_build_object('dashboard',
     factory_agent_programme.agent_dashboard_activity(p_programme,p_agent,period));
 end if;
 return result||jsonb_build_object('policy_available'$projection$);
end;
$$;
