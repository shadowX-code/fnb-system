-- Commercial evidence belongs to Agentship. Warehouse remains the stock authority.
create table factory_agent_programme.trade_terms (
  programme_id uuid primary key references factory_agent_programme.programmes(id),
  payment_instructions text not null check (length(payment_instructions) between 1 and 2000),
  updated_by uuid not null references public.employees(id),
  updated_at timestamptz not null default clock_timestamp()
);

create sequence factory_agent_programme.trade_order_number;
create sequence factory_agent_programme.trade_settlement_number;

create table factory_agent_programme.trade_orders (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  agent_id uuid not null,
  customer_id uuid not null references public.factory_customers(id),
  customer_snapshot jsonb,
  mode text not null check (mode in ('wholesale','consignment','referral')),
  number text not null unique,
  status text not null default 'submitted' check (status in ('submitted','approved','rejected','cancelled','dispatched','delivered','received','closed')),
  policy_id uuid not null references factory_agent_programme.policies(id),
  quantity integer not null check (quantity > 0),
  amount numeric(18,2) not null check (amount >= 0),
  payment_instructions text,
  submission_request uuid not null,
  submission_input jsonb not null,
  dispatch_id uuid unique references public.factory_finished_good_dispatches(id),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  delivered_at timestamptz,
  received_at timestamptz,
  unique (programme_id,submission_request),
  foreign key (programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  check ((mode='referral')=(customer_snapshot is not null)),
  check ((status in ('dispatched','delivered','received','closed'))=(dispatch_id is not null))
);
create index trade_orders_scope on factory_agent_programme.trade_orders(programme_id,agent_id,created_at desc,id);
create index trade_orders_ops on factory_agent_programme.trade_orders(programme_id,mode,status,created_at desc,id);
create index trade_orders_customer on factory_agent_programme.trade_orders(customer_id);
create index trade_orders_policy on factory_agent_programme.trade_orders(policy_id);

create table factory_agent_programme.trade_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references factory_agent_programme.trade_orders(id),
  sku_id uuid not null references public.factory_finished_goods(id),
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  price_snapshot jsonb not null check (jsonb_typeof(price_snapshot)='object'),
  unique (order_id,sku_id)
);
create index trade_order_items_sku on factory_agent_programme.trade_order_items(sku_id);

create table factory_agent_programme.trade_settlements (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  agent_id uuid not null,
  number text not null unique,
  status text not null default 'outstanding' check (status in ('outstanding','settled')),
  amount numeric(18,2) not null check (amount >= 0),
  due_date date not null,
  payment_instructions text,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references public.employees(id),
  settled_at timestamptz,
  foreign key (programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  check ((status='settled')=(settled_at is not null))
);
create index trade_settlements_scope on factory_agent_programme.trade_settlements(programme_id,agent_id,status,due_date);

create table factory_agent_programme.trade_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references factory_agent_programme.trade_orders(id),
  kind text not null check (kind in ('sale','return','damage','loss','refund')),
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  reason text,
  amount numeric(18,2) not null default 0 check (amount >= 0),
  due_date date,
  settlement_id uuid references factory_agent_programme.trade_settlements(id),
  created_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.employees(id),
  check ((status='submitted')=(reviewed_at is null and reviewed_by is null)),
  check (settlement_id is null or (kind='sale' and status='approved'))
);
create index trade_events_order on factory_agent_programme.trade_events(order_id,kind,status);
create index trade_events_settlement on factory_agent_programme.trade_events(settlement_id) where settlement_id is not null;

create table factory_agent_programme.trade_event_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references factory_agent_programme.trade_events(id),
  order_item_id uuid not null references factory_agent_programme.trade_order_items(id),
  lot_id uuid references public.factory_finished_good_dispatch_batch_allocations(id),
  quantity integer not null check (quantity > 0),
  return_movement_id uuid unique references public.factory_product_stock_movements(id),
  unique nulls not distinct (event_id,order_item_id,lot_id)
);
create index trade_event_lot on factory_agent_programme.trade_event_items(lot_id) where lot_id is not null;
create index trade_event_order_item on factory_agent_programme.trade_event_items(order_item_id);

create table factory_agent_programme.trade_payments (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references factory_agent_programme.programmes(id),
  order_id uuid references factory_agent_programme.trade_orders(id),
  settlement_id uuid references factory_agent_programme.trade_settlements(id),
  request_id uuid not null,
  status text not null default 'submitted' check (status in ('submitted','verified','rejected')),
  reference text not null check (length(reference) between 1 and 160),
  evidence text not null check (length(evidence) between 1 and 2000),
  submitted_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.employees(id),
  unique (programme_id,request_id),
  check ((order_id is null) <> (settlement_id is null)),
  check ((status='submitted')=(reviewed_at is null and reviewed_by is null))
);
create unique index trade_payment_active_orders on factory_agent_programme.trade_payments(order_id)
  where order_id is not null and status in ('submitted','verified');
create unique index trade_payment_active_settlements on factory_agent_programme.trade_payments(settlement_id)
  where settlement_id is not null and status in ('submitted','verified');
create index trade_payment_orders on factory_agent_programme.trade_payments(order_id,submitted_at desc) where order_id is not null;
create index trade_payment_settlements on factory_agent_programme.trade_payments(settlement_id,submitted_at desc) where settlement_id is not null;

create table factory_agent_programme.trade_requests (
  programme_id uuid not null references factory_agent_programme.programmes(id),
  request_id uuid not null,
  actor_id uuid not null,
  actor_scope text not null check (actor_scope in ('agent','admin')),
  action text not null,
  payload jsonb not null,
  result jsonb not null,
  primary key (programme_id,request_id)
);

alter table factory_agent_programme.trade_terms enable row level security;
alter table factory_agent_programme.trade_orders enable row level security;
alter table factory_agent_programme.trade_order_items enable row level security;
alter table factory_agent_programme.trade_settlements enable row level security;
alter table factory_agent_programme.trade_events enable row level security;
alter table factory_agent_programme.trade_event_items enable row level security;
alter table factory_agent_programme.trade_payments enable row level security;
alter table factory_agent_programme.trade_requests enable row level security;
revoke all on factory_agent_programme.trade_terms,factory_agent_programme.trade_orders,
  factory_agent_programme.trade_order_items,factory_agent_programme.trade_settlements,
  factory_agent_programme.trade_events,factory_agent_programme.trade_event_items,
  factory_agent_programme.trade_payments,factory_agent_programme.trade_requests from public,anon,authenticated,service_role;
revoke all on sequence factory_agent_programme.trade_order_number,factory_agent_programme.trade_settlement_number from public,anon,authenticated,service_role;

create function factory_agent_programme.trade_require_membership(p_programme uuid,p_agent uuid,p_at timestamptz)
returns factory_agent_programme.agents language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  v_agent factory_agent_programme.agents;
  v_agreement factory_agent_programme.agreements;
begin
  select * into v_agent from factory_agent_programme.agents where programme_id=p_programme and id=p_agent and status='active';
  v_agreement := factory_agent_programme.applicable_agreement(p_programme,p_at);
  if v_agent.id is null or v_agreement.id is null or not exists (
    select from factory_agent_programme.agreement_acceptances aa
    join factory_agent_programme.portal_members pm using (programme_id,issuer,subject)
    where aa.programme_id=p_programme and aa.agent_id=p_agent and aa.agreement_id=v_agreement.id
      and pm.agent_id=p_agent and pm.enabled
  ) then
    raise exception using errcode='42501',message='An active membership and current agreement acceptance are required.';
  end if;
  return v_agent;
end;
$$;

-- The canonical dispatch allocation is the lot identity. Pending declarations reserve
-- available quantity. Approved dispositions remove stock from physical custody.
create view factory_agent_programme.trade_lots as
select o.id order_id,i.id order_item_id,i.sku_id,a.id id,a.batch_no,a.expiry_date,
  a.quantity::integer quantity,
  (a.quantity-coalesce(u.approved,0))::integer custody_quantity,
  (a.quantity-coalesce(u.reserved,0))::integer available_quantity
from factory_agent_programme.trade_orders o
join public.factory_finished_good_dispatch_items d on d.dispatch_id=o.dispatch_id
join public.factory_finished_good_dispatch_batch_allocations a on a.dispatch_item_id=d.id
join factory_agent_programme.trade_order_items i on i.order_id=o.id and i.sku_id=d.finished_good_id
left join lateral (
  select sum(ei.quantity) filter (where e.status='approved') approved,
    sum(ei.quantity) filter (where e.status<>'rejected') reserved
  from factory_agent_programme.trade_event_items ei join factory_agent_programme.trade_events e on e.id=ei.event_id
  where ei.lot_id=a.id
) u on true;

