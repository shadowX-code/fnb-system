-- Private Admin projection. The existing trade entry point authorizes programme access.
create function factory_agent_programme.admin_order_workspace(p_programme uuid,p_scope uuid,p_data jsonb)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with orders as materialized (
  select o.id,o.number,o.agent_id,o.mode,o.status,o.quantity,o.amount,o.created_at,o.payment_due_at,o.payment_expired_at,
    o.confirmation_review_reason,o.dispatch_id,
    coalesce(nullif(o.customer_snapshot->>'name',''),c.customer_name) as customer_name,
    coalesce(nullif(a.profile->>'business_name',''),a.profile->>'contact_name') as agent_name,
    f.snapshot->>'method' as delivery_method,
    coalesce(p.status,'unsubmitted') as payment_status,
    factory_agent_programme.order_payable(o.id,o.amount) as payable_total,
    factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,
      factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at) as payment_readiness
  from factory_agent_programme.trade_orders o
  join public.factory_customers c on c.id=o.customer_id
  join factory_agent_programme.agents a on a.id=o.agent_id
  left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
  left join lateral (select status from factory_agent_programme.trade_payments where order_id=o.id
    order by submitted_at desc,id desc limit 1) p on true
  where o.programme_id=p_programme and (p_scope is null or o.agent_id=p_scope)
    and o.mode in ('wholesale','referral') and (p_data->>'mode' is null or o.mode=p_data->>'mode')
), summary as (
  select count(*) filter(where status='submitted' and payable_total is not null) as order_review,
    count(*) filter(where status in ('submitted','approved') and payable_total is null) as shipping_quote,
    count(*) filter(where payment_readiness='ready_to_pay') as pending_payment,
    count(*) filter(where status='approved' and payment_status='submitted') as payment_review,
    count(*) filter(where status='approved' and payment_status='verified' and dispatch_id is null) as ready_dispatch,
    count(*) filter(where status='dispatched' and delivery_method='pickup') as ready_collection
  from orders
), filtered as (
  select * from orders o
  where (p_data->>'status' is null or o.status=p_data->>'status')
    and (p_data->>'payment_status' is null or o.payment_status=p_data->>'payment_status')
    and (p_data->>'delivery_method' is null or coalesce(o.delivery_method,'unspecified')=p_data->>'delivery_method')
    and (nullif(btrim(p_data->>'search'),'') is null or strpos(lower(concat_ws(' ',o.number,o.agent_name,o.customer_name)),
      lower(btrim(p_data->>'search')))>0)
    and case p_data->>'queue'
      when 'order_review' then o.status='submitted' and o.payable_total is not null
      when 'shipping_quote' then o.status in ('submitted','approved') and o.payable_total is null
      when 'pending_payment' then o.payment_readiness='ready_to_pay'
      when 'payment_review' then o.status='approved' and o.payment_status='submitted'
      when 'ready_dispatch' then o.status='approved' and o.payment_status='verified' and o.dispatch_id is null
      when 'ready_collection' then o.status='dispatched' and o.delivery_method='pickup'
      else true end
), page as (
  select * from filtered o
  where p_data->>'after' is null
    or (o.created_at,o.id)<(select c.created_at,c.id from orders c where c.id=(p_data->>'after')::uuid)
  order by o.created_at desc,o.id desc limit coalesce((p_data->>'limit')::integer,50)+1
), numbered as (
  select p.*,row_number() over(order by created_at desc,id desc) as ordinal,count(*) over() as page_count from page p
)
select jsonb_build_object('summary',(select to_jsonb(summary) from summary),
  'items',coalesce(jsonb_agg(to_jsonb(n)-array['ordinal','page_count'] order by n.ordinal)
    filter(where n.ordinal<=coalesce((p_data->>'limit')::integer,50)),'[]'::jsonb),
  'next_cursor',(array_agg(n.id order by n.ordinal) filter(where n.ordinal=coalesce((p_data->>'limit')::integer,50)
    and n.page_count>n.ordinal))[1])
from numbered n
$$;

revoke all on function factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function pg_temp.trade_entry_projection(definition text,old text,new text)
returns text language plpgsql as $$
begin
  if strpos(definition,old)=0 then raise exception 'Unexpected Agentship projection definition (%).',old; end if;
  return replace(definition,old,new);
end;
$$;

do $$
declare
  reader text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
  details text:=pg_get_functiondef('factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure);
  quote text:=pg_get_functiondef('factory_agent_programme.checkout_quote(uuid,text,uuid,jsonb)'::regprocedure);
begin
  execute pg_temp.trade_entry_projection(reader,$old$  if p_action in ('order_list','consignment_list') then$old$,
    $new$  if p_action='order_list' and v_admin then
    if v_mode is not null and v_mode not in ('wholesale','referral') then
      raise exception using errcode='22023',message='Choose a valid order mode.';
    end if;
    return factory_agent_programme.admin_order_workspace(p_programme,v_scope,p_data);
  end if;
  if p_action in ('order_list','consignment_list') then$new$);

  execute pg_temp.trade_entry_projection(details,$old$  'customer_snapshot',o.customer_snapshot,'assistance',o.assistance,$old$,
    $new$  'customer_snapshot',o.customer_snapshot,'assistance',o.assistance,'closed_at',
  case when o.status in ('cancelled','rejected','expired') then o.updated_at end,
  'dispatched_at',d.completed_at,
  'confirmed_at',(select n.created_at from factory_agent_programme.earnings_notices n
    where n.order_id=o.id and n.title='Wholesale order awaiting payment'),
  'payment_history',(select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'status',h.status,'reference',h.reference,
    'amount',h.amount,'submitted_at',h.submitted_at,'reviewed_at',h.reviewed_at,'paid_on',h.paid_on,'method',h.method,
    'notes',h.notes,'evidence',h.evidence,'rejection_reason',h.rejection_reason,
    'has_slip',exists(select from factory_agent_programme.trade_payment_slips ps where ps.payment_id=h.id))
    order by h.submitted_at desc,h.id desc),'[]'::jsonb)
    from factory_agent_programme.trade_payments h where h.order_id=o.id and o.mode<>'consignment'),$new$);

  execute pg_temp.trade_entry_projection(quote,$old$  return jsonb_build_object('fulfilment',v_fulfilment,$old$,
    $new$  return jsonb_build_object('fulfilment',v_fulfilment,
    'stock_review_items',(select coalesce(jsonb_agg(item->'sku_id'),'[]'::jsonb)
      from jsonb_array_elements(v_quote->'items') item
      where (public.factory_finished_good_stock_capacity((item->>'sku_id')::uuid,null,
        factory_agent_programme.business_day(v_now),null)->>'available_to_commit')::numeric < (item->>'quantity')::numeric),$new$);
end;
$$;

notify pgrst,'reload schema';
