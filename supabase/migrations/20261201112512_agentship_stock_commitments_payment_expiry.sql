alter table factory_agent_programme.trade_orders
  add column payment_window_hours integer check (payment_window_hours between 1 and 168),
  add column payment_due_at timestamptz,
  add column payment_expired_at timestamptz,
  drop constraint trade_orders_status_check,
  add constraint trade_orders_status_check check (status in
    ('submitted','approved','rejected','cancelled','dispatched','delivered','received','closed','expired'));

create index trade_orders_wholesale_due_idx on factory_agent_programme.trade_orders(payment_due_at,id)
  where mode='wholesale' and status='approved' and dispatch_id is null and payment_due_at is not null;
create index trade_order_items_stock_commitment_idx on factory_agent_programme.trade_order_items(sku_id,order_id);

-- Share the physical SKU lock across checkout and Warehouse writers. Lock before touching batches.
create function public.factory_lock_finished_good_stock(p_skus uuid[])
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  perform 1 from public.factory_finished_goods where id=any(p_skus) order by id for no key update;
end;
$$;

create function factory_agent_programme.dispatch_own_commitment(p_dispatch uuid)
returns uuid language sql stable set search_path=pg_catalog,pg_temp as $$
  select o.id from public.factory_finished_good_dispatches d
  join factory_agent_programme.trade_orders o on o.number=btrim(d.reference_no) and o.customer_id=d.customer_id
  where d.id=p_dispatch and d.status='draft' and o.status='approved' and o.dispatch_id is null
$$;

alter function public.factory_finished_good_batch_availability_data(uuid,uuid,date)
  rename to factory_finished_good_physical_batch_availability;

create function public.factory_finished_good_stock_capacity(p_sku uuid,p_dispatch uuid,p_date date,p_own_order uuid)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  physical jsonb:=public.factory_finished_good_physical_batch_availability(p_sku,p_dispatch,p_date);
  allocatable numeric;
  reserved numeric;
  own_quantity numeric;
begin
  select least((physical->>'aggregate_balance')::numeric,coalesce(sum(floor((b->>'available_qty')::numeric)),0))
    into allocatable from jsonb_array_elements(physical->'batches') b;
  select coalesce(sum(i.quantity),0),coalesce(sum(i.quantity) filter(where o.id=p_own_order),0)
    into reserved,own_quantity
    from factory_agent_programme.trade_order_items i
    join factory_agent_programme.trade_orders o on o.id=i.order_id
    where i.sku_id=p_sku and o.status='approved' and o.dispatch_id is null;
  return physical || jsonb_build_object('agentship_reserved_quantity',reserved,
    'own_reserved_quantity',own_quantity,'available_to_commit',greatest(allocatable-reserved+own_quantity,0),
    'reservation_shortfall',greatest(reserved-own_quantity-allocatable,0));
end;
$$;

-- The public Warehouse RPC retains its existing authorization and batch payload.
create function public.factory_finished_good_batch_availability_data(p_finished_good_id uuid,p_dispatch_id uuid,p_dispatch_date date)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select public.factory_finished_good_stock_capacity(p_finished_good_id,p_dispatch_id,p_dispatch_date,
    factory_agent_programme.dispatch_own_commitment(p_dispatch_id))
$$;

create or replace function factory_agent_programme.wholesale_confirmation_blocker(
  p_order factory_agent_programme.trade_orders,p_at timestamptz,p_manual boolean
) returns text language plpgsql set search_path=pg_catalog,pg_temp as $$
declare line record;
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
  perform public.factory_lock_finished_good_stock(array(
    select sku_id from factory_agent_programme.trade_order_items where order_id=p_order.id));
  for line in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=p_order.id loop
    if (public.factory_finished_good_stock_capacity(line.sku_id,null,
      factory_agent_programme.business_day(clock_timestamp()),p_order.id)->>'available_to_commit')::numeric<line.quantity then
      return 'stock_review';
    end if;
  end loop;
  return null;
end;
$$;

