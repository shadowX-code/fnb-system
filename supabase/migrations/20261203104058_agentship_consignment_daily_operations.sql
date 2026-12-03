alter table factory_agent_programme.trade_events
  add column operation_reference text unique,
  add column external_sale_reference text,
  add column return_notes text,
  add column return_tracking_reference text;

create sequence factory_agent_programme.consignment_operation_number;

create index trade_sale_external_reference on factory_agent_programme.trade_events(lower(external_sale_reference))
  where kind='sale' and external_sale_reference is not null;

create function factory_agent_programme.consignment_allocate(
  p_order uuid,p_kind text,p_products jsonb,p_items jsonb,p_sold_on date,p_expected jsonb
) returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  product jsonb;
  lot record;
  sku uuid;
  needed integer;
  units integer;
  result jsonb:='[]';
begin
  if jsonb_typeof(p_products) is distinct from 'array' or jsonb_array_length(p_products) not between 1 and 50
    or (select count(distinct x->>'sku_id') from jsonb_array_elements(p_products) x)<>jsonb_array_length(p_products) then
    raise exception using errcode='22023',message='Choose each product once and enter its total quantity.';
  end if;
  if p_items is not null then
    if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50
      or (select count(distinct x->>'lot_id') from jsonb_array_elements(p_items) x)<>jsonb_array_length(p_items) then
      raise exception using errcode='22023',message='Choose each actual batch once.';
    end if;
    if exists(select from jsonb_array_elements(p_items) x
      left join factory_agent_programme.trade_lots l on l.order_id=p_order and l.id=(x->>'lot_id')::uuid
      where l.id is null or not factory_agent_programme.valid_number(x->'quantity',1,100000,0)
        or not exists(select from jsonb_array_elements(p_products) y where (y->>'sku_id')::uuid=l.sku_id)) then
      raise exception using errcode='22023',message='Correct the quantities against the selected products and their original batches.';
    end if;
  end if;
  for product in select value from jsonb_array_elements(p_products) loop
    if not factory_agent_programme.valid_number(product->'quantity',1,100000,0) then
      raise exception using errcode='22023',message='Enter a positive whole-pack quantity.';
    end if;
    sku:=(product->>'sku_id')::uuid;
    needed:=(product->>'quantity')::integer;
    for lot in select l.id,l.available_quantity,(x->>'quantity')::integer actual
      from factory_agent_programme.trade_lots l
      left join lateral (select value x from jsonb_array_elements(p_items)
        where (value->>'lot_id')::uuid=l.id) actual on true
      where l.order_id=p_order and l.sku_id=sku and l.available_quantity>0
        and (p_kind<>'sale' or l.expiry_date>=p_sold_on)
        and (p_items is null or x is not null)
      order by l.expiry_date nulls last,l.id
    loop
      units:=coalesce(lot.actual,least(needed,lot.available_quantity));
      if units>lot.available_quantity or units>needed then
        raise exception using errcode='PT409',message='Adjusted batch quantities exceed the product total or current stock.';
      end if;
      result:=result||jsonb_build_array(jsonb_build_object('lot_id',lot.id,'sku_id',sku,'quantity',units));
      needed:=needed-units;
      exit when p_items is null and needed=0;
    end loop;
    if needed<>0 then
      raise exception using errcode='PT409',message='The product has insufficient eligible stock or its batch quantities do not match. Check the latest stock.';
    end if;
  end loop;
  if jsonb_array_length(result)>50 or (p_items is not null and jsonb_array_length(result)<>jsonb_array_length(p_items)) then
    raise exception using errcode='22023',message='Check all eligible batches or report fewer batches in one operation.';
  end if;
  if p_items is null and p_expected is not null and
    (select jsonb_object_agg(x->>'lot_id',x->'quantity') from jsonb_array_elements(result) x)
      is distinct from (select jsonb_object_agg(x->>'lot_id',x->'quantity') from jsonb_array_elements(p_expected) x) then
    raise exception using errcode='PT409',message='The suggested batches have changed. Reopen this consignment to review current stock.';
  end if;
  return result;
end;
$$;

create function factory_agent_programme.record_consignment_sale(
  p_order factory_agent_programme.trade_orders,p_data jsonb,p_actor uuid,p_at timestamptz
) returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  report_id uuid;
  ref text:='SR-'||nextval('factory_agent_programme.consignment_operation_number');
  evidence text:=nullif(btrim(coalesce(p_data->>'external_reference',p_data->>'sale_reference')),'');
  blocker text;
