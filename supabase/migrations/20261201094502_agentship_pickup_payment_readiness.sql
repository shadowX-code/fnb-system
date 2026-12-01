-- Copy existing customer-facing pickup settings once. New quotes have no inventory location dependency.
alter table factory_agent_programme.fulfilment_settings
  add column pickup_enabled boolean not null default false,
  add column pickup_name text;

update factory_agent_programme.fulfilment_settings s
set pickup_enabled=(l.status='active'),pickup_name=l.location_name,pickup_location_id=null
from public.factory_storage_locations l
where l.id=s.pickup_location_id;

alter table factory_agent_programme.fulfilment_settings
  add constraint agentship_pickup_details_required check (
    not pickup_enabled or num_nonnulls(pickup_name,pickup_address,pickup_hours,pickup_contact)=4
  );

create or replace function factory_agent_programme.fulfilment_options(p_programme uuid,p_agent uuid default null)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
select jsonb_build_object('delivery',case when s.delivery_rule is not null then
    jsonb_build_object('rule',s.delivery_rule,'fixed_fee',s.fixed_fee) end,
  'pickup',case when s.pickup_enabled then jsonb_build_object('name',s.pickup_name,'address',s.pickup_address,
    'hours',s.pickup_hours,'contact',s.pickup_contact,'instructions',s.pickup_instructions) end,
  'addresses',case when p_agent is not null then coalesce((select jsonb_agg(a.address order by a.last_used_at desc)
    from (select address,last_used_at from factory_agent_programme.saved_delivery_addresses
      where programme_id=p_programme and agent_id=p_agent order by last_used_at desc limit 10) a),'[]'::jsonb)
    else '[]'::jsonb end)
from (select p_programme as programme_id) g
left join factory_agent_programme.fulfilment_settings s using(programme_id);
$$;

