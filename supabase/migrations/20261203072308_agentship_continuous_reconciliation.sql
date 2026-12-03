alter table factory_agent_programme.trade_events
  add column sold_on date,
  add column sale_reference text,
  add constraint trade_sale_evidence_pair check (
    (sold_on is null and sale_reference is null) or
    (kind='sale' and sold_on is not null and coalesce(length(btrim(sale_reference)),0) between 3 and 160)
  );
create index trade_sale_evidence_reference on factory_agent_programme.trade_events(lower(sale_reference))
  where kind='sale' and sale_reference is not null;

-- Child items still reserve quantities and validate the original dispatch batches.
create function pg_temp.reconciliation_patch(signature regprocedure, previous text, replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(signature);
begin
  if strpos(definition,previous)=0 then raise exception 'Unexpected reconciliation definition for %',signature; end if;
  execute replace(definition,previous,replacement);
end;
$$;

select pg_temp.reconciliation_patch('factory_agent_programme.trade_declare(factory_agent_programme.trade_orders,text,jsonb)',
$old$  insert into factory_agent_programme.trade_events(order_id,kind,reason) values(p_order.id,p_kind,v_reason) returning id into v_event;$old$,
$new$  if p_kind='sale' then
    if coalesce(p_data->>'sold_on','') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(length(btrim(p_data->>'sale_reference')),0) not between 3 and 160 then
      raise exception using errcode='22023',message='Enter a sale date and a receipt or sales summary reference.';
    end if;
    if p_order.received_at is null
      or (p_data->>'sold_on')::date not between factory_agent_programme.business_day(p_order.received_at)
        and factory_agent_programme.business_day(clock_timestamp()) then
      raise exception using errcode='22023',message='Use a sale date between stock receipt and today in Malaysia.';
    end if;
  end if;
  insert into factory_agent_programme.trade_events(order_id,kind,reason,sold_on,sale_reference)
  values(p_order.id,p_kind,v_reason,case when p_kind='sale' then (p_data->>'sold_on')::date end,
    case when p_kind='sale' then btrim(p_data->>'sale_reference') end) returning id into v_event;$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.trade_declare(factory_agent_programme.trade_orders,text,jsonb)',
$old$(p_kind='sale' and v_lot.expiry_date<factory_agent_programme.business_day(clock_timestamp()))$old$,
$new$(p_kind='sale' and v_lot.expiry_date<(p_data->>'sold_on')::date)$new$);

select pg_temp.reconciliation_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$  elsif p_action='consignment_receive' and v_order.status='dispatched' then$old$,
$new$  elsif p_action='consignment_receive' and v_order.mode='consignment' and v_order.status='dispatched' then
    if v_admin and coalesce(length(btrim(p_data->>'reason')),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Enter the signed receipt or proof-of-delivery reference.';
    end if;$new$);

create function factory_agent_programme.consignment_sale_blocker(p_programme uuid,p_event uuid,p_batch boolean)
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select case
    when p_batch and e.sale_reference is null then 'Review the original sale evidence individually.'
    when exists (select from factory_agent_programme.trade_events other
      join factory_agent_programme.trade_orders related on related.id=other.order_id
      where related.programme_id=p_programme and related.agent_id=o.agent_id and other.id<>e.id
        and other.kind='sale' and (other.status='approved' or p_batch and other.status='submitted')
        and lower(other.sale_reference)=lower(e.sale_reference)) then 'Duplicate receipt or sales summary reference. Review individually.'
    when not exists (select from factory_agent_programme.trade_event_items i where i.event_id=e.id)
      or exists (select from factory_agent_programme.trade_event_items i
        left join factory_agent_programme.trade_lots l on l.id=i.lot_id and l.order_id=o.id and l.order_item_id=i.order_item_id
        where i.event_id=e.id and (l.id is null or i.quantity>l.custody_quantity
          or e.sold_on>l.expiry_date)) then 'The declared quantity or batch does not match eligible stock in custody.'
  end
  from factory_agent_programme.trade_events e
  join factory_agent_programme.trade_orders o on o.id=e.order_id
  where o.programme_id=p_programme and o.mode='consignment' and e.id=p_event and e.kind='sale'
$$;

select pg_temp.reconciliation_patch('factory_agent_programme.trade_review_event(factory_agent_programme.trade_orders,text,uuid,jsonb,uuid,timestamptz)',
$old$  if v_decision and v_event.kind='sale' then$old$,
$new$  if v_decision and v_event.kind='sale' then
    declare blocker text:=factory_agent_programme.consignment_sale_blocker(p_order.programme_id,v_event.id,false);
    begin
      if blocker is not null then raise exception using errcode='PT409',message=blocker; end if;
    end;$new$);

create function factory_agent_programme.confirm_consignment_sales(p_programme uuid,p_actor uuid,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  event_id uuid;
  sale record;
  results jsonb:='[]';
  blocker text;
begin
  if jsonb_typeof(p_data->'event_ids') is distinct from 'array' or jsonb_array_length(p_data->'event_ids') not between 1 and 50 then
    raise exception using errcode='22023',message='Choose 1 to 50 submitted sales.';
  end if;
  perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  for event_id in select distinct value::uuid from jsonb_array_elements_text(p_data->'event_ids') order by value::uuid loop
    begin
      select e.status,e.order_id,o.number into sale from factory_agent_programme.trade_events e
      join factory_agent_programme.trade_orders o on o.id=e.order_id where e.id=event_id and o.programme_id=p_programme
        and o.mode='consignment' and e.kind='sale';
      if not found or sale.status not in ('submitted','approved') then
        raise exception using errcode='P0002',message='This sale is unavailable for confirmation.';
      end if;
      if sale.status='submitted' then
        blocker:=factory_agent_programme.consignment_sale_blocker(p_programme,event_id,true);
        if blocker is not null then raise exception using errcode='PT409',message=blocker; end if;
        perform factory_agent_programme.trade_call(p_programme,null,p_actor,'consignment_sale_review',
          jsonb_build_object('id',sale.order_id,'event_id',event_id,'approve',true,'request_id',gen_random_uuid()));
      end if;
      results:=results||jsonb_build_array(jsonb_build_object('id',event_id,'order',sale.number,'status','approved'));
    exception when sqlstate 'PT409' or no_data_found or object_not_in_prerequisite_state then
      results:=results||jsonb_build_array(jsonb_build_object('id',event_id,'order',sale.number,'status','exception','message',sqlerrm));
    end;
  end loop;
  return jsonb_build_object('results',results);
end;
$$;

create function factory_agent_programme.consignment_balances(p_programme uuid,p_agent uuid,p_order uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with orders as materialized (
  select o.id,o.status from factory_agent_programme.trade_orders o
  where o.programme_id=p_programme and o.mode='consignment'
    and (p_agent is null or o.agent_id=p_agent) and (p_order is null or o.id=p_order)
), sales as (
  select e.status,e.settlement_id,e.amount,s.status statement_status,s.due_date
  from orders o join factory_agent_programme.trade_events e on e.order_id=o.id and e.kind='sale'
  left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
)
select jsonb_build_object(
  'custody_packs',(select coalesce(sum(l.custody_quantity),0) from orders o join factory_agent_programme.trade_lots l
    on l.order_id=o.id where o.status='received'),
  'sales_to_review',count(*) filter(where status='submitted'),
  'reported_amount',coalesce(sum(amount) filter(where status='submitted'),0),
  'unissued_amount',coalesce(sum(amount) filter(where status='approved' and settlement_id is null),0),
  'issued_outstanding',coalesce(sum(amount) filter(where statement_status='outstanding'),0),
  'issued_overdue',coalesce(sum(amount) filter(where statement_status='outstanding'
    and due_date<factory_agent_programme.business_day(statement_timestamp())),0))
from sales
$$;

create function factory_agent_programme.consignment_sale_queue(p_programme uuid,p_order uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'sold_on',e.sold_on,'reference',e.sale_reference,
    'amount',e.amount,'packs',(select sum(i.quantity) from factory_agent_programme.trade_event_items i where i.event_id=e.id),
    'blocker',factory_agent_programme.consignment_sale_blocker(p_programme,e.id,true)) order by e.created_at,e.id),'[]')
  from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
  where o.programme_id=p_programme and o.id=p_order and o.mode='consignment' and e.kind='sale' and e.status='submitted'
$$;

select pg_temp.reconciliation_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$    'created_at',e.created_at,'reviewed_at',e.reviewed_at,'due_date',e.due_date,'settlement_id',e.settlement_id,$old$,
$new$    'created_at',e.created_at,'reviewed_at',e.reviewed_at,'due_date',e.due_date,'settlement_id',e.settlement_id,
    'sold_on',e.sold_on,'sale_reference',e.sale_reference,
    'review_blocker',case when p_admin and e.status='submitted' and e.kind='sale' then
      factory_agent_programme.consignment_sale_blocker(o.programme_id,e.id,true) end,$new$);