create view factory_agent_programme.trade_exposure as
select dataset.programme_id,dataset.agent_id,sum(dataset.quantity) quantity
from (
  select o.programme_id,o.agent_id,o.quantity::numeric quantity
  from factory_agent_programme.trade_orders o
  where o.mode='consignment' and o.status in ('submitted','approved','dispatched')
  union all
  select o.programme_id,o.agent_id,l.custody_quantity
  from factory_agent_programme.trade_orders o join factory_agent_programme.trade_lots l on l.order_id=o.id
  where o.mode='consignment' and o.status='received'
  union all
  select o.programme_id,o.agent_id,i.quantity
  from factory_agent_programme.trade_orders o join factory_agent_programme.trade_events e on e.order_id=o.id
  join factory_agent_programme.trade_event_items i on i.event_id=e.id
  left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
  where o.mode='consignment' and e.kind='sale' and e.status='approved' and s.settled_at is null
) dataset
group by dataset.programme_id,dataset.agent_id;

create function factory_agent_programme.trade_check_consignment(
  p_agent factory_agent_programme.agents,p_policy factory_agent_programme.policies,p_additional integer,p_at timestamptz
)
returns void language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare v_tier jsonb; v_limit integer; v_exposure numeric;
begin
  select value into v_tier from jsonb_array_elements(p_policy.settings->'tiers') where
    (value->>'key'=p_agent.tier_key or (p_agent.tier_key is null and (value->>'minimum_packs')::int=0));
  v_limit := least((v_tier->>'consignment_limit_packs')::int,p_agent.consignment_limit_packs);
  if p_agent.status<>'active' or p_agent.consignment_approval<>'approved' or v_tier is null
     or p_policy.settings->>'consignment_eligibility' is distinct from 'approved_only' or coalesce(v_limit,0)=0 then
    raise exception using errcode='42501',message='Consignment approval and an active exposure limit are required.';
  end if;
  if exists (
    select from factory_agent_programme.trade_events e
    join factory_agent_programme.trade_orders o on o.id=e.order_id
    left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
    where o.programme_id=p_agent.programme_id and o.agent_id=p_agent.id and e.kind='sale' and e.status='approved'
      and s.settled_at is null and e.amount>0 and e.due_date<factory_agent_programme.business_day(p_at)
  ) then
    raise exception using errcode='55000',message='Overdue consignment balances must be settled before replenishment.';
  end if;
  select quantity into v_exposure from factory_agent_programme.trade_exposure
    where programme_id=p_agent.programme_id and agent_id=p_agent.id;
  if coalesce(v_exposure,0)+p_additional>v_limit then
    raise exception using errcode='55000',message='The consignment exposure limit would be exceeded.';
  end if;
end;
$$;

create function factory_agent_programme.submit_trade(p_programme uuid,p_agent uuid,p_mode text,p_request uuid,p_input jsonb)
returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_agent factory_agent_programme.agents;
  v_policy factory_agent_programme.policies;
  v_order factory_agent_programme.trade_orders;
  v_existing factory_agent_programme.trade_orders;
  v_now timestamptz;
  v_customer uuid;
  v_instructions text;
  v_record jsonb;
  v_snapshot jsonb;
  v_lines jsonb := '[]';
  v_products jsonb := p_input->'items';
  v_sku public.factory_finished_goods;
  v_quantity integer;
  v_total integer := 0;
  v_amount numeric := 0;
  v_unit numeric;
  v_slug text;
begin
  if p_request is null or p_mode not in ('wholesale','consignment','referral') or
    jsonb_typeof(v_products) is distinct from 'array' then
    raise exception using errcode='22023',message='Select a valid request ID, transaction type and product lines.';
  end if;
  if jsonb_array_length(v_products) not between 1 and 50 then
    raise exception using errcode='22023',message='Use 1 to 50 product lines.';
  end if;
  select slug into v_slug from factory_agent_programme.programmes where id=p_programme for update;
  if not found then raise exception using errcode='P0002',message='Programme unavailable.'; end if;
  v_now := clock_timestamp();
  v_agent := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
  select * into v_existing from factory_agent_programme.trade_orders
    where programme_id=p_programme and submission_request=p_request;
  if found then
    if v_existing.agent_id<>p_agent or v_existing.mode<>p_mode or v_existing.submission_input<>p_input then
      raise exception using errcode='55000',message='The request ID has already been used.';
    end if;
    return v_existing.id;
  end if;
  v_policy := factory_agent_programme.applicable_policy(p_programme,v_now);
  if v_policy.id is null then raise exception using errcode='P0002',message='No programme policy applies.'; end if;
  v_customer := case when p_mode='referral' then (p_input->>'customer_id')::uuid else v_agent.customer_id end;
  if not exists (select from public.factory_customers where id=v_customer and status='active') then
    raise exception using errcode='55000',message='Link an active Factory Customer before placing this transaction.';
  end if;
  if p_mode='referral' and (jsonb_typeof(p_input->'customer_snapshot') is distinct from 'object'
     or octet_length((p_input->'customer_snapshot')::text)>4000) then
    raise exception using errcode='22023',message='Enter a retail checkout contact and delivery address.';
  end if;
  select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  if (select count(distinct value->>'sku_id') from jsonb_array_elements(v_products))<>jsonb_array_length(v_products) then
    raise exception using errcode='22023',message='Each order line must use a distinct product.';
  end if;
  for v_record in select value from jsonb_array_elements(v_products) loop
    if not factory_agent_programme.valid_number(v_record->'quantity',1,100000,0) then
      raise exception using errcode='22023',message='Enter a positive whole-pack quantity for each product.';
    end if;
    v_quantity := (v_record->>'quantity')::int;
    select * into v_sku from public.factory_finished_goods where id=(v_record->>'sku_id')::uuid and status='active' for share;
    if not found or (v_slug='idamans' and not factory_agent_programme.is_idamans_retail_pack(v_sku)) then
      raise exception using errcode='P0002',message='An eligible retail pack is unavailable.';
    end if;
    v_snapshot := factory_agent_programme.resolve_price(p_programme,v_sku.id,p_mode,v_now,v_agent.tier_key);
    if v_slug='idamans' and v_snapshot#>>'{product,sachets_per_pack}' is distinct from '6' then
      raise exception using errcode='P0002',message='The programme retail pack is unavailable.';
    end if;
    v_unit := case when p_mode='referral' then (v_snapshot->>'reference_price')::numeric
      else (v_snapshot->>'unit_amount')::numeric end;
    if p_mode='referral' and (coalesce(v_unit,0)<=0 or (v_snapshot->>'unit_amount')::numeric>v_unit) then
      raise exception using errcode='55000',message='The retail price and commission must be configured for checkout.';
    end if;
    v_amount := v_amount + v_quantity*v_unit;
    v_total := v_total + v_quantity;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('sku_id',v_sku.id,'quantity',v_quantity,
      'unit_price',v_unit,'price_snapshot',v_snapshot));
  end loop;
  if p_mode='wholesale' and v_total<(v_policy.settings->>'minimum_wholesale_packs')::int then
    raise exception using errcode='22023',message=format('The minimum wholesale order is %s packs.',v_policy.settings->>'minimum_wholesale_packs');
  end if;
  if p_mode='consignment' then
    perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,v_total,v_now);
  end if;
  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,customer_snapshot,mode,number,
    policy_id,quantity,amount,payment_instructions,submission_request,submission_input,created_at,updated_at)
  values(p_programme,p_agent,v_customer,case when p_mode='referral' then p_input->'customer_snapshot' end,p_mode,
    case p_mode when 'consignment' then 'AG-C-' else 'AG-W-' end || nextval('factory_agent_programme.trade_order_number'),
    v_policy.id,v_total,v_amount,v_instructions,p_request,p_input,v_now,v_now) returning * into v_order;
  insert into factory_agent_programme.trade_order_items(order_id,sku_id,quantity,unit_price,price_snapshot)
    select v_order.id,r.sku_id,r.quantity,r.unit_price,r.price_snapshot
    from jsonb_to_recordset(v_lines) r(sku_id uuid,quantity int,unit_price numeric,price_snapshot jsonb);
  return v_order.id;
end;
$$;

