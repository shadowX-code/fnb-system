alter table factory_agent_programme.trade_events
  add column return_state text check (return_state in ('requested','awaiting_return','partial','completed','rejected','cancelled')),
  add column return_method text check (return_method in ('drop_off','courier','collection')),
  add column return_evidence text,
  add column return_instructions text,
  add column return_approved_at timestamptz,
  add column return_approved_by uuid references public.employees(id),
  add column return_actor uuid references public.employees(id),
  add column return_request_id uuid references factory_agent_programme.trade_events(id),
  add column return_sale_id uuid references factory_agent_programme.trade_events(id),
  add column return_credit_reference text,
  add column return_credit_recorded_at timestamptz,
  add column return_credit_recorded_by uuid references public.employees(id),
  add column return_condition text check (return_condition in ('sellable','damaged','expired','unsafe')),
  add column return_storage_id uuid references public.factory_storage_locations(id);
create index trade_event_return_receipts on factory_agent_programme.trade_events(return_request_id)
  where return_request_id is not null;
create index trade_event_return_sales on factory_agent_programme.trade_events(return_sale_id) where return_sale_id is not null;

create function factory_agent_programme.consignment_sale_returned_by_request(p_request uuid,p_lot uuid)
returns bigint language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(sum(i.quantity),0)
  from factory_agent_programme.trade_events e join factory_agent_programme.trade_event_items i on i.event_id=e.id
  where e.return_request_id=p_request and e.status='approved' and i.lot_id=p_lot;
$$;

create function factory_agent_programme.consignment_sale_returned(p_sale uuid,p_lot uuid,p_at timestamptz default null)
returns bigint language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(sum(i.quantity),0)
  from factory_agent_programme.trade_events e join factory_agent_programme.trade_event_items i on i.event_id=e.id
  where e.return_sale_id=p_sale and e.return_request_id is not null and e.status='approved'
    and (p_lot is null or i.lot_id=p_lot) and (p_at is null or e.reviewed_at<=p_at);
$$;

-- Historical approved dispositions retain their original posting. Receipts
-- are approved child events in the existing disposition ledger.
create or replace view factory_agent_programme.trade_lots as
select o.id order_id,i.id order_item_id,i.sku_id,a.id id,a.batch_no,a.expiry_date,
  a.quantity::integer quantity,
  (a.quantity-coalesce(u.approved,0))::integer custody_quantity,
  (a.quantity-coalesce(u.reserved,0))::integer available_quantity,
  coalesce(u.pending_return,0)::integer pending_return_quantity,
  coalesce(u.sold,0)::integer sold_quantity
from factory_agent_programme.trade_orders o
join public.factory_finished_good_dispatch_items d on d.dispatch_id=o.dispatch_id
join public.factory_finished_good_dispatch_batch_allocations a on a.dispatch_item_id=d.id
join factory_agent_programme.trade_order_items i on i.order_id=o.id and i.sku_id=d.finished_good_id
left join lateral (
  select sum(ei.quantity) filter (where e.status='approved' and e.return_state is null and e.return_sale_id is null) approved,
    sum(case when e.return_sale_id is not null then 0
      when e.return_state in ('requested','awaiting_return','partial') then ei.quantity-coalesce(receipt.qty,0)
      when e.return_state is null and e.status<>'rejected' then ei.quantity else 0 end) reserved,
    sum(ei.quantity-coalesce(receipt.qty,0)) filter(where e.return_state in ('requested','awaiting_return','partial')
      or (e.return_state is null and e.status='submitted' and e.kind='return')) pending_return,
    sum(ei.quantity-factory_agent_programme.consignment_sale_returned(e.id,ei.lot_id)) filter(where e.kind='sale' and e.status='approved') sold
  from factory_agent_programme.trade_event_items ei join factory_agent_programme.trade_events e on e.id=ei.event_id
  left join lateral (select sum(ci.quantity) as qty from factory_agent_programme.trade_events child
    join factory_agent_programme.trade_event_items ci on ci.event_id=child.id and ci.lot_id=ei.lot_id
    where child.return_request_id=e.id) receipt on e.return_state is not null
  where ei.lot_id=a.id
) u on true;

create function factory_agent_programme.consignment_return_methods(p_programme uuid,p_staff boolean)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select (case when opt->'pickup'->>'address' is not null then
    '["drop_off","courier"]'::jsonb else '[]'::jsonb end)
    || (case when p_staff and opt->>'delivery' is not null then '["collection"]'::jsonb else '[]'::jsonb end)
  from (select factory_agent_programme.fulfilment_options(p_programme,null) opt) settings;