begin
  if coalesce(length(evidence),3) not between 3 and 160 then
    raise exception using errcode='22023',message='Enter an external receipt reference of 3 to 160 characters, or leave it blank.';
  end if;
  if p_data ? 'products' then
    if coalesce(p_data->>'sold_on','') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception using errcode='22023',message='Enter the sale date.';
    end if;
    p_data:=jsonb_set(p_data,'{items}',factory_agent_programme.consignment_allocate(
      p_order.id,'sale',p_data->'products',p_data->'items',(p_data->>'sold_on')::date,p_data->'expected_items'));
  end if;
  report_id:=factory_agent_programme.trade_declare(p_order,'sale',p_data||jsonb_build_object('sale_reference',ref));
  update factory_agent_programme.trade_events set operation_reference=ref,external_sale_reference=evidence where id=report_id;
  blocker:=factory_agent_programme.consignment_sale_blocker(p_order.programme_id,report_id,true);
  if blocker is not null then raise exception using errcode='PT409',message=blocker; end if;
  perform factory_agent_programme.trade_review_event(p_order,'consignment_sale_review',report_id,'{"approve":true}',p_actor,p_at);
  return report_id;
end;
$$;

create function pg_temp.daily_ops_patch(signature regprocedure,previous text,replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(signature);
begin
  if strpos(definition,previous)=0 then raise exception 'Unexpected consignment definition for %',signature; end if;
  execute replace(definition,previous,replacement);
end;
$$;

select pg_temp.daily_ops_patch('factory_agent_programme.consignment_sale_blocker(uuid,uuid,boolean)',
$old$and lower(other.sale_reference)=lower(e.sale_reference))$old$,
$new$and lower(case when other.operation_reference is null then other.sale_reference else other.external_sale_reference end)
          =lower(case when e.operation_reference is null then e.sale_reference else e.external_sale_reference end))$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.trade_declare(factory_agent_programme.trade_orders,text,jsonb)',
$old$(p_kind='sale' and v_lot.expiry_date<(p_data->>'sold_on')::date)$old$,
$new$(p_kind='sale' and (v_lot.expiry_date is null or v_lot.expiry_date<(p_data->>'sold_on')::date))$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$  elsif p_action='consignment_sale_declare' and not v_admin and v_order.status='received' then
    v_event := factory_agent_programme.trade_declare(v_order,'sale',p_data);
  elsif p_action='consignment_sale_record' and v_admin then
    if v_order.mode<>'consignment' or v_order.status<>'received'
      or v_order.agent_id is distinct from (p_data->>'agent_id')::uuid then
      raise exception using errcode='PT409',message='Select a received consignment for this Agent.';
    end if;
    v_event:=factory_agent_programme.trade_declare(v_order,'sale',p_data);
    declare blocker text:=factory_agent_programme.consignment_sale_blocker(p_programme,v_event,true);
    begin
      if blocker is not null then raise exception using errcode='PT409',message=blocker; end if;
    end;
    if p_data->'confirm'='true'::jsonb then
      perform factory_agent_programme.trade_review_event(v_order,'consignment_sale_review',v_event,
        '{"approve":true}'::jsonb,p_actor,p_at);
    end if;$old$,
$new$  elsif (p_action='consignment_sale_declare' and not v_admin) or (p_action='consignment_sale_record' and v_admin) then
    if v_order.mode<>'consignment' or v_order.status<>'received'
      or (v_admin and v_order.agent_id is distinct from (p_data->>'agent_id')::uuid) then
      raise exception using errcode='PT409',message='Select a received consignment for this Agent.';
    end if;
    v_event:=factory_agent_programme.record_consignment_sale(v_order,p_data,p_actor,p_at);$new$);

select pg_temp.daily_ops_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$      or jsonb_typeof(p_data->'confirm') is distinct from 'boolean'
      or nullif(p_data->>'agent_id','') is null
      or p_data-array['id','agent_id','items','sold_on','sale_reference','request_id','confirm']<>'{}'::jsonb then
      raise exception using errcode='22023',message='Choose an Agent, consignment, batch quantities, sale date and receipt reference.';
    end if;
    if p_data->'confirm'='true'::jsonb then
      perform factory_agent_programme.require_agent_admin(true);
    end if;$old$,
$new$      or nullif(p_data->>'agent_id','') is null
      or p_data-array['id','agent_id','items','products','sold_on','sale_reference','external_reference','expected_items','request_id','confirm']<>'{}'::jsonb then
      raise exception using errcode='22023',message='Choose an Agent, received consignment, products and a sale date.';
    end if;$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