create function factory_agent_programme.trade_order_json(p_order uuid,p_admin boolean default false)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
select jsonb_build_object(
  'id',o.id,'number',o.number,'agent_id',o.agent_id,'mode',o.mode,'status',o.status,'quantity',o.quantity,'amount',o.amount,
  'unsold_stock_owner',case when o.mode='consignment' then 'factory' end,
  'created_at',o.created_at,'delivered_at',o.delivered_at,'received_at',o.received_at,'dispatch_id',o.dispatch_id,
  'dispatch_number',d.dispatch_no,'payment_instructions',case when o.mode<>'referral' or p_admin then o.payment_instructions end,
  'payment_status',coalesce(p.status,'unsubmitted'),
  'payment',case when p.id is not null and (p_admin or o.mode<>'referral') then jsonb_build_object(
    'status',p.status,'reference',p.reference,'submitted_at',p.submitted_at,'reviewed_at',p.reviewed_at)
    || case when p_admin then jsonb_build_object('evidence',p.evidence) else '{}'::jsonb end end,
  'items',(select coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'sku_id',i.sku_id,'label',i.price_snapshot#>>'{product,name}',
    'quantity',i.quantity,'unit_price',i.unit_price,'amount',i.quantity*i.unit_price,
    'price_snapshot',i.price_snapshot) order by i.sku_id),'[]'::jsonb)
    from factory_agent_programme.trade_order_items i where i.order_id=o.id),
  'lots',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'sku_id',l.sku_id,'batch_no',l.batch_no,
    'label',i.price_snapshot#>>'{product,name}','expiry_date',l.expiry_date,
    'expired',l.expiry_date<factory_agent_programme.business_day(clock_timestamp()),
    'quantity',l.quantity,'custody_quantity',l.custody_quantity,'available_quantity',l.available_quantity)
    order by l.expiry_date,l.id),'[]'::jsonb)
    from factory_agent_programme.trade_lots l join factory_agent_programme.trade_order_items i on i.id=l.order_item_id
    where l.order_id=o.id),
  'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'status',e.status,'amount',e.amount,
    'created_at',e.created_at,'reviewed_at',e.reviewed_at,'due_date',e.due_date,'settlement_id',e.settlement_id,
    'reason',case when p_admin or e.kind<>'refund' then e.reason end,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('id',j.id,'sku_id',i.sku_id,
      'lot_id',j.lot_id,'quantity',j.quantity,'return_movement_id',j.return_movement_id) order by j.id),'[]'::jsonb)
      from factory_agent_programme.trade_event_items j join factory_agent_programme.trade_order_items i on i.id=j.order_item_id
      where j.event_id=e.id)) order by e.created_at desc,e.id),'[]'::jsonb)
    from factory_agent_programme.trade_events e where e.order_id=o.id),
  'allowed_actions',to_jsonb(array_remove(array[
    case when o.mode='wholesale' and o.status='approved' and coalesce(p.status,'') not in ('submitted','verified') then 'order_payment' end,
    case when o.mode='wholesale' and o.status in ('submitted','approved') and coalesce(p.status,'') not in ('submitted','verified') then 'order_cancel' end,
    case when o.mode='wholesale' and o.status='delivered' then 'order_return_request' end,
    case when o.mode='consignment' and o.status='dispatched' then 'consignment_receive' end,
    case when o.mode='consignment' and o.status in ('submitted','approved') then 'consignment_cancel' end,
    case when o.mode='consignment' and o.status='received' then 'consignment_sale_declare' end,
    case when o.mode='consignment' and o.status='received' then 'consignment_disposition_request' end
  ],null))
) || case when p_admin then jsonb_build_object('customer_id',o.customer_id,'customer_name',c.customer_name,
  'customer_snapshot',o.customer_snapshot) else '{}'::jsonb end
from factory_agent_programme.trade_orders o
join public.factory_customers c on c.id=o.customer_id
left join public.factory_finished_good_dispatches d on d.id=o.dispatch_id
left join lateral (select * from factory_agent_programme.trade_payments p where p.order_id=o.id
  order by p.submitted_at desc,p.id desc limit 1) p on true
where o.id=p_order;
$$;

create function factory_agent_programme.trade_settlement_json(p_id uuid,p_admin boolean)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
select jsonb_build_object('id',s.id,'number',s.number,'agent_id',s.agent_id,'status',s.status,'amount',s.amount,
  'created_at',s.created_at,'due_date',s.due_date,'settled_at',s.settled_at,'payment_instructions',s.payment_instructions,
  'overdue',s.status='outstanding' and s.amount>0 and s.due_date<factory_agent_programme.business_day(clock_timestamp()),
  'payment_status',coalesce(p.status,'unsubmitted'),
  'payment',case when p.id is not null then jsonb_build_object('status',p.status,'reference',p.reference,
    'submitted_at',p.submitted_at,'reviewed_at',p.reviewed_at) ||
    case when p_admin then jsonb_build_object('evidence',p.evidence) else '{}'::jsonb end end,
  'allowed_actions',case when s.status='outstanding' and coalesce(p.status,'') not in ('submitted','verified')
    then '["consignment_settlement_payment"]'::jsonb else '[]'::jsonb end,
  'items',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'order_id',e.order_id,
    'order_number',o.number,'confirmed_at',e.reviewed_at,'amount',e.amount,'due_date',e.due_date,
    'quantity',(select sum(i.quantity) from factory_agent_programme.trade_event_items i where i.event_id=e.id))
    order by e.reviewed_at,e.id),'[]'::jsonb)
    from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
    where e.settlement_id=s.id))
from factory_agent_programme.trade_settlements s
left join lateral (select * from factory_agent_programme.trade_payments p where p.settlement_id=s.id
  order by p.submitted_at desc,p.id desc limit 1) p on true
where s.id=p_id;
$$;

create function factory_agent_programme.trade_save_payment(
  p_programme uuid,p_order uuid,p_settlement uuid,p_request uuid,p_data jsonb
)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_existing factory_agent_programme.trade_payments;
  v_status text;
  v_reference text := btrim(p_data->>'reference');
  v_evidence text := btrim(p_data->>'evidence');
begin
  if p_request is null or (p_order is null)=(p_settlement is null)
    or coalesce(length(v_reference),0) not between 1 and 160
    or coalesce(length(v_evidence),0) not between 1 and 2000 then
    raise exception using errcode='22023',message='Enter a payment reference and evidence.';
  end if;
  perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  select * into v_existing from factory_agent_programme.trade_payments where programme_id=p_programme and request_id=p_request;
  if found then
    if v_existing.order_id is distinct from p_order or v_existing.settlement_id is distinct from p_settlement
      or (v_existing.reference,v_existing.evidence) is distinct from (v_reference,v_evidence) then
      raise exception using errcode='55000',message='The request ID has already been used.';
    end if;
    return;
  end if;
  if p_order is not null then
    select status into v_status from factory_agent_programme.trade_orders
      where programme_id=p_programme and id=p_order and mode in ('wholesale','referral') for update;
    if v_status is distinct from 'approved' then
      raise exception using errcode='55000',message='Payment requires an approved order.';
    end if;
  else
    select status into v_status from factory_agent_programme.trade_settlements
      where programme_id=p_programme and id=p_settlement for update;
    if v_status is distinct from 'outstanding' then
      raise exception using errcode='55000',message='Payment requires an unsettled statement.';
    end if;
  end if;
  if exists (select from factory_agent_programme.trade_payments
    where (order_id=p_order or settlement_id=p_settlement) and status in ('submitted','verified')) then
    raise exception using errcode='55000',message='This payment is already submitted or verified.';
  end if;
  insert into factory_agent_programme.trade_payments(programme_id,order_id,settlement_id,request_id,reference,evidence)
  values(p_programme,p_order,p_settlement,p_request,v_reference,v_evidence);
  insert into public.audit_logs(action,module,description,metadata)
  values('factory_agentship_payment_submitted','factory_agentship','Payment evidence submitted',
    jsonb_build_object('programme_id',p_programme,'order_id',p_order,'settlement_id',p_settlement,'request_id',p_request));
end;
$$;