$$;

create function factory_agent_programme.consignment_return_json(p_event uuid,p_staff boolean)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('id',e.id,'order_id',o.id,'number',o.number,'agent_id',o.agent_id,
    'agent_name',case when p_staff then factory_agent_programme.agent_statement_name(o.programme_id,o.agent_id) end,
    'status',coalesce(e.return_state,e.status),'method',e.return_method,'reason',e.reason,'evidence',e.return_evidence,
    'instructions',e.return_instructions,'created_at',e.created_at,'approved_at',e.return_approved_at,
    'sale_id',e.return_sale_id,'sale_reference',(select sale_reference from factory_agent_programme.trade_events where id=e.return_sale_id),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'lot_id',i.lot_id,'batch_no',a.batch_no,'label',sku.price_snapshot#>>'{product,name}',
      'quantity',i.quantity,'received',coalesce(receipt.qty,0),'remaining',i.quantity-coalesce(receipt.qty,0),
      'original_storage_id',case when p_staff then a.storage_location_id end,'original_storage',case when p_staff then location.location_name end,'expiry_date',a.expiry_date
    ) order by a.batch_no,i.id) from factory_agent_programme.trade_event_items i
      join factory_agent_programme.trade_order_items sku on sku.id=i.order_item_id
      join public.factory_finished_good_dispatch_batch_allocations a on a.id=i.lot_id
      left join public.factory_storage_locations location on location.id=a.storage_location_id
      left join lateral (select sum(ci.quantity) qty from factory_agent_programme.trade_events c
        join factory_agent_programme.trade_event_items ci on ci.event_id=c.id and ci.lot_id=i.lot_id
        where c.return_request_id=e.id) receipt on true
      where i.event_id=e.id),'[]'),
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'at',c.reviewed_at,'evidence',c.return_evidence,
      'condition',c.return_condition,'storage',case when p_staff then l.location_name end,'credit_amount',case when c.return_sale_id is not null then c.amount end,
      'credit_reference',c.return_credit_reference,'issued_statement',s.number,
      'quantity',(select sum(ci.quantity) from factory_agent_programme.trade_event_items ci where ci.event_id=c.id))
      order by c.reviewed_at,c.id) from factory_agent_programme.trade_events c
      left join factory_agent_programme.trade_events sale on sale.id=c.return_sale_id
      left join factory_agent_programme.trade_settlements s on s.id=sale.settlement_id and c.reviewed_at>s.created_at
      left join public.factory_storage_locations l on l.id=c.return_storage_id where c.return_request_id=e.id),'[]'))
  from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
  where e.id=p_event and e.return_state is not null and e.return_request_id is null;
$$;

create function factory_agent_programme.consignment_returns_queue(p_programme uuid,p_status text,p_after uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with page as (
    select e.id,e.created_at from factory_agent_programme.trade_events e
    join factory_agent_programme.trade_orders o on o.id=e.order_id
    where o.programme_id=p_programme and e.return_request_id is null and e.return_state is not null
      and (nullif(p_status,'') is null or e.return_state=p_status)
      and (p_after is null or (e.created_at,e.id)<(select seen.created_at,seen.id
        from factory_agent_programme.trade_events seen join factory_agent_programme.trade_orders scoped on scoped.id=seen.order_id
        where seen.id=p_after and scoped.programme_id=p_programme))
    order by e.created_at desc,e.id desc limit 51
  ), numbered as (
    select page.*,row_number() over(order by created_at desc,id desc) as ordinal,count(*) over() as count from page
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(factory_agent_programme.consignment_return_json(id,true)
      order by ordinal) filter(where ordinal<=50),'[]'),
    'next_cursor',(array_agg(id) filter(where ordinal=50 and count>50))[1])
  from numbered;
$$;

create function factory_agent_programme.consignment_return_transition(
  p_order factory_agent_programme.trade_orders,p_actor uuid,p_action text,p_data jsonb,p_at timestamptz
) returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  request factory_agent_programme.trade_events;
  receipt uuid;
  requested record;
  entry jsonb;
  amount integer;
  evidence text:=nullif(btrim(p_data->>'evidence'),'');
  notes text:=nullif(btrim(p_data->>'reason'),'');
  method text:=p_data->>'method';
  condition text:=p_data->>'condition';
  destination uuid:=nullif(p_data->>'storage_id','')::uuid;
  received_total integer;
  request_total integer;
  receipt_items jsonb:=p_data->'received_items';
  source_sale uuid:=nullif(p_data->>'sale_id','')::uuid;
  source_batch record;
  prior_reserved bigint;
  credit_ref text:=nullif(btrim(p_data->>'credit_reference'),'');
