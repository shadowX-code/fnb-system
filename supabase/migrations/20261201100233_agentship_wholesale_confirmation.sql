alter table factory_agent_programme.trade_orders
  add column confirmation_review_reason text check (confirmation_review_reason in (
    'shipping_quote_required','shipping_details_required','stock_review','payment_instructions_missing'
  ));

-- Keep the Warehouse RPC's authorization guard and share its actual availability calculation.
do $$
declare
  definition text := pg_get_functiondef('public.factory_get_finished_good_batch_availability(uuid,uuid,date)'::regprocedure);
  query_start integer := strpos(definition,'  with finished_good as (');
begin
  if query_start=0 then raise exception 'Unexpected Warehouse availability definition'; end if;
  execute $definition$
create function public.factory_finished_good_batch_availability_data(p_finished_good_id uuid,p_dispatch_id uuid,p_dispatch_date date)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $function$
declare v_result jsonb;
begin
$definition$ || substr(definition,query_start) || ';';
  execute substr(definition,1,query_start-1) || $definition$
  return public.factory_finished_good_batch_availability_data(p_finished_good_id,p_dispatch_id,p_dispatch_date);
end;
$function$;
$definition$;
end;
$$;

revoke all on function public.factory_finished_good_batch_availability_data(uuid,uuid,date) from public,anon,authenticated,service_role;

alter table factory_agent_programme.earnings_notices
  alter column statement_id drop not null,
  add column order_id uuid references factory_agent_programme.trade_orders(id),
  add constraint agentship_notice_subject check (num_nonnulls(statement_id,order_id)=1),
  add constraint agentship_order_notice_unique unique (order_id,title);

create function factory_agent_programme.wholesale_confirmation_blocker(
  p_order factory_agent_programme.trade_orders,p_at timestamptz,p_manual boolean
) returns text language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  line record;
  allocation jsonb;
  available numeric;
  committed numeric;
begin
  if factory_agent_programme.order_payable(p_order.id,p_order.amount) is null then
    return 'shipping_quote_required';
  end if;
  if not exists(select 1 from factory_agent_programme.trade_fulfilments f where f.order_id=p_order.id)
    and (not p_manual or exists(select 1 from factory_agent_programme.fulfilment_settings where programme_id=p_order.programme_id)) then
    return 'shipping_details_required';
  end if;
  if nullif(btrim(p_order.payment_instructions),'') is null then
    return 'payment_instructions_missing';
  end if;

  -- Serialize Wholesale confirmations across programmes in consistent SKU order.
  -- Warehouse still owns physical allocation, stock movements and dispatch revalidation.
  for line in select sku_id, quantity from factory_agent_programme.trade_order_items
    where order_id=p_order.id order by sku_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('agentship-wholesale-stock:'||line.sku_id::text,0));
  end loop;
  for line in select sku_id, quantity from factory_agent_programme.trade_order_items
    where order_id=p_order.id order by sku_id
  loop
    perform 1 from public.factory_finished_goods where id=line.sku_id for share;
    allocation:=public.factory_finished_good_batch_availability_data(line.sku_id,null,factory_agent_programme.business_day(p_at));
    select least((allocation->>'aggregate_balance')::numeric,coalesce(sum(floor((b->>'available_qty')::numeric)),0))
      into available from jsonb_array_elements(allocation->'batches') b;
    select coalesce(sum(i.quantity),0) into committed
      from factory_agent_programme.trade_order_items i
      join factory_agent_programme.trade_orders o on o.id=i.order_id
      where i.sku_id=line.sku_id and o.status='approved' and o.dispatch_id is null and o.id<>p_order.id;
    if available-committed<line.quantity then return 'stock_review'; end if;
  end loop;
  return null;
end;
$$;

create function factory_agent_programme.confirm_wholesale_order(
  p_order factory_agent_programme.trade_orders,p_at timestamptz,p_actor uuid,p_manual boolean
) returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  member factory_agent_programme.agents;
  blocker text;
begin
  member:=factory_agent_programme.trade_require_membership(p_order.programme_id,p_order.agent_id,p_at);
  if member.customer_id is distinct from p_order.customer_id then
    raise exception using errcode='55000',message='The linked customer differs from the order. Replace the order using the verified link.';
  end if;
  perform factory_agent_programme.checkout_customer(p_order.customer_id);
  blocker:=factory_agent_programme.wholesale_confirmation_blocker(p_order,p_at,p_manual);
  if blocker is not null then
    if p_manual then
      raise exception using errcode='55000',message=case blocker
        when 'shipping_quote_required' then 'Confirm the shipping fee before releasing this order for payment.'
        when 'shipping_details_required' then 'This order has no shipping or pickup snapshot. Cancel it and place a replacement with delivery details.'
        when 'payment_instructions_missing' then 'This order has no saved payment instructions. Configure payment and place a replacement order.'
        else 'Eligible Warehouse stock is currently insufficient. Confirm again once all products are available.' end;
    end if;
    update factory_agent_programme.trade_orders set confirmation_review_reason=blocker
      where id=p_order.id and status='submitted';
    return;
  end if;

  update factory_agent_programme.trade_orders
    set status='approved',confirmation_review_reason=null,updated_at=p_at where id=p_order.id and status='submitted';
  if not found then return; end if;
  insert into factory_agent_programme.earnings_notices(programme_id,agent_id,order_id,title,body,created_at)
  values(p_order.programme_id,p_order.agent_id,p_order.id,'Wholesale order awaiting payment',
    format('Order %s is confirmed. Open it to see the amount due and upload your payment slip.',p_order.number),p_at)
  on conflict(order_id,title) do nothing;
  insert into public.audit_logs(action,module,user_id,description,metadata)
  values('factory_agentship_wholesale_confirmed','factory_agentship',case when p_actor is not null then auth.uid() end,
    'Wholesale order released for payment',jsonb_build_object('record_id',p_order.id,'programme_id',p_order.programme_id,
    'agent_id',p_order.agent_id,'actor_employee_id',p_actor,'automatic',not p_manual));