-- Only the referral checkout's own token authority can call this private helper.
create function factory_agent_programme.trade_payment(p_programme uuid,p_order uuid,p_request uuid,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if not exists (select from factory_agent_programme.trade_orders where id=p_order and programme_id=p_programme and mode='referral') then
    raise exception using errcode='P0002',message='Order unavailable.';
  end if;
  perform factory_agent_programme.trade_save_payment(p_programme,p_order,null,p_request,p_data);
  return factory_agent_programme.trade_order_json(p_order,false);
end;
$$;

create function factory_agent_programme.trade_check_dispatch_lines(p_order factory_agent_programme.trade_orders,p_dispatch uuid)
returns void language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
  if exists (
    select from (
      select finished_good_id id,sum(quantity) quantity from public.factory_finished_good_dispatch_items where dispatch_id=p_dispatch group by 1
    ) d full join (
      select sku_id id,quantity from factory_agent_programme.trade_order_items where order_id=p_order.id
    ) o using (id)
    where d.quantity is distinct from o.quantity
  ) or exists (
    select from public.factory_finished_good_dispatch_items d where d.dispatch_id=p_dispatch and (
      d.quantity is distinct from (select sum(a.quantity) from public.factory_finished_good_dispatch_batch_allocations a where a.dispatch_item_id=d.id)
      or exists (select from public.factory_finished_good_dispatch_batch_allocations a
        left join public.factory_finished_good_batch_balances b on b.id=a.batch_balance_id
        where a.dispatch_item_id=d.id and (b.id is null or b.finished_good_id<>d.finished_good_id
          or b.storage_location_id is distinct from a.storage_location_id or (p_order.mode='consignment' and a.expiry_date is null)))
    )
  ) then raise exception using errcode='55000',message='Dispatch products, quantities and traceable batches must match the order.'; end if;
end;
$$;

create function factory_agent_programme.trade_link_dispatch(p_order factory_agent_programme.trade_orders,p_dispatch uuid)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare v_dispatch public.factory_finished_good_dispatches;
begin
  if not public.current_user_has_permission('factory_finished_goods_dispatch.view') then
    raise exception using errcode='42501',message='Factory Warehouse Dispatch view access is required.';
  end if;
  if p_dispatch is not null and p_order.dispatch_id=p_dispatch then return; end if;
  begin
    select * into v_dispatch from public.factory_finished_good_dispatches where id=p_dispatch for update nowait;
  exception when lock_not_available then
    raise exception using errcode='55000',message='Wait for Warehouse Dispatch to finish before refreshing.';
  end;
  if not found or v_dispatch.status<>'completed' or v_dispatch.completed_at<p_order.created_at
    or v_dispatch.customer_id is distinct from p_order.customer_id
    or btrim(v_dispatch.reference_no) is distinct from p_order.number
    or exists (select from public.factory_finished_good_dispatch_reversals where dispatch_id=p_dispatch)
    or exists (select from factory_agent_programme.trade_orders where dispatch_id=p_dispatch) then
    raise exception using errcode='55000',message='Select an unused completed Dispatch with the correct customer and Agentship reference.';
  end if;
  perform factory_agent_programme.trade_check_dispatch_lines(p_order,p_dispatch);
  update factory_agent_programme.trade_orders set status='dispatched',dispatch_id=p_dispatch,updated_at=clock_timestamp() where id=p_order.id;
end;
$$;

-- Warehouse retains its own create/allocate/complete authority. Its completion
-- transaction associates an Agentship reference and rolls back stock-out if
-- the corresponding commercial record cannot ship.
create function factory_agent_programme.trade_on_dispatch_completed()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_order factory_agent_programme.trade_orders;
  v_agent factory_agent_programme.agents;
  v_policy factory_agent_programme.policies;
  v_now timestamptz;
begin
  if coalesce(btrim(new.reference_no),'') !~ '^AG-[CW]-[0-9]+$' then return new; end if;
  select * into v_order from factory_agent_programme.trade_orders where number=btrim(new.reference_no);
  if not found then raise exception using errcode='55000',message='The Agentship reference is unavailable.'; end if;
  begin
    perform 1 from factory_agent_programme.programmes where id=v_order.programme_id for update nowait;
  exception when lock_not_available then
    raise exception using errcode='55000',message='Wait for the Agentship record to finish updating before dispatching.';
  end;
  select * into v_order from factory_agent_programme.trade_orders where id=v_order.id for update;
  if v_order.status<>'approved' or v_order.dispatch_id is not null
    or v_order.customer_id is distinct from new.customer_id then
    raise exception using errcode='55000',message='Dispatch requires the approved, unshipped Agentship order and its customer.';
  end if;
  v_now := clock_timestamp();
  if v_order.mode='consignment' then
    v_agent := factory_agent_programme.trade_require_membership(v_order.programme_id,v_order.agent_id,v_now);
    v_policy := factory_agent_programme.applicable_policy(v_order.programme_id,v_now);
    perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,0,v_now);
  elsif not exists (select from factory_agent_programme.trade_payments where order_id=v_order.id and status='verified') then
    raise exception using errcode='55000',message='Verify payment before dispatching this Agentship order.';
  end if;
  perform factory_agent_programme.trade_check_dispatch_lines(v_order,new.id);
  update factory_agent_programme.trade_orders
    set status='dispatched',dispatch_id=new.id,updated_at=v_now where id=v_order.id;
  insert into public.audit_logs(action,module,user_id,description,metadata)
    values('factory_agentship_dispatch_linked','factory_agentship',auth.uid(),'Warehouse Dispatch linked to Agentship order',
      jsonb_build_object('programme_id',v_order.programme_id,'record_id',v_order.id,'dispatch_id',new.id));
  return new;
end;
$$;
create trigger trade_on_dispatch_completed before update of status on public.factory_finished_good_dispatches
for each row when (old.status is distinct from new.status and new.status='completed')
execute function factory_agent_programme.trade_on_dispatch_completed();

-- A generic reversal would duplicate credits after a partial return. Linked
-- commercial dispatches are corrected through their own batch-scoped evidence.
create function factory_agent_programme.trade_guard_dispatch_reversal()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if exists (select from factory_agent_programme.trade_orders where dispatch_id=new.dispatch_id) then
    raise exception using errcode='55000',message='Record the return in Agentship for this linked Dispatch.';
  end if;
  return new;
end;
$$;
create trigger trade_guard_dispatch_reversal before insert on public.factory_finished_good_dispatch_reversals
for each row execute function factory_agent_programme.trade_guard_dispatch_reversal();

create function factory_agent_programme.trade_declare(p_order factory_agent_programme.trade_orders,p_kind text,p_data jsonb)
returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_event uuid;
  v_item factory_agent_programme.trade_order_items;
  v_lot factory_agent_programme.trade_lots;
  v_line jsonb;
  v_qty integer;
  v_left integer;
  v_reason text := nullif(btrim(p_data->>'reason'),'');
  v_lines jsonb := p_data->'items';
  v_amount numeric := 0;
begin
  if jsonb_typeof(v_lines) is distinct from 'array' or p_kind not in ('sale','return','damage','loss') then
    raise exception using errcode='22023',message='Choose a valid declaration and its items.';
  end if;
  if jsonb_array_length(v_lines) not between 1 and 50 or coalesce(length(v_reason),0)>1000
    or (p_kind<>'sale' and v_reason is null)
    or (select count(distinct coalesce(value->>'lot_id',value->>'sku_id')) from jsonb_array_elements(v_lines))<>jsonb_array_length(v_lines) then
    raise exception using errcode='22023',message='Select distinct items and give the reason when required.';
  end if;
  insert into factory_agent_programme.trade_events(order_id,kind,reason) values(p_order.id,p_kind,v_reason) returning id into v_event;
  for v_line in select value from jsonb_array_elements(v_lines) loop
    if not factory_agent_programme.valid_number(v_line->'quantity',1,100000,0) then
      raise exception using errcode='22023',message='Enter a positive whole-pack quantity.';
    end if;
    v_qty := (v_line->>'quantity')::int;
    v_lot := null;
    if v_line->>'lot_id' is not null then
      select * into v_lot from factory_agent_programme.trade_lots where order_id=p_order.id and id=(v_line->>'lot_id')::uuid;
      if not found or v_lot.available_quantity<v_qty or
        (p_kind='sale' and v_lot.expiry_date<factory_agent_programme.business_day(clock_timestamp())) then
        raise exception using errcode='55000',message='The selected lot is unavailable for this quantity or sale.';
      end if;
    elsif p_order.mode='consignment' then
      raise exception using errcode='22023',message='Select a traceable consignment lot.';
    end if;
    select * into v_item from factory_agent_programme.trade_order_items
      where order_id=p_order.id and sku_id=coalesce(v_lot.sku_id,(v_line->>'sku_id')::uuid);
    if not found or (v_line->>'sku_id' is not null and v_item.sku_id<>(v_line->>'sku_id')::uuid) then
      raise exception using errcode='P0002',message='An order item is unavailable.';
    end if;
    select (v_item.quantity-coalesce(sum(i.quantity),0))::int into v_left
      from factory_agent_programme.trade_event_items i join factory_agent_programme.trade_events e on e.id=i.event_id
      where i.order_item_id=v_item.id and e.status<>'rejected';
    if v_left<v_qty then
      raise exception using errcode='55000',message='The declaration exceeds the available quantity.';
    end if;
    insert into factory_agent_programme.trade_event_items(event_id,order_item_id,lot_id,quantity)
    values(v_event,v_item.id,v_lot.id,v_qty);
    if p_kind in ('sale','return') then v_amount := v_amount + v_qty*v_item.unit_price; end if;
  end loop;
  update factory_agent_programme.trade_events set amount=v_amount where id=v_event;
  return v_event;
end;
$$;