begin
  if p_order.mode<>'consignment' or (p_order.status<>'received' and
    (p_order.status<>'closed' or (source_sale is null and p_action='consignment_disposition_request'))) then
    raise exception using errcode='55000',message='Only a received consignment can be returned.';
  end if;
  if p_action='consignment_return_record_credit' then
    if p_actor is null or coalesce(length(credit_ref),0) not between 3 and 160 then
      raise exception using errcode='22023',message='Enter the applied accounting credit reference.';
    end if;
    update factory_agent_programme.trade_events c set return_credit_reference=credit_ref,
      return_credit_recorded_at=p_at,return_credit_recorded_by=p_actor
    from factory_agent_programme.trade_events sale join factory_agent_programme.trade_settlements s on s.id=sale.settlement_id
    where c.id=(p_data->>'receipt_id')::uuid and c.order_id=p_order.id and c.return_sale_id=sale.id
      and c.return_request_id is not null and c.reviewed_at>s.created_at and c.return_credit_reference is null;
    if not found then raise exception using errcode='55000',message='This receipt has no outstanding accounting credit.'; end if;
    return (select return_request_id from factory_agent_programme.trade_events where id=(p_data->>'receipt_id')::uuid);
  end if;
  if p_action='consignment_disposition_request' then
    if not (factory_agent_programme.consignment_return_methods(p_order.programme_id,p_actor is not null) ? coalesce(method,'')) then
      raise exception using errcode='22023',message='Choose a return method currently available for this programme.';
    end if;
    if coalesce(length(evidence),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Enter a supporting reference of 3 to 500 characters.';
    end if;
    if method='collection' and coalesce(length(nullif(btrim(p_data->>'instructions'),'')),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Record the agreed company collection instructions.';
    end if;
    if source_sale is null then
      request.id:=factory_agent_programme.trade_declare(p_order,'return',p_data);
    else
      if p_actor is null or coalesce(length(notes),0)<3 or not exists(
        select from factory_agent_programme.trade_events e where e.id=source_sale and e.order_id=p_order.id
        and e.kind='sale' and e.status='approved')
        or jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_array_length(p_data->'items') not between 1 and 50 then
        raise exception using errcode='22023',message='Staff must select the original confirmed sale and its return batches.';
      end if;
      insert into factory_agent_programme.trade_events(order_id,kind,reason,return_sale_id)
      values(p_order.id,'return',notes,source_sale) returning id into request.id;
      for entry in select value from jsonb_array_elements(p_data->'items') loop
        if not factory_agent_programme.valid_number(entry->'quantity',1,100000,0) then
          raise exception using errcode='22023',message='Enter a positive whole-pack quantity.';
        end if;
        amount:=(entry->>'quantity')::integer;
        select i.order_item_id,i.lot_id,i.quantity into source_batch from factory_agent_programme.trade_event_items i
          where i.event_id=source_sale and i.lot_id=(entry->>'lot_id')::uuid;
        if not found then raise exception using errcode='22023',message='Choose a batch from the original confirmed sale.'; end if;
        select coalesce(sum(j.quantity-factory_agent_programme.consignment_sale_returned_by_request(r.id,j.lot_id)),0)
        into prior_reserved from factory_agent_programme.trade_event_items j
        join factory_agent_programme.trade_events r on r.id=j.event_id
        where r.id<>request.id and r.return_sale_id=source_sale and r.return_request_id is null
          and r.return_state in ('requested','awaiting_return','partial') and j.lot_id=source_batch.lot_id;
        if amount+prior_reserved+factory_agent_programme.consignment_sale_returned(source_sale,source_batch.lot_id)>source_batch.quantity then
          raise exception using errcode='55000',message='This quantity exceeds the confirmed sale balance after earlier returns.';
        end if;
        insert into factory_agent_programme.trade_event_items(event_id,order_item_id,lot_id,quantity)
          values(request.id,source_batch.order_item_id,source_batch.lot_id,amount);
      end loop;
    end if;
    update factory_agent_programme.trade_events set return_state='requested',return_method=method,
      return_evidence=evidence,return_instructions=nullif(btrim(p_data->>'instructions'),''),
      return_actor=p_actor,amount=0 where id=request.id;
    return request.id;
  end if;

  select * into request from factory_agent_programme.trade_events
  where id=(p_data->>'event_id')::uuid and order_id=p_order.id and return_request_id is null
    and kind='return' and status='submitted' for update;
  if not found then raise exception using errcode='55000',message='This return is no longer open. Refresh before acting.'; end if;
  if p_action='consignment_return_cancel' or p_action='consignment_return_reject' then
    if p_actor is null and request.return_sale_id is not null then
      raise exception using errcode='42501',message='Staff access is required to close a sold-item return.';
    end if;
    if p_action='consignment_return_reject' and (p_actor is null or coalesce(request.return_state,'requested')<>'requested') then
      raise exception using errcode='55000',message='Only a requested return can be rejected.';
    end if;
    if coalesce(length(notes),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Enter a reason for closing this return request.';
    end if;
    update factory_agent_programme.trade_events set return_state=case when p_action='consignment_return_reject' then 'rejected' else 'cancelled' end,
      status='rejected',reviewed_at=p_at,reviewed_by=p_actor,
      return_instructions=concat_ws(E'\n',return_instructions,notes) where id=request.id;
    return request.id;
  end if;
  if p_actor is null then raise exception using errcode='42501',message='Staff access is required.'; end if;

  if p_action='consignment_return_approve' then
    if coalesce(request.return_state,'requested')<>'requested' or coalesce(length(notes),0) not between 3 and 500 then
      raise exception using errcode='22023',message='Choose a requested return and include handover instructions.';
    end if;
    if request.return_method is null and not (factory_agent_programme.consignment_return_methods(p_order.programme_id,true) ? coalesce(method,'')) then
      raise exception using errcode='22023',message='Choose an available handover method for the historical request.';
    end if;
    update factory_agent_programme.trade_events set return_state='awaiting_return',return_method=coalesce(return_method,method),
      return_instructions=notes,return_approved_at=p_at,return_approved_by=p_actor where id=request.id;
    return request.id;
  end if;

  if p_action<>'consignment_return_receive' or not public.current_user_has_permission('factory_finished_goods_dispatch.complete') then
    raise exception using errcode='42501',message='Warehouse Dispatch completion access is required to receive and inspect stock.';
  end if;
  if coalesce(request.return_state,'requested')='requested' and
    (coalesce(request.return_method,method) is distinct from 'drop_off'
      or (request.return_method is null and not (factory_agent_programme.consignment_return_methods(p_order.programme_id,true) ? 'drop_off'))
      or p_data->'receive_and_complete' is distinct from 'true'::jsonb) then
    raise exception using errcode='55000',message='Approve the return before receiving it, or use Receive & Complete for an in-person drop-off.';
  end if;
  if condition is null or condition not in ('sellable','damaged','expired','unsafe')
    or coalesce(length(evidence),0) not between 3 and 500
    or not exists(select from public.factory_storage_locations where id=destination and status='active' and is_storage_location)
    or jsonb_typeof(receipt_items) is distinct from 'array' then
    raise exception using errcode='22023',message='Enter received batches, condition, active destination storage and a physical receipt reference.';
  end if;
  if jsonb_array_length(receipt_items) not between 1 and 50
    or (select count(distinct x->>'lot_id') from jsonb_array_elements(receipt_items) x)<>jsonb_array_length(receipt_items) then
    raise exception using errcode='22023',message='Choose distinct batches with quantities received.';
  end if;
  if exists(select from factory_agent_programme.trade_events
    where return_request_id=request.id and lower(return_evidence)=lower(evidence)) then
    raise exception using errcode='23505',message='This physical receipt reference is already recorded for the return.';
  end if;
  insert into factory_agent_programme.trade_events(order_id,kind,status,reason,reviewed_at,reviewed_by,
    return_request_id,return_condition,return_storage_id,return_evidence,return_sale_id)
  values(p_order.id,case when request.return_sale_id is not null then 'refund' when condition='sellable' then 'return' else 'damage' end,
    'approved',coalesce(notes,condition),p_at,p_actor,request.id,condition,destination,evidence,request.return_sale_id) returning id into receipt;
  for entry in select value from jsonb_array_elements(receipt_items) loop
    if not factory_agent_programme.valid_number(entry->'quantity',1,100000,0) then
      raise exception using errcode='22023',message='Enter a positive whole-pack quantity received.';
    end if;
    amount:=(entry->>'quantity')::integer;
    select i.order_item_id,i.lot_id,i.quantity,a.batch_balance_id,a.storage_location_id,b.expiry_date,
      coalesce((select sum(ci.quantity) from factory_agent_programme.trade_events c
        join factory_agent_programme.trade_event_items ci on ci.event_id=c.id and ci.lot_id=i.lot_id
        where c.return_request_id=request.id and c.id<>receipt),0) previous_qty
    into requested from factory_agent_programme.trade_event_items i
    join public.factory_finished_good_dispatch_batch_allocations a on a.id=i.lot_id
    join public.factory_finished_good_batch_balances b on b.id=a.batch_balance_id
    where i.event_id=request.id and i.lot_id=(entry->>'lot_id')::uuid;
    if not found or amount>requested.quantity-requested.previous_qty then
      raise exception using errcode='55000',message='The received quantity exceeds the outstanding return batch quantity.';
    end if;
    if condition='sellable' and (requested.expiry_date is null or requested.expiry_date<factory_agent_programme.business_day(p_at)) then
      raise exception using errcode='55000',message='Undated or expired goods cannot be restocked as sellable.';
    end if;
    insert into factory_agent_programme.trade_event_items(event_id,order_item_id,lot_id,quantity)
    values(receipt,requested.order_item_id,requested.lot_id,amount);
  end loop;
  if request.return_sale_id is not null then
    update factory_agent_programme.trade_events set amount=(select sum(i.quantity*line.unit_price)
      from factory_agent_programme.trade_event_items i join factory_agent_programme.trade_order_items line on line.id=i.order_item_id
      where i.event_id=receipt) where id=receipt;
  end if;
  if condition='sellable' then
    perform factory_agent_programme.trade_restock(p_order,receipt,p_actor,p_at);
    for requested in
      select a.storage_location_id as source, jsonb_agg(jsonb_build_object('batch_balance_id',a.batch_balance_id,'quantity',i.quantity)) items
      from factory_agent_programme.trade_event_items i
      join public.factory_finished_good_dispatch_batch_allocations a on a.id=i.lot_id
      where i.event_id=receipt and a.storage_location_id<>destination group by a.storage_location_id
    loop
      perform public.factory_complete_internal_transfer(gen_random_uuid(),jsonb_build_object(
        'inventory_type','finished_good','from_location_id',requested.source,'to_location_id',destination,
        'reason','Inspected consignment return '||p_order.number,'items',requested.items));
    end loop;
  end if;
  select sum(i.quantity) into request_total from factory_agent_programme.trade_event_items i where i.event_id=request.id;
  select sum(i.quantity) into received_total from factory_agent_programme.trade_event_items i
    join factory_agent_programme.trade_events e on e.id=i.event_id where e.return_request_id=request.id;
  if p_data->'receive_and_complete'='true'::jsonb and received_total<>request_total then
    raise exception using errcode='22023',message='Receive & Complete requires all requested packs. Approve first to record a partial receipt.';
  end if;
  update factory_agent_programme.trade_events set
    return_state=case when received_total=request_total then 'completed' else 'partial' end,
    status=case when received_total=request_total then 'approved' else 'submitted' end,
    reviewed_at=case when received_total=request_total then p_at end,
    reviewed_by=case when received_total=request_total then p_actor end,
    return_method=coalesce(return_method,method),
    return_approved_at=coalesce(return_approved_at,p_at),return_approved_by=coalesce(return_approved_by,p_actor),amount=0
    where id=request.id;
  return request.id;
end;
$$;

revoke all on function factory_agent_programme.consignment_return_methods(uuid,boolean),
  factory_agent_programme.consignment_return_json(uuid,boolean),factory_agent_programme.consignment_returns_queue(uuid,text,uuid),
  factory_agent_programme.consignment_return_transition(factory_agent_programme.trade_orders,uuid,text,jsonb,timestamptz)
  from public,anon,authenticated,service_role;

create function pg_temp.consignment_return_patch(p_function regprocedure,p_old text,p_new text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(p_function);
begin
  if strpos(definition,p_old)=0 then raise exception 'Return integration anchor missing in %',p_function; end if;
  execute replace(definition,p_old,p_new);
end;
$$;

select pg_temp.consignment_return_patch('factory_agent_programme.trade_declare(factory_agent_programme.trade_orders,text,jsonb)',
$old$where i.order_item_id=v_item.id and e.status<>'rejected';$old$,
$new$where i.order_item_id=v_item.id and e.status<>'rejected' and e.return_state is null and e.return_sale_id is null;$new$);

select pg_temp.consignment_return_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$  elsif p_action='consignment_disposition_request' and v_order.status='received'
    and p_data->>'kind' in ('return','damage','loss') then
    v_event := factory_agent_programme.trade_declare(v_order,p_data->>'kind',p_data);$old$,
$new$  elsif (p_action='consignment_disposition_request' and p_data->>'kind'='return')
      or p_action in ('consignment_return_cancel','consignment_return_approve','consignment_return_reject','consignment_return_receive','consignment_return_record_credit') then
    v_event:=factory_agent_programme.consignment_return_transition(v_order,p_actor,p_action,p_data,p_at);
  elsif p_action='consignment_disposition_request' and v_order.mode='consignment' and v_order.status='received'
    and p_data->>'kind' in ('damage','loss') then
    v_event:=factory_agent_programme.trade_declare(v_order,p_data->>'kind',p_data);$new$);

select pg_temp.consignment_return_patch('factory_agent_programme.trade_review_event(factory_agent_programme.trade_orders,text,uuid,jsonb,uuid,timestamptz)',
$old$(p_action='consignment_disposition_review' and v_event.kind in ('return','damage','loss')$old$,
$new$(p_action='consignment_disposition_review' and v_event.kind in ('damage','loss')$new$);

select pg_temp.consignment_return_patch('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
$old$'consignment_disposition_request','consignment_settlement_list'$old$,
$new$'consignment_disposition_request','consignment_return_cancel','consignment_settlement_list'$new$);
select pg_temp.consignment_return_patch('public.factory_agentship_portal(text,text,text,text,text,text,jsonb)',
$old$'consignment_disposition_request','consignment_settlement_list'$old$,
$new$'consignment_disposition_request','consignment_return_cancel','consignment_settlement_list'$new$);
select pg_temp.consignment_return_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$  if p_action='staff_options' then$old$,
$new$  if p_action='consignment_returns_queue' then
    return factory_agent_programme.consignment_returns_queue(p_programme,p_data->>'status',(p_data->>'after')::uuid)
      || jsonb_build_object('locations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',location_name) order by location_name)
        from public.factory_storage_locations where status='active' and is_storage_location),'[]'));
  end if;
  if p_action='staff_options' then$new$);
