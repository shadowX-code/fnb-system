-- Operational collections, provider attempts and refunds are projections of existing records.
create function factory_agent_programme.agentship_payment_records(p_entity uuid)
returns table (
  id uuid, kind text, programme_id uuid, order_id uuid, settlement_id uuid, number text, channel text,
  method text, status text, amount numeric, activity_at timestamptz, collected_on date, reference text,
  attempt_id uuid, provider_id text, provider_state text, checked_at timestamptz,
  received_amount numeric, has_slip boolean
)
language sql stable set search_path=pg_catalog,pg_temp as $$
  with orders as materialized (
    select o.id,o.programme_id,o.number,o.mode
    from factory_agent_programme.trade_orders o
    join factory_agent_programme.policies pol on pol.id=o.policy_id
    where pol.legal_entity_id=p_entity and o.mode<>'consignment'
  ), statements as materialized (
    select s.id,s.programme_id,s.number
    from factory_agent_programme.trade_settlements s
    join factory_agent_programme.trade_events e on e.settlement_id=s.id
    join factory_agent_programme.trade_orders o on o.id=e.order_id
    join factory_agent_programme.policies p on p.id=o.policy_id
    group by s.id
    having bool_and(p.legal_entity_id is not distinct from p_entity)
  )
  select p.id,'payment',p.programme_id,o.id,s.id,coalesce(o.number,s.number),
    coalesce(o.mode,'consignment'),case when p.provider_attempt_id is not null then 'online_payment'
      else coalesce(p.method,'manual') end,
    p.status,p.amount,p.submitted_at,
    case when p.status='verified' then coalesce(p.paid_on,(p.reviewed_at at time zone 'Asia/Kuala_Lumpur')::date) end,
    p.reference,a.id,a.provider_id,a.state,a.checked_at,a.received_amount_minor/100.0,
    exists(select from factory_agent_programme.trade_payment_slips ps where ps.payment_id=p.id)
  from factory_agent_programme.trade_payments p
  left join orders o on o.id=p.order_id
  left join statements s on s.id=p.settlement_id
  left join feedx_integrations.payment_attempts a on a.id=p.provider_attempt_id
  where o.id is not null or s.id is not null

  union all
  select a.id,'attempt',o.programme_id,o.id,null,o.number,o.mode,'online_payment',a.state,
    a.amount_minor/100.0,a.created_at,null,coalesce(a.provider_id,a.id::text),
    a.id,a.provider_id,a.state,a.checked_at,a.received_amount_minor/100.0,false
  from feedx_integrations.payment_attempts a
  join feedx_integrations.payment_integrations i on i.id=a.integration_id
  join orders o on o.id=a.order_id
  where i.legal_entity_id=p_entity and i.environment='staging'
    and not exists(select from factory_agent_programme.trade_payments p where p.provider_attempt_id=a.id)

  union all
  select e.id,'refund',o.programme_id,o.id,null,o.number,o.mode,'refund','refund_recorded',
    e.amount,e.reviewed_at,null,null,null,null,null,null,null,false
  from factory_agent_programme.trade_events e
  join orders o on o.id=e.order_id
  where e.kind='refund' and e.status='approved'
$$;

revoke all on function factory_agent_programme.agentship_payment_records(uuid) from public,anon,authenticated,service_role;