create function factory_agent_programme.trade_restock(
  p_order factory_agent_programme.trade_orders,p_event uuid,p_actor uuid,p_at timestamptz
)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_row record;
  v_movement uuid;
  v_sku uuid;
begin
  if not public.current_user_has_permission('factory_finished_goods_dispatch.complete') then
    raise exception using errcode='42501',message='Factory Warehouse Dispatch completion access is required to restock returns.';
  end if;
  if exists (select from factory_agent_programme.trade_event_items where event_id=p_event and lot_id is null) then
    raise exception using errcode='22023',message='A verified original batch is required for each restocked return.';
  end if;
  perform 1 from public.factory_finished_good_batch_balances b where b.id in (
    select a.batch_balance_id from factory_agent_programme.trade_event_items j
    join public.factory_finished_good_dispatch_batch_allocations a on a.id=j.lot_id where j.event_id=p_event
  ) order by b.id for update;
  perform 1 from public.factory_finished_goods f where f.id in (
    select i.sku_id from factory_agent_programme.trade_event_items j
    join factory_agent_programme.trade_order_items i on i.id=j.order_item_id where j.event_id=p_event
  ) order by f.id for update;
  for v_row in
    select j.id event_item_id,j.quantity,a.batch_balance_id,a.storage_location_id,a.expiry_date,a.batch_no,
      i.sku_id,f.product_name,coalesce(f.packaging_type,f.uom,'Pack') uom
    from factory_agent_programme.trade_event_items j
    join factory_agent_programme.trade_order_items i on i.id=j.order_item_id and i.order_id=p_order.id
    join public.factory_finished_good_dispatch_batch_allocations a on a.id=j.lot_id
    join public.factory_finished_good_dispatch_items d on d.id=a.dispatch_item_id and d.dispatch_id=p_order.dispatch_id
    join public.factory_finished_goods f on f.id=i.sku_id
    where j.event_id=p_event order by i.sku_id,a.batch_balance_id
  loop
    if v_row.expiry_date<factory_agent_programme.business_day(p_at) or not exists (
      select from public.factory_storage_locations where id=v_row.storage_location_id and status='active' and is_storage_location
    ) then
      raise exception using errcode='55000',message='Expired stock or unavailable storage cannot be restocked.';
    end if;
    -- Match the warehouse batch and aggregate mutation order and append to its
    -- existing movement ledger. No replacement batch or duplicate stock row.
    update public.factory_finished_good_batch_balances set current_balance=current_balance+v_row.quantity,updated_at=p_at
      where id=v_row.batch_balance_id and finished_good_id=v_row.sku_id
      and storage_location_id=v_row.storage_location_id and batch_no=v_row.batch_no
      and expiry_date is not distinct from v_row.expiry_date;
    if not found then raise exception using errcode='55000',message='The original warehouse batch is unavailable.'; end if;
    perform public.factory_adjust_finished_good_balance(v_row.sku_id,v_row.quantity);
    insert into public.factory_product_stock_movements(finished_good_id,product_name,movement_type,quantity,uom,
      reference_type,reference_id,reference_no,movement_date,notes,created_by,finished_good_batch_balance_id)
    values(v_row.sku_id,v_row.product_name,'Agent Return',v_row.quantity,v_row.uom,'factory_agent_return',p_event,
      p_order.number,factory_agent_programme.business_day(p_at),'Verified Agentship batch return.',p_actor,v_row.batch_balance_id)
    returning id into v_movement;
    update factory_agent_programme.trade_event_items set return_movement_id=v_movement where id=v_row.event_item_id;
  end loop;
  for v_sku in select distinct i.sku_id from factory_agent_programme.trade_event_items j
    join factory_agent_programme.trade_order_items i on i.id=j.order_item_id where j.event_id=p_event
  loop
    if abs(
      (select current_balance from public.factory_finished_goods where id=v_sku) -
      (select coalesce(sum(current_balance),0) from public.factory_finished_good_batch_balances where finished_good_id=v_sku)
    )>0.0001 then
      raise exception using errcode='55000',message='Reconcile Factory warehouse stock before restocking this return.';
    end if;
  end loop;
end;
$$;

create function factory_agent_programme.trade_review_event(
  p_order factory_agent_programme.trade_orders,p_action text,p_event uuid,p_data jsonb,p_actor uuid,p_at timestamptz
)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_event factory_agent_programme.trade_events;
  v_decision boolean;
  v_day date := factory_agent_programme.business_day(p_at);
  v_cycle text;
  v_due date;
begin
  if jsonb_typeof(p_data->'approve') is distinct from 'boolean' then
    raise exception using errcode='22023',message='Choose approve or reject.';
  end if;
  v_decision := (p_data->>'approve')::boolean;
  select * into v_event from factory_agent_programme.trade_events where order_id=p_order.id and id=p_event for update;
  if not found or v_event.status<>'submitted' or not (
    (p_action='order_return_review' and v_event.kind='return' and p_order.mode in ('wholesale','referral') and p_order.status='delivered')
    or (p_action='consignment_sale_review' and v_event.kind='sale' and p_order.mode='consignment' and p_order.status='received')
    or (p_action='consignment_disposition_review' and v_event.kind in ('return','damage','loss')
      and p_order.mode='consignment' and p_order.status='received')
  ) then
    raise exception using errcode='55000',message='This declaration is unavailable for review.';
  end if;
  if v_decision and v_event.kind='sale' then
    select settings->>'settlement_cycle' into v_cycle from factory_agent_programme.policies where id=p_order.policy_id;
    v_due := case v_cycle when 'weekly' then v_day+7 when 'fortnightly' then v_day+14
      else (v_day+interval '1 month')::date end;
  elsif v_decision and v_event.kind='return' and
     coalesce((p_data->>'restock')::boolean,p_order.mode='consignment') then
    perform factory_agent_programme.trade_restock(p_order,p_event,p_actor,p_at);
  end if;
  if v_decision and v_event.kind='return' and p_order.mode='consignment'
    and p_data->'restock'='false'::jsonb and coalesce(length(btrim(p_data->>'reason')),0)=0 then
    raise exception using errcode='22023',message='Explain why the returned stock cannot be restocked.';
  end if;
  update factory_agent_programme.trade_events set status=case when v_decision then 'approved' else 'rejected' end,
    reviewed_at=p_at,reviewed_by=p_actor,due_date=v_due where id=p_event;
end;
$$;

create function factory_agent_programme.trade_create_statement(p_programme uuid,p_data jsonb,p_actor uuid)
returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_ids uuid[];
  v_agent uuid := (p_data->>'agent_id')::uuid;
  v_line_count integer;
  v_amount numeric;
  v_due date;
  v_instructions text;
  v_id uuid;
begin
  if jsonb_typeof(p_data->'event_ids') is distinct from 'array' or v_agent is null then
    raise exception using errcode='22023',message='Select an agent and their confirmed sales.';
  end if;
  if jsonb_array_length(p_data->'event_ids') not between 1 and 100 then
    raise exception using errcode='22023',message='Select 1 to 100 confirmed sales.';
  end if;
  select array_agg(distinct value::uuid) into v_ids from jsonb_array_elements_text(p_data->'event_ids');
  select count(*),sum(e.amount),min(e.due_date) into v_line_count,v_amount,v_due
  from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
    where o.programme_id=p_programme and o.agent_id=v_agent and o.mode='consignment'
    and e.id=any(v_ids) and e.kind='sale' and e.status='approved' and e.settlement_id is null;
  if v_line_count<>jsonb_array_length(p_data->'event_ids') then
    raise exception using errcode='55000',message='One or more sales are unavailable for settlement.';
  end if;
  select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  insert into factory_agent_programme.trade_settlements(programme_id,agent_id,number,amount,due_date,payment_instructions,created_by)
  values(p_programme,v_agent,'ASS-' || nextval('factory_agent_programme.trade_settlement_number'),v_amount,v_due,v_instructions,p_actor)
  returning id into v_id;
  update factory_agent_programme.trade_events set settlement_id=v_id where id=any(v_ids);
  return v_id;
end;
$$;

create view factory_agent_programme.trade_earnings as
select o.programme_id,o.agent_id,o.mode,i.id source_id,greatest(o.delivered_at,p.reviewed_at) eligible_at,
  (i.quantity-coalesce(r.quantity,0))::numeric quantity_packs,
  ((i.quantity-coalesce(r.quantity,0))*i.unit_price)::numeric net_product_amount,o.policy_id,i.price_snapshot
from factory_agent_programme.trade_orders o
join factory_agent_programme.trade_order_items i on i.order_id=o.id
join factory_agent_programme.trade_payments p on p.order_id=o.id and p.status='verified'
left join lateral (
  select sum(j.quantity) quantity from factory_agent_programme.trade_event_items j
  join factory_agent_programme.trade_events e on e.id=j.event_id
  where j.order_item_id=i.id and e.kind='return' and e.status='approved'
) r on true
where o.mode in ('wholesale','referral') and o.status='delivered' and o.delivered_at is not null
  and i.quantity>coalesce(r.quantity,0)