select pg_temp.consignment_return_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$'trade_payment_slip','consignment_sale_record'$old$,
$new$'trade_payment_slip','consignment_sale_record','consignment_returns_queue'$new$);

-- Pending historical custody returns enter the inspection workflow. Posted
-- historical events and movements retain their original evidence.
update factory_agent_programme.trade_events e set return_state='requested'
from factory_agent_programme.trade_orders o
where o.id=e.order_id and o.mode='consignment' and e.kind='return' and e.status='submitted'
  and e.return_state is null and e.return_request_id is null;

create function factory_agent_programme.consignment_stock_activity(p_order uuid,p_staff boolean,p_detail boolean)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object(
    'stock_activity',jsonb_build_object(
      'in_transit',case when o.status='dispatched' then o.quantity else 0 end,
      'in_hand',case when o.status='received' then s.custody else 0 end,
      'sellable',case when o.status='received' then s.sellable else 0 end,
      'pending_return',case when o.status='received' then s.pending else 0 end,
      'sold',s.sold),
    'return_methods',factory_agent_programme.consignment_return_methods(o.programme_id,p_staff),
    'returnable_packs',case when o.status='received' then s.available else 0 end,
    'carrier',f.carrier_name,'tracking_reference',f.tracking_reference)
    || case when p_detail then jsonb_build_object('consignment_returns',coalesce((
      select jsonb_agg(factory_agent_programme.consignment_return_json(e.id,p_staff) order by e.created_at desc,e.id)
      from factory_agent_programme.trade_events e where e.order_id=o.id and e.return_state is not null
        and e.return_request_id is null),'[]')) else jsonb_build_object('items',coalesce((
      select jsonb_agg(jsonb_build_object('id',i.id,'label',i.price_snapshot#>>'{product,name}','quantity',i.quantity)
        order by i.sku_id) from factory_agent_programme.trade_order_items i where i.order_id=o.id),'[]')) end
  from factory_agent_programme.trade_orders o
  left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
  cross join lateral (
    select coalesce(sum(l.custody_quantity),0) custody,coalesce(sum(l.available_quantity),0) available,
      coalesce(sum(l.available_quantity) filter(where l.expiry_date>=factory_agent_programme.business_day(statement_timestamp())),0) sellable,
      coalesce(sum(l.pending_return_quantity),0) pending,coalesce(sum(l.sold_quantity),0) sold
    from factory_agent_programme.trade_lots l where l.order_id=o.id
  ) s
  where o.id=p_order and o.mode='consignment';
$$;

revoke all on function factory_agent_programme.consignment_stock_activity(uuid,boolean,boolean) from public,anon,authenticated,service_role;
revoke all on function factory_agent_programme.consignment_sale_returned(uuid,uuid,timestamptz),
  factory_agent_programme.consignment_sale_returned_by_request(uuid,uuid) from public,anon,authenticated,service_role;

create function factory_agent_programme.consignment_sale_net_amount(p_sale uuid,p_amount numeric,p_at timestamptz default null)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
  select greatest(0,p_amount-coalesce(sum(c.amount),0))
  from factory_agent_programme.trade_events c
  where c.return_sale_id=p_sale and c.return_request_id is not null and c.status='approved'
    and (p_at is null or c.reviewed_at<=p_at);
$$;
revoke all on function factory_agent_programme.consignment_sale_net_amount(uuid,numeric,timestamptz)
  from public,anon,authenticated,service_role;

select pg_temp.consignment_return_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$    'quantity',l.quantity,'custody_quantity',l.custody_quantity,'available_quantity',l.available_quantity)$old$,
$new$    'quantity',l.quantity,'custody_quantity',l.custody_quantity,'available_quantity',l.available_quantity,
    'pending_return_quantity',l.pending_return_quantity,'sold_quantity',l.sold_quantity)$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$|| case when p_admin then jsonb_build_object('carrier_id',f.carrier_id) else '{}'::jsonb end$old$,