$old$'sale_reference',p_data->>'sale_reference','sold_on',p_data->>'sold_on','confirmed',p_data->'confirm'$old$,
$new$'sale_reference',(select e.sale_reference from factory_agent_programme.trade_events e where e.id=(v_result->>'event_id')::uuid),
      'sold_on',p_data->>'sold_on','confirmed',true$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$'sold_on',e.sold_on,'sale_reference',e.sale_reference,$old$,
$new$'sold_on',e.sold_on,'sale_reference',e.sale_reference,'report_reference',e.operation_reference,
    'external_reference',e.external_sale_reference,$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.consignment_return_transition(factory_agent_programme.trade_orders,uuid,text,jsonb,timestamptz)',
$old$    if coalesce(length(evidence),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Enter a supporting reference of 3 to 500 characters.';
    end if;
    if method='collection' and coalesce(length(nullif(btrim(p_data->>'instructions'),'')),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Record the agreed company collection instructions.';
    end if;
    if source_sale is null then
      request.id:=factory_agent_programme.trade_declare(p_order,'return',p_data);$old$,
$new$    declare
      reason_code text:=p_data->>'reason_code';
      return_reason text:=case reason_code when 'unsold' then 'Unsold Stock' when 'near_expiry' then 'Near Expiry'
        when 'damaged_packaging' then 'Damaged Packaging' when 'other' then 'Other' end;
      return_notes text:=nullif(btrim(p_data->>'notes'),'');
    begin
      if reason_code is not null and return_reason is null then
        raise exception using errcode='22023',message='Choose a return reason.';
      end if;
      if reason_code='other' and coalesce(length(return_notes),0)<3 then
        raise exception using errcode='22023',message='Explain why the stock is being returned.';
      end if;
      if (evidence is not null and length(evidence) not between 3 and 500)
        or ((source_sale is not null or reason_code in ('damaged_packaging','other') or reason_code is null) and evidence is null)
        or coalesce(length(return_notes),0)>500 then
        raise exception using errcode='22023',message='Enter an inspection or supporting reference for this return exception.';
      end if;
      notes:=coalesce(return_reason,notes);
      p_data:=p_data||jsonb_build_object('reason',notes);
    end;
    if source_sale is null then
      if p_data ? 'products' then
        p_data:=jsonb_set(p_data,'{items}',factory_agent_programme.consignment_allocate(p_order.id,'return',p_data->'products',p_data->'items',null,p_data->'expected_items'));
      end if;
      request.id:=factory_agent_programme.trade_declare(p_order,'return',p_data);$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.consignment_return_transition(factory_agent_programme.trade_orders,uuid,text,jsonb,timestamptz)',
$old$return_actor=p_actor,amount=0 where id=request.id;$old$,
$new$return_actor=p_actor,amount=0,operation_reference='CR-'||nextval('factory_agent_programme.consignment_operation_number'),
      return_notes=nullif(btrim(p_data->>'notes'),'') where id=request.id;$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.consignment_return_transition(factory_agent_programme.trade_orders,uuid,text,jsonb,timestamptz)',
$old$  if p_actor is null then raise exception using errcode='42501',message='Staff access is required.'; end if;

  if p_action='consignment_return_approve' then$old$,
$new$  if p_action='consignment_return_tracking' then
    if request.return_method is distinct from 'courier' or request.return_state not in ('awaiting_return','partial')
      or coalesce(length(nullif(btrim(p_data->>'tracking_reference'),'')),0) not between 3 and 160 then
      raise exception using errcode='22023',message='Enter the tracking reference for an approved courier return.';
    end if;
    update factory_agent_programme.trade_events set return_tracking_reference=btrim(p_data->>'tracking_reference') where id=request.id;
    return request.id;
  end if;
  if p_actor is null then raise exception using errcode='42501',message='Staff access is required.'; end if;

  if p_action='consignment_return_approve' then$new$);

select pg_temp.daily_ops_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$'consignment_return_cancel','consignment_return_approve'$old$,
$new$'consignment_return_cancel','consignment_return_tracking','consignment_return_approve'$new$);
select pg_temp.daily_ops_patch('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
$old$'consignment_return_cancel','consignment_settlement_list'$old$,
$new$'consignment_return_cancel','consignment_return_tracking','consignment_settlement_list'$new$);
select pg_temp.daily_ops_patch('public.factory_agentship_portal(text,text,text,text,text,text,jsonb)',
$old$'consignment_return_cancel','consignment_settlement_list'$old$,
$new$'consignment_return_cancel','consignment_return_tracking','consignment_settlement_list'$new$);
select pg_temp.daily_ops_patch('factory_agent_programme.consignment_return_json(uuid,boolean)',
$old$'instructions',e.return_instructions,'created_at'$old$,
$new$'instructions',e.return_instructions,'reference',e.operation_reference,'notes',e.return_notes,
    'tracking_reference',e.return_tracking_reference,'created_at'$new$);