union all
select o.programme_id,o.agent_id,o.mode,j.id source_id,greatest(e.reviewed_at,s.settled_at),
  j.quantity::numeric,(j.quantity*i.unit_price)::numeric,o.policy_id,i.price_snapshot
from factory_agent_programme.trade_orders o
join factory_agent_programme.trade_events e on e.order_id=o.id
join factory_agent_programme.trade_event_items j on j.event_id=e.id
join factory_agent_programme.trade_order_items i on i.id=j.order_item_id
join factory_agent_programme.trade_settlements s on s.id=e.settlement_id and s.status='settled'
where o.mode='consignment' and e.kind='sale' and e.status='approved';
revoke all on factory_agent_programme.trade_lots,factory_agent_programme.trade_exposure,factory_agent_programme.trade_earnings
from public,anon,authenticated,service_role;

create function factory_agent_programme.trade_read(p_programme uuid,p_agent uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  v_admin boolean := p_agent is null;
  v_scope uuid := coalesce(p_agent,(p_data->>'agent_id')::uuid);
  v_id uuid := (p_data->>'id')::uuid;
  v_after uuid := (p_data->>'after')::uuid;
  v_after_at timestamptz;
  v_limit integer := coalesce((p_data->>'limit')::int,50);
  v_mode text := p_data->>'mode';
  v_order factory_agent_programme.trade_orders;
  v_now timestamptz := clock_timestamp();
  v_today date := factory_agent_programme.business_day(v_now);
  v_items jsonb;
  v_result jsonb;
  v_next uuid;
  v_overdue numeric;
  v_exposure numeric;
  v_cap integer;
  v_expiring bigint;
  v_expired bigint;
begin
  if v_limit not between 1 and 100 then raise exception using errcode='22023',message='Choose a page size from 1 to 100.'; end if;
  if p_action in ('order_detail','consignment_detail','trade_dispatch_candidates') then
    select * into v_order from factory_agent_programme.trade_orders where id=v_id and programme_id=p_programme
      and (v_scope is null or agent_id=v_scope);
    if not found or (p_action='order_detail' and v_order.mode='consignment')
      or (p_action='consignment_detail' and v_order.mode<>'consignment') then
      raise exception using errcode='P0002',message='The requested record is unavailable.';
    end if;
    if p_action='trade_dispatch_candidates' then
      if not v_admin or not public.current_user_has_permission('factory_finished_goods_dispatch.view') then
        raise exception using errcode='42501',message='Factory Warehouse Dispatch view access is required.';
      end if;
      select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',d.id,'number',d.dispatch_no,
        'dispatch_date',d.dispatch_date,'completed_at',d.completed_at) order by d.completed_at desc),'[]'::jsonb))
      into v_result from (
        select * from public.factory_finished_good_dispatches d where d.customer_id=v_order.customer_id
        and d.status='completed' and btrim(d.reference_no)=v_order.number and d.completed_at>=v_order.created_at
        and not exists (select from public.factory_finished_good_dispatch_reversals r where r.dispatch_id=d.id)
        and not exists (select from factory_agent_programme.trade_orders o where o.dispatch_id=d.id)
        order by d.completed_at desc limit 25
      ) d;
      return v_result;
    end if;
    return factory_agent_programme.trade_order_json(v_id,v_admin);
  elsif p_action='consignment_settlement_detail' then
    if not exists (select from factory_agent_programme.trade_settlements s
      where programme_id=p_programme and id=v_id and (v_scope is null or s.agent_id=v_scope)) then
      raise exception using errcode='P0002',message='The requested statement is unavailable.';
    end if;
    return factory_agent_programme.trade_settlement_json(v_id,v_admin);
  elsif p_action='trade_payment_instructions' then
    return jsonb_build_object('instructions',(select payment_instructions from factory_agent_programme.trade_terms where programme_id=p_programme));
  end if;

  if p_action in ('consignment_list','trade_overview') then
    select coalesce(sum(quantity),0) into v_exposure from factory_agent_programme.trade_exposure
      where programme_id=p_programme and (v_scope is null or agent_id=v_scope);
    select coalesce(sum(e.amount),0) into v_overdue
      from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
      left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
      where o.programme_id=p_programme and (v_scope is null or o.agent_id=v_scope)
        and e.kind='sale' and e.status='approved' and s.settled_at is null and e.due_date<v_today;
    select count(*) filter (where l.expiry_date between v_today and v_today+30),
      count(*) filter (where l.expiry_date<v_today)
    into v_expiring,v_expired
    from factory_agent_programme.trade_lots l join factory_agent_programme.trade_orders o on o.id=l.order_id
    where o.programme_id=p_programme and (v_scope is null or o.agent_id=v_scope)
      and o.mode='consignment' and o.status='received' and l.custody_quantity>0;
    if v_scope is not null then
      select coalesce(case when a.status='active' and a.consignment_approval='approved'
        and p.settings->>'consignment_eligibility'='approved_only'
        then least((t.value->>'consignment_limit_packs')::int,a.consignment_limit_packs) end,0)
      into v_cap from factory_agent_programme.agents a
      cross join lateral factory_agent_programme.applicable_policy(p_programme,v_now) p
      left join lateral jsonb_array_elements(p.settings->'tiers') t on (
        t.value->>'key'=a.tier_key or (a.tier_key is null and (t.value->>'minimum_packs')::int=0)
      ) and t.value is not null
      where a.programme_id=p_programme and a.id=v_scope;
    end if;
  end if;

  if p_action in ('order_list','consignment_list') then
    if v_mode is not null and (p_action<>'order_list' or v_mode not in ('wholesale','referral')) then
      raise exception using errcode='22023',message='Choose a valid order mode.';
    end if;
    if v_after is not null then
      select created_at into v_after_at from factory_agent_programme.trade_orders
      where programme_id=p_programme and id=v_after and (v_scope is null or agent_id=v_scope)
        and (mode='consignment')=(p_action='consignment_list') and (v_mode is null or mode=v_mode);
      if not found then raise exception using errcode='22023',message='The requested page is unavailable.'; end if;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'status',o.status,'mode',o.mode,
      'agent_id',o.agent_id,'quantity',o.quantity,'amount',o.amount,'created_at',o.created_at,
      'payment_status',coalesce(o.payment_status,'unsubmitted'),'customer_name',case when v_admin then o.customer_name end)
      order by o.created_at desc,o.id desc) filter (where o.ordinal<=v_limit),'[]'::jsonb),
      (array_agg(o.id order by o.created_at desc,o.id desc) filter (where o.ordinal=v_limit and o.item_count>v_limit))[1]
    into v_items,v_next from (
      select o.id,o.number,o.status,o.mode,o.agent_id,o.quantity,o.amount,o.created_at,c.customer_name,
        (select p.status from factory_agent_programme.trade_payments p where p.order_id=o.id
          order by p.submitted_at desc,p.id desc limit 1) payment_status,
        row_number() over (order by o.created_at desc,o.id desc) ordinal,count(*) over () item_count
      from (select * from factory_agent_programme.trade_orders
        where programme_id=p_programme and (v_scope is null or agent_id=v_scope)
        and (mode='consignment')=(p_action='consignment_list') and (v_mode is null or mode=v_mode)
        and (v_after is null or (created_at,id)<(v_after_at,v_after))
        order by created_at desc,id desc limit v_limit+1) o
      join public.factory_customers c on c.id=o.customer_id
    ) o;
    return jsonb_build_object('items',v_items,'next_cursor',v_next) ||
      case when p_action='consignment_list' then jsonb_build_object('exposure_packs',v_exposure,
        'limit_packs',case when v_scope is not null then coalesce(v_cap,0) end,'overdue_amount',v_overdue,
        'expiring_lots',v_expiring,'expired_lots',v_expired)
      else '{}'::jsonb end;
  elsif p_action='consignment_settlement_list' then
    if v_after is not null then
      select created_at into v_after_at from factory_agent_programme.trade_settlements
        where programme_id=p_programme and id=v_after and (v_scope is null or agent_id=v_scope);
      if not found then raise exception using errcode='22023',message='The requested page is unavailable.'; end if;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'number',s.number,'status',s.status,'agent_id',s.agent_id,
      'amount',s.amount,'created_at',s.created_at,'due_date',s.due_date,
      'overdue',s.status='outstanding' and s.amount>0 and s.due_date<v_today,
      'payment_status',coalesce(s.payment_status,'unsubmitted')) order by s.created_at desc,s.id desc)
      filter (where s.ordinal<=v_limit),'[]'::jsonb),
      (array_agg(s.id order by s.created_at desc,s.id desc) filter (where s.ordinal=v_limit and s.item_count>v_limit))[1]
    into v_items,v_next from (
      select s.*,(select p.status from factory_agent_programme.trade_payments p where p.settlement_id=s.id
        order by p.submitted_at desc,p.id desc limit 1) payment_status,
        row_number() over (order by s.created_at desc,s.id desc) ordinal,count(*) over () item_count
      from (select * from factory_agent_programme.trade_settlements
        where programme_id=p_programme and (v_scope is null or agent_id=v_scope)
        and (v_after is null or (created_at,id)<(v_after_at,v_after))
        order by created_at desc,id desc limit v_limit+1) s
    ) s;
    return jsonb_build_object('items',v_items,'next_cursor',v_next);
  elsif p_action='consignment_settlement_candidates' and v_admin then
    select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',e.id,'agent_id',e.agent_id,
      'agent_name',e.agent_name,'amount',e.amount,'due_date',e.due_date,'confirmed_at',e.reviewed_at,
      'order_id',e.order_id,'order_number',e.order_number,'quantity',e.quantity) order by e.due_date,e.id),'[]'::jsonb))
    into v_result from (
      select e.id,o.agent_id,coalesce(a.profile->>'business_name',a.profile->>'contact_name',c.customer_name) agent_name,
        e.amount,e.due_date,e.reviewed_at,o.id order_id,o.number order_number,
        (select sum(i.quantity) from factory_agent_programme.trade_event_items i where i.event_id=e.id) quantity
      from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
      join factory_agent_programme.agents a on a.programme_id=o.programme_id and a.id=o.agent_id
      join public.factory_customers c on c.id=o.customer_id
      where o.programme_id=p_programme and (v_scope is null or o.agent_id=v_scope)
        and e.kind='sale' and e.status='approved' and e.settlement_id is null
      order by e.due_date,e.id limit 100
    ) e;
    return v_result;
  elsif p_action='trade_overview' then
    select jsonb_build_object(
      'orders_count',count(*) filter (where mode<>'consignment'),
      'pending_orders',count(*) filter (where mode<>'consignment' and status in ('submitted','approved','dispatched')),
      'completed_orders',count(*) filter (where mode<>'consignment' and status='delivered'),
      'pending_consignment_requests',count(*) filter (where mode='consignment' and status='submitted'),
      'net_sales',(select coalesce(sum(net_product_amount),0) from factory_agent_programme.trade_earnings
        where programme_id=p_programme and (v_scope is null or agent_id=v_scope)),
      'active_agents',(select count(*) from factory_agent_programme.agents where programme_id=p_programme
        and status='active' and (v_scope is null or id=v_scope)),
      'consignment_exposure_packs',v_exposure,'overdue_amount',v_overdue,
      'expiring_lots',v_expiring,'expired_lots',v_expired,
      'overdue_settlements',(select count(*) from factory_agent_programme.trade_settlements
        where programme_id=p_programme and (v_scope is null or agent_id=v_scope)
        and status='outstanding' and amount>0 and due_date<v_today)
    ) into v_result from factory_agent_programme.trade_orders
      where programme_id=p_programme and (v_scope is null or agent_id=v_scope);
    return v_result || (
      select jsonb_build_object('pending_sales',count(*) filter (where e.kind='sale' and e.status='submitted'),
        'pending_dispositions',count(*) filter (where e.kind in ('return','damage','loss') and e.status='submitted'),
        'outstanding_settlement_amount',coalesce(sum(e.amount) filter
          (where e.kind='sale' and e.status='approved' and s.settled_at is null),0))
      from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
      left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
      where o.programme_id=p_programme and (v_scope is null or o.agent_id=v_scope)
    );
  end if;
  raise exception using errcode='22023',message='Choose a valid Agentship query.';