$new$|| case when p_admin then jsonb_build_object('carrier_id',f.carrier_id) else '{}'::jsonb end
|| case when o.mode='consignment' then factory_agent_programme.consignment_stock_activity(o.id,p_admin,true) else '{}'::jsonb end$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$from factory_agent_programme.trade_events e where e.order_id=o.id),$old$,
$new$from factory_agent_programme.trade_events e where e.order_id=o.id
      and e.return_state is null and e.return_request_id is null),$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$and e.kind in ('return','damage','loss'))$old$,
$new$and e.kind in ('return','damage','loss') and e.return_state is null and e.return_request_id is null)$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$and (p_action<>'order_list' or p_data->>'status' is null or status=p_data->>'status')$old$,
$new$and (nullif(p_data->>'status','') is null or status=p_data->>'status')$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$factory_agent_programme.consignment_balances(p_programme,v_scope,(r.value->>'id')::uuid)) order by r.ordinality)$old$,
$new$factory_agent_programme.consignment_balances(p_programme,v_scope,(r.value->>'id')::uuid))
        || factory_agent_programme.consignment_stock_activity((r.value->>'id')::uuid,v_admin,false) order by r.ordinality)$new$);

-- Issued amounts are snapshots. Returns after issuance become separate credit
-- evidence. Unissued balances and reward qualification use the confirmed net.
select pg_temp.consignment_return_patch('factory_agent_programme.trade_create_statement(uuid,jsonb,uuid)',
$old$select count(*),sum(e.amount),min(e.due_date)$old$,
$new$select count(*),sum(factory_agent_programme.consignment_sale_net_amount(e.id,e.amount)),min(e.due_date)$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_create_statement(uuid,jsonb,uuid)',
$old$insert into factory_agent_programme.trade_settlements(programme_id,agent_id,number,amount,due_date,payment_instructions,created_by)
  values(p_programme,v_agent,'ASS-' || nextval('factory_agent_programme.trade_settlement_number'),v_amount,v_due,v_instructions,p_actor)$old$,
$new$insert into factory_agent_programme.trade_settlements(programme_id,agent_id,number,amount,due_date,payment_instructions,created_by,status,settled_at)
  values(p_programme,v_agent,'ASS-' || nextval('factory_agent_programme.trade_settlement_number'),v_amount,v_due,v_instructions,p_actor,
    case when v_amount=0 then 'settled' else 'outstanding' end,case when v_amount=0 then clock_timestamp() end)$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_settlement_json(uuid,boolean)',
$old$'order_number',o.number,'confirmed_at',e.reviewed_at,'amount',e.amount,'due_date',e.due_date,
    'quantity',(select sum(i.quantity) from factory_agent_programme.trade_event_items i where i.event_id=e.id)$old$,
$new$'order_number',o.number,'confirmed_at',e.reviewed_at,
    'amount',factory_agent_programme.consignment_sale_net_amount(e.id,e.amount,s.created_at),'due_date',e.due_date,
    'quantity',(select sum(i.quantity-factory_agent_programme.consignment_sale_returned(e.id,i.lot_id,s.created_at))
      from factory_agent_programme.trade_event_items i where i.event_id=e.id)$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.trade_settlement_json(uuid,boolean)',
$old$  'allowed_actions',case when s.status='outstanding'$old$,
$new$  'return_credits',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'order_id',sale.order_id,'sale_reference',sale.sale_reference,
    'amount',c.amount,'reference',c.return_credit_reference,'received_at',c.reviewed_at,'recorded_at',c.return_credit_recorded_at)
    order by c.reviewed_at,c.id) from factory_agent_programme.trade_events sale
    join factory_agent_programme.trade_events c on c.return_sale_id=sale.id and c.return_request_id is not null
    where sale.settlement_id=s.id and c.reviewed_at>s.created_at),'[]'),
  'allowed_actions',case when s.status='outstanding'$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.unissued_consignment_balance(uuid,uuid)',