create function factory_agent_programme.consignment_sales_progress(p_programme uuid,p_agent uuid,p_order uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with orders as materialized (
    select id from factory_agent_programme.trade_orders
    where programme_id=p_programme and mode='consignment' and received_at is not null
      and (p_agent is null or agent_id=p_agent) and (p_order is null or id=p_order)
  ), stock as (
    select coalesce(sum(l.quantity),0) received,coalesce(sum(l.sold_quantity),0) sold,
      coalesce(sum(l.custody_quantity),0) remaining
    from orders o join factory_agent_programme.trade_lots l on l.order_id=o.id
  ), returns as (
    select coalesce(sum(i.quantity),0) returned
    from orders o join factory_agent_programme.trade_events e on e.order_id=o.id
    join factory_agent_programme.trade_event_items i on i.event_id=e.id
    where e.status='approved' and (e.return_request_id is not null or (e.kind='return' and e.return_state is null))
  )
  select jsonb_build_object('received',received,'sold',sold,'remaining',remaining,'returned',returned,
    'other',greatest(0,received-sold-remaining-returned),
    'sell_through_percent',case when received>0 then round(sold*100.0/received,1) else 0 end)
  from stock cross join returns;
$$;

create function factory_agent_programme.consignment_capacity_display(p_programme uuid,p_agent uuid,p_limit integer,p_used numeric)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with custody as (
    select coalesce(sum(l.pending_return_quantity),0) pending,
      coalesce(sum(l.available_quantity) filter(where l.expiry_date>=factory_agent_programme.business_day(statement_timestamp())),0) sellable,
      coalesce(sum(l.custody_quantity),0) held
    from factory_agent_programme.trade_orders o join factory_agent_programme.trade_lots l on l.order_id=o.id
    where o.programme_id=p_programme and o.agent_id=p_agent and o.mode='consignment' and o.status='received'
  ), exposure as (
    select coalesce(sum(quantity) filter(where component='committed'),0) committed,
      coalesce(sum(quantity) filter(where component='sold_unpaid'),0) unpaid
    from factory_agent_programme.exposure_components where programme_id=p_programme and agent_id=p_agent
  )
  select jsonb_build_object('limit',p_limit,'used',p_used,'available',greatest(0,p_limit-p_used),
    'utilization_percent',case when p_limit>0 then round(p_used*100/p_limit,1) else null end,
    'committed',committed,'sellable',sellable,'pending_return',pending,'sold_unsettled',unpaid,
    'other_held',greatest(0,held-pending-sellable))
  from custody cross join exposure;
$$;

select pg_temp.daily_ops_patch('factory_agent_programme.consignment_stock_activity(uuid,boolean,boolean)',
$old$'return_methods',factory_agent_programme.consignment_return_methods(o.programme_id,p_staff),$old$,
$new$'return_methods',factory_agent_programme.consignment_return_methods(o.programme_id,p_staff),
    'sales_progress',factory_agent_programme.consignment_sales_progress(o.programme_id,o.agent_id,o.id),$new$);
select pg_temp.daily_ops_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$'exposure_packs',v_exposure,$old$,
$new$'exposure_packs',v_exposure,
        'capacity',case when v_scope is not null then factory_agent_programme.consignment_capacity_display(p_programme,v_scope,coalesce(v_cap,0),v_exposure) end,
        'sales_progress',case when v_scope is not null then factory_agent_programme.consignment_sales_progress(p_programme,v_scope,null) end,$new$);
select pg_temp.daily_ops_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$and l.available_quantity>0)
            when 'sales'$old$,
$new$and l.available_quantity>0 and l.expiry_date>=v_today)
            when 'sales'$new$);

revoke all on function factory_agent_programme.consignment_allocate(uuid,text,jsonb,jsonb,date,jsonb),
  factory_agent_programme.record_consignment_sale(factory_agent_programme.trade_orders,jsonb,uuid,timestamptz),
  factory_agent_programme.consignment_sales_progress(uuid,uuid,uuid),
  factory_agent_programme.consignment_capacity_display(uuid,uuid,integer,numeric)
from public,anon,authenticated,service_role;
