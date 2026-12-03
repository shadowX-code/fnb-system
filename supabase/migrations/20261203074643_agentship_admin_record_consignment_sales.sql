insert into public.permissions(code,module,description)
values ('factory_agents.record','Factory Agents','Record consignment sales on behalf of an Agent for review.')
on conflict (code) do nothing;

-- Recording evidence lives in the same request and event records as Agent sales.
create index trade_requests_staff_sale_event
  on factory_agent_programme.trade_requests(programme_id,(result->>'event_id'))
  where action='consignment_sale_record' and actor_scope='admin';

create function pg_temp.staff_sale_patch(signature regprocedure,previous text,replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(signature);
begin
  if strpos(definition,previous)=0 then raise exception 'Unexpected staff sale definition for %',signature; end if;
  execute replace(definition,previous,replacement);
end;
$$;

select pg_temp.staff_sale_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$'trade_dispatch_candidates','trade_fulfilment_options','trade_payment_slip'))$old$,
$new$'trade_dispatch_candidates','trade_fulfilment_options','trade_payment_slip','consignment_sale_record'))$new$);

select pg_temp.staff_sale_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$  if p_action='consignment_confirm_sales' then$old$,
$new$  if p_action='consignment_sale_record' then
    if not (public.current_user_has_permission('factory_agents.record')
      or public.current_user_has_permission('factory_agents.manage')) then
      raise exception using errcode='42501',message='Permission to record consignment sales is required.';
    end if;
    if jsonb_typeof(p_data) is distinct from 'object'
      or jsonb_typeof(p_data->'confirm') is distinct from 'boolean'
      or nullif(p_data->>'agent_id','') is null
      or p_data-array['id','agent_id','items','sold_on','sale_reference','request_id','confirm']<>'{}'::jsonb then
      raise exception using errcode='22023',message='Choose an Agent, consignment, batch quantities, sale date and receipt reference.';
    end if;
    if p_data->'confirm'='true'::jsonb then
      perform factory_agent_programme.require_agent_admin(true);
    end if;
  end if;
  if p_action='consignment_confirm_sales' then$new$);

-- Both entry points use the same programme lock, request replay, declaration
-- and review. A failed confirmation rolls back the declaration as well.
select pg_temp.staff_sale_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$  elsif p_action='consignment_sale_declare' and not v_admin and v_order.status='received' then
    v_event := factory_agent_programme.trade_declare(v_order,'sale',p_data);$old$,
$new$  elsif p_action='consignment_sale_declare' and not v_admin and v_order.status='received' then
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
    end if;$new$);

select pg_temp.staff_sale_patch('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
$old$'state',v_result->>'status','request_id',v_request,'reason',nullif(btrim(p_data->>'reason'),'')));$old$,
$new$'state',v_result->>'status','request_id',v_request,'reason',nullif(btrim(p_data->>'reason'),''))
    || case when p_action='consignment_sale_record' then jsonb_build_object(
      'agent_id',v_result->>'agent_id','source','staff_assisted',
      'sale_reference',p_data->>'sale_reference','sold_on',p_data->>'sold_on','confirmed',p_data->'confirm')
    else '{}'::jsonb end);$new$);

select pg_temp.staff_sale_patch('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$      where j.event_id=e.id)) order by e.created_at desc,e.id),'[]'::jsonb)$old$,
$new$      where j.event_id=e.id)) || case when p_admin and e.kind='sale' then jsonb_build_object(
    'staff_recording',(
      select jsonb_build_object('source','staff_assisted','employee_name',staff.full_name)
      from factory_agent_programme.trade_requests r left join public.employees staff on staff.id=r.actor_id
      where r.programme_id=o.programme_id and r.action='consignment_sale_record' and r.actor_scope='admin'
        and r.result->>'event_id'=e.id::text limit 1),
    'confirmed_by',case when e.status='approved' then (
      select staff.full_name from public.employees staff where staff.id=e.reviewed_by) end
    ) else '{}'::jsonb end order by e.created_at desc,e.id),'[]'::jsonb)$new$);

select pg_temp.staff_sale_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$            when 'sales' then exists(select from factory_agent_programme.trade_events e where e.order_id=trade_orders.id and e.status='submitted' and e.kind='sale')$old$,
$new$            when 'record_sales' then status='received' and exists(select from factory_agent_programme.trade_lots l
              where l.order_id=trade_orders.id and l.available_quantity>0)
            when 'sales' then exists(select from factory_agent_programme.trade_events e where e.order_id=trade_orders.id and e.status='submitted' and e.kind='sale')$new$);

notify pgrst,'reload schema';