$old$sum(e.amount)$old$,$new$sum(factory_agent_programme.consignment_sale_net_amount(e.id,e.amount))$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.consignment_draft_sales(uuid,uuid,uuid[])',
$old$e.id,o.number,e.amount,e.due_date,e.reviewed_at,sum(i.quantity)$old$,
$new$e.id,o.number,factory_agent_programme.consignment_sale_net_amount(e.id,e.amount),e.due_date,e.reviewed_at,
    sum(i.quantity-factory_agent_programme.consignment_sale_returned(e.id,i.lot_id))$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.consignment_balances(uuid,uuid,uuid)',
$old$select e.status,e.settlement_id,e.amount,s.status statement_status,s.due_date$old$,
$new$select e.status,e.settlement_id,case when e.settlement_id is null
    then factory_agent_programme.consignment_sale_net_amount(e.id,e.amount)
    else factory_agent_programme.consignment_sale_net_amount(e.id,e.amount,s.created_at) end amount,
    s.status statement_status,s.due_date$new$);
select pg_temp.consignment_return_patch('factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz)',
$old$select coalesce(sum(e.amount),0) from factory_agent_programme.trade_events e$old$,
$new$select coalesce(sum(factory_agent_programme.consignment_sale_net_amount(e.id,e.amount)),0) from factory_agent_programme.trade_events e$new$);