select pg_temp.reconciliation_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$  'unsold_stock_owner',case when o.mode='consignment' then 'factory' end,$old$,
$new$  'unsold_stock_owner',case when o.mode='consignment' then 'factory' end,
  'consignment_balances',case when o.mode='consignment' then
    factory_agent_programme.consignment_balances(o.programme_id,o.agent_id,o.id) end,
  'receipt_confirmation',case when p_admin and o.mode='consignment' and o.received_at is not null then (
    select jsonb_build_object('reference',r.payload->>'reason','employee_name',e.full_name)
    from factory_agent_programme.trade_requests r left join public.employees e on e.id=r.actor_id
    where r.programme_id=o.programme_id and r.action='consignment_receive' and r.actor_scope='admin'
      and r.payload->>'id'=o.id::text limit 1) end,$new$);

select pg_temp.reconciliation_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$case when p_action='consignment_list' then jsonb_build_object('exposure_packs',v_exposure,$old$,
$new$case when p_action='consignment_list' then jsonb_build_object(
        'consignment_balances',factory_agent_programme.consignment_balances(p_programme,v_scope,null),
        'exposure_packs',v_exposure,$new$);

select pg_temp.reconciliation_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$    return jsonb_build_object('items',v_items,'next_cursor',v_next) ||
      case when p_action='consignment_list'$old$,
$new$    if p_action='consignment_list' then
      select coalesce(jsonb_agg(r.value || jsonb_build_object('consignment_balances',
        factory_agent_programme.consignment_balances(p_programme,v_scope,(r.value->>'id')::uuid)) order by r.ordinality),'[]')
      into v_items from jsonb_array_elements(v_items) with ordinality r;
    end if;
    return jsonb_build_object('items',v_items,'next_cursor',v_next) ||
      case when p_action='consignment_list'$new$);