-- Stock-depleting documents post through the existing movement ledger. At this point
-- the physical change is visible in this transaction and can still be rolled back.
create function public.factory_guard_committed_stock_movement()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare own_order uuid;
begin
  if new.reference_type='finished_goods_dispatch' then
    own_order:=factory_agent_programme.dispatch_own_commitment(new.reference_id);
  end if;
  if (public.factory_finished_good_stock_capacity(new.finished_good_id,null,
      factory_agent_programme.business_day(clock_timestamp()),own_order)->>'reservation_shortfall')::numeric>0 then
    raise exception using errcode='55000',
      message='This movement would use stock committed to Agentship orders.',
      hint='Reduce the quantity or resolve the affected commitments before posting.';
  end if;
  return new;
end;
$$;

create trigger factory_guard_committed_stock_movement after insert on public.factory_product_stock_movements
  for each row when (new.quantity<0 and new.reference_type is distinct from 'internal_transfer')
  execute function public.factory_guard_committed_stock_movement();

create function factory_agent_programme.trade_activate_stock_commitment()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
declare line record;
begin
  if tg_op='INSERT' then
    if new.mode='wholesale' then
      select coalesce((p.settings->>'wholesale_payment_deadline_hours')::integer,24)
        into new.payment_window_hours from factory_agent_programme.policies p where p.id=new.policy_id;
    end if;
  elsif new.status='approved' and old.status='submitted' and new.dispatch_id is null then
    if new.mode='wholesale' then
      new.payment_due_at:=clock_timestamp()+make_interval(hours=>new.payment_window_hours);
    else
      perform public.factory_lock_finished_good_stock(array(
        select sku_id from factory_agent_programme.trade_order_items where order_id=new.id));
      for line in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=new.id loop
        if (public.factory_finished_good_stock_capacity(line.sku_id,null,
          factory_agent_programme.business_day(clock_timestamp()),new.id)->>'available_to_commit')::numeric<line.quantity then
          raise exception using errcode='55000',message='There is not enough stock after existing Agentship commitments.';
        end if;
      end loop;
    end if;
  end if;
  return new;
end;
$$;

create trigger agentship_trade_activate_stock_commitment
  before insert or update of status on factory_agent_programme.trade_orders
  for each row execute function factory_agent_programme.trade_activate_stock_commitment();

create function factory_agent_programme.trade_payment_deadline_guard()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
declare v_order factory_agent_programme.trade_orders;
begin
  if tg_op='UPDATE' and (old.status is distinct from 'submitted' or new.status is distinct from 'rejected') then
    return new;
  end if;
  select * into v_order from factory_agent_programme.trade_orders where id=new.order_id and mode='wholesale' for update;
  if not found then return new; end if;
  if tg_op='INSERT' then
    if v_order.status='expired' or (v_order.status='approved' and v_order.payment_due_at<=clock_timestamp()) then
      raise exception using errcode='PT409',message='The payment deadline has passed. Place a new order to continue.',
        hint='wholesale_payment_expired';
    end if;
  elsif v_order.status='approved' and v_order.payment_window_hours is not null then
    update factory_agent_programme.trade_orders
      set payment_due_at=clock_timestamp()+make_interval(hours=>v_order.payment_window_hours)
      where id=v_order.id;
  end if;
  return new;
end;
$$;

create trigger agentship_trade_payment_deadline_guard
  before insert or update of status on factory_agent_programme.trade_payments
  for each row when (new.order_id is not null) execute function factory_agent_programme.trade_payment_deadline_guard();

create function factory_agent_programme.expire_unpaid_wholesale_orders(p_now timestamptz)
returns integer language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  candidate factory_agent_programme.trade_orders;
  expired_count integer:=0;
begin
  for candidate in
    select o.* from factory_agent_programme.trade_orders o
    where o.mode='wholesale' and o.status='approved' and o.dispatch_id is null and o.payment_due_at<=p_now
      and not exists (select from factory_agent_programme.trade_payments p where p.order_id=o.id and p.status in ('submitted','verified'))
    order by o.payment_due_at,o.id limit 250 for update of o skip locked
  loop
    -- Recheck in a fresh statement after the row lock. Payment submission uses the same row.
    if exists(select from factory_agent_programme.trade_payments p
      where p.order_id=candidate.id and p.status in ('submitted','verified')) then continue; end if;
    update factory_agent_programme.trade_orders set status='expired',payment_expired_at=p_now,updated_at=p_now
      where id=candidate.id;
    insert into factory_agent_programme.earnings_notices(programme_id,agent_id,order_id,title,body,created_at)
    values(candidate.programme_id,candidate.agent_id,candidate.id,'Wholesale order expired',
      format('The payment deadline for %s passed. Its stock has been released. Place a new order if you still need these products.',candidate.number),p_now)
    on conflict(order_id,title) do nothing;
    expired_count:=expired_count+1;
  end loop;
  return expired_count;