create or replace function public.factory_agentship_fulfilment_settings(p_programme uuid,p_changes jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid := factory_agent_programme.require_admin(p_changes is not null);
  current_settings factory_agent_programme.fulfilment_settings;
  rule text := nullif(p_changes->>'delivery_rule','');
  fee numeric := (p_changes->>'fixed_fee')::numeric;
  pickup boolean := (p_changes->>'pickup_enabled')::boolean;
  point_name text := nullif(btrim(p_changes->>'pickup_name'),'');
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
      raise exception using errcode='55000',message='Delivery & Pickup Settings changed. Reload before saving.';
    end if;
    if jsonb_typeof(p_changes->'pickup_enabled') is distinct from 'boolean' then
      raise exception using errcode='22023',message='Reload Programme Settings and choose whether Self Pickup is enabled.';
    end if;
    if (rule is not null and rule not in ('free','fixed','manual'))
      or (rule is not distinct from 'fixed' and not coalesce(factory_agent_programme.valid_number(p_changes->'fixed_fee',0.01,999999,2),false))
      or (rule is distinct from 'fixed' and fee is not null) then
      raise exception using errcode='22023',message='Enter a valid delivery fee rule.';
    end if;
    if (pickup and num_nonnulls(point_name,address,hours,contact)<>4)
      or length(point_name)>160 or length(address)>500 or length(hours)>200 or length(contact)>160 or length(instructions)>500 then
      raise exception using errcode='22023',message='Enter a pickup point name, full address, collection hours and contact.';
    end if;
    insert into factory_agent_programme.fulfilment_settings(programme_id,delivery_rule,fixed_fee,pickup_enabled,pickup_name,
      pickup_address,pickup_hours,pickup_contact,pickup_instructions,updated_by)
    values(p_programme,rule,fee,pickup,point_name,address,hours,contact,instructions,actor)
    on conflict(programme_id) do update set delivery_rule=excluded.delivery_rule,fixed_fee=excluded.fixed_fee,
      pickup_enabled=excluded.pickup_enabled,pickup_name=excluded.pickup_name,pickup_address=excluded.pickup_address,
      pickup_hours=excluded.pickup_hours,pickup_contact=excluded.pickup_contact,pickup_instructions=excluded.pickup_instructions,
      revision=factory_agent_programme.fulfilment_settings.revision+1,updated_by=actor;
    insert into public.audit_logs(user_id,action,module,description,metadata)
      values(auth.uid(),'factory_agentship_fulfilment_settings','factory_agentship','Programme Delivery & Pickup Settings updated',
        jsonb_build_object('programme_id',p_programme,'actor_employee_id',actor));
  end if;
  select * into current_settings from factory_agent_programme.fulfilment_settings where programme_id=p_programme;
  return (coalesce(to_jsonb(current_settings),'{}')-'pickup_location_id')||jsonb_build_object('revision',coalesce(current_settings.revision,0),
    'pickup_enabled',coalesce(current_settings.pickup_enabled,false));
end;
$$;

create function factory_agent_programme.wholesale_payment_readiness(
  p_mode text,p_status text,p_payment_status text,p_payable numeric,p_instructions text
) returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
select case
  when p_mode<>'wholesale' then null
  when p_payment_status='verified' then 'paid'
  when p_payment_status='submitted' then 'under_review'
  when p_status='submitted' then 'awaiting_approval'
  when p_status<>'approved' then 'unavailable'
  when p_payable is null then 'awaiting_shipping_quote'
  when nullif(btrim(p_instructions),'') is null then 'payment_instructions_missing'
  else 'ready_to_pay'
end;
$$;

revoke all on function factory_agent_programme.wholesale_payment_readiness(text,text,text,numeric,text)
  from public,anon,authenticated,service_role;

create function pg_temp.replace_checked(definition text, old text, new text)
returns text language plpgsql as $$
begin
  if strpos(definition,old)=0 then raise exception 'Expected Agentship projection changed (%).',old; end if;
  return replace(definition,old,new);
end;
$$;

do $$
declare
  details text:=pg_get_functiondef('factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure);
  listing text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
  writes text:=pg_get_functiondef('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)'::regprocedure);
begin
  details:=pg_temp.replace_checked(details,$old$'payment_status',coalesce(p.status,'unsubmitted'),$old$,
    $new$'payment_status',coalesce(p.status,'unsubmitted'),
  'payment_readiness',factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,
    factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions),$new$);
  details:=pg_temp.replace_checked(details,
    $old$o.mode='wholesale' and o.status='approved' and factory_agent_programme.order_payable(o.id,o.amount) is not null and coalesce(p.status,'') not in ('submitted','verified')$old$,
    $new$factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,
      factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions)='ready_to_pay'$new$);
  execute details;
  listing:=pg_temp.replace_checked(listing,$old$'payment_status',coalesce(o.payment_status,'unsubmitted'),'customer_name'$old$,
    $new$'payment_status',coalesce(o.payment_status,'unsubmitted'),'payment_readiness',o.payment_readiness,
      'payable_total',o.payable_total,'customer_name'$new$);
  listing:=pg_temp.replace_checked(listing,$old$row_number() over (order by o.created_at desc,o.id desc) ordinal,$old$,
    $new$case when o.mode='wholesale' then factory_agent_programme.order_payable(o.id,o.amount) end payable_total,
        factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,
          (select p.status from factory_agent_programme.trade_payments p where p.order_id=o.id
            order by p.submitted_at desc,p.id desc limit 1),
          factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions) payment_readiness,
        row_number() over (order by o.created_at desc,o.id desc) ordinal,$new$);
  execute listing;

  -- Keep recorded payment terms immutable. Staff can still record payments through the existing authority.
  writes:=pg_temp.replace_checked(writes,$old$elsif p_action='order_payment' and not v_admin and v_order.mode='wholesale' then
    perform$old$,$new$elsif p_action='order_payment' and not v_admin and v_order.mode='wholesale' then
    if v_order.status='approved' and factory_agent_programme.order_payable(v_id,v_order.amount) is not null
      and nullif(btrim(v_order.payment_instructions),'') is null then
      raise exception using errcode='PT409',message='Payment instructions were not recorded for this order. Contact your programme operator.';
    end if;
    perform$new$);
  execute writes;
end;
$$;

notify pgrst, 'reload schema';