create function public.factory_agentship_payment_monitor(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  entity uuid := (p_data->>'legal_entity_id')::uuid;
  period text := p_data->>'month';
  first_day date;
  next_month date;
  filter_status text := nullif(p_data->>'status','');
  filter_channel text := nullif(p_data->>'channel','');
  filter_method text := nullif(p_data->>'method','');
  search_text text := lower(left(btrim(coalesce(p_data->>'search','')),120));
  after_at timestamptz := (p_data#>>'{cursor,at}')::timestamptz;
  after_id uuid := (p_data#>>'{cursor,id}')::uuid;
  wanted uuid := (p_data->>'id')::uuid;
  result jsonb;
  agentship_access boolean := public.current_user_has_permission('factory_agents.view');
begin
  if agentship_access then
    perform factory_agent_programme.require_agent_admin(false);
  elsif not feedx_integrations.payment_admin_allowed(false) or p_action='overview' then
    raise exception using errcode='42501',message='Agentship Payments access is required.';
  end if;
  if p_action='entities' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',coalesce(nullif(e.display_name,''),e.legal_company_name))
      order by e.legal_company_name),'[]') from public.legal_entities e where exists(
        select from factory_agent_programme.policies p where p.legal_entity_id=e.id));
  end if;

  if entity is null or not exists(select from factory_agent_programme.policies p where p.legal_entity_id=entity) then
    raise exception using errcode='22023',message='Choose an Agentship Legal Entity.';
  end if;
  if p_action='detail' then
    select to_jsonb(r) || jsonb_build_object('reviewed_at',p.reviewed_at,'paid_on',p.paid_on,
      'evidence',p.evidence,'notes',p.notes,'rejection_reason',p.rejection_reason,'refund_reference',e.reason)
    into result from factory_agent_programme.agentship_payment_records(entity) r
    left join factory_agent_programme.trade_payments p on p.id=r.id and r.kind='payment'
    left join factory_agent_programme.trade_events e on e.id=r.id and r.kind='refund'
    where (r.id=wanted or r.attempt_id=wanted) and (agentship_access or r.method='online_payment');
    if result is null then raise exception using errcode='P0002',message='Payment record unavailable.'; end if;
    return result;
  end if;

  if period is null or period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception using errcode='22023',message='Choose a reporting month.';
  end if;
  first_day:=(period||'-01')::date;
  next_month:=(first_day+interval '1 month')::date;

  if p_action='list' then
    return (with page as (
      select r.* from factory_agent_programme.agentship_payment_records(entity) r
      where coalesce(r.collected_on,(r.activity_at at time zone 'Asia/Kuala_Lumpur')::date)>=first_day
        and coalesce(r.collected_on,(r.activity_at at time zone 'Asia/Kuala_Lumpur')::date)<next_month
        and (agentship_access or r.method='online_payment')
        and (filter_status is null or r.status=filter_status
          or (filter_status='exceptions' and r.status in ('failed','uncertain','retryable','review'))
          or (filter_status='provider' and r.kind='attempt'))
        and (filter_channel is null or r.channel=filter_channel)
        and (filter_method is null or r.method=filter_method or (filter_method='manual' and r.method not in ('online_payment','refund')))
        and (search_text='' or position(search_text in lower(concat_ws(' ',r.number,r.reference,r.provider_id,r.attempt_id)))>0)
        and (after_at is null or (r.activity_at,r.id)<(after_at,after_id))
      order by r.activity_at desc,r.id desc limit 26
    ), visible as (select * from page order by activity_at desc,id desc limit 25)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(v) order by v.activity_at desc,v.id desc) from visible v),'[]'),
      'next_cursor',case when (select count(*) from page)>25 then
        (select jsonb_build_object('at', activity_at,'id',id) from visible order by activity_at,id limit 1) end));
  elsif p_action='overview' then
    return (with records as materialized (
      select r.* from factory_agent_programme.agentship_payment_records(entity) r
      where coalesce(r.collected_on,(r.activity_at at time zone 'Asia/Kuala_Lumpur')::date)>=first_day
        and coalesce(r.collected_on,(r.activity_at at time zone 'Asia/Kuala_Lumpur')::date)<next_month
    ), obligations as (
      select factory_agent_programme.order_payable(o.id,o.amount) as amount
      from factory_agent_programme.trade_orders o
      join factory_agent_programme.policies p on p.id=o.policy_id
      where p.legal_entity_id=entity and o.mode<>'consignment' and o.status='approved'
        and not exists(select from factory_agent_programme.trade_payments t where t.order_id=o.id and t.status='verified')
      union all
      select s.amount
      from factory_agent_programme.trade_settlements s
      join factory_agent_programme.trade_events e on e.settlement_id=s.id
      join factory_agent_programme.trade_orders o on o.id=e.order_id
      join factory_agent_programme.policies p on p.id=o.policy_id
      where s.status='outstanding' and s.amount>0
      group by s.id having bool_and(p.legal_entity_id is not distinct from entity)
    ), totals as (
      select sum(r.amount) filter(where r.kind='payment' and r.status='verified') collected,
        count(*) filter(where r.kind='payment' and r.status='verified' and r.amount is null) missing_amounts,
        sum(r.amount) filter(where r.kind='refund') refunds,
        count(*) filter(where r.kind='attempt' and r.status in ('failed','retryable')) failed,
        count(*) filter(where r.kind='attempt' and r.status in ('failed','uncertain','retryable','review')) exceptions,
        count(*) filter(where r.kind='payment' and r.status='submitted') to_review
      from records r
    )
    select jsonb_build_object(
      'collected',coalesce(t.collected,0),'missing_amounts',t.missing_amounts,'refunds',coalesce(t.refunds,0),
      'failed_attempts',t.failed,'exceptions',t.exceptions,'to_review',t.to_review,
      'outstanding',(select coalesce(sum(amount),0) from obligations),'open_obligations',(select count(amount) from obligations),
      'bank_settlements',null,
      'methods',coalesce((select jsonb_agg(to_jsonb(m) order by m.amount desc nulls last) from (
        select r.method,sum(r.amount) amount,count(*) payments from records r where r.kind='payment' and r.status='verified'
        group by r.method
      ) m),'[]'),
      'daily',coalesce((select jsonb_agg(jsonb_build_object('day',g.day::date,'amount',coalesce(m.amount,0)) order by g.day)
        from generate_series(first_day::timestamp,(next_month-1)::timestamp,interval '1 day') g(day)
        left join (select r.collected_on,sum(r.amount) amount from records r
          where r.kind='payment' and r.status='verified' group by r.collected_on) m on m.collected_on=g.day::date
      ),'[]'))
    from totals t);
  end if;
  raise exception using errcode='22023',message='Choose a Payments view.';
