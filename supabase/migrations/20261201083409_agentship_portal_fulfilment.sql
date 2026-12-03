create table factory_agent_programme.fulfilment_settings (
  programme_id uuid primary key references factory_agent_programme.programmes(id),
  delivery_rule text check (delivery_rule in ('free','fixed','manual')),
  fixed_fee numeric(14,2) check (fixed_fee>0),
  pickup_location_id uuid references public.factory_storage_locations(id),
  pickup_address text,
  pickup_hours text,
  pickup_contact text,
  pickup_instructions text,
  revision int not null default 1,
  updated_by uuid not null references public.employees(id),
  check ((delivery_rule is not distinct from 'fixed')=(fixed_fee is not null)),
  check (pickup_location_id is null or num_nonnulls(pickup_address,pickup_hours,pickup_contact)=3)
);
create table factory_agent_programme.trade_fulfilments (
  order_id uuid primary key references factory_agent_programme.trade_orders(id),
  snapshot jsonb not null,
  delivery_fee numeric(14,2) check (delivery_fee>=0),
  confirmed_by uuid references public.employees(id),
  confirmed_at timestamptz
);
create table factory_agent_programme.saved_delivery_addresses (
  programme_id uuid not null,
  agent_id uuid not null,
  address jsonb not null,
  last_used_at timestamptz not null default clock_timestamp(),
  primary key(programme_id,agent_id,address),
  foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id)
);
alter table factory_agent_programme.trade_payments add column rejection_reason text;
create table factory_agent_programme.trade_payment_slips (
  payment_id uuid primary key references factory_agent_programme.trade_payments(id),
  mime text not null check(mime in ('image/jpeg','image/png','application/pdf')),
  content bytea not null check(octet_length(content) between 5 and 1048576)
);
alter table factory_agent_programme.fulfilment_settings enable row level security;
alter table factory_agent_programme.trade_fulfilments enable row level security;
alter table factory_agent_programme.saved_delivery_addresses enable row level security;
alter table factory_agent_programme.trade_payment_slips enable row level security;
revoke all on factory_agent_programme.fulfilment_settings,factory_agent_programme.trade_fulfilments,
  factory_agent_programme.saved_delivery_addresses,factory_agent_programme.trade_payment_slips from public,anon,authenticated,service_role;

create function factory_agent_programme.fulfilment_options(p_programme uuid,p_agent uuid default null)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
select jsonb_build_object('delivery', case when s.delivery_rule is not null then
    jsonb_build_object('rule',s.delivery_rule,'fixed_fee',s.fixed_fee) end,
  'pickup', case when l.id is not null then jsonb_build_object('location_id',l.id,'name',l.location_name,
    'address',s.pickup_address,'hours',s.pickup_hours,'contact',s.pickup_contact,'instructions',s.pickup_instructions) end,
  'addresses', case when p_agent is not null then coalesce((select jsonb_agg(a.address order by a.last_used_at desc)
    from (select address,last_used_at from factory_agent_programme.saved_delivery_addresses
      where programme_id=p_programme and agent_id=p_agent order by last_used_at desc limit 10) a),'[]'::jsonb)
    else '[]'::jsonb end)
from (select p_programme as programme_id) g
left join factory_agent_programme.fulfilment_settings s using(programme_id)
left join public.factory_storage_locations l on l.id=s.pickup_location_id and l.status='active';
$$;

create function public.factory_agentship_fulfilment_settings(p_programme uuid,p_changes jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid := factory_agent_programme.require_admin(p_changes is not null);
  current_settings factory_agent_programme.fulfilment_settings;
  rule text := nullif(p_changes->>'delivery_rule','');
  fee numeric := (p_changes->>'fixed_fee')::numeric;
  pickup uuid := (p_changes->>'pickup_location_id')::uuid;
  address text := nullif(btrim(p_changes->>'pickup_address'),'');
  hours text := nullif(btrim(p_changes->>'pickup_hours'),'');
  contact text := nullif(btrim(p_changes->>'pickup_contact'),'');
  instructions text := nullif(btrim(p_changes->>'pickup_instructions'),'');
begin
  if not exists(select from factory_agent_programme.programmes where id=p_programme) then
    raise exception using errcode='P0002',message='Programme unavailable.';
  end if;
  if p_changes is not null then
    perform 1 from factory_agent_programme.programmes where id=p_programme for update;
    select * into current_settings from factory_agent_programme.fulfilment_settings where programme_id=p_programme;
    if coalesce(current_settings.revision,0) is distinct from (p_changes->>'revision')::int then
      raise exception using errcode='55000',message='Fulfilment settings changed. Reload before saving.';
    end if;
    if (rule is not null and rule not in ('free','fixed','manual'))
      or (rule is not distinct from 'fixed' and (not coalesce(factory_agent_programme.valid_number(p_changes->'fixed_fee',0.01,999999,2),false)))
      or (rule is distinct from 'fixed' and fee is not null)
      or (pickup is not null and (num_nonnulls(address,hours,contact)<>3 or not exists(
        select from public.factory_storage_locations where id=pickup and status='active')))
      or length(address)>500 or length(hours)>200 or length(contact)>160 or length(instructions)>500 then
      raise exception using errcode='22023',message='Enter a valid delivery rule and complete pickup details for an active Factory Location.';
    end if;
    insert into factory_agent_programme.fulfilment_settings(programme_id,delivery_rule,fixed_fee,pickup_location_id,
      pickup_address,pickup_hours,pickup_contact,pickup_instructions,updated_by)
    values(p_programme,rule,fee,pickup,address,hours,contact,instructions,actor)
    on conflict(programme_id) do update set delivery_rule=excluded.delivery_rule,fixed_fee=excluded.fixed_fee,
      pickup_location_id=excluded.pickup_location_id,pickup_address=excluded.pickup_address,pickup_hours=excluded.pickup_hours,
      pickup_contact=excluded.pickup_contact,pickup_instructions=excluded.pickup_instructions,
      revision=factory_agent_programme.fulfilment_settings.revision+1,updated_by=actor;
    insert into public.audit_logs(user_id,action,module,description,metadata)
    values(auth.uid(),'factory_agentship_fulfilment_settings','factory_agentship','Programme fulfilment settings updated',
      jsonb_build_object('programme_id',p_programme,'actor_employee_id',actor));
  end if;
  select * into current_settings from factory_agent_programme.fulfilment_settings where programme_id=p_programme;
  return coalesce(to_jsonb(current_settings),'{}')||jsonb_build_object('revision',coalesce(current_settings.revision,0),
    'locations',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',location_name) order by location_name),'[]')
      from public.factory_storage_locations where status='active'));