end;
$$;

create function factory_agent_programme.trade_write(
  p_programme uuid,p_agent uuid,p_actor uuid,p_action text,p_data jsonb,p_request uuid,p_at timestamptz
)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_order factory_agent_programme.trade_orders;
  v_settlement factory_agent_programme.trade_settlements;
  v_agent factory_agent_programme.agents;
  v_policy factory_agent_programme.policies;
  v_payment factory_agent_programme.trade_payments;
  v_admin boolean := p_actor is not null;
  v_id uuid := (p_data->>'id')::uuid;
  v_event uuid;
  v_reason text := nullif(btrim(p_data->>'reason'),'');
  v_instructions text := nullif(btrim(p_data->>'instructions'),'');
  v_decision boolean := coalesce((p_data->>'approve')::boolean,true);
begin
  if coalesce(length(v_reason),0)>1000 then
    raise exception using errcode='22023',message='Enter a reason of at most 1,000 characters.';
  end if;
  if p_action in ('order_submit','consignment_request') and not v_admin then
    v_id := factory_agent_programme.submit_trade(p_programme,p_agent,
      case when p_action='order_submit' then 'wholesale' else 'consignment' end,
      p_request,jsonb_build_object('items',p_data->'items'));
    return factory_agent_programme.trade_order_json(v_id,false);
  elsif p_action='trade_payment_instructions_update' and v_admin then
    if coalesce(length(v_instructions),0) not between 1 and 2000 then
      raise exception using errcode='22023',message='Enter payment instructions of 1 to 2,000 characters.';
    end if;
    insert into factory_agent_programme.trade_terms(programme_id,payment_instructions,updated_by,updated_at)
    values(p_programme,v_instructions,p_actor,p_at)
    on conflict(programme_id) do update set payment_instructions=excluded.payment_instructions,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at;
    return jsonb_build_object('instructions',v_instructions);
  elsif p_action='consignment_settlement_create' and v_admin then
    v_id := factory_agent_programme.trade_create_statement(p_programme,p_data,p_actor);
    return factory_agent_programme.trade_settlement_json(v_id,true);
  elsif p_action in ('consignment_settlement_payment','consignment_settlement_verify_payment') then
    select * into v_settlement from factory_agent_programme.trade_settlements where programme_id=p_programme and id=v_id
      and (v_admin or agent_id=p_agent) for update;
    if not found then raise exception using errcode='P0002',message='The requested statement is unavailable.'; end if;
    if p_action='consignment_settlement_payment' and not v_admin then
      perform factory_agent_programme.trade_save_payment(p_programme,null,v_id,p_request,p_data);
    elsif p_action='consignment_settlement_verify_payment' and v_admin and v_settlement.status='outstanding' then
      update factory_agent_programme.trade_payments set status=case when v_decision then 'verified' else 'rejected' end,
        reviewed_at=p_at,reviewed_by=p_actor where settlement_id=v_id and status='submitted';
      if not found then raise exception using errcode='55000',message='No submitted payment is available for review.'; end if;
      if v_decision then update factory_agent_programme.trade_settlements set status='settled',settled_at=p_at where id=v_id; end if;
    else raise exception using errcode='55000',message='The statement is unavailable for this action.'; end if;
    return factory_agent_programme.trade_settlement_json(v_id,v_admin);
  end if;

  select * into v_order from factory_agent_programme.trade_orders where programme_id=p_programme and id=v_id
    and (v_admin or agent_id=p_agent) for update;
  if not found or (v_order.mode='consignment') is distinct from (p_action like 'consignment_%') then
    raise exception using errcode='P0002',message='The requested record is unavailable.';
  end if;
  select * into v_payment from factory_agent_programme.trade_payments where order_id=v_id
    order by submitted_at desc,id desc limit 1;
  if p_action in ('order_approve','consignment_approve') and v_admin and v_order.status='submitted' then
    v_agent := factory_agent_programme.trade_require_membership(p_programme,v_order.agent_id,p_at);
    if v_order.mode='consignment' then
      v_policy := factory_agent_programme.applicable_policy(p_programme,p_at);
      perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,0,p_at);
    end if;
    update factory_agent_programme.trade_orders set status='approved',updated_at=p_at where id=v_id;
  elsif p_action in ('order_reject','consignment_reject') and v_admin and v_order.status='submitted' then
    if v_reason is null then raise exception using errcode='22023',message='Enter a reason for rejection.'; end if;
    update factory_agent_programme.trade_orders set status='rejected',updated_at=p_at where id=v_id;
  elsif p_action in ('order_cancel','consignment_cancel') and v_order.status in ('submitted','approved')
    and (v_admin or v_order.mode<>'referral') then
    if v_payment.status='verified' then
      if not v_admin then
        raise exception using errcode='55000',message='A verified payment requires an Admin refund record before cancellation.';
      end if;
      if coalesce(length(btrim(p_data->>'refund_reference')),0) not between 1 and 160 or v_reason is null then
        raise exception using errcode='22023',message='Record the refund reference and reason before cancelling.';
      end if;
      insert into factory_agent_programme.trade_events(order_id,kind,status,reason,amount,reviewed_at,reviewed_by)
      values(v_id,'refund','approved',btrim(p_data->>'refund_reference')||' · '||v_reason,v_order.amount,p_at,p_actor);
    elsif v_payment.status='submitted' then
      if not v_admin then
        raise exception using errcode='55000',message='An Admin must review the submitted payment before cancellation.';
      end if;
      update factory_agent_programme.trade_payments set status='rejected',reviewed_at=p_at,reviewed_by=p_actor where id=v_payment.id;
    end if;
    update factory_agent_programme.trade_orders set status='cancelled',updated_at=p_at where id=v_id;
  elsif p_action='order_payment' and not v_admin and v_order.mode='wholesale' then
    perform factory_agent_programme.trade_save_payment(p_programme,v_id,null,p_request,p_data);
  elsif p_action='order_verify_payment' and v_admin and v_order.status='approved' and v_payment.status='submitted' then
    update factory_agent_programme.trade_payments set status=case when v_decision then 'verified' else 'rejected' end,
      reviewed_at=p_at,reviewed_by=p_actor where id=v_payment.id;
  elsif p_action in ('order_dispatch_link','consignment_dispatch_link') and v_admin and v_order.status in ('approved','dispatched') then
    if v_order.status='approved' then
      if v_order.mode='consignment' then
        v_agent := factory_agent_programme.trade_require_membership(p_programme,v_order.agent_id,p_at);
        v_policy := factory_agent_programme.applicable_policy(p_programme,p_at);
        perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,0,p_at);
      elsif v_payment.status is distinct from 'verified' then
        raise exception using errcode='55000',message='Verify payment before linking dispatch.';
      end if;
    end if;
    perform factory_agent_programme.trade_link_dispatch(v_order,(p_data->>'dispatch_id')::uuid);
  elsif p_action='order_deliver' and v_admin and v_order.status='dispatched' then
    update factory_agent_programme.trade_orders set status='delivered',delivered_at=p_at,updated_at=p_at where id=v_id;
  elsif p_action='consignment_receive' and v_order.status='dispatched' then
    update factory_agent_programme.trade_orders set status='received',received_at=p_at,updated_at=p_at where id=v_id;
  elsif p_action='order_return_request' and v_order.status='delivered' and (v_admin or v_order.mode='wholesale') then
    v_event := factory_agent_programme.trade_declare(v_order,'return',p_data);
  elsif p_action='consignment_sale_declare' and not v_admin and v_order.status='received' then
    v_event := factory_agent_programme.trade_declare(v_order,'sale',p_data);
  elsif p_action='consignment_disposition_request' and v_order.status='received'
    and p_data->>'kind' in ('return','damage','loss') then
    v_event := factory_agent_programme.trade_declare(v_order,p_data->>'kind',p_data);
  elsif p_action in ('order_return_review','consignment_sale_review','consignment_disposition_review') and v_admin then
    v_event := coalesce((p_data->>'event_id')::uuid,(p_data->>'adjustment_id')::uuid);
    perform factory_agent_programme.trade_review_event(v_order,p_action,v_event,p_data,p_actor,p_at);
  elsif p_action='consignment_close' and v_admin and v_order.status='received' then
    if exists (select from factory_agent_programme.trade_lots where order_id=v_id and custody_quantity>0)
      or exists (select from factory_agent_programme.trade_events e
        left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
        where e.order_id=v_id and (e.status='submitted' or (e.kind='sale' and e.status='approved' and s.settled_at is null))) then
      raise exception using errcode='55000',message='Reconcile remaining stock and outstanding sales before closing.';
    end if;
    update factory_agent_programme.trade_orders set status='closed',updated_at=p_at where id=v_id;
  else
    raise exception using errcode='55000',message='This action is unavailable for the current state.';
  end if;
  return factory_agent_programme.trade_order_json(v_id,v_admin) ||
    case when v_event is not null then jsonb_build_object('event_id',v_event) else '{}'::jsonb end;