end;
$$;

revoke all on function factory_agent_programme.wholesale_confirmation_blocker(factory_agent_programme.trade_orders,timestamptz,boolean),
  factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)
  from public,anon,authenticated,service_role;

create or replace function factory_agent_programme.wholesale_payment_readiness(
  p_mode text,p_status text,p_payment_status text,p_payable numeric,p_instructions text
) returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
select case
  when p_mode<>'wholesale' then null
  when p_payment_status='verified' then 'paid'
  when p_payment_status='submitted' then 'under_review'
  when p_status in ('submitted','approved') and p_payable is null then 'awaiting_shipping_quote'
  when p_status='submitted' then 'awaiting_approval'
  when p_status<>'approved' then 'unavailable'
  when nullif(btrim(p_instructions),'') is null then 'payment_instructions_missing'
  else 'ready_to_pay'
end;
$$;

create function pg_temp.wholesale_replace(definition text,old text,new text)
returns text language plpgsql as $$
begin
  if strpos(definition,old)=0 then raise exception 'Unexpected Wholesale function definition (%).',old; end if;
  return replace(definition,old,new);
end;
$$;

do $$
declare
  submission text:=pg_get_functiondef('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)'::regprocedure);
  commands text:=pg_get_functiondef('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)'::regprocedure);
  details text:=pg_get_functiondef('factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure);
  listing text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
  notices text:=pg_get_functiondef('factory_agent_programme.earnings_command_v1(uuid,uuid,text,jsonb)'::regprocedure);
begin
  execute pg_temp.wholesale_replace(submission,'  return v_order.id;',
    $new$  if p_mode='wholesale' then
    perform factory_agent_programme.confirm_wholesale_order(v_order,clock_timestamp(),null,false);
  end if;
  return v_order.id;$new$);

  commands:=pg_temp.wholesale_replace(commands,
    $old$    perform factory_agent_programme.confirm_delivery_fee(v_order.id,p_data->'delivery_fee',p_actor,p_at);$old$,
    $new$    perform factory_agent_programme.confirm_delivery_fee(v_order.id,p_data->'delivery_fee',p_actor,p_at);
    if v_order.mode='wholesale' and v_order.status='submitted' and v_order.confirmation_review_reason='shipping_quote_required' then
      perform factory_agent_programme.confirm_wholesale_order(v_order,p_at,p_actor,false);
    end if;$new$);
  commands:=pg_temp.wholesale_replace(commands,
    $old$    update factory_agent_programme.trade_orders set status='approved',updated_at=p_at where id=v_id;$old$,
    $new$    if v_order.mode='wholesale' then
      perform factory_agent_programme.confirm_wholesale_order(v_order,p_at,p_actor,true);
    else
      update factory_agent_programme.trade_orders set status='approved',updated_at=p_at where id=v_id;
    end if;$new$);
  commands:=pg_temp.wholesale_replace(commands,
    $old$  elsif p_action='order_payment' and not v_admin and v_order.mode='wholesale' then$old$,
    $new$  elsif p_action='order_payment' and not v_admin and v_order.mode='wholesale' then
    if v_order.status='submitted' and v_order.confirmation_review_reason='shipping_quote_required' then
      raise exception using errcode='PT409',message='Wait for delivery charges to be confirmed.',hint='delivery_fee_pending';
    end if;$new$);
  execute commands;
  execute pg_temp.wholesale_replace(details,$old$'payment_status',coalesce(p.status,'unsubmitted'),$old$,
    $new$'payment_status',coalesce(p.status,'unsubmitted'),'confirmation_review_reason',o.confirmation_review_reason,$new$);
  listing:=pg_temp.wholesale_replace(listing,$old$'payment_readiness',o.payment_readiness,$old$,
    $new$'payment_readiness',o.payment_readiness,'confirmation_review_reason',o.confirmation_review_reason,$new$);
  execute pg_temp.wholesale_replace(listing,$old$select o.id,o.number,o.status,o.mode,o.agent_id,o.quantity,o.amount,o.created_at,$old$,
    $new$select o.id,o.number,o.status,o.mode,o.agent_id,o.quantity,o.amount,o.created_at,o.confirmation_review_reason,$new$);
  execute pg_temp.wholesale_replace(notices,$old$'statement_id',statement_id,'title',title,'body',body$old$,
    $new$'statement_id',statement_id,'order_id',order_id,'title',title,'body',body$new$);
end;
$$;

notify pgrst, 'reload schema';