select pg_temp.reconciliation_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$  if p_action='consignment_detail' then$old$,
$new$  if p_action='consignment_confirm_sales' then
    return factory_agent_programme.confirm_consignment_sales(p_programme,factory_agent_programme.require_agent_admin(true),p_data);
  elsif p_action='consignment_detail' then$new$);

select pg_temp.reconciliation_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$        p_programme,(row->>'id')::uuid,false) order by index)$old$,
$new$        p_programme,(row->>'id')::uuid,false)
        || case when p_data->>'queue'='sales' then jsonb_build_object('submitted_sales',
          factory_agent_programme.consignment_sale_queue(p_programme,(row->>'id')::uuid)) else '{}'::jsonb end order by index)$new$);
select pg_temp.reconciliation_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$      return jsonb_set(records,'{items}',enriched);$old$,
$new$      return jsonb_set(records,'{items}',enriched)||jsonb_build_object('agents',(
        select coalesce(jsonb_agg(jsonb_build_object('id',a.agent_id,'name',a.name) order by a.name,a.agent_id),'[]')
        from (select distinct o.agent_id,factory_agent_programme.agent_statement_name(p_programme,o.agent_id) name
          from factory_agent_programme.trade_orders o where o.programme_id=p_programme and o.mode='consignment') a));$new$);

