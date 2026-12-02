alter table public.factory_finished_good_dispatches
  add column agentship_order_id uuid references factory_agent_programme.trade_orders(id),
  add column packing_verified_at timestamptz,
  add column packing_verified_by uuid references public.employees(id),
  add column pickup_ready_at timestamptz,
  add constraint factory_dispatch_packing_evidence check (
    (packing_verified_at is null)=(packing_verified_by is null)
    and (pickup_ready_at is null or packing_verified_at is not null)
  );

create unique index factory_dispatch_one_active_agentship_source on public.factory_finished_good_dispatches(agentship_order_id)
  where agentship_order_id is not null and status<>'cancelled';
create index factory_trade_pending_fulfilment on factory_agent_programme.trade_orders(created_at,id)
  where status='approved' and dispatch_id is null;


create function factory_agent_programme.fulfilment_blocker(p_order factory_agent_programme.trade_orders,p_now timestamptz)
returns text language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  shipment factory_agent_programme.trade_fulfilments;
  member factory_agent_programme.agents;
  policy factory_agent_programme.policies;
begin
  if p_order.status<>'approved' or p_order.dispatch_id is not null then return 'The order must be approved and awaiting fulfilment.'; end if;
  select * into shipment from factory_agent_programme.trade_fulfilments where order_id=p_order.id;
  if (shipment.snapshot->>'method'='delivery' and nullif(btrim(shipment.snapshot#>>'{address,line1}'),'') is not null)
    or (shipment.snapshot->>'method'='pickup' and nullif(btrim(shipment.snapshot#>>'{pickup,address}'),'') is not null) then
    if shipment.snapshot->>'delivery_rule'='manual' and shipment.delivery_fee is null then
      return 'Confirm the shipping charge before preparing the order.';
    end if;
  else
    return 'Confirmed shipping or collection details are required.';
  end if;
  if p_order.mode='consignment' then
    begin
      member:=factory_agent_programme.trade_require_membership(p_order.programme_id,p_order.agent_id,p_now);
      policy:=factory_agent_programme.applicable_policy(p_order.programme_id,p_now);
      perform factory_agent_programme.trade_check_consignment(member,policy,0,p_now);
    exception when insufficient_privilege or sqlstate '55000' or sqlstate 'PT409' or no_data_found then
      return sqlerrm;
    end;
  elsif not exists(select from factory_agent_programme.trade_payments p where p.order_id=p_order.id and p.status='verified'
    and (p_order.mode<>'dropshipping' or p.amount=factory_agent_programme.order_payable(p_order.id,p_order.amount))) then
    return 'Verify payment before preparation.';
  end if;
  return null;
end
$$;

create function factory_agent_programme.fulfilment_progress(
  p_order factory_agent_programme.trade_orders,p_method text,p_fallback text
) returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select case
    when p_order.status='approved' and draft.pickup_ready_at is not null then 'ready_for_collection'
    when p_order.status='approved' and draft.packing_verified_at is not null then 'packed'
    when p_order.status='approved' and draft.id is not null then 'preparing'
    when p_method='pickup' and (p_order.status in ('received','delivered','closed')
      or p_order.status='dispatched' and completed.agentship_order_id is not null) then 'collected'
    else p_fallback
  end
  from (select 1) seed
  left join public.factory_finished_good_dispatches draft on draft.agentship_order_id=p_order.id and draft.status='draft'
  left join public.factory_finished_good_dispatches completed on completed.id=p_order.dispatch_id
$$;

-- Existing manual documents keep their authority. A known order with a fulfilment
-- snapshot can only get a new draft through its server-bound preparation action.
create function factory_agent_programme.guard_order_dispatch_reference()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' then
    if old.agentship_order_id is not null and
      (new.agentship_order_id,new.reference_no,new.customer_id) is distinct from
      (old.agentship_order_id,old.reference_no,old.customer_id) then
      raise exception using errcode='55000',message='The source order and customer of a linked fulfilment cannot be changed.';
    end if;
    if new.agentship_order_id is null and new.reference_no is not distinct from old.reference_no then return new; end if;
  end if;
  if new.agentship_order_id is null and exists (
    select from factory_agent_programme.trade_orders o join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
    where o.number=btrim(new.reference_no)
  ) then raise exception using errcode='55000',message='Open Prepare Shipment from the order or Pending Fulfilment queue.'; end if;
  return new;
end
$$;
create trigger factory_guard_order_dispatch_reference before insert or update of agentship_order_id,reference_no,customer_id
  on public.factory_finished_good_dispatches for each row execute function factory_agent_programme.guard_order_dispatch_reference();

create function factory_agent_programme.cancel_source_fulfilment()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  update public.factory_finished_good_dispatches set status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp()
  where agentship_order_id=new.id and status='draft';
  return new;
end
$$;
create trigger factory_cancel_source_fulfilment after update of status on factory_agent_programme.trade_orders
  for each row when (new.status in ('cancelled','expired','rejected') and old.status is distinct from new.status)
  execute function factory_agent_programme.cancel_source_fulfilment();

create function public.factory_agentship_fulfilment(p_action text,p_order uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid;
  source factory_agent_programme.trade_orders;
  shipment factory_agent_programme.trade_fulfilments;
  draft public.factory_finished_good_dispatches;
  now_at timestamptz:=clock_timestamp();
  business_date date:=factory_agent_programme.business_day(now_at);
  blocked text;
  dispatch uuid;
  p_items jsonb;
  audit_action text;
  item record;
  offset_rows integer:=greatest(0,least(25000,coalesce((p_data->>'offset')::integer,0)));
  search_text text:=left(btrim(coalesce(p_data->>'search','')),120);
begin
  if not public.current_user_has_permission('factory_finished_goods_dispatch.view') then
    raise exception using errcode='42501',message='Warehouse Dispatch access is required.';
  end if;
  select id into actor from public.employees where auth_user_id=auth.uid()
    and enable_system_login and access_state='active' and coalesce(is_active,true)
    and lower(coalesce(employment_status,''))='active';
  if actor is null then raise exception using errcode='42501',message='An active Warehouse employee is required.'; end if;

  if p_action='queue' then
    return (with queue as (
      select o.id,o.number,o.mode,o.created_at,o.quantity,
        coalesce(nullif(o.customer_snapshot->>'name',''),c.customer_name) buyer,
        f.snapshot->>'method' method,
        factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method','pending') progress,
        d.id dispatch_id
      from factory_agent_programme.trade_orders o
      join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
      join public.factory_customers c on c.id=o.customer_id
      left join public.factory_finished_good_dispatches d on d.agentship_order_id=o.id and d.status='draft'
      where o.status='approved' and o.dispatch_id is null
        and (search_text='' or position(lower(search_text) in lower(concat_ws(' ',o.number,o.customer_snapshot->>'name',c.customer_name)))>0)
        and factory_agent_programme.fulfilment_blocker(o,now_at) is null
      order by o.created_at,o.id offset offset_rows limit 26
    )
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at,q.id)
      from (select * from queue limit 25) q),'[]'),'has_more',count(*)>25) from queue);
  end if;

  if not (p_action=any(array['detail','prepare','save','pack','ready','reopen','complete'])) then
    raise exception using errcode='22023',message='Choose a valid fulfilment action.';
  end if;
  select * into source from factory_agent_programme.trade_orders o
    where o.id=p_order or (p_order is null and o.number=p_data->>'reference');
  if not found then raise exception using errcode='P0002',message='This order is unavailable.'; end if;
  if p_action<>'detail' then
    perform 1 from factory_agent_programme.programmes where id=source.programme_id for update;
    select * into strict source from factory_agent_programme.trade_orders where id=source.id for update;
    select * into draft from public.factory_finished_good_dispatches where agentship_order_id=source.id and status<>'cancelled' for update;
  else
    select * into draft from public.factory_finished_good_dispatches where agentship_order_id=source.id and status<>'cancelled';
  end if;
  select * into shipment from factory_agent_programme.trade_fulfilments where order_id=source.id;
  blocked:=factory_agent_programme.fulfilment_blocker(source,now_at);
  if p_action='detail' and blocked is not null and draft.id is null
    and not public.current_user_has_permission('factory_agents.view') then
    raise exception using errcode='P0002',message='This order is unavailable for Warehouse fulfilment.';
  end if;

  if p_action in ('prepare','save','pack','ready','reopen','complete') then
    if not public.current_user_has_permission('factory_finished_goods_dispatch.'||case
        when p_action='prepare' then 'create' when p_action in ('ready','complete') then 'complete' else 'edit' end) then
      raise exception using errcode='42501',message='Your role cannot perform this fulfilment action.';
    end if;
    if not (p_action='complete' and draft.status='completed' and source.dispatch_id=draft.id) then
      if blocked is not null then raise exception using errcode='55000',message=blocked; end if;
      if p_action='prepare' and draft.id is null then
        if exists(select from public.factory_finished_good_dispatches where status='draft' and agentship_order_id is null
          and btrim(reference_no)=source.number) then
          raise exception using errcode='55000',message='A legacy dispatch draft exists. Review or cancel it in Dispatch History first.';
        end if;
        select jsonb_agg(jsonb_build_object('finished_good_id',i.sku_id,'quantity',i.quantity) order by i.sku_id)
        into p_items from factory_agent_programme.trade_order_items i where i.order_id=source.id;
        dispatch:=public.factory_create_finished_good_dispatch(source.customer_id,'',business_date,'',actor,p_items);
        update public.factory_finished_good_dispatches set agentship_order_id=source.id,reference_no=source.number
          where id=dispatch returning * into draft;
        audit_action:='prepared';
      elsif p_action<>'prepare' then
        if draft.id is null or draft.status<>'draft' then
          raise exception using errcode='55000',message='Start or resume an active preparation first.';
        end if;
        if (p_data->>'updated_at')::timestamptz is distinct from draft.updated_at then
          raise exception using errcode='40001',message='Fulfilment changed in another session. Reload before continuing.';
        end if;
        if p_action in ('save','pack') then
          if draft.packing_verified_at is not null then raise exception using errcode='55000',message='Reopen packing before making changes.'; end if;
          p_items:=p_data->'items';
          if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>100
            or exists(select from
              (select (x->>'finished_good_id')::uuid sku,sum((x->>'quantity')::numeric) qty from jsonb_array_elements(p_items) x group by 1) picked
              full join (select sku_id sku,quantity qty from factory_agent_programme.trade_order_items where order_id=source.id) ordered using(sku)
              where picked.qty is distinct from ordered.qty)
            or jsonb_array_length(p_items)<>(select count(*) from factory_agent_programme.trade_order_items where order_id=source.id)
          then raise exception using errcode='22023',message='Packed products and quantities must match the order.'; end if;
          perform public.factory_lock_finished_good_stock(array(select sku_id from factory_agent_programme.trade_order_items where order_id=source.id));
          if p_action='pack' then
            for item in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=source.id loop
              if (public.factory_finished_good_stock_capacity(item.sku_id,draft.id,business_date,source.id)->>'available_to_commit')::numeric<item.quantity then
                raise exception using errcode='55000',message='Available stock no longer covers this order. Recheck the picked batches.';
              end if;
            end loop;
          end if;
          perform public.factory_replace_finished_good_dispatch_items(draft.id,business_date,p_items);
          if p_action='pack' then perform factory_agent_programme.trade_check_dispatch_lines(source,draft.id); end if;
          update public.factory_finished_good_dispatches set dispatch_date=business_date,updated_at=clock_timestamp(),
            packing_verified_at=case when p_action='pack' then now_at end,
            packing_verified_by=case when p_action='pack' then actor end where id=draft.id returning * into draft;
          if p_action='pack' then audit_action:='packed'; end if;
        elsif p_action='reopen' then
          update public.factory_finished_good_dispatches set packing_verified_at=null,packing_verified_by=null,pickup_ready_at=null,
            updated_at=clock_timestamp() where id=draft.id returning * into draft;
          audit_action:='packing_reopened';
        elsif p_action='ready' then
          if shipment.snapshot->>'method' is distinct from 'pickup' or draft.packing_verified_at is null then
            raise exception using errcode='55000',message='Verify packing before marking this pickup ready.';
          end if;
          if draft.pickup_ready_at is null then
            update public.factory_finished_good_dispatches set pickup_ready_at=now_at,updated_at=clock_timestamp()
              where id=draft.id returning * into draft;
            if source.mode<>'consignment' then
              perform transactional_mail.enqueue_idamans_event(source.programme_id,
                (select legal_entity_id from factory_agent_programme.policies where id=source.policy_id),
                source.agent_id,null,source.id,'shipment','dispatched',source.id,'');
            end if;
            audit_action:='ready_for_collection';
          end if;
        elsif p_action='complete' then
          if draft.packing_verified_at is null or (shipment.snapshot->>'method'='pickup' and draft.pickup_ready_at is null) then
            raise exception using errcode='55000',message='Verify packing and mark pickup orders ready before confirming handover.';
          end if;
          if shipment.snapshot->>'method'='delivery' then
            if coalesce(length(btrim(p_data->>'carrier')),0) not between 1 and 80
              or coalesce(length(btrim(p_data->>'tracking_reference')),0)>100 then
              raise exception using errcode='22023',message='Enter the courier and a tracking reference of up to 100 characters when available.';
            end if;
            update factory_agent_programme.trade_fulfilments set carrier_name=btrim(p_data->>'carrier'),
              tracking_reference=nullif(btrim(p_data->>'tracking_reference'),'') where order_id=source.id returning * into shipment;
          end if;
          update public.factory_finished_good_dispatches set dispatch_date=business_date where id=draft.id;
          perform public.factory_complete_finished_good_dispatch(draft.id);
          select * into strict draft from public.factory_finished_good_dispatches where id=draft.id;
          select * into strict source from factory_agent_programme.trade_orders where id=source.id;
          blocked:=null;
          audit_action:=case when shipment.snapshot->>'method'='pickup' then 'collected' else 'dispatched' end;
        end if;
      end if;
    end if;
  end if;
  if audit_action is not null then
    insert into public.audit_logs(action,module,user_id,description,metadata)
    values('factory_agentship_fulfilment_'||audit_action,'factory_agentship',auth.uid(),'Warehouse fulfilment updated',
      jsonb_build_object('programme_id',source.programme_id,'record_id',source.id,'dispatch_id',draft.id,'stage',audit_action));
  end if;
  return jsonb_build_object(
    'id',source.id,'number',source.number,'mode',source.mode,'status',source.status,
    'brand',(select case when g.slug='idamans' then 'Idamans' else p.name end
      from factory_agent_programme.programmes g join factory_agent_programme.policies p on p.id=source.policy_id where g.id=source.programme_id),
    'buyer',coalesce(nullif(source.customer_snapshot->>'name',''),(select customer_name from public.factory_customers where id=source.customer_id)),
    'fulfilment',shipment.snapshot-'recipient_email','carrier',shipment.carrier_name,'tracking_reference',shipment.tracking_reference,
    'blocked',case when source.dispatch_id is null then blocked end,
    'progress',factory_agent_programme.fulfilment_progress(source,shipment.snapshot->>'method',
      case when source.status='approved' then 'pending' else source.status end),
    'items',(select jsonb_agg(jsonb_build_object('sku_id',i.sku_id,'quantity',i.quantity,
      'name',coalesce(i.price_snapshot#>>'{product,name}',g.product_name),'code',g.product_code,'committed',case when source.status='approved' then i.quantity else 0 end) order by i.sku_id)
      from factory_agent_programme.trade_order_items i join public.factory_finished_goods g on g.id=i.sku_id where i.order_id=source.id),
    'dispatch',case when draft.id is not null then public.factory_get_finished_good_dispatch_result(draft.id) ||
      jsonb_build_object('packing_verified_at',draft.packing_verified_at,'pickup_ready_at',draft.pickup_ready_at) end
  );
end
$$;

revoke all on function public.factory_agentship_fulfilment(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_fulfilment(text,uuid,jsonb) to authenticated;
revoke all on function factory_agent_programme.fulfilment_blocker(factory_agent_programme.trade_orders,timestamptz),
  factory_agent_programme.fulfilment_progress(factory_agent_programme.trade_orders,text,text),
  factory_agent_programme.guard_order_dispatch_reference(),factory_agent_programme.cancel_source_fulfilment()
  from public,anon,authenticated,service_role;

create function pg_temp.patch_fulfilment(target regprocedure, previous text, next text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,previous)=0 then raise exception 'Missing fulfilment anchor in %',target; end if;
  execute replace(definition,previous,next);
end
$$;

select pg_temp.patch_fulfilment('factory_agent_programme.trade_on_dispatch_completed()',
$old$  if coalesce(btrim(new.reference_no),'') !~ '^AG-[CDW]-[0-9]+$' then return new; end if;
  select * into v_order from factory_agent_programme.trade_orders where number=btrim(new.reference_no);
  if not found then raise exception using errcode='55000',message='The Agentship reference is unavailable.'; end if;$old$,
$new$  if new.agentship_order_id is null and coalesce(btrim(new.reference_no),'') !~ '^(AG-[CDW]|ID)-[0-9]+$' then return new; end if;
  select * into v_order from factory_agent_programme.trade_orders
    where id=new.agentship_order_id or (new.agentship_order_id is null and number=btrim(new.reference_no));
  if not found then
    if new.agentship_order_id is null and btrim(new.reference_no) ~ '^ID-[0-9]+$' then return new; end if;
    raise exception using errcode='55000',message='The Agentship reference is unavailable.';
  end if;$new$);

select pg_temp.patch_fulfilment('factory_agent_programme.trade_on_dispatch_completed()',
$old$  perform factory_agent_programme.trade_check_dispatch_lines(v_order,new.id);$old$,
$new$  if new.agentship_order_id is not null and
      (new.packing_verified_at is null or new.dispatch_date<>factory_agent_programme.business_day(v_now) or not exists (
        select from factory_agent_programme.trade_fulfilments f where f.order_id=v_order.id
          and ((f.snapshot->>'method'='pickup' and new.pickup_ready_at is not null)
            or (f.snapshot->>'method'='delivery' and f.carrier_name is not null))
      )) then raise exception using errcode='55000',message='Complete the required packing and handover steps in Pending Fulfilment.'; end if;
  perform factory_agent_programme.trade_check_dispatch_lines(v_order,new.id);$new$);

select pg_temp.patch_fulfilment('factory_agent_programme.trade_on_dispatch_completed()',
$old$    set status='dispatched',dispatch_id=new.id,updated_at=v_now where id=v_order.id;
  insert into public.audit_logs$old$,
$new$    set status='dispatched',dispatch_id=new.id,updated_at=v_now where id=v_order.id;
  if new.agentship_order_id is not null and new.pickup_ready_at is not null and v_order.mode<>'consignment' then
    perform factory_agent_programme.trade_write(v_order.programme_id,null,
      (select id from public.employees where auth_user_id=auth.uid() and access_state='active' limit 1),
      'order_deliver',jsonb_build_object('id',v_order.id),null,v_now);
  end if;
  insert into public.audit_logs$new$);

select pg_temp.patch_fulfilment('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$  'fulfilment_status',case when f.snapshot->>'method'='pickup' and o.status='dispatched' then 'ready_for_collection'
    when f.snapshot->>'method'='pickup' and o.status in ('delivered','received','closed') then 'collected' else o.status end,$old$,
$new$  'fulfilment_status',factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method',
    case when f.snapshot->>'method'='pickup' and o.status='dispatched' then 'ready_for_collection'
      when o.status='approved' then 'approved' else o.status end),$new$);

select pg_temp.patch_fulfilment('factory_agent_programme.customer_referral_receipt(uuid)',
$old$      'dispatch_number',d.dispatch_no,'dispatched_at',d.completed_at,$old$,
$new$      'dispatch_number',d.dispatch_no,'dispatched_at',d.completed_at,
      'fulfilment_status',factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method',o.status),$new$);

-- Prevent the old edit endpoint from replacing items after the packing check.
select pg_temp.patch_fulfilment('public.factory_update_finished_good_dispatch(uuid,uuid,text,date,text,jsonb)',
$old$  perform public.factory_replace_finished_good_dispatch_items($old$,
$new$  if exists(select from public.factory_finished_good_dispatches d where d.id=p_dispatch_id and d.agentship_order_id is not null) then
    raise exception using errcode='55000',message='Edit the picked batches through Pending Fulfilment.';
  end if;
  perform public.factory_replace_finished_good_dispatch_items($new$);

select pg_temp.patch_fulfilment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$    f.snapshot->>'method' as delivery_method,$old$,
$new$    f.snapshot->>'method' as delivery_method,
    factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method',
      case when f.snapshot->>'method'='pickup' and o.status='dispatched' then 'ready_for_collection'
        when o.status='approved' then 'pending' else o.status end) as fulfilment_status,
    case when o.status='approved' and o.dispatch_id is null then factory_agent_programme.fulfilment_blocker(o,statement_timestamp()) is null
      else false end as fulfilment_eligible,$new$);
select pg_temp.patch_fulfilment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$status='approved' and payment_status='verified' and dispatch_id is null$old$,
$new$fulfilment_eligible and fulfilment_status<>'ready_for_collection'$new$);
select pg_temp.patch_fulfilment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$o.status='approved' and o.payment_status='verified' and o.dispatch_id is null$old$,
$new$o.fulfilment_eligible and o.fulfilment_status<>'ready_for_collection'$new$);
select pg_temp.patch_fulfilment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$status='dispatched' and delivery_method='pickup'$old$,$new$fulfilment_status='ready_for_collection'$new$);
select pg_temp.patch_fulfilment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$o.status='dispatched' and o.delivery_method='pickup'$old$,$new$o.fulfilment_status='ready_for_collection'$new$);

notify pgrst,'reload schema';
