create function factory_agent_programme.agent_payments_workspace(p_programme uuid,p_agent uuid,p_data jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  v_tab text:=coalesce(p_data->>'tab','to_pay');
  v_type text:=p_data->>'type';
  v_search text:=lower(btrim(coalesce(p_data->>'search','')));
  v_after uuid:=(p_data->>'after')::uuid;
  v_limit integer:=coalesce((p_data->>'limit')::integer,25);
begin
  if p_agent is null then
    raise exception using errcode='42501',message='The payments workspace requires a scoped Agent.';
  end if;
  if v_tab not in ('to_pay','under_review','history') or v_type is not null and v_type not in ('wholesale','consignment')
    or v_limit not between 1 and 100 or length(v_search)>120 then
    raise exception using errcode='22023',message='Check the payment filters.';
  end if;

  return (with obligations as materialized (
    select o.id,o.number,'wholesale'::text as type,o.status,o.created_at,
      (to_jsonb(o.payment_due_at)#>>'{}') as deadline,o.payment_due_at as due_at,
      factory_agent_programme.order_payable(o.id,o.amount) as amount,
      o.payment_instructions,o.payment_due_at
    from factory_agent_programme.trade_orders o
    where o.programme_id=p_programme and o.agent_id=p_agent and o.mode='wholesale'
    union all
    select s.id,s.number,'consignment',s.status,s.created_at,s.due_date::text,
      (s.due_date+1)::timestamp at time zone 'Asia/Kuala_Lumpur',s.amount,s.payment_instructions,null::timestamptz
    from factory_agent_programme.trade_settlements s where s.programme_id=p_programme and s.agent_id=p_agent
  ), latest as (
    select o.*,p.reference,p.submitted_at,coalesce(p.status,'unsubmitted') as evidence_status,
      case when o.type='wholesale' then factory_agent_programme.wholesale_payment_readiness(o.type,o.status,p.status,
        o.amount,o.payment_instructions,o.payment_due_at) end as readiness
    from obligations o
    left join lateral (
      select p.status,p.reference,p.submitted_at from factory_agent_programme.trade_payments p
      where p.programme_id=p_programme and (o.type='wholesale' and p.order_id=o.id or o.type='consignment' and p.settlement_id=o.id)
      order by p.submitted_at desc,p.id desc limit 1
    ) p on true
  ), open_items as materialized (
    select o.id,o.id as transaction_id,null::uuid as payment_id,o.number as reference,o.type,o.reference as payment_reference,o.amount,
      case when o.evidence_status='submitted' then 'under_review' else 'to_pay' end as tab,
      case when o.evidence_status='submitted' then 'under_review'
        when nullif(btrim(o.payment_instructions),'') is null then 'instructions_missing'
        when o.evidence_status='rejected' then 'rejected' else 'pending' end as status,
      case when o.evidence_status='submitted' then 'view' when nullif(btrim(o.payment_instructions),'') is null then 'view'
        when o.evidence_status='rejected' then 'resubmit' else 'pay' end as action,
      case when o.evidence_status='submitted' then (to_jsonb(o.submitted_at)#>>'{}') else coalesce(o.deadline,(to_jsonb(o.created_at)#>>'{}')) end as relevant_date,
      case when o.evidence_status='submitted' then 'submitted' when o.deadline is not null then 'due' else 'issued' end as date_kind,
      case when o.evidence_status='submitted' then o.submitted_at else coalesce(o.due_at,'infinity'::timestamptz) end as sort_at,
      o.due_at,o.deadline,
      o.evidence_status<>'submitted' and case when o.type='consignment' then
        o.deadline::date<factory_agent_programme.business_day(statement_timestamp())
        else o.due_at<statement_timestamp() end as overdue
    from latest o
    where o.amount>0 and o.evidence_status<>'verified'
      and (o.type='consignment' and o.status='outstanding' or o.type='wholesale' and o.status='approved'
        and o.readiness in ('ready_to_pay','under_review','payment_instructions_missing'))
  ), evidence as materialized (
    select p.id,o.id as transaction_id,p.id as payment_id,o.number as reference,o.type,p.reference as payment_reference,p.amount,
      'history'::text as tab,p.status,'view'::text as action,
      case when p.status='verified' then coalesce(p.paid_on::text,to_jsonb(coalesce(p.reviewed_at,p.submitted_at))#>>'{}')
        else to_jsonb(coalesce(p.reviewed_at,p.submitted_at))#>>'{}' end as relevant_date,
      case when p.status='verified' then 'paid' else 'reviewed' end as date_kind,
      coalesce(p.reviewed_at,p.submitted_at) as sort_at,null::timestamptz as due_at,null::text as deadline,false as overdue
    from obligations o join factory_agent_programme.trade_payments p
      on (o.type='wholesale' and p.order_id=o.id or o.type='consignment' and p.settlement_id=o.id)
      and p.programme_id=p_programme and p.status in ('verified','rejected')
  ), candidates as (
    select * from open_items union all select * from evidence
  ), filtered as materialized (
    select c.* from candidates c
    where c.tab=v_tab and (v_type is null or c.type=v_type)
      and (v_search='' or strpos(lower(concat_ws(' ',c.reference,c.payment_reference)),v_search)>0)
  ), cursor_row as (
    select f.sort_at,f.id from filtered f where f.id=v_after
  ), page as (
    select f.* from filtered f where v_after is null
      or (v_tab='to_pay' and (f.sort_at,f.id)>(select c.sort_at,c.id from cursor_row c))
      or (v_tab<>'to_pay' and (f.sort_at,f.id)<(select c.sort_at,c.id from cursor_row c))
    order by case when v_tab='to_pay' then f.sort_at end asc,case when v_tab='to_pay' then f.id end asc,
      case when v_tab<>'to_pay' then f.sort_at end desc,case when v_tab<>'to_pay' then f.id end desc
    limit v_limit+1
  ), numbered as (
    select page.*,row_number() over(order by case when v_tab='to_pay' then sort_at end asc,case when v_tab='to_pay' then id end asc,
      case when v_tab<>'to_pay' then sort_at end desc,case when v_tab<>'to_pay' then id end desc) as ordinal,
      count(*) over() as page_count from page
  )
  select jsonb_build_object(
    'summary',(select jsonb_build_object('total_outstanding',coalesce(sum(amount),0),
      'actionable_amount',coalesce(sum(amount) filter(where action in ('pay','resubmit')),0),
      'under_review',coalesce(sum(amount) filter(where tab='under_review'),0),
      'total_paid',(select coalesce(sum(amount),0) from evidence where status='verified'),
      'next_due',(select deadline from open_items where action in ('pay','resubmit') and due_at is not null order by due_at,id limit 1))
      from open_items),
    'items',coalesce(jsonb_agg(to_jsonb(n)-array['ordinal','page_count','sort_at','due_at','deadline','tab'] order by n.ordinal)
      filter(where n.ordinal<=v_limit),'[]'::jsonb),
    'next_cursor',(array_agg(n.id) filter(where n.ordinal=v_limit and n.page_count>v_limit))[1])
  from numbered n);
end;
$$;

-- Called only for an already-authorized order or statement. Keep internal staff notes out of the history.
create function factory_agent_programme.agent_payment_evidence_history(p_programme uuid,p_order uuid,p_settlement uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'reference',p.reference,'status',p.status,'amount',p.amount,
    'submitted_at',p.submitted_at,'reviewed_at',p.reviewed_at,'paid_on',p.paid_on,'rejection_reason',p.rejection_reason,
    'has_slip',exists(select from factory_agent_programme.trade_payment_slips s where s.payment_id=p.id))
    order by p.submitted_at desc,p.id desc),'[]'::jsonb)
  from factory_agent_programme.trade_payments p
  where p.programme_id=p_programme and (p.order_id=p_order or p.settlement_id=p_settlement)
$$;

create function factory_agent_programme.unissued_consignment_balance(p_programme uuid,p_agent uuid)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(sum(e.amount),0) from factory_agent_programme.trade_events e
  join factory_agent_programme.trade_orders o on o.id=e.order_id where o.programme_id=p_programme
    and (p_agent is null or o.agent_id=p_agent) and e.kind='sale' and e.status='approved' and e.settlement_id is null
$$;

revoke all on function factory_agent_programme.agent_payments_workspace(uuid,uuid,jsonb),
  factory_agent_programme.agent_payment_evidence_history(uuid,uuid,uuid),
  factory_agent_programme.unissued_consignment_balance(uuid,uuid) from public,anon,authenticated,service_role;

create function pg_temp.payments_workspace_replace(definition text,old text,new text)
returns text language plpgsql as $$
begin
  if strpos(definition,old)=0 then raise exception 'Unexpected payments integration definition (%).',old; end if;
  return replace(definition,old,new);
end;
$$;

do $$
declare
  gateway text:=pg_get_functiondef('public.factory_agentship_portal(text,text,text,text,text,text,jsonb)'::regprocedure);
  commands text:=pg_get_functiondef('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)'::regprocedure);
  reads text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
begin
  execute pg_temp.payments_workspace_replace(gateway,$old$'trade_payment_slip'$old$,$new$'trade_payment_slip','payments_workspace'$new$);
  commands:=pg_temp.payments_workspace_replace(commands,$old$'trade_payment_slip');$old$,
    $new$'trade_payment_slip','payments_workspace');$new$);
  commands:=pg_temp.payments_workspace_replace(commands,$old$'trade_payment_slip'
  ))$old$,$new$'trade_payment_slip','payments_workspace'
  ))$new$);
  execute pg_temp.payments_workspace_replace(commands,$old$    return factory_agent_programme.trade_read(p_programme,p_agent,p_action,p_data);$old$,
    $new$    if p_action='payments_workspace' then return factory_agent_programme.agent_payments_workspace(p_programme,p_agent,p_data); end if;
    v_result:=factory_agent_programme.trade_read(p_programme,p_agent,p_action,p_data);
    if p_agent is not null and p_action='consignment_settlement_detail' then
      return v_result || jsonb_build_object('payment_history',
        factory_agent_programme.agent_payment_evidence_history(p_programme,null,(p_data->>'id')::uuid));
    elsif p_agent is not null and p_action='order_detail' and v_result->>'mode'='wholesale' then
      return v_result || jsonb_build_object('payment_history',
        factory_agent_programme.agent_payment_evidence_history(p_programme,(p_data->>'id')::uuid,null));
    end if;
    return v_result;$new$);
  reads:=pg_temp.payments_workspace_replace(reads,$old$'limit_packs',case when v_scope is not null then coalesce(v_cap,0) end,'overdue_amount',v_overdue,$old$,
    $new$'limit_packs',case when v_scope is not null then coalesce(v_cap,0) end,'overdue_amount',v_overdue,
        'awaiting_statement',factory_agent_programme.unissued_consignment_balance(p_programme,v_scope),$new$);
  execute pg_temp.payments_workspace_replace(reads,$old$'awaiting_statement',(select coalesce(sum(e.amount),0) from factory_agent_programme.trade_events e
          join factory_agent_programme.trade_orders o on o.id=e.order_id where o.programme_id=p_programme
          and (v_scope is null or o.agent_id=v_scope) and e.kind='sale' and e.status='approved' and e.settlement_id is null),$old$,
    $new$'awaiting_statement',factory_agent_programme.unissued_consignment_balance(p_programme,v_scope),$new$);
end;
$$;

notify pgrst,'reload schema';