end;
$$;

create function factory_agent_programme.resolve_fulfilment(p_programme uuid,p_agent uuid,p_mode text,p_input jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  options jsonb := factory_agent_programme.fulfilment_options(p_programme,null);
  method text := p_input->>'method';
  address jsonb := p_input->'address';
  normal jsonb;
  rule text;
begin
  if p_mode='referral' then return null; end if;
  -- Historical clients and unconfigured programmes retain the original order contract.
  if p_input is null and not exists(select from factory_agent_programme.fulfilment_settings where programme_id=p_programme) then
    return null;
  end if;
  if jsonb_typeof(p_input) is distinct from 'object' or method is null or method not in ('delivery','pickup') then
    raise exception using errcode='22023',message='Choose Delivery or Self Pickup.';
  end if;
  if method='pickup' then
    if options->>'pickup' is null then raise exception using errcode='22023',message='Self Pickup is not available for this programme.'; end if;
    return jsonb_build_object('method','pickup','pickup',options->'pickup','delivery_fee',0);
  end if;
  rule:=options#>>'{delivery,rule}';
  if rule is null then raise exception using errcode='22023',message='Delivery is not available for this programme.'; end if;
  if jsonb_typeof(address) is distinct from 'object'
    or exists(select from jsonb_each(case when jsonb_typeof(address)='object' then address else '{}'::jsonb end) a where jsonb_typeof(a.value)<>'string')
    or address-array['recipient','phone','line1','line2','city','state','postcode']<>'{}'::jsonb
    or coalesce(length(btrim(address->>'recipient')),0) not between 1 and 120
    or not coalesce((address->>'phone')~'^[+0-9() .-]{6,32}$',false)
    or coalesce(length(btrim(address->>'line1')),0) not between 1 and 160 or length(address->>'line2')>160
    or coalesce(length(btrim(address->>'city')),0) not between 1 and 80
    or coalesce(length(btrim(address->>'state')),0) not between 1 and 80
    or not coalesce((address->>'postcode')~'^[0-9]{5}$',false) then
    raise exception using errcode='22023',message='Enter a complete Malaysian delivery address, recipient and phone.';
  end if;
  select jsonb_object_agg(k,btrim(v)) into normal from jsonb_each_text(address) as parts(k,v) where nullif(btrim(v),'') is not null;
  return jsonb_build_object('method','delivery','address',normal,'delivery_rule',rule,'delivery_fee',
    case rule when 'free' then 0 when 'fixed' then (options#>>'{delivery,fixed_fee}')::numeric end);
end;
$$;

create function factory_agent_programme.fulfilment_token(p_pricing text,p_snapshot jsonb)
returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when p_snapshot is null then p_pricing
    else encode(sha256(convert_to(p_pricing||p_snapshot::text,'UTF8')),'hex') end;
$$;

create function factory_agent_programme.order_payable(p_order uuid,p_product_amount numeric)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when f.order_id is not null and f.delivery_fee is null then null
    else p_product_amount+coalesce(f.delivery_fee,0) end
  from (values(p_order)) o(id) left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id;
$$;

create function factory_agent_programme.confirm_delivery_fee(p_order uuid,p_fee jsonb,p_actor uuid,p_at timestamptz)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if not coalesce(factory_agent_programme.valid_number(p_fee,0,999999,2),false) then
    raise exception using errcode='22023',message='Enter a valid delivery fee.';
  end if;
  update factory_agent_programme.trade_fulfilments set delivery_fee=(p_fee#>>'{}')::numeric,confirmed_by=p_actor,confirmed_at=p_at
    where order_id=p_order and delivery_fee is null and snapshot->>'delivery_rule'='manual';
  if not found then raise exception using errcode='55000',message='There is no pending delivery fee to confirm.'; end if;
end;
$$;

create function factory_agent_programme.read_payment_slip(p_programme uuid,p_agent uuid,p_payment uuid)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
  select jsonb_build_object('mime',f.mime,'content',encode(f.content,'base64')) into result
  from factory_agent_programme.trade_payment_slips f join factory_agent_programme.trade_payments p on p.id=f.payment_id
  left join factory_agent_programme.trade_orders o on o.id=p.order_id
  left join factory_agent_programme.trade_settlements s on s.id=p.settlement_id
  where p.id=p_payment and p.programme_id=p_programme and (p_agent is null or coalesce(o.agent_id,s.agent_id)=p_agent);
  if result is null then raise exception using errcode='P0002',message='Payment slip unavailable.'; end if;
  return result;
end;
$$;

revoke all on function public.factory_agentship_fulfilment_settings(uuid,jsonb),
 factory_agent_programme.fulfilment_options(uuid,uuid),factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb),
 factory_agent_programme.fulfilment_token(text,jsonb),factory_agent_programme.order_payable(uuid,numeric),
 factory_agent_programme.confirm_delivery_fee(uuid,jsonb,uuid,timestamptz),factory_agent_programme.read_payment_slip(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_fulfilment_settings(uuid,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION factory_agent_programme.submit_trade(p_programme uuid, p_agent uuid, p_mode text, p_request uuid, p_input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_agent factory_agent_programme.agents;
  v_policy factory_agent_programme.policies;
  v_order factory_agent_programme.trade_orders;
  v_existing factory_agent_programme.trade_orders;
  v_now timestamptz;
  v_customer uuid;
  v_instructions text;
  v_quote jsonb;
  v_lines jsonb;
  v_total integer;
  v_amount numeric;
  v_slug text;
  v_fulfilment jsonb;
begin
  if p_request is null or p_mode not in ('wholesale','consignment','referral') then
    raise exception using errcode='22023',message='Select a valid request ID, transaction type and product lines.';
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
  perform factory_agent_programme.checkout_customer(v_customer);
  if p_mode='referral' and (jsonb_typeof(p_input->'customer_snapshot') is distinct from 'object'
     or octet_length((p_input->'customer_snapshot')::text)>4000) then
    raise exception using errcode='22023',message='Enter a retail checkout contact and delivery address.';
  end if;
  select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  begin
    v_quote := factory_agent_programme.checkout_lines(p_programme,v_slug,v_agent.tier_key,p_mode,p_input->'items',v_now);
  exception when no_data_found then
    if not (p_input ? 'quote_token') then raise; end if;
    raise exception using errcode='PT409',message='An eligible product changed. Review the refreshed cart.',
      hint='checkout_quote_changed';
  end;
  begin
    v_fulfilment:=factory_agent_programme.resolve_fulfilment(p_programme,p_agent,p_mode,p_input->'fulfilment');
  exception when invalid_parameter_value then
    if not (p_input ? 'quote_token') then raise; end if;
    raise exception using errcode='PT409',message='Fulfilment options changed. Review them before submitting.',
      hint='checkout_quote_changed';
  end;
  v_lines := v_quote->'items';
  v_total := (v_quote->>'quantity')::int;
  v_amount := (v_quote->>'amount')::numeric;
  if p_input ? 'quote_token' and (p_input->>'quote_token' is distinct from
    factory_agent_programme.fulfilment_token(factory_agent_programme.checkout_token(v_policy,v_agent,p_mode,v_lines,v_instructions,v_now),v_fulfilment)) then
    raise exception using errcode='PT409',message='Your pricing or programme terms changed. Review them before submitting.',
      hint='checkout_quote_changed';
  end if;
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
  if v_fulfilment is not null then
    insert into factory_agent_programme.trade_fulfilments(order_id,snapshot,delivery_fee)
      values(v_order.id,v_fulfilment,(v_fulfilment->>'delivery_fee')::numeric);
    if v_fulfilment->>'method'='delivery' and p_input#>'{fulfilment,save_address}'='true'::jsonb then
      insert into factory_agent_programme.saved_delivery_addresses(programme_id,agent_id,address)
        values(p_programme,p_agent,v_fulfilment->'address')
        on conflict(programme_id,agent_id,address) do update set last_used_at=clock_timestamp();
    end if;
  end if;
  return v_order.id;
end;
$function$;

create or replace function factory_agent_programme.checkout_quote(p_programme uuid, p_slug text, p_agent uuid, p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_policy factory_agent_programme.policies;
  v_agent factory_agent_programme.agents;
  v_mode text := p_data->>'mode';
  v_quote jsonb;
  v_instructions text;
  v_fulfilment jsonb;
begin
  if v_mode is null or v_mode not in ('wholesale','consignment') then
    raise exception using errcode='22023',message='Choose wholesale or consignment.';
  end if;
  v_agent := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
  v_policy := factory_agent_programme.applicable_policy(p_programme,v_now);
  if v_policy.id is null then raise exception using errcode='P0002',message='No programme policy applies.'; end if;
  perform factory_agent_programme.checkout_customer(v_agent.customer_id);
  v_quote := factory_agent_programme.checkout_lines(p_programme,p_slug,v_agent.tier_key,v_mode,p_data->'items',v_now);
  if v_mode='consignment' then
    perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,(v_quote->>'quantity')::int,v_now);
  end if;
  select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  v_fulfilment:=factory_agent_programme.resolve_fulfilment(p_programme,p_agent,v_mode,p_data->'fulfilment');
  return jsonb_build_object('fulfilment',v_fulfilment,
    'items',(select jsonb_agg((item - 'price_snapshot') || jsonb_build_object('reference_price',item#>'{price_snapshot,reference_price}')) from jsonb_array_elements(v_quote->'items') item),
    'quantity',v_quote->'quantity','amount',v_quote->'amount',
    'rank',v_quote#>>'{items,0,price_snapshot,tier,name}',
    'settlement_cycle',case when v_mode='consignment' then v_policy.settings->>'settlement_cycle' end,
    'payment_instructions',case when v_mode='wholesale' then v_instructions end,
    'minimum_wholesale_packs', v_policy.settings->'minimum_wholesale_packs',
    'policy_version',v_policy.version,'policy_revision',v_policy.revision,
    'token',factory_agent_programme.fulfilment_token(factory_agent_programme.checkout_token(v_policy,v_agent,v_mode,v_quote->'items',v_instructions,v_now),v_fulfilment)
  );
end;
$$;

CREATE OR REPLACE FUNCTION factory_agent_programme.trade_save_payment(p_programme uuid, p_order uuid, p_settlement uuid, p_request uuid, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_existing factory_agent_programme.trade_payments;
  v_status text;
  v_amount numeric;
  v_slip bytea;
  v_mime text := p_data#>>'{slip,mime}';
  v_payment uuid;
  v_reference text := btrim(p_data->>'reference');
  v_evidence text := btrim(p_data->>'evidence');
begin
  if p_data ? 'slip' then
    if v_mime is null or v_mime not in ('image/jpeg','image/png','application/pdf')
      or coalesce(length(p_data#>>'{slip,content}'),0) not between 8 and 1398104 then
      raise exception using errcode='22023',message='Upload a PNG, JPEG or PDF payment slip of up to 1 MB.';
    end if;
    begin
      v_slip := decode(p_data#>>'{slip,content}','base64');
    exception when invalid_parameter_value then
      raise exception using errcode='22023',message='The payment slip could not be read.';
    end;
    if octet_length(v_slip) not between 5 and 1048576 or not (
      (v_mime='image/jpeg' and substring(v_slip,1,3)=decode('ffd8ff','hex')) or
      (v_mime='image/png' and substring(v_slip,1,8)=decode('89504e470d0a1a0a','hex')) or
      (v_mime='application/pdf' and substring(v_slip,1,5)=decode('255044462d','hex'))) then
      raise exception using errcode='22023',message='The payment slip does not match its stated format.';
    end if;
    v_evidence := 'Payment slip attached';
  end if;
  if p_request is null or (p_order is null)=(p_settlement is null)
    or coalesce(length(v_reference),0) not between 1 and 160
    or coalesce(length(v_evidence),0) not between 1 and 2000 then
    raise exception using errcode='22023',message='Enter a payment reference and evidence.';
  end if;
  perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  select * into v_existing from factory_agent_programme.trade_payments where programme_id=p_programme and request_id=p_request;
  if found then
    if v_existing.order_id is distinct from p_order or v_existing.settlement_id is distinct from p_settlement
      or (v_existing.reference,v_existing.evidence) is distinct from (v_reference,v_evidence)
      or v_slip is distinct from (select content from factory_agent_programme.trade_payment_slips where payment_id=v_existing.id) then
      raise exception using errcode='55000',message='The request ID has already been used.';
    end if;
    return;
  end if;
  if p_order is not null then
    select status,factory_agent_programme.order_payable(id,amount) into v_status,v_amount from factory_agent_programme.trade_orders
      where programme_id=p_programme and id=p_order and mode in ('wholesale','referral') for update;
    if v_status is distinct from 'approved' then
      raise exception using errcode='55000',message='Payment requires an approved order.';
    end if;
    if v_amount is null then raise exception using errcode='PT409',message='Wait for delivery charges to be confirmed.',hint='delivery_fee_pending'; end if;
  else
    select status,amount into v_status,v_amount from factory_agent_programme.trade_settlements
      where programme_id=p_programme and id=p_settlement for update;
    if v_status is distinct from 'outstanding' then
      raise exception using errcode='55000',message='Payment requires an unsettled statement.';
    end if;
  end if;
  if exists (select from factory_agent_programme.trade_payments
    where (order_id=p_order or settlement_id=p_settlement) and status in ('submitted','verified')) then
    raise exception using errcode='55000',message='This payment is already submitted or verified.';
  end if;
  insert into factory_agent_programme.trade_payments(programme_id,order_id,settlement_id,request_id,reference,evidence,amount)
  values(p_programme,p_order,p_settlement,p_request,v_reference,v_evidence,v_amount) returning id into v_payment;
  if v_slip is not null then
    insert into factory_agent_programme.trade_payment_slips(payment_id,mime,content) values(v_payment,v_mime,v_slip);
  end if;
  insert into public.audit_logs(action,module,description,metadata)
  values('factory_agentship_payment_submitted','factory_agentship','Payment evidence submitted',
    jsonb_build_object('programme_id',p_programme,'order_id',p_order,'settlement_id',p_settlement,'request_id',p_request));
end;
$function$;

CREATE OR REPLACE FUNCTION factory_agent_programme.trade_order_json(p_order uuid, p_admin boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
select jsonb_build_object(
  'id',o.id,'number',o.number,'agent_id',o.agent_id,'mode',o.mode,'status',o.status,'quantity',o.quantity,'amount',o.amount,
  'unsold_stock_owner',case when o.mode='consignment' then 'factory' end,
  'created_at',o.created_at,'delivered_at',o.delivered_at,'received_at',o.received_at,'dispatch_id',o.dispatch_id,
  'dispatch_number',d.dispatch_no,'payment_instructions',case when o.mode<>'referral' or p_admin then o.payment_instructions end,
  'payment_status',coalesce(p.status,'unsubmitted'),
  'fulfilment',f.snapshot,'delivery_fee',f.delivery_fee,'delivery_fee_confirmed_at',f.confirmed_at,
  'payable_total',case when o.mode<>'consignment' then factory_agent_programme.order_payable(o.id,o.amount) end,
  'outstanding_amount',case when o.mode<>'consignment' then case when o.status in ('cancelled','rejected') or p.status='verified' then 0 else factory_agent_programme.order_payable(o.id,o.amount) end end,
  'fulfilment_status',case when f.snapshot->>'method'='pickup' and o.status='dispatched' then 'ready_for_collection'
    when f.snapshot->>'method'='pickup' and o.status in ('delivered','received','closed') then 'collected' else o.status end,
  'payment',case when p.id is not null and (p_admin or o.mode<>'referral') then jsonb_build_object(
    'id',p.id,'status',p.status,'reference',p.reference,'submitted_at',p.submitted_at,'reviewed_at',p.reviewed_at,
    'rejection_reason',p.rejection_reason,'has_slip',exists(select from factory_agent_programme.trade_payment_slips where payment_id=p.id))
    || jsonb_build_object('evidence',p.evidence) || case when p_admin then jsonb_build_object('id',p.id,'amount',p.amount,'paid_on',p.paid_on,
      'method',p.method,'notes',p.notes,'recorded_by',(select e.full_name from public.employees e where e.id=p.recorded_by)) else '{}'::jsonb end end,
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
    case when o.mode='wholesale' and o.status='approved' and factory_agent_programme.order_payable(o.id,o.amount) is not null and coalesce(p.status,'') not in ('submitted','verified') then 'order_payment' end,
    case when o.mode='wholesale' and o.status in ('submitted','approved') and coalesce(p.status,'') not in ('submitted','verified') then 'order_cancel' end,
    case when o.mode='wholesale' and o.status='delivered' then 'order_return_request' end,
    case when o.mode='consignment' and o.status='dispatched' then 'consignment_receive' end,
    case when o.mode='consignment' and o.status in ('submitted','approved') then 'consignment_cancel' end,
    case when o.mode='consignment' and o.status='received' then 'consignment_sale_declare' end,
    case when o.mode='consignment' and o.status='received' then 'consignment_disposition_request' end
  ],null))
) || case when p_admin then jsonb_build_object('customer_id',o.customer_id,'customer_name',c.customer_name,
  'customer_snapshot',o.customer_snapshot,'assistance',o.assistance,
  'staff_name',(select e.full_name from public.employees e where e.id=o.assisted_by),
  'agent_name',(select coalesce(nullif(a.profile->>'business_name',''),a.profile->>'contact_name') from factory_agent_programme.agents a where a.id=o.agent_id),
  'outstanding',case when o.mode<>'consignment' then case when o.status in ('cancelled','rejected') or p.status='verified' then 0 else factory_agent_programme.order_payable(o.id,o.amount) end end) else '{}'::jsonb end
|| jsonb_build_object('retail_reporting',o.mode='wholesale' and o.status='delivered' and p.status='verified' and
    exists(select from factory_agent_programme.policies pol where pol.id=o.policy_id and pol.settings#>>'{agent_referral,wholesale_sell_through}'='true'),
    'retail_receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'line_id',r.order_item_id,'reference',r.reference,
      'packs',r.packs,'sold_on',r.sold_on,'status',r.status,'evidence',r.evidence,'review_note',r.review_note,'verified_reference',case when p_admin then r.verified_reference end,
      'refunded_packs',coalesce((select sum(j.packs) from factory_agent_programme.retail_refunds j where j.receipt_id=r.id),0))
      order by r.submitted_at desc),'[]') from factory_agent_programme.retail_receipts r join factory_agent_programme.trade_order_items i
      on i.id=r.order_item_id where i.order_id=o.id)) from factory_agent_programme.trade_orders o
join public.factory_customers c on c.id=o.customer_id
left join public.factory_finished_good_dispatches d on d.id=o.dispatch_id
left join lateral (select * from factory_agent_programme.trade_payments p where p.order_id=o.id
  order by p.submitted_at desc,p.id desc limit 1) p on true
left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
where o.id=p_order;
$function$;

CREATE OR REPLACE FUNCTION factory_agent_programme.trade_settlement_json(p_id uuid, p_admin boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
select jsonb_build_object('id',s.id,'number',s.number,'agent_id',s.agent_id,'status',s.status,'amount',s.amount,
  'created_at',s.created_at,'due_date',s.due_date,'settled_at',s.settled_at,'payment_instructions',s.payment_instructions,
  'overdue',s.status='outstanding' and s.amount>0 and s.due_date<factory_agent_programme.business_day(clock_timestamp()),
  'outstanding',case when p.status='verified' then 0 else s.amount end,'payment_status',coalesce(p.status,'unsubmitted'),
  'payment',case when p.id is not null then jsonb_build_object('id',p.id,'status',p.status,'reference',p.reference,'evidence',p.evidence,
    'rejection_reason',p.rejection_reason,'has_slip',exists(select from factory_agent_programme.trade_payment_slips where payment_id=p.id),
    'submitted_at',p.submitted_at,'reviewed_at',p.reviewed_at) ||
    case when p_admin then jsonb_build_object('evidence',p.evidence,'id',p.id,'amount',p.amount,'paid_on',p.paid_on,
      'method',p.method,'notes',p.notes,'recorded_by',(select e.full_name from public.employees e where e.id=p.recorded_by)) else '{}'::jsonb end end,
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
$function$;

CREATE OR REPLACE FUNCTION factory_agent_programme.trade_write(p_programme uuid, p_agent uuid, p_actor uuid, p_action text, p_data jsonb, p_request uuid, p_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  if p_action in ('staff_create_trade','staff_order_payment','staff_statement_payment') and v_admin then
    return factory_agent_programme.staff_trade_write(p_programme,p_actor,p_action,p_data,p_request);
  end if;
  if p_action in ('order_verify_payment','consignment_settlement_verify_payment') and p_data ? 'payment_id'
    and not exists(select from factory_agent_programme.trade_payments where programme_id=p_programme and id=(p_data->>'payment_id')::uuid
      and status='submitted' and (case when p_action='order_verify_payment' then order_id else settlement_id end)=v_id) then
    raise exception 'Payment submission changed. Reopen the record.'; end if;
  if coalesce(length(v_reason),0)>1000 then
    raise exception using errcode='22023',message='Enter a reason of at most 1,000 characters.';
  end if;
  if p_action in ('order_submit','consignment_request') and not v_admin then
    v_id := factory_agent_programme.submit_trade(p_programme,p_agent,
      case when p_action='order_submit' then 'wholesale' else 'consignment' end,
      p_request,jsonb_build_object('items',p_data->'items') ||
        case when p_data ? 'quote_token' then jsonb_build_object('quote_token',p_data->'quote_token') else '{}'::jsonb end ||
        case when p_data ? 'fulfilment' then jsonb_build_object('fulfilment',p_data->'fulfilment') else '{}'::jsonb end);
    return factory_agent_programme.trade_order_json(v_id,false);
  elsif p_action='trade_payment_instructions_update' and v_admin then
    if coalesce(length(v_instructions),0) not between 1 and 2000 then
      raise exception using errcode='22023',message='Enter payment instructions of 1 to 2,000 characters.';
    end if;
    perform factory_agent_programme.require_admin(true);
    if exists(select from factory_agent_programme.trade_terms where programme_id=p_programme and bank_name is not null) then
      raise exception 'Use Programme Settings to edit structured bank details.'; end if;
    insert into factory_agent_programme.trade_terms(programme_id,instructions,updated_by,updated_at)
    values(p_programme,v_instructions,p_actor,p_at)
    on conflict(programme_id) do update set instructions=excluded.instructions,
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
        reviewed_at=p_at,reviewed_by=p_actor,rejection_reason=case when not v_decision then coalesce(v_reason,'Payment could not be verified.') end where settlement_id=v_id and status='submitted';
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
  if v_admin and v_order.status in ('submitted','approved') and (
    (p_action='order_confirm_delivery_fee' and v_order.mode='wholesale')
    or (p_action='consignment_confirm_delivery_fee' and v_order.mode='consignment')) then
    perform factory_agent_programme.confirm_delivery_fee(v_order.id,p_data->'delivery_fee',p_actor,p_at);
  elsif p_action in ('order_approve','consignment_approve') and v_admin and v_order.status='submitted' then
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
      values(v_id,'refund','approved',btrim(p_data->>'refund_reference')||' · '||v_reason,factory_agent_programme.order_payable(v_order.id,v_order.amount),p_at,p_actor);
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
      reviewed_at=p_at,reviewed_by=p_actor,rejection_reason=case when not v_decision then coalesce(v_reason,'Payment could not be verified.') end where id=v_payment.id;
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
    if exists(select 1 from factory_agent_programme.trade_fulfilments f where f.order_id=v_id
      and f.snapshot->>'delivery_rule'='manual' and f.delivery_fee is null) then
      raise exception using errcode='PT409',message='Confirm the delivery fee before dispatch.';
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
$function$;

CREATE OR REPLACE FUNCTION factory_agent_programme.staff_trade_write(p_programme uuid, p_actor uuid, p_action text, p_data jsonb, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  member uuid := (p_data->>'agent_id')::uuid;
  channel text := p_data->>'mode';
  target uuid := (p_data->>'id')::uuid;
  statement_payment boolean := p_action='staff_statement_payment';
  total numeric;
  result jsonb;
  slug text;
  info jsonb := jsonb_strip_nulls(jsonb_build_object('source',p_data->>'source','fulfilment',case when jsonb_typeof(p_data->'fulfilment')='string' then nullif(btrim(p_data->>'fulfilment'),'') end,
    'notes',nullif(btrim(p_data->>'notes'),'')));
begin
  if p_actor is null then raise insufficient_privilege; end if;
  if exists(select from factory_agent_programme.trade_payments where programme_id=p_programme and request_id=p_request)
    or exists(select from factory_agent_programme.trade_orders where programme_id=p_programme and submission_request=p_request) then
    raise exception 'The request ID has already been used.'; end if;
  if p_action='staff_create_trade' then
    if info->>'source' is null or info->>'source' not in ('phone','whatsapp','email','in_person','other')
      or (jsonb_typeof(p_data->'fulfilment') is distinct from 'object' and info->>'fulfilment' is null) or length(info->>'fulfilment')>1000 or length(info->>'notes')>1000 then
      raise exception 'Choose the order source and enter fulfilment details (up to 1,000 characters).'; end if;
    if channel='referral' then
      select g.slug into slug from factory_agent_programme.programmes g join factory_agent_programme.referral_links l on l.programme_id=g.id
        where g.id=p_programme and l.agent_id=member and l.code=p_data->>'referral_code';
      if slug is null or nullif(btrim(p_data->>'attribution_evidence'),'') is null or length(p_data->>'attribution_evidence')>1000 then
        raise exception 'The buyer’s referral code must match the agent and include attribution evidence.'; end if;
      result := public.factory_agent_referral_storefront(slug,p_data->>'referral_code','submit',
        jsonb_build_object('items',p_data->'items','customer',p_data->'customer','request_id',p_request,
          'lookup_token',encode(extensions.gen_random_bytes(32),'hex')));
      target := (result->>'order_id')::uuid;
      info := info || jsonb_build_object('attribution_evidence',btrim(p_data->>'attribution_evidence'));
    elsif channel in ('wholesale','consignment') then
      target := factory_agent_programme.submit_trade(p_programme,member,channel,p_request,jsonb_build_object('items',p_data->'items') ||
        case when jsonb_typeof(p_data->'fulfilment')='object' then jsonb_build_object('fulfilment',p_data->'fulfilment') else '{}'::jsonb end);
    else raise exception 'Choose a sales channel.'; end if;
    update factory_agent_programme.trade_orders set assisted_by=p_actor,assistance=info where id=target;
    return factory_agent_programme.trade_order_json(target,true);
  end if;
  if statement_payment then
    select amount into total from factory_agent_programme.trade_settlements where programme_id=p_programme and id=target;
  else
    select factory_agent_programme.order_payable(id,amount) into total from factory_agent_programme.trade_orders where programme_id=p_programme and id=target and mode<>'consignment';
  end if;
  if total is null or (p_data->>'amount')::numeric is distinct from total then raise exception 'Record the full outstanding balance.'; end if;
  if nullif(p_data->>'paid_on','') is null or (p_data->>'paid_on')::date>factory_agent_programme.business_day(clock_timestamp())
    or p_data->>'method' is null or p_data->>'method' not in ('bank_transfer','cash','card','other') or length(info->>'notes')>1000 then
    raise exception 'Enter a valid payment date and method.'; end if;
  perform factory_agent_programme.trade_save_payment(p_programme,case when not statement_payment then target end,
    case when statement_payment then target end,p_request,p_data);
  update factory_agent_programme.trade_payments set amount=total,method=p_data->>'method',paid_on=(p_data->>'paid_on')::date,
    recorded_by=p_actor,notes=info->>'notes' where programme_id=p_programme and request_id=p_request;
  return case when statement_payment then factory_agent_programme.trade_settlement_json(target,true)
    else factory_agent_programme.trade_order_json(target,true) end;
end $function$;

CREATE OR REPLACE FUNCTION factory_agent_programme.trade_call(p_programme uuid, p_agent uuid, p_actor uuid, p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_request uuid;
  v_receipt factory_agent_programme.trade_requests;
  v_now timestamptz;
  v_result jsonb;
  v_payload jsonb;
  v_read boolean := p_action in ('order_list','order_detail','consignment_list','consignment_detail','trade_overview',
    'trade_payment_instructions','consignment_settlement_list','consignment_settlement_detail',
    'consignment_settlement_candidates','trade_dispatch_candidates','trade_fulfilment_options','trade_payment_slip');
  v_scope text := case when p_agent is not null then 'agent' else 'admin' end;
  v_actor uuid := coalesce(p_agent,p_actor);
begin
  if (p_agent is null)=(p_actor is null) or (p_agent is not null and p_action not in (
    'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request',
    'consignment_list','consignment_detail','consignment_request','consignment_receive','consignment_cancel',
    'consignment_sale_declare','consignment_disposition_request','consignment_settlement_list',
    'consignment_settlement_detail','consignment_settlement_payment','trade_overview','trade_payment_instructions','trade_fulfilment_options','trade_payment_slip'
  )) then raise exception using errcode='42501',message='This account cannot perform the transaction action.'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>(case when p_action in ('order_payment','consignment_settlement_payment') then 1405000 else 20000 end) then
    raise exception using errcode='22023',message='Enter a valid transaction request.';
  end if;
  if v_read then
    if not exists (select from factory_agent_programme.programmes where id=p_programme) then
      raise exception using errcode='P0002',message='The programme is unavailable.';
    end if;
    if p_agent is not null then
      perform factory_agent_programme.trade_require_membership(p_programme,p_agent,clock_timestamp());
    end if;
    if p_action='trade_fulfilment_options' then return factory_agent_programme.fulfilment_options(p_programme,p_agent); end if;
    if p_action='trade_payment_slip' then return factory_agent_programme.read_payment_slip(p_programme,p_agent,(p_data->>'id')::uuid); end if;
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
  v_payload:=case when p_data ? 'slip' then (p_data-'slip')||jsonb_build_object('slip_digest',
    encode(sha256(convert_to((p_data->'slip')::text,'UTF8')),'hex')) else p_data end;
  select * into v_receipt from factory_agent_programme.trade_requests where programme_id=p_programme and request_id=v_request;
  if found then
    if (v_receipt.actor_id,v_receipt.actor_scope,v_receipt.action,v_receipt.payload) is distinct from
      (v_actor,v_scope,p_action,v_payload) then
      raise exception using errcode='55000',message='The request ID has already been used.';
    end if;
    return v_receipt.result;
  end if;
  if p_action in ('retail_submit','retail_approve','retail_reject','retail_refund') then
 v_result:=factory_agent_programme.retail_command(p_programme,p_agent,p_actor,p_action,p_data,v_now);
 else v_result := factory_agent_programme.trade_write(p_programme,p_agent,p_actor,p_action,p_data,v_request,v_now); end if;
  insert into factory_agent_programme.trade_requests(programme_id,request_id,actor_id,actor_scope,action,payload,result)
  values(p_programme,v_request,v_actor,v_scope,p_action,v_payload,v_result);
  insert into public.audit_logs(action,module,user_id,description,metadata)
  values('factory_agentship_'||p_action,'factory_agentship',case when p_actor is not null then auth.uid() end,
    'Agentship transaction recorded',jsonb_build_object('programme_id',p_programme,'actor_employee_id',p_actor,
      'agent_id',p_agent,'record_id',v_result->>'id','event_id',v_result->>'event_id',
      'state',v_result->>'status','request_id',v_request,'reason',nullif(btrim(p_data->>'reason'),'')));
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.factory_agentship_portal(p_slug text, p_issuer text, p_subject text, p_email text, p_scope text, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_programme uuid;
  v_session jsonb;
  v_agent uuid;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode='22023',message='Check the request fields.';
  end if;

  -- Write commands and membership/policy administration take the same programme lock.
  if p_scope in ('trade','earnings') and p_action not in (
    'order_list','order_detail','consignment_list','consignment_detail','consignment_settlement_list',
    'consignment_settlement_detail','trade_payment_instructions','trade_fulfilment_options','trade_payment_slip','earnings_dashboard','earnings_statement','simulate'
  ) then
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug for update;
  else
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  end if;
  if v_programme is null then raise exception using errcode='P0002',message='Programme unavailable.'; end if;

  v_session := public.factory_agent_portal_v1(p_slug,p_issuer,p_subject,p_email,'session');
  if v_session->>'state' is distinct from 'active' then
    raise exception using errcode='42501',message='An active membership and current agreement acceptance are required.';
  end if;
  v_agent := (v_session->>'agent_id')::uuid;

  if p_scope='workspace' and p_action='overview' and p_data='{}'::jsonb then
    return jsonb_build_object(
      'trade',factory_agent_programme.trade_command(v_programme,v_agent,'trade_overview','{}'),
      'earnings',factory_agent_programme.earnings_command(v_programme,v_agent,'earnings_dashboard','{}')
    );
  elsif p_scope='trade' and p_action='checkout_quote' then
    return factory_agent_programme.checkout_quote(v_programme,p_slug,v_agent,p_data);
  elsif p_scope='trade' and p_action in (
    'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request',
    'consignment_list','consignment_detail','consignment_request','consignment_cancel','consignment_receive','consignment_sale_declare',
    'consignment_disposition_request','consignment_settlement_list','consignment_settlement_detail',
    'consignment_settlement_payment','trade_payment_instructions','trade_fulfilment_options','trade_payment_slip'
  ) then
    return factory_agent_programme.trade_command(v_programme,v_agent,p_action,p_data);
  elsif p_scope='earnings' and p_action in ('earnings_dashboard','earnings_statement','referral_link','notification_read','agent_invitation','simulate') then
    return factory_agent_programme.earnings_command(v_programme,v_agent,p_action,p_data);
  end if;
  raise exception using errcode='22023',message='Choose an available Agent Portal action.';
end;
$function$;

do $$
declare
  definition text := pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
  dispatch_definition text := pg_get_functiondef('factory_agent_programme.trade_on_dispatch_completed()'::regprocedure);
  admin_definition text := pg_get_functiondef('public.factory_agentship_trade_admin(uuid,text,jsonb)'::regprocedure);
begin
  if strpos(definition,'select i.sku_id,i.sku_snapshot from')=0 or strpos(definition,$anchor$'name',sku_snapshot->'name','packaging'$anchor$)=0 then
    raise exception 'Unexpected portal catalogue projection';
  end if;
  execute replace(replace(definition,'select i.sku_id,i.sku_snapshot from','select i.sku_id,i.sku_snapshot,i.reference_price from'),
    $anchor$'name',sku_snapshot->'name','packaging'$anchor$,
    $replacement$'name',sku_snapshot->'name','reference_price',reference_price,'packaging'$replacement$);
  if strpos(dispatch_definition,$anchor$  v_now := clock_timestamp();
  if v_order.mode='consignment' then$anchor$)=0 then raise exception 'Unexpected Warehouse dispatch authority'; end if;
  execute replace(dispatch_definition,$anchor$  v_now := clock_timestamp();
  if v_order.mode='consignment' then$anchor$,$replacement$  if exists(select from factory_agent_programme.trade_fulfilments f where f.order_id=v_order.id
    and f.snapshot->>'delivery_rule'='manual' and f.delivery_fee is null) then
    raise exception using errcode='55000',message='Confirm the delivery fee before dispatching stock.';
  end if;
  v_now := clock_timestamp();
  if v_order.mode='consignment' then$replacement$);
  execute replace(admin_definition,$anchor$'trade_dispatch_candidates'))$anchor$,
    $replacement$'trade_dispatch_candidates','trade_fulfilment_options','trade_payment_slip'))$replacement$);
end;
$$;

notify pgrst, 'reload schema';