revoke all on function factory_agent_programme.consignment_sale_blocker(uuid,uuid,boolean),
  factory_agent_programme.confirm_consignment_sales(uuid,uuid,jsonb),
  factory_agent_programme.consignment_balances(uuid,uuid,uuid),
  factory_agent_programme.consignment_sale_queue(uuid,uuid) from public,anon,authenticated,service_role;

-- A single bank transfer is evidenced by one of the existing reward statements.
-- Companion statements retain their own immutable amounts and point to that receipt.
alter table factory_agent_programme.earnings_statements
  add column payout_anchor_id uuid references factory_agent_programme.earnings_statements(id),
  drop constraint earnings_statements_check1,
  add constraint earnings_statements_settlement_evidence check (
    (status='settled' and settled_at is not null and settled_by is not null
      and num_nonnulls(settlement_reference,payout_anchor_id)=1 and payout_anchor_id is distinct from id) or
    (status<>'settled' and settled_at is null and settled_by is null and settlement_reference is null and payout_anchor_id is null)
  );
create index earnings_statements_payout_anchor on factory_agent_programme.earnings_statements(payout_anchor_id)
  where payout_anchor_id is not null;

create function factory_agent_programme.reward_transfer_total(p_anchor uuid)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
  select sum(s.subtotal+coalesce((select sum(a.amount) from factory_agent_programme.earnings_adjustments a
    where a.statement_id=s.id),0))
  from factory_agent_programme.earnings_statements s where s.status='settled' and (s.id=p_anchor or s.payout_anchor_id=p_anchor)
$$;
revoke all on function factory_agent_programme.reward_transfer_total(uuid) from public,anon,authenticated,service_role;

select pg_temp.reconciliation_patch('factory_agent_programme.protect_earnings_statement()',
  $old$'settled_by','settlement_reference'$old$,$new$'settled_by','settlement_reference','payout_anchor_id'$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.earnings_statement_json(uuid,boolean)',
  $old$'settlement_reference',s.settlement_reference$old$,
  $new$'settlement_reference',coalesce(s.settlement_reference,(select receipt.settlement_reference
    from factory_agent_programme.earnings_statements receipt where receipt.id=s.payout_anchor_id)),
    'settlement_group_id',case when s.status='settled' then coalesce(s.payout_anchor_id,s.id) end,
    'payout_id',case when s.status='settled' and factory_agent_programme.reward_transfer_total(coalesce(s.payout_anchor_id,s.id))>0
      then coalesce(s.payout_anchor_id,s.id) end$new$);