end;
$$;

create function factory_agent_programme.wholesale_payment_readiness(
  p_mode text,p_status text,p_payment_status text,p_payable numeric,p_instructions text,p_due_at timestamptz
) returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when p_mode='wholesale' and (p_status='expired' or
    (p_status='approved' and p_due_at<=statement_timestamp() and coalesce(p_payment_status,'') not in ('submitted','verified')))
    then 'expired'
    else factory_agent_programme.wholesale_payment_readiness(p_mode,p_status,p_payment_status,p_payable,p_instructions) end
$$;

create function pg_temp.stock_expiry_replace(definition text,old text,new text)
returns text language plpgsql as $$
begin
  if strpos(definition,old)=0 then raise exception 'Unexpected stock/expiry function definition (%).',old; end if;
  return replace(definition,old,new);
end;
$$;

do $$
declare
  dispatch text:=pg_get_functiondef('public.factory_complete_finished_good_dispatch_locked(uuid)'::regprocedure);
  transfer text:=pg_get_functiondef('public.factory_complete_internal_transfer(uuid,jsonb)'::regprocedure);
  reversal text:=pg_get_functiondef('public.factory_reverse_finished_good_dispatch(uuid,text,uuid)'::regprocedure);
  restock text:=pg_get_functiondef('factory_agent_programme.trade_restock(factory_agent_programme.trade_orders,uuid,uuid,timestamptz)'::regprocedure);
  stock_check text:=pg_get_functiondef('feedx_integrations.fa_approve_product_stock_check(uuid,uuid,uuid)'::regprocedure);
  defaults text:=pg_get_functiondef('factory_agent_programme.defaults()'::regprocedure);
  settings text:=pg_get_functiondef('factory_agent_programme.validate_settings(jsonb)'::regprocedure);
  details text:=pg_get_functiondef('factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure);
  listing text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
  payment text:=pg_get_functiondef('factory_agent_programme.trade_save_payment(uuid,uuid,uuid,uuid,jsonb)'::regprocedure);
begin
  dispatch:=pg_temp.stock_expiry_replace(dispatch,$old$  perform 1
  from public.factory_finished_good_dispatch_batch_allocations allocation$old$,
    $new$  perform public.factory_lock_finished_good_stock(array(select finished_good_id
    from public.factory_finished_good_dispatch_items where dispatch_id=p_dispatch_id));
  perform 1
  from public.factory_finished_good_dispatch_batch_allocations allocation$new$);

  execute pg_temp.stock_expiry_replace(dispatch,$old$where finished_good.id = v_item.finished_good_id
    for update;$old$,$new$where finished_good.id = v_item.finished_good_id
    for no key update;$new$);

  execute pg_temp.stock_expiry_replace(transfer,$old$  for v_item in select value from jsonb_array_elements(p_transfer->'items') loop$old$,
    $new$  if v_type='finished_good' then
    perform public.factory_lock_finished_good_stock(array(select b.finished_good_id
      from jsonb_array_elements(p_transfer->'items') i
      join public.factory_finished_good_batch_balances b on b.id=nullif(i->>'batch_balance_id','')::uuid));
  end if;
  for v_item in select value from jsonb_array_elements(p_transfer->'items') loop$new$);
  execute pg_temp.stock_expiry_replace(reversal,$old$order by finished_good.id
  for update;$old$,$new$order by finished_good.id
  for no key update;$new$);
  execute pg_temp.stock_expiry_replace(restock,$old$  perform 1 from public.factory_finished_good_batch_balances b where b.id in (
    select a.batch_balance_id from factory_agent_programme.trade_event_items j
    join public.factory_finished_good_dispatch_batch_allocations a on a.id=j.lot_id where j.event_id=p_event
  ) order by b.id for update;
  perform 1 from public.factory_finished_goods f where f.id in (
    select i.sku_id from factory_agent_programme.trade_event_items j
    join factory_agent_programme.trade_order_items i on i.id=j.order_item_id where j.event_id=p_event
  ) order by f.id for update;$old$,
    $new$  perform public.factory_lock_finished_good_stock(array(
    select i.sku_id from factory_agent_programme.trade_event_items j
    join factory_agent_programme.trade_order_items i on i.id=j.order_item_id where j.event_id=p_event));
  perform 1 from public.factory_finished_good_batch_balances b where b.id in (
    select a.batch_balance_id from factory_agent_programme.trade_event_items j
    join public.factory_finished_good_dispatch_batch_allocations a on a.id=j.lot_id where j.event_id=p_event
  ) order by b.id for update;$new$);

  execute pg_temp.stock_expiry_replace(stock_check,$old$  for v_item in$old$,
    $new$  perform public.factory_lock_finished_good_stock(array(select finished_good_id
    from public.factory_product_stock_check_items where stock_check_id=p_stock_check_id));
  for v_item in$new$);

  execute pg_temp.stock_expiry_replace(defaults,$old$"minimum_wholesale_packs":10,$old$,
    $new$"minimum_wholesale_packs":10,
    "wholesale_payment_deadline_hours":24,$new$);
  settings:=pg_temp.stock_expiry_replace(settings,$old$p_settings-'agent_referral'$old$,
    $new$p_settings-array['agent_referral','wholesale_payment_deadline_hours']$new$);
  execute pg_temp.stock_expiry_replace(settings,$old$ perform factory_agent_programme.validate_settings_v1(original);$old$,
    $new$ if p_settings ? 'wholesale_payment_deadline_hours' and
    not factory_agent_programme.valid_number(p_settings->'wholesale_payment_deadline_hours',1,168,0) then
    raise exception using errcode='22023',message='Enter a Wholesale payment deadline between 1 and 168 whole hours.';
 end if;
 perform factory_agent_programme.validate_settings_v1(original);$new$);

  details:=pg_temp.stock_expiry_replace(details,$old$'payment_status',coalesce(p.status,'unsubmitted'),$old$,
    $new$'payment_status',coalesce(p.status,'unsubmitted'),'payment_due_at',o.payment_due_at,'payment_expired_at',o.payment_expired_at,$new$);
  details:=pg_temp.stock_expiry_replace(details,$old$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions)$old$,
    $new$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at)$new$);
  execute pg_temp.stock_expiry_replace(details,$old$o.status in ('cancelled','rejected')$old$,$new$o.status in ('cancelled','rejected','expired')$new$);

  listing:=pg_temp.stock_expiry_replace(listing,$old$o.confirmation_review_reason,c.customer_name,$old$,
    $new$o.confirmation_review_reason,o.payment_due_at,o.payment_expired_at,c.customer_name,$new$);
  listing:=pg_temp.stock_expiry_replace(listing,$old$'payment_readiness',o.payment_readiness,$old$,
    $new$'payment_readiness',o.payment_readiness,'payment_due_at',o.payment_due_at,'payment_expired_at',o.payment_expired_at,$new$);
  execute pg_temp.stock_expiry_replace(listing,$old$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions) payment_readiness,$old$,
    $new$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at) payment_readiness,$new$);

  execute pg_temp.stock_expiry_replace(payment,$old$    if v_status is distinct from 'approved' then$old$,
    $new$    if v_status='expired' then
      raise exception using errcode='PT409',message='The payment deadline has passed. Place a new order to continue.',hint='wholesale_payment_expired';
    end if;
    if v_status is distinct from 'approved' then$new$);
end;
$$;

revoke all on function public.factory_lock_finished_good_stock(uuid[]),
  public.factory_finished_good_stock_capacity(uuid,uuid,date,uuid),
  public.factory_finished_good_batch_availability_data(uuid,uuid,date),
  public.factory_guard_committed_stock_movement(),
  factory_agent_programme.dispatch_own_commitment(uuid),
  factory_agent_programme.trade_activate_stock_commitment(),
  factory_agent_programme.trade_payment_deadline_guard(),
  factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz),
  factory_agent_programme.wholesale_payment_readiness(text,text,text,numeric,text,timestamptz)
  from public,anon,authenticated,service_role;

select cron.schedule('feedx_agentship_expire_unpaid_wholesale','* * * * *',
  'select factory_agent_programme.expire_unpaid_wholesale_orders(clock_timestamp())');
notify pgrst,'reload schema';
