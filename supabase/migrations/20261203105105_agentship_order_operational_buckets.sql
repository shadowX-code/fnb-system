-- Counts and filtering use one exclusive classification. Legacy Overview queue keys still select their specific work.
CREATE OR REPLACE FUNCTION factory_agent_programme.admin_order_workspace(p_programme uuid, p_scope uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
with scoped_orders as (
  select o.id,o.number,o.agent_id,o.mode,o.status,o.quantity,o.amount,o.created_at,o.payment_due_at,o.payment_expired_at,
    o.confirmation_review_reason,o.dispatch_id,o.online_payment_integration_id is not null as online_payment,
    coalesce(nullif(o.customer_snapshot->>'name',''),c.customer_name) as customer_name,
    coalesce(nullif(a.profile->>'business_name',''),a.profile->>'contact_name') as agent_name,
    f.snapshot->>'method' as delivery_method,
    factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method',
      case when f.snapshot->>'method'='pickup' and o.status='dispatched' then 'ready_for_collection'
        when o.status='approved' then 'pending' else o.status end) as fulfilment_status,
    case when o.status='approved' and o.dispatch_id is null then factory_agent_programme.fulfilment_blocker(o,statement_timestamp()) is null
      else false end as fulfilment_eligible,
    coalesce(p.status,'unsubmitted') as payment_status,
    factory_agent_programme.order_payable(o.id,o.amount) as payable_total,
    factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,
      factory_agent_programme.order_payable(o.id,o.amount),
      case when o.online_payment_integration_id is not null then 'Online' else o.payment_instructions end,o.payment_due_at) as payment_readiness
  from factory_agent_programme.trade_orders o
  join public.factory_customers c on c.id=o.customer_id
  left join factory_agent_programme.agents a on a.programme_id=o.programme_id and a.id=o.agent_id
  left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
  left join lateral (select status from factory_agent_programme.trade_payments where order_id=o.id
    order by submitted_at desc,id desc limit 1) p on true
  where o.programme_id=p_programme and (p_scope is null or o.agent_id=p_scope)
    and o.mode in ('wholesale','referral','direct','dropshipping') and (p_data->>'mode' is null or o.mode=p_data->>'mode')
), orders as materialized (
  select o.*, case
    when o.status in ('cancelled','rejected','expired') or o.payment_readiness='expired' then null
    when o.status='delivered' or o.fulfilment_status='collected' then 'completed'
    when o.fulfilment_status='ready_for_collection' then 'ready_collection'
    when o.status='dispatched' then 'in_transit'
    when o.status='submitted' or (o.status='approved' and (o.payable_total is null
      or o.payment_readiness in ('under_review','payment_instructions_missing'))) then 'action_required'
    when o.payment_readiness='ready_to_pay' then 'pending_payment'
    when o.fulfilment_eligible and o.fulfilment_status in ('pending','preparing','packed') then 'pending_fulfilment'
    when o.status='approved' and o.payment_status='verified' then 'action_required'
  end as operational_bucket
  from scoped_orders o
), summary as (
  select count(*) filter(where status='submitted' and payable_total is not null) as order_review,
    count(*) filter(where status in ('submitted','approved') and payable_total is null) as shipping_quote,
    count(*) filter(where status='approved' and payment_status='submitted') as payment_review,
    count(*) filter(where fulfilment_eligible and fulfilment_status<>'ready_for_collection') as ready_dispatch,
    count(*) filter(where operational_bucket='action_required') as action_required,
    count(*) filter(where operational_bucket='pending_payment') as pending_payment,
    count(*) filter(where operational_bucket='pending_fulfilment') as pending_fulfilment,
    count(*) filter(where operational_bucket='ready_collection') as ready_collection,
    count(*) filter(where operational_bucket='in_transit') as in_transit,
    count(*) filter(where operational_bucket='completed') as completed
  from orders
), filtered as (
  select * from orders o
  where (p_data->>'status' is null or o.status=p_data->>'status')
    and (p_data->>'payment_status' is null or o.payment_status=p_data->>'payment_status')
    and (p_data->>'delivery_method' is null or coalesce(o.delivery_method,'unspecified')=p_data->>'delivery_method')
    and (nullif(btrim(p_data->>'search'),'') is null or strpos(lower(concat_ws(' ',o.number,o.agent_name,o.customer_name)),
      lower(btrim(p_data->>'search')))>0)
    and case p_data->>'queue'
      when 'action_required' then o.operational_bucket='action_required'
      when 'pending_payment' then o.operational_bucket='pending_payment'
      when 'pending_fulfilment' then o.operational_bucket='pending_fulfilment'
      when 'ready_collection' then o.operational_bucket='ready_collection'
      when 'in_transit' then o.operational_bucket='in_transit'
      when 'completed' then o.operational_bucket='completed'
      when 'order_review' then o.status='submitted' and o.payable_total is not null
      when 'shipping_quote' then o.status in ('submitted','approved') and o.payable_total is null
      when 'payment_review' then o.status='approved' and o.payment_status='submitted'
      when 'ready_dispatch' then o.fulfilment_eligible and o.fulfilment_status<>'ready_for_collection'
      else true end
), page as (
  select * from filtered o
  where p_data->>'after' is null
    or (o.created_at,o.id)<(select c.created_at,c.id from orders c where c.id=(p_data->>'after')::uuid)
  order by o.created_at desc,o.id desc limit coalesce((p_data->>'limit')::integer,50)+1
), numbered as (
  select p.*,row_number() over(order by created_at desc,id desc) as ordinal,count(*) over() as page_count from page p
), order_lines as (
  select n.id as order_id, jsonb_agg(jsonb_build_object(
    'id',line.id,
    'label',nullif(btrim(saved.product->>'name'),''),
    'sku_code',nullif(btrim(saved.product->>'code'),''),
    'quantity',line.quantity,
    'variant',coalesce(
      nullif(btrim(saved.product->>'variant_name'),''),
      case when nullif(saved.product->>'sachets_per_pack','') is not null
          and nullif(saved.product->>'grams_per_sachet','') is not null
        then concat(saved.product->>'sachets_per_pack',' × ',saved.product->>'grams_per_sachet',' g sachets')
        end,
      nullif(concat_ws(' ',
        coalesce(nullif(saved.product->>'net_quantity',''),nullif(saved.product->>'base_quantity','')),
        coalesce(nullif(saved.product->>'net_uom',''),nullif(saved.product->>'base_uom',''),nullif(saved.product->>'uom','')),
        nullif(saved.product->>'inventory_packaging_type','')
      ),'')
    )
  ) order by line.sku_id) as items
  from numbered n
  join factory_agent_programme.trade_order_items line on line.order_id=n.id
  cross join lateral (select line.price_snapshot->'product' as product) saved
  where n.ordinal<=coalesce((p_data->>'limit')::integer,50)
  group by n.id
)
select jsonb_build_object('summary',(select to_jsonb(summary) from summary),
  'items',coalesce(jsonb_agg((to_jsonb(n)-array['ordinal','page_count'])
    || jsonb_build_object('items',coalesce(lines.items,'[]'::jsonb)) order by n.ordinal)
    filter(where n.ordinal<=coalesce((p_data->>'limit')::integer,50)),'[]'::jsonb),
  'next_cursor',(array_agg(n.id order by n.ordinal) filter(where n.ordinal=coalesce((p_data->>'limit')::integer,50)
    and n.page_count>n.ordinal))[1])
from numbered n left join order_lines lines on lines.order_id=n.id
$function$;