create function factory_agent_programme.rank_volume_lines(p_programme uuid,p_agent uuid,p_period date)
returns table(mode text,source_id uuid,packs numeric) language sql stable set search_path=pg_catalog,pg_temp as $$
  select f.mode,f.source_id,factory_agent_programme.qualifying_volume(f.quantity_packs,f.price_snapshot)
  from factory_agent_programme.trade_earnings f join factory_agent_programme.policies p on (p.programme_id,p.id)=(f.programme_id,f.policy_id)
  where f.programme_id=p_programme and f.agent_id=p_agent and f.quantity_packs>0 and f.net_product_amount>=0
    and f.eligible_at>=p_period::timestamp at time zone 'Asia/Kuala_Lumpur'
    and f.eligible_at<(p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur'
    and factory_agent_programme.qualifies_for_rank(f.mode,p.settings)
$$;
revoke all on function factory_agent_programme.rank_volume_lines(uuid,uuid,date) from public,anon,authenticated,service_role;

create or replace function factory_agent_programme.rank_volume_by_channel(p_programme uuid,p_agent uuid,p_period date)
returns table(mode text,packs numeric) language sql stable set search_path=pg_catalog,pg_temp as $$
  select l.mode,sum(l.packs) from factory_agent_programme.rank_volume_lines(p_programme,p_agent,p_period) l group by l.mode
$$;

create function factory_agent_programme.reward_month_activity(p_programme uuid,p_data jsonb,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with period as (select factory_agent_programme.earnings_period(null,p_at) as period_start),
candidates as (
  select distinct f.agent_id from factory_agent_programme.trade_earnings f cross join period p
  where f.programme_id=p_programme and f.eligible_at>=p.period_start::timestamp at time zone 'Asia/Kuala_Lumpur'
    and f.eligible_at<(p.period_start+interval '1 month') at time zone 'Asia/Kuala_Lumpur'
  union
  select s.agent_id from factory_agent_programme.earnings_statements s cross join period p
  where s.programme_id=p_programme and s.period_start<p.period_start and s.status in ('approved','settled') and s.kind in ('commission','rebate')
), named as (
  select c.agent_id,factory_agent_programme.agent_statement_name(p_programme,c.agent_id) agent_name
  from candidates c where nullif(p_data->>'agent_id','') is null or c.agent_id=(p_data->>'agent_id')::uuid
), outcomes as materialized (
  select n.*,p.period_start,
    (select coalesce(sum(r.packs),0) from factory_agent_programme.rank_volume_by_channel(p_programme,n.agent_id,p.period_start) r) packs,
    factory_agent_programme.earnings_snapshot(p_programme,n.agent_id,p.period_start,'commission') commission,
    factory_agent_programme.earnings_snapshot(p_programme,n.agent_id,p.period_start,'rebate') rebate
  from named n cross join period p
  where nullif(btrim(p_data->>'search'),'') is null or strpos(lower(n.agent_name),lower(btrim(p_data->>'search')))>0
), totals as (
  select a.agent_id,a.agent_name,a.packs,
    coalesce(sum((line->>'amount')::numeric) filter(where kind='commission' and line->>'line_type'='qualified_sale'),0) commission,
    coalesce(sum((line->>'amount')::numeric) filter(where kind='rebate' and line->>'line_type'='qualified_sale'),0) rebate,
    coalesce(sum((line->>'amount')::numeric) filter(where line->>'line_type'='late_return'),0) return_adjustments,
    coalesce(jsonb_agg(line||jsonb_build_object('reward_kind',kind,'order_number',source.number,'order_id',source.id)
      order by kind,line->>'source_id') filter(where line is not null and p_data->>'detail'='true'),'[]') lines
  from outcomes a
  left join lateral (select 'commission' kind,value line from jsonb_array_elements(a.commission)
    union all select 'rebate',value from jsonb_array_elements(a.rebate)
    union all select 'rank',jsonb_build_object('source_id',r.source_id,'mode',r.mode,'quantity_packs',r.packs)
    from factory_agent_programme.rank_volume_lines(p_programme,a.agent_id,a.period_start) r
    where p_data->>'detail'='true') l on true
  left join lateral (
    select o.id,o.number from factory_agent_programme.trade_orders o
    where p_data->>'detail'='true' and o.programme_id=p_programme and o.agent_id=a.agent_id and o.id=
      case when l.line->>'mode'='consignment' then
        (select e.order_id from factory_agent_programme.trade_event_items i
          join factory_agent_programme.trade_events e on e.id=i.event_id where i.id=(l.line->>'source_id')::uuid)
      else (select i.order_id from factory_agent_programme.trade_order_items i where i.id=(l.line->>'source_id')::uuid) end
  ) source on true
  where a.packs<>0 or a.commission<>'[]' or a.rebate<>'[]'
  group by a.agent_id,a.agent_name,a.packs
), page as (
  select * from totals t where nullif(p_data#>>'{after,agent_id}','') is null
    or t.agent_id>(p_data#>>'{after,agent_id}')::uuid
  order by t.agent_id limit 26
)
select jsonb_build_object('business_month',to_char(p.period_start,'YYYY-MM'),
  'items',(select coalesce(jsonb_agg(to_jsonb(r) order by r.agent_id),'[]') from
    (select * from page order by agent_id limit 25) r),
  'next_cursor',case when (select count(*) from page)>25 then
    (select jsonb_build_object('agent_id',agent_id) from page order by agent_id offset 24 limit 1) end)
from period p
$$;
select pg_temp.reconciliation_patch('factory_agent_programme.reward_statement_evidence(uuid)',
  $old$and e.id=(l.value->>'source_id')::uuid and l.value->>'mode'='consignment'$old$,
  $new$and i.id=(l.value->>'source_id')::uuid and l.value->>'mode'='consignment'$new$);

create function factory_agent_programme.reward_payout_months(p_programme uuid,p_data jsonb)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with components as (
  select s.id,s.period_start period,s.agent_id,s.kind,s.status,
    case when s.status='settled' then factory_agent_programme.reward_transfer_total(coalesce(s.payout_anchor_id,s.id)) end recorded_total,
    s.subtotal+coalesce((select sum(a.amount) from factory_agent_programme.earnings_adjustments a where a.statement_id=s.id),0) amount
  from factory_agent_programme.earnings_statements s
  where s.programme_id=p_programme and s.kind in ('commission','rebate')
    and (nullif(p_data->>'agent_id','') is null or s.agent_id=(p_data->>'agent_id')::uuid)
    and (nullif(p_data->>'month','') is null or s.period_start=(p_data->>'month'||'-01')::date)
), grouped as materialized (
  select agent_id,period,factory_agent_programme.agent_statement_name(p_programme,agent_id) agent_name,
    sum(amount) amount,coalesce(sum(amount) filter(where status='approved'),0) awaiting_payout,
    sum(amount) filter(where status='settled' and recorded_total>0) paid,
    case when bool_or(status='draft') then 'draft' when bool_or(status='approved') then 'approved' else 'settled' end status,
    jsonb_agg(jsonb_build_object('id',id,'kind',kind,'status',status,'amount',amount) order by kind) components
  from components group by agent_id,period
  having nullif(p_data->>'kind','') is null or bool_or(kind=p_data->>'kind')
), matching as (
  select * from grouped g where (nullif(p_data->>'status','') is null or g.status=p_data->>'status')
    and (nullif(btrim(p_data->>'search'),'') is null or strpos(lower(g.agent_name),lower(btrim(p_data->>'search')))>0)
), page as (
  select * from matching g where nullif(p_data#>>'{after,agent_id}','') is null
    or (g.period,g.agent_id)<((p_data#>>'{after,period}')::date,(p_data#>>'{after,agent_id}')::uuid)
  order by period desc,agent_id desc limit 26
)
select jsonb_build_object('items',(select coalesce(jsonb_agg(to_jsonb(r) order by r.period desc,r.agent_id desc),'[]')
    from (select * from page order by period desc,agent_id desc limit 25) r),
  'summary',(select jsonb_build_object('draft_count',count(*) filter(where status='draft'),
    'awaiting_payout',coalesce(sum(awaiting_payout) filter(where awaiting_payout>0),0),
    'paid',coalesce(sum(paid),0),'reconciliation_count',count(*) filter(where status='approved' and awaiting_payout<=0)) from matching),
  'next_cursor',case when (select count(*) from page)>25 then
    (select jsonb_build_object('agent_id',agent_id,'period',period) from page order by period desc,agent_id desc offset 24 limit 1) end)
$$;

create function factory_agent_programme.record_reward_transfer(p_programme uuid,p_actor uuid,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  agent uuid:=(p_data->>'agent_id')::uuid;
  payout_month date:=(p_data->>'month'||'-01')::date;
  reference text:=btrim(p_data->>'reference');
  expected numeric:=(p_data->>'amount')::numeric;
  ids uuid[];
  approved_ids uuid[];
  receipt factory_agent_programme.earnings_statements;
  anchor_id uuid;
  total numeric;
begin
  if coalesce(length(reference),0) not between 1 and 160 or expected is null
    or jsonb_typeof(p_data->'ids') is distinct from 'array' or jsonb_array_length(p_data->'ids') not between 1 and 2 then
    raise exception using errcode='22023',message='Enter the reviewed amount and the external transfer or reconciliation reference.';
  end if;
  ids:=array(select distinct value::uuid from jsonb_array_elements_text(p_data->'ids') order by value::uuid);
  select * into receipt from factory_agent_programme.earnings_statements s
  where s.programme_id=p_programme and lower(s.settlement_reference)=lower(reference);
  if found then
    select array_agg(s.id order by s.id),sum((factory_agent_programme.earnings_statement_json(s.id)->>'amount')::numeric)
    into approved_ids,total from factory_agent_programme.earnings_statements s where s.id=receipt.id or s.payout_anchor_id=receipt.id;
    if (receipt.agent_id,receipt.period_start,approved_ids,total) is not distinct from (agent,payout_month,ids,expected) then
      return jsonb_build_object('id',receipt.id,'status','settled','amount',total);
    end if;
    raise exception using errcode='PT409',message='That transfer reference already belongs to a different payout.';
  end if;
  if exists(select from factory_agent_programme.earnings_statements s
      where s.programme_id=p_programme and s.agent_id=agent and s.period_start=payout_month
        and s.kind in ('commission','rebate') and s.status='draft') then
    raise exception using errcode='PT409',message='Approve all ready rewards for this agent and month before recording the payout.';
  end if;
  select array_agg(s.id order by s.id),sum((e.snapshot->>'amount')::numeric),
    min(s.id::text)::uuid
  into approved_ids,total,anchor_id
  from factory_agent_programme.earnings_statements s
  cross join lateral (select factory_agent_programme.earnings_statement_json(s.id) snapshot) e
  where s.programme_id=p_programme and s.agent_id=agent and s.period_start=payout_month
    and s.kind in ('commission','rebate') and s.status='approved';
  if (approved_ids,total) is distinct from (ids,expected) then
    raise exception using errcode='PT409',message='The approved payout changed. Review its statements and amount again.';
  end if;
  if (select count(distinct p.legal_entity_id) from factory_agent_programme.earnings_statements s
    cross join lateral jsonb_array_elements(s.lines) l
    join factory_agent_programme.policies p on p.id=(l->>'policy_id')::uuid where s.id=any(ids))>1 then
    raise exception using errcode='PT409',message='Record payouts separately when the rewards belong to different Legal Entities.';
  end if;
  perform public.factory_agentship_earnings_admin(p_programme,'earnings_settle',
    jsonb_build_object('id',anchor_id,'reference',reference));
  select * into strict receipt from factory_agent_programme.earnings_statements where id=anchor_id;
  update factory_agent_programme.earnings_statements
  set status='settled',settled_by=p_actor,settled_at=receipt.settled_at,payout_anchor_id=anchor_id
  where id=any(ids) and id<>anchor_id;
  insert into public.audit_logs(user_id,action,module,description,metadata)
  values(auth.uid(),'reward_transfer_recorded','factory_agents','External reward transfer recorded',
    jsonb_build_object('programme_id',p_programme,'record_id',anchor_id,'actor_employee_id',p_actor,
      'statement_ids',ids,'amount',total));
  return jsonb_build_object('id',anchor_id,'status','settled','amount',total);
end;
$$;

select pg_temp.reconciliation_patch('factory_agent_programme.agent_earnings_workspace(uuid,uuid,date,timestamptz)',
  $old$) as amount
  from periods m$old$,
  $new$) as amount,(s.value->>'payout_id' is not null) as paid_transfer
  from periods m$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.agent_earnings_workspace(uuid,uuid,date,timestamptz)',
  $old$r.status='settled' and r.amount>0$old$,$new$r.status='settled' and r.paid_transfer$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.agent_earnings_workspace(uuid,uuid,date,timestamptz)',
  $old$(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='approved' and r.amount>0)$old$,
  $new$(select greatest(coalesce(sum(amount),0),0) from rewards r where r.period=p_period and r.status='approved')$new$);

select pg_temp.reconciliation_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$p_action not in ('list','detail')$old$,$new$p_action not in ('list','detail','reward_activity','reward_months')$new$);
select pg_temp.reconciliation_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$if p_action in ('list','detail') then$old$,$new$if p_action in ('list','detail','reward_activity','reward_months') then$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz)',
  $old$select d.id,d.agent_id,'Draft' reference,d.created_at,d.due_date period,d.status,$old$,
  $new$select d.id,d.agent_id,'Unissued' reference,d.created_at,d.due_date period,
    case when d.due_date>factory_agent_programme.business_day(p_at) then 'scheduled' else d.status end status,$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz)',
  $old$  select jsonb_build_object('draft_count'$old$,
  $new$  select jsonb_build_object('unissued',case when p_family='consignment' then (
    select coalesce(sum(e.amount),0) from factory_agent_programme.trade_events e
    join factory_agent_programme.trade_orders o on o.id=e.order_id cross join filters f
    where o.programme_id=p_programme and o.mode='consignment' and (f.agent_id is null or o.agent_id=f.agent_id)
      and e.kind='sale' and e.status='approved' and e.settlement_id is null
      and (f.period_month is null or e.due_date>=f.period_month and e.due_date<f.period_month+interval '1 month')
  ) end,'draft_count'$new$);
select pg_temp.reconciliation_patch('factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz)',
  $old$where (f.status is null or r.status=f.status or ($old$,
  $new$where (f.status is null or r.status=f.status or (p_family='consignment' and f.status='draft' and r.status='approved') or ($new$);
select pg_temp.reconciliation_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$'status',draft.status,'due_date',draft.due_date,'created_at',draft.created_at,'approved_at',draft.approved_at,$old$,
  $new$'status',case when draft.status in ('draft','approved') and draft.due_date>factory_agent_programme.business_day(at_time)
          then 'scheduled' else draft.status end,'due_date',draft.due_date,'created_at',draft.created_at,'approved_at',draft.approved_at,$new$);
select pg_temp.reconciliation_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$  if p_action='list' then$old$,
  $new$  if p_action='reward_activity' and family='rewards' then
    return factory_agent_programme.reward_month_activity(p_programme,p_data,at_time);
  elsif p_action='reward_months' and family='rewards' then
    return factory_agent_programme.reward_payout_months(p_programme,p_data);
  elsif p_action='record_reward_transfer' and family='rewards' then
    return factory_agent_programme.record_reward_transfer(p_programme,actor,p_data);
  elsif p_action='list' then$new$);

select pg_temp.reconciliation_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$    if draft.status<>'approved' then raise exception using errcode='PT409',message='Approve the statement before issuing it.'; end if;$old$,
  $new$    if draft.status not in ('draft','approved') then
      raise exception using errcode='PT409',message='This statement is no longer ready to issue.';
    end if;
    if draft.due_date>factory_agent_programme.business_day(at_time) then
      raise exception using errcode='PT409',message='The settlement date has not arrived.';
    end if;
    if draft.status='draft' then
      select sum(s.amount) into current_amount
      from factory_agent_programme.consignment_draft_sales(p_programme,draft.agent_id,draft.event_ids) s
      where s.settlement_id is null having count(*)=cardinality(draft.event_ids);
      if not found or current_amount is distinct from (p_data->>'expected_amount')::numeric then
        raise exception using errcode='PT409',message='The sale evidence or amount changed. Review the statement before issuing.';
      end if;
      update factory_agent_programme.consignment_statement_drafts
      set status='approved',approved_at=at_time,approved_by=actor where id=draft.id;
      insert into public.audit_logs(user_id,action,module,description,metadata)
      values(auth.uid(),'consignment_statement_approved','factory_agents','Consignment statement approved for issue',
        jsonb_build_object('programme_id',p_programme,'record_id',draft.id,'actor_employee_id',actor));
    end if;$new$);

revoke all on function factory_agent_programme.reward_month_activity(uuid,jsonb,timestamptz),
  factory_agent_programme.reward_payout_months(uuid,jsonb),
  factory_agent_programme.record_reward_transfer(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