create or replace view factory_agent_programme.exposure_components as
select o.programme_id,o.agent_id,'committed'::text component,o.quantity::numeric quantity
  from factory_agent_programme.trade_orders o where o.mode='consignment' and o.status in ('submitted','approved','dispatched')
union all
select o.programme_id,o.agent_id,'custody',l.custody_quantity
  from factory_agent_programme.trade_orders o join factory_agent_programme.trade_lots l on l.order_id=o.id
  where o.mode='consignment' and o.status='received'
union all
select o.programme_id,o.agent_id,'sold_unpaid',i.quantity-factory_agent_programme.consignment_sale_returned(e.id,i.lot_id)
  from factory_agent_programme.trade_orders o join factory_agent_programme.trade_events e on e.order_id=o.id
  join factory_agent_programme.trade_event_items i on i.event_id=e.id
  left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
  where o.mode='consignment' and e.kind='sale' and e.status='approved' and s.settled_at is null;

do $rewards$
declare
  definition text:=pg_get_viewdef('factory_agent_programme.trade_earnings'::regclass,true);
  old_packs text:='j.quantity::numeric AS quantity_packs';
  old_net text:='j.quantity::numeric * i.unit_price AS net_product_amount';
  net text:='(j.quantity-factory_agent_programme.consignment_sale_returned(e.id,j.lot_id))::numeric';
begin
  if strpos(definition,old_packs)=0 or strpos(definition,old_net)=0 then
    raise exception 'Consignment earnings baseline changed before return integration.';
  end if;
  definition:=replace(definition,old_packs,net||' AS quantity_packs');
  definition:=replace(definition,old_net,net||' * i.unit_price AS net_product_amount');
  execute 'create or replace view factory_agent_programme.trade_earnings as '||definition;
end;
$rewards$;