end;
$$;

create function factory_agent_programme.trade_call(
  p_programme uuid,p_agent uuid,p_actor uuid,p_action text,p_data jsonb
)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_request uuid;
  v_receipt factory_agent_programme.trade_requests;
  v_now timestamptz;
  v_result jsonb;
  v_read boolean := p_action in ('order_list','order_detail','consignment_list','consignment_detail','trade_overview',
    'trade_payment_instructions','consignment_settlement_list','consignment_settlement_detail',
    'consignment_settlement_candidates','trade_dispatch_candidates');
  v_scope text := case when p_agent is not null then 'agent' else 'admin' end;
  v_actor uuid := coalesce(p_agent,p_actor);
begin
  if (p_agent is null)=(p_actor is null) or (p_agent is not null and p_action not in (
    'order_list','order_detail','order_submit','order_payment','order_cancel','order_return_request',
    'consignment_list','consignment_detail','consignment_request','consignment_receive','consignment_cancel',
    'consignment_sale_declare','consignment_disposition_request','consignment_settlement_list',
    'consignment_settlement_detail','consignment_settlement_payment','trade_overview','trade_payment_instructions'
  )) then raise exception using errcode='42501',message='This account cannot perform the transaction action.'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>20000 then
    raise exception using errcode='22023',message='Enter a valid transaction request.';
  end if;
  if v_read then
    if not exists (select from factory_agent_programme.programmes where id=p_programme) then
      raise exception using errcode='P0002',message='The programme is unavailable.';
    end if;
    if p_agent is not null then
      perform factory_agent_programme.trade_require_membership(p_programme,p_agent,clock_timestamp());
    end if;
    return factory_agent_programme.trade_read(p_programme,p_agent,p_action,p_data);
  end if;
  v_request := (p_data->>'request_id')::uuid;
  if v_request is null then raise exception using errcode='22023',message='The request ID is required.'; end if;
  -- Shares the programme lock with policy publication, agreement review and
  -- membership changes. Exposure and receivable transitions serialize here.
  perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  if not found then raise exception using errcode='P0002',message='The programme is unavailable.'; end if;
  v_now := clock_timestamp();
  if p_agent is not null then perform factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now); end if;
  select * into v_receipt from factory_agent_programme.trade_requests where programme_id=p_programme and request_id=v_request;
  if found then
    if (v_receipt.actor_id,v_receipt.actor_scope,v_receipt.action,v_receipt.payload) is distinct from
      (v_actor,v_scope,p_action,p_data) then
      raise exception using errcode='55000',message='The request ID has already been used.';
    end if;
    return v_receipt.result;
  end if;
  v_result := factory_agent_programme.trade_write(p_programme,p_agent,p_actor,p_action,p_data,v_request,v_now);
  insert into factory_agent_programme.trade_requests(programme_id,request_id,actor_id,actor_scope,action,payload,result)
  values(p_programme,v_request,v_actor,v_scope,p_action,p_data,v_result);
  insert into public.audit_logs(action,module,user_id,description,metadata)
  values('factory_agentship_'||p_action,'factory_agentship',case when p_actor is not null then auth.uid() end,
    'Agentship transaction recorded',jsonb_build_object('programme_id',p_programme,'actor_employee_id',p_actor,
      'agent_id',p_agent,'record_id',v_result->>'id','event_id',v_result->>'event_id',
      'state',v_result->>'status','request_id',v_request,'reason',nullif(btrim(p_data->>'reason'),'')));
  return v_result;
end;
$$;

create function factory_agent_programme.trade_command(p_programme uuid,p_agent uuid,p_action text,p_data jsonb)
returns jsonb language sql set search_path=pg_catalog,pg_temp as $$
  select factory_agent_programme.trade_call(p_programme,p_agent,null,p_action,p_data);
$$;

create function public.factory_agentship_trade_admin(p_programme uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_actor uuid := factory_agent_programme.require_agent_admin(p_action not in (
    'order_list','order_detail','consignment_list','consignment_detail','trade_overview','trade_payment_instructions',
    'consignment_settlement_list','consignment_settlement_detail','consignment_settlement_candidates','trade_dispatch_candidates'));
begin
  return factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data);
end;
$$;

-- The exact verified portal subject is bound by the gateway before it delegates.
do $revoke$
declare v_function regprocedure;
begin
  for v_function in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='factory_agent_programme' and (p.proname like 'trade\_%' escape '\' or p.proname='submit_trade')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',v_function);
  end loop;
end;
$revoke$;
revoke all on function public.factory_agentship_trade_admin(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.factory_agentship_trade_admin(uuid,text,jsonb) to authenticated;

notify pgrst,'reload schema';