end;
$$;

revoke all on function public.factory_agentship_payment_monitor(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_payment_monitor(text,jsonb) to authenticated;

-- Both Admin Consignment views enrich the same order row with current fulfilment context.
create function factory_agent_programme.admin_consignment_context(p_programme uuid,p_order uuid,p_detail boolean)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  o factory_agent_programme.trade_orders;
  f factory_agent_programme.trade_fulfilments;
  member factory_agent_programme.agents;
  policy factory_agent_programme.policies;
  at_time timestamptz := statement_timestamp();
  blocker text;
  agent_details jsonb;
  exposure numeric;
  result jsonb;
begin
  select * into strict o from factory_agent_programme.trade_orders
    where programme_id=p_programme and id=p_order and mode='consignment';
  select * into f from factory_agent_programme.trade_fulfilments where order_id=o.id;
  result := jsonb_build_object('status',o.status,'updated_at',o.updated_at,
    'delivery_method',f.snapshot->>'method','delivery_fee',f.delivery_fee,
    'delivery_rule',f.snapshot->>'delivery_rule',
    'fulfilment_status',factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method',
      case when o.status='approved' then 'pending' else o.status end),
    'fulfilment_eligible',o.status='approved' and factory_agent_programme.fulfilment_blocker(o,at_time) is null);
  if not p_detail and o.status<>'submitted' then return result; end if;

  if o.status in ('submitted','approved') then
    if p_detail then
      agent_details := public.factory_agents_admin_member_details(p_programme,o.agent_id);
      select quantity into exposure from factory_agent_programme.trade_exposure
        where programme_id=p_programme and agent_id=o.agent_id;
    end if;
    begin
      member := factory_agent_programme.trade_require_membership(p_programme,o.agent_id,at_time);
      policy := factory_agent_programme.applicable_policy(p_programme,at_time);
      perform factory_agent_programme.trade_check_consignment(member,policy,0,at_time);
    exception when insufficient_privilege or sqlstate '55000' or sqlstate 'PT409' or no_data_found then
      blocker := sqlerrm;
    end;
    result := result || jsonb_build_object('eligibility',jsonb_build_object(
      'membership',agent_details->>'status','approval',agent_details->>'consignment_approval',
      'rank',agent_details->>'rank','limit_packs',agent_details->'consignment_limit_packs',
      'exposure_packs',coalesce(exposure,0),'blocker',blocker),
      'fulfilment_blocker',case when o.status='approved' then factory_agent_programme.fulfilment_blocker(o,at_time) end);
  end if;
  return result;
end;
$$;

revoke all on function factory_agent_programme.admin_consignment_context(uuid,uuid,boolean) from public,anon,authenticated,service_role;

do $$
declare
  definition text := pg_get_functiondef('public.factory_agentship_trade_admin(uuid,text,jsonb)'::regprocedure);
  old_return text := $old$  return factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data);$old$;
begin
  if strpos(definition,old_return)=0 then raise exception 'Unexpected Agentship Admin trade entrypoint.'; end if;
  execute replace(definition,old_return,$new$
  if p_action='consignment_detail' then
    return factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data)
      || factory_agent_programme.admin_consignment_context(p_programme,(p_data->>'id')::uuid,true);
  elsif p_action='consignment_list' then
    declare
      records jsonb := factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data);
      enriched jsonb;
    begin
      select coalesce(jsonb_agg(row || factory_agent_programme.admin_consignment_context(
        p_programme,(row->>'id')::uuid,false) order by index),'[]')
      into enriched from jsonb_array_elements(records->'items') with ordinality as result(row,index);
      return jsonb_set(records,'{items}',enriched);
    end;
  end if;
  return factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data);$new$);
end
$$;

notify pgrst,'reload schema';
