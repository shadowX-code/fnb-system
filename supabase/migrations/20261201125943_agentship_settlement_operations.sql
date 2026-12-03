-- Canonical reward generator shared by Admin and the draft worker. A null creator
-- identifies the system worker in the same statement and audit records.
alter table factory_agent_programme.earnings_statements alter column created_by drop not null;

create function factory_agent_programme.generate_reward_draft(
  p_programme uuid,v_agent uuid,v_kind text,v_period date,v_actor uuid,v_now timestamptz,p_skip_empty boolean
) returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $body$
declare
  v_statement factory_agent_programme.earnings_statements;
  v_lines jsonb;
  v_amount numeric;
  v_id uuid;
begin
    if coalesce(v_kind,'') not in ('rebate','commission','agent_referral') or v_period>=factory_agent_programme.earnings_period(null,v_now)
      or not exists (select 1 from factory_agent_programme.agents
        where programme_id=p_programme and id=v_agent and status<>'pending_activation') then
      raise exception using errcode='22023', message='Choose a registered agent, earnings kind and closed month.';
    end if;
    select * into v_statement from factory_agent_programme.earnings_statements
    where programme_id=p_programme and agent_id=v_agent and kind=v_kind and period_start=v_period;
    if v_statement.id is not null and v_statement.status<>'draft' then
      return factory_agent_programme.earnings_statement_json(v_statement.id,true);
    end if;
    v_lines := factory_agent_programme.earnings_snapshot(p_programme,v_agent,v_period,v_kind);
    if p_skip_empty and v_statement.id is null and v_lines='[]'::jsonb then
      return null;
    end if;
    if exists(select 1 from factory_agent_programme.earnings_statements
      where programme_id=p_programme and agent_id=v_agent and kind=v_kind and period_start<>v_period
        and (status='draft' or period_start>v_period)) then
      raise exception using errcode='PT409', message='Close the open draft and generate statements in chronological order.';
    end if;
    if v_statement.id is not null and v_statement.lines=v_lines then
      return factory_agent_programme.earnings_statement_json(v_statement.id,true);
    end if;
    select coalesce(sum((l->>'amount')::numeric),0) into v_amount from jsonb_array_elements(v_lines) l;
    insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,lines,subtotal,created_by)
    values(p_programme,v_agent,v_period,v_kind,v_lines,v_amount,v_actor)
    on conflict(programme_id,agent_id,kind,period_start) do update set lines=excluded.lines,subtotal=excluded.subtotal
    returning id into v_id;
    insert into public.audit_logs(user_id,action,module,description,metadata)
    values(case when v_actor is not null then auth.uid() end,'earnings_generate','factory_agents','Agent earnings draft calculated',
      jsonb_build_object('programme_id',p_programme,'record_id',v_id,'actor_employee_id',v_actor));
    return factory_agent_programme.earnings_statement_json(v_id,true);
end;
$body$;

do $migration$
declare
 f text:=pg_get_functiondef('public.factory_agentship_earnings_admin(uuid,text,jsonb)'::regprocedure);
 generation_start text:=$anchor$  if p_action='earnings_generate' then$anchor$;
 generation_end text:=$anchor$  if p_action is null or p_action not in ($anchor$;
 start_at integer:=strpos(f,generation_start);
 end_at integer:=strpos(f,generation_end);
begin
  if start_at=0 or end_at<=start_at
    or strpos(substring(f from start_at for end_at-start_at),'Agent earnings draft calculated')=0 then
    raise exception 'Unexpected reward generation authority.';
  end if;
  execute overlay(f placing $new$  if p_action='earnings_generate' then
    return factory_agent_programme.generate_reward_draft(p_programme,(p_data->>'agent_id')::uuid,
      p_data->>'kind',factory_agent_programme.earnings_period(p_data->>'month',v_now),v_actor,v_now,false);
  end if;

$new$ from start_at for end_at-start_at);
end;
$migration$;

-- Review metadata only. Sales remain unissued until the canonical statement is created.
create table factory_agent_programme.consignment_statement_drafts (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  agent_id uuid not null,
  event_ids uuid[] not null check (cardinality(event_ids) between 1 and 100),
  due_date date not null,
  status text not null default 'draft' check (status in ('draft','approved','issued','superseded')),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid references public.employees(id),
  approved_at timestamptz,
  approved_by uuid references public.employees(id),
  settlement_id uuid unique references factory_agent_programme.trade_settlements(id),
  foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  check ((status='issued')=(settlement_id is not null))
);
alter table factory_agent_programme.consignment_statement_drafts enable row level security;
revoke all on factory_agent_programme.consignment_statement_drafts from public,anon,authenticated,service_role;
create index consignment_drafts_scope on factory_agent_programme.consignment_statement_drafts(programme_id,agent_id,due_date)
  where status in ('draft','approved');

create function factory_agent_programme.consignment_draft_sales(p_programme uuid,p_agent uuid,p_ids uuid[])
returns table(id uuid, order_number text, amount numeric, due_date date, confirmed_at timestamptz, quantity bigint,
  policy_version integer, rank text, settlement_id uuid)
language sql stable set search_path=pg_catalog,pg_temp as $$
  select e.id,o.number,e.amount,e.due_date,e.reviewed_at,sum(i.quantity),p.version,
    string_agg(distinct l.price_snapshot#>>'{tier,name}',', '),e.settlement_id
  from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
  left join factory_agent_programme.policies p on p.id=o.policy_id
  join factory_agent_programme.trade_event_items i on i.event_id=e.id
  join factory_agent_programme.trade_order_items l on l.id=i.order_item_id
  where o.programme_id=p_programme and o.agent_id=p_agent and o.mode='consignment'
    and e.id=any(p_ids) and e.kind='sale' and e.status='approved'
  group by e.id,o.number,p.version
$$;

create function factory_agent_programme.generate_consignment_drafts(
  p_programme uuid,p_agent uuid,p_month date,p_day date,p_actor uuid
) returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  candidate record;
  draft_id uuid;
  results jsonb:='[]';
begin
  update factory_agent_programme.consignment_statement_drafts d set status='superseded'
  where d.programme_id=p_programme and (p_agent is null or d.agent_id=p_agent)
    and d.status in ('draft','approved') and exists (
      select from factory_agent_programme.trade_events e where e.id=any(d.event_ids) and e.settlement_id is not null);
  for candidate in
    select agent_id,due_date,array_agg(id order by id) ids
    from (
      select o.agent_id,e.id,e.due_date,
        (row_number() over(partition by o.agent_id,e.due_date order by e.id)-1)/100 as chunk
      from factory_agent_programme.trade_events e
      join factory_agent_programme.trade_orders o on o.id=e.order_id
      where o.programme_id=p_programme and o.mode='consignment'
        and (p_agent is null or o.agent_id=p_agent) and e.kind='sale' and e.status='approved'
        and e.settlement_id is null and e.due_date<=p_day
        and (p_month is null or e.due_date>=p_month and e.due_date<p_month+interval '1 month')
        and not exists (select from factory_agent_programme.consignment_statement_drafts d
          where d.programme_id=p_programme and d.agent_id=o.agent_id and d.status in ('draft','approved') and e.id=any(d.event_ids))
    ) sales group by agent_id,due_date,chunk order by due_date,agent_id,chunk limit 100
  loop
    insert into factory_agent_programme.consignment_statement_drafts(programme_id,agent_id,event_ids,due_date,created_by)
    values(p_programme,candidate.agent_id,candidate.ids,candidate.due_date,p_actor) returning id into draft_id;
    results:=results||jsonb_build_array(jsonb_build_object('agent_id',candidate.agent_id,'id',draft_id,'status','draft','period',candidate.due_date));
  end loop;
  return results;
end;
$$;

create function factory_agent_programme.generate_reward_drafts(
  p_programme uuid,p_agent uuid,p_month date,p_kind text,p_actor uuid,p_at timestamptz
) returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  candidate record;
  result jsonb;
  results jsonb:='[]';
begin
  if p_month>=factory_agent_programme.earnings_period(null,p_at)
    or (p_kind is not null and p_kind not in ('rebate','commission')) then
    raise exception using errcode='22023',message='Choose a closed reward month and a supported reward type.';
  end if;
  for candidate in
    with activity as (
      select f.agent_id,kind from factory_agent_programme.trade_earnings f
      cross join (values ('rebate'),('commission')) reward(kind)
      where f.programme_id=p_programme
        and f.eligible_at>=p_month::timestamp at time zone 'Asia/Kuala_Lumpur'
        and f.eligible_at<(p_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur'
        and (reward.kind='rebate' or f.mode='referral')
      union
      select s.agent_id,s.kind from factory_agent_programme.earnings_statements s
      where s.programme_id=p_programme and (s.period_start=p_month or s.period_start<p_month and s.status in ('approved','settled'))
    )
    select a.agent_id,a.kind from activity a join factory_agent_programme.agents member on member.id=a.agent_id and member.programme_id=p_programme
    where member.status<>'pending_activation' and (p_agent is null or a.agent_id=p_agent)
      and a.kind in ('rebate','commission') and (p_kind is null or a.kind=p_kind)
    order by a.agent_id,a.kind
  loop
    begin
      result:=factory_agent_programme.generate_reward_draft(p_programme,candidate.agent_id,candidate.kind,p_month,p_actor,p_at,true);
      if result is not null then
        results:=results||jsonb_build_array(jsonb_build_object('agent_id',candidate.agent_id,'kind',candidate.kind,
          'id',result->'id','status',result->'status','period',to_char(p_month,'YYYY-MM')));
      end if;
    exception when sqlstate 'PT409' then
      results:=results||jsonb_build_array(jsonb_build_object('agent_id',candidate.agent_id,'kind',candidate.kind,'status','exception',
        'period',to_char(p_month,'YYYY-MM'),'message',sqlerrm));
    end;
  end loop;
  return results;
end;
$$;

create function factory_agent_programme.agent_statement_name(p_programme uuid,p_agent uuid)
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(nullif(a.profile->>'business_name',''),nullif(a.profile->>'contact_name',''),c.customer_name,'Agent')
  from factory_agent_programme.agents a left join public.factory_customers c on c.id=a.customer_id
  where a.programme_id=p_programme and a.id=p_agent
$$;

create function factory_agent_programme.settlement_workspace(p_programme uuid,p_family text,p_data jsonb,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with filters as (
  select nullif(p_data->>'agent_id','')::uuid agent_id,nullif(p_data->>'status','') status,
    nullif(p_data->>'kind','') kind,nullif(btrim(p_data->>'search'),'') search,
    case when nullif(p_data->>'month','') is not null then (left(p_data->>'month',7)||'-01')::date end as period_month,
    nullif(p_data#>>'{after,created_at}','')::timestamptz after_at,nullif(p_data#>>'{after,id}','')::uuid after_id
), rows as materialized (
  select d.id,d.agent_id,'Draft' reference,d.created_at,d.due_date period,d.status,
    coalesce(sum(s.amount),0) amount,null::text kind,null::text payment_status
  from factory_agent_programme.consignment_statement_drafts d cross join filters f
  left join lateral factory_agent_programme.consignment_draft_sales(p_programme,d.agent_id,d.event_ids) s on s.settlement_id is null
  where p_family='consignment' and d.programme_id=p_programme and d.status in ('draft','approved')
    and (f.agent_id is null or d.agent_id=f.agent_id)
    and (f.period_month is null or d.due_date>=f.period_month and d.due_date<f.period_month+interval '1 month')
  group by d.id
  union all
  select s.id,s.agent_id,s.number,s.created_at,s.due_date,
    case when s.status='settled' then 'settled' when p.status='submitted' then 'under_review' else 'outstanding' end,
    s.amount,null,p.status
  from factory_agent_programme.trade_settlements s cross join filters f
  left join lateral (select payment.status from factory_agent_programme.trade_payments payment where payment.settlement_id=s.id
    order by payment.submitted_at desc,payment.id desc limit 1) p on true
  where p_family='consignment' and s.programme_id=p_programme
    and (f.agent_id is null or s.agent_id=f.agent_id)
    and (f.period_month is null or s.due_date>=f.period_month and s.due_date<f.period_month+interval '1 month')
  union all
  select s.id,s.agent_id,to_char(s.period_start,'YYYY-MM'),s.created_at,s.period_start,s.status,
    s.subtotal+coalesce(a.amount,0),s.kind,null
  from factory_agent_programme.earnings_statements s cross join filters f
  left join lateral (select sum(a.amount) amount from factory_agent_programme.earnings_adjustments a where a.statement_id=s.id) a on true
  where p_family='rewards' and s.programme_id=p_programme and s.kind in ('rebate','commission')
    and (f.agent_id is null or s.agent_id=f.agent_id) and (f.period_month is null or s.period_start=f.period_month)
    and (f.kind is null or s.kind=f.kind)
), names as materialized (
  select a.id agent_id,factory_agent_programme.agent_statement_name(p_programme,a.id) agent_name
  from factory_agent_programme.agents a where a.programme_id=p_programme and a.status<>'pending_activation'
), metadata as (
  select jsonb_build_object('draft_count',count(*) filter(where status='draft'),
    'approved_count',count(*) filter(where status='approved'),
    'outstanding',coalesce(sum(amount) filter(where status in ('outstanding','under_review')),0),
    'under_review',coalesce(sum(amount) filter(where status='under_review'),0),
    'overdue',coalesce(sum(amount) filter(where status='outstanding' and period<factory_agent_programme.business_day(p_at)),0),
    'awaiting_payout',coalesce(sum(amount) filter(where status='approved' and amount>0),0),
    'reconciliation_count',count(*) filter(where status='approved' and amount<=0),
    'paid',coalesce(sum(amount) filter(where status='settled' and amount>0),0)) summary
  from rows
), matching as (
  select r.*,n.agent_name,row_number() over(order by r.created_at desc,r.id desc) ordinal
  from rows r left join names n using(agent_id) cross join filters f
  where (f.status is null or r.status=f.status)
    and (f.search is null or strpos(lower(concat_ws(' ',r.reference,n.agent_name)),lower(f.search))>0)
    and (f.after_id is null or (r.created_at,r.id)<(f.after_at,f.after_id))
  order by r.created_at desc,r.id desc limit 26
)
select jsonb_build_object('summary',metadata.summary,
  'items',(select coalesce(jsonb_agg(to_jsonb(m)-'ordinal' order by ordinal),'[]') from matching m where ordinal<=25),
  'next_cursor',case when exists(select from matching where ordinal=26) then
    (select jsonb_build_object('created_at',created_at,'id',id) from matching where ordinal=25) end,
  'agents',(select coalesce(jsonb_agg(to_jsonb(n) order by agent_name,agent_id),'[]') from names n),
  'last_closed_month',to_char(factory_agent_programme.earnings_period(null,p_at)-interval '1 month','YYYY-MM'),
  'business_month',to_char(factory_agent_programme.earnings_period(null,p_at),'YYYY-MM'))
from metadata
$$;

create function factory_agent_programme.reward_statement_evidence(p_id uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with statement as (
  select * from factory_agent_programme.earnings_statements where id=p_id
), lines as (
  select l.value,l.ordinality,p.settings,o.number,o.rank,
    sum(case when l.value->>'line_type'='qualified_sale' then
      factory_agent_programme.qualifying_volume((l.value->>'quantity_packs')::numeric,o.snapshot) else 0 end) over () qualifying
  from statement s cross join lateral jsonb_array_elements(s.lines) with ordinality l
  left join factory_agent_programme.policies p on p.id=(l.value->>'policy_id')::uuid
  left join lateral (
    select o.number,i.price_snapshot snapshot,i.price_snapshot#>>'{tier,name}' rank
    from factory_agent_programme.trade_order_items i join factory_agent_programme.trade_orders o on o.id=i.order_id
    where (o.programme_id,o.agent_id)=(s.programme_id,s.agent_id) and i.id=(l.value->>'source_id')::uuid and l.value->>'mode'<>'consignment'
    union all
    select o.number,i.price_snapshot,i.price_snapshot#>>'{tier,name}'
    from factory_agent_programme.trade_event_items e join factory_agent_programme.trade_order_items i on i.id=e.order_item_id
    join factory_agent_programme.trade_orders o on o.id=i.order_id
    where (o.programme_id,o.agent_id)=(s.programme_id,s.agent_id) and e.id=(l.value->>'source_id')::uuid and l.value->>'mode'='consignment'
  ) o on true
)
select factory_agent_programme.earnings_statement_json(s.id,true)
  || jsonb_build_object('agent_name',factory_agent_programme.agent_statement_name(s.programme_id,s.agent_id),
    'lines',(select coalesce(jsonb_agg(l.value||jsonb_build_object('order_number',l.number,'rank',
      case when l.value->>'rate_basis'='monthly_volume' and l.value->>'line_type'='qualified_sale' then
        factory_agent_programme.earnings_tier(l.settings,l.qualifying)->>'name'
        when l.value->>'rate_basis'='transaction_tier' or l.value->>'mode'='referral' then l.rank end)
      order by l.ordinality),'[]') from lines l))
from statement s
$$;

create function public.factory_agentship_settlement_admin(p_programme uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
<<settlement_operation>>
declare
  actor uuid:=factory_agent_programme.require_agent_admin(p_action not in ('list','detail'));
  family text:=p_data->>'family';
  agent_id uuid:=nullif(p_data->>'agent_id','')::uuid;
  statement_id uuid:=nullif(p_data->>'id','')::uuid;
  at_time timestamptz;
  month date;
  draft factory_agent_programme.consignment_statement_drafts;
  statement factory_agent_programme.earnings_statements;
  sale_ids uuid[];
  due date;
  results jsonb:='[]';
  entry jsonb;
  staged jsonb;
  resolved_id uuid;
  resolved_agent uuid;
  current_amount numeric;
begin
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>20000
    or coalesce(family,'') not in ('consignment','rewards') then
    raise exception using errcode='22023',message='Choose a settlement workspace.';
  end if;
  if p_action in ('list','detail') then
    perform 1 from factory_agent_programme.programmes where id=p_programme;
  else
    perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  end if;
  if not found then raise exception using errcode='P0002',message='Programme unavailable.'; end if;
  at_time:=clock_timestamp();
  if nullif(p_data->>'month','') is not null then
    if family='consignment' and p_data->>'month' ~ '^2[0-9]{3}-(0[1-9]|1[0-2])$' then
      month:=(p_data->>'month'||'-01')::date;
    else
      month:=factory_agent_programme.earnings_period(p_data->>'month',at_time);
    end if;
  end if;
  if agent_id is not null and not exists(select from factory_agent_programme.agents a where a.programme_id=p_programme and a.id=agent_id) then
    raise exception using errcode='P0002',message='Agent unavailable.';
  end if;

  if p_action='list' then
    return factory_agent_programme.settlement_workspace(p_programme,family,p_data,at_time);
  elsif p_action='generate' then
    if family='consignment' then
      results:=factory_agent_programme.generate_consignment_drafts(p_programme,agent_id,month,factory_agent_programme.business_day(at_time),actor);
    else
      month:=coalesce(month,(factory_agent_programme.earnings_period(null,at_time)-interval '1 month')::date);
      results:=factory_agent_programme.generate_reward_drafts(p_programme,agent_id,month,nullif(p_data->>'kind',''),actor,at_time);
    end if;
  elsif p_action='detail' then
    if family='rewards' then
      select * into statement from factory_agent_programme.earnings_statements s
        where s.programme_id=p_programme and s.id=statement_id and s.kind in ('rebate','commission');
      if not found then raise exception using errcode='P0002',message='Reward statement unavailable.'; end if;
      return factory_agent_programme.reward_statement_evidence(statement.id);
    end if;
    select * into draft from factory_agent_programme.consignment_statement_drafts d where d.programme_id=p_programme and d.id=statement_id;
    if found and draft.status<>'issued' then
      return (select jsonb_build_object('id',draft.id,'agent_id',draft.agent_id,
        'agent_name',factory_agent_programme.agent_statement_name(p_programme,draft.agent_id),
        'status',draft.status,'due_date',draft.due_date,'created_at',draft.created_at,'approved_at',draft.approved_at,
        'amount',coalesce(sum(s.amount),0),'items',coalesce(jsonb_agg(to_jsonb(s) order by s.confirmed_at,s.id),'[]'),
        'changed',count(*)<>cardinality(draft.event_ids) or coalesce(bool_or(s.settlement_id is not null),false))
        from factory_agent_programme.consignment_draft_sales(p_programme,draft.agent_id,draft.event_ids) s);
    end if;
    statement_id:=coalesce(draft.settlement_id,statement_id);
    entry:=public.factory_agentship_trade_admin(p_programme,'consignment_settlement_detail',jsonb_build_object('id',statement_id));
    return entry||jsonb_build_object('agent_name',factory_agent_programme.agent_statement_name(p_programme,(entry->>'agent_id')::uuid),
      'payment_history',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'status',p.status,'reference',p.reference,
        'amount',p.amount,'paid_on',p.paid_on,'method',p.method,'evidence',p.evidence,'notes',p.notes,
        'rejection_reason',p.rejection_reason,'submitted_at',p.submitted_at,'reviewed_at',p.reviewed_at,
        'has_slip',exists(select from factory_agent_programme.trade_payment_slips sp where sp.payment_id=p.id))
        order by p.submitted_at desc,p.id desc) from factory_agent_programme.trade_payments p
        where p.programme_id=p_programme and p.settlement_id=statement_id),'[]'),
      'items',(select coalesce(jsonb_agg(to_jsonb(s) order by s.confirmed_at,s.id),'[]')
        from factory_agent_programme.consignment_draft_sales(p_programme,(entry->>'agent_id')::uuid,
          array(select (item->>'id')::uuid from jsonb_array_elements(entry->'items') item)) s));
  elsif p_action='select_sales' and family='consignment' then
    if agent_id is null or jsonb_typeof(p_data->'event_ids') is distinct from 'array'
      or jsonb_array_length(p_data->'event_ids') not between 1 and 100 then
      raise exception using errcode='22023',message='Select 1 to 100 confirmed sales for an agent.';
    end if;
    sale_ids:=array(select distinct value::uuid from jsonb_array_elements_text(p_data->'event_ids') order by value::uuid);
    if cardinality(sale_ids)<>jsonb_array_length(p_data->'event_ids') then
      raise exception using errcode='22023',message='Select each sale once.';
    end if;
    select * into draft from factory_agent_programme.consignment_statement_drafts d
      where d.programme_id=p_programme and d.agent_id=settlement_operation.agent_id and d.status<>'superseded' and d.event_ids=sale_ids;
    if found then return jsonb_build_object('id',draft.id,'status',draft.status); end if;
    select min(s.due_date) into due from factory_agent_programme.consignment_draft_sales(p_programme,agent_id,sale_ids) s
      where s.settlement_id is null having count(*)=cardinality(sale_ids);
    if not found or due is null or exists(select from factory_agent_programme.consignment_statement_drafts d
      where d.programme_id=p_programme and d.status in ('draft','approved') and d.event_ids && sale_ids) then
      raise exception using errcode='PT409',message='One or more sales already belong to a draft or an issued statement.';
    end if;
    insert into factory_agent_programme.consignment_statement_drafts(programme_id,agent_id,event_ids,due_date,created_by)
    values(p_programme,agent_id,sale_ids,due,actor) returning * into draft;
    return jsonb_build_object('id',draft.id,'status',draft.status);
  elsif p_action='issue' and family='consignment' then
    select * into draft from factory_agent_programme.consignment_statement_drafts d where d.programme_id=p_programme and d.id=statement_id;
    if not found then raise exception using errcode='P0002',message='Consignment draft unavailable.'; end if;
    if draft.status='issued' then return jsonb_build_object('id',draft.settlement_id,'status','issued'); end if;
    if draft.status<>'approved' then raise exception using errcode='PT409',message='Approve the statement before issuing it.'; end if;
    if not exists(select from factory_agent_programme.trade_terms t where t.programme_id=p_programme and nullif(btrim(t.payment_instructions),'') is not null) then
      raise exception using errcode='55000',message='Set payment instructions in Programme Settings before issuing this statement.';
    end if;
    entry:=public.factory_agentship_trade_admin(p_programme,'consignment_settlement_create',
      jsonb_build_object('agent_id',draft.agent_id,'event_ids',draft.event_ids,'request_id',draft.id));
    update factory_agent_programme.consignment_statement_drafts set status='issued',settlement_id=(entry->>'id')::uuid where id=draft.id;
    return jsonb_build_object('id',entry->'id','status','issued');
  elsif p_action='approve' then
    if jsonb_typeof(p_data->'ids') is distinct from 'array' or jsonb_array_length(p_data->'ids') not between 1 and 50 then
      raise exception using errcode='22023',message='Choose 1 to 50 statements to approve.';
    end if;
    for resolved_id in select distinct value::uuid from jsonb_array_elements_text(p_data->'ids') order by value::uuid loop
      resolved_agent:=null;
      begin
        if family='rewards' then
          select * into statement from factory_agent_programme.earnings_statements s where s.programme_id=p_programme
            and s.id=resolved_id and s.kind in ('rebate','commission');
          if not found then raise exception using errcode='P0002',message='Reward statement unavailable.'; end if;
          resolved_agent:=statement.agent_id;
          current_amount:=(factory_agent_programme.earnings_statement_json(statement.id)->>'amount')::numeric;
          if statement.status='draft' and p_data->'expected_amounts' ? resolved_id::text
            and current_amount is distinct from (p_data->'expected_amounts'->>resolved_id::text)::numeric then
            raise exception using errcode='PT409',message='The draft amount changed. Review it before approval.';
          end if;
          entry:=public.factory_agentship_earnings_admin(p_programme,'earnings_approve',jsonb_build_object('id',resolved_id));
        else
          select * into draft from factory_agent_programme.consignment_statement_drafts d where d.programme_id=p_programme and d.id=resolved_id;
          if not found then raise exception using errcode='P0002',message='Consignment draft unavailable.'; end if;
          resolved_agent:=draft.agent_id;
          if draft.status='superseded' or draft.status='draft' and not exists (
            select from factory_agent_programme.consignment_draft_sales(p_programme,draft.agent_id,draft.event_ids) s
            where s.settlement_id is null having count(*)=cardinality(draft.event_ids)) then
            raise exception using errcode='PT409',message='Sales changed. Generate a replacement draft and review it again.';
          end if;
          if draft.status='draft' then
            if p_data->'expected_amounts' ? resolved_id::text and (
              select sum(s.amount) from factory_agent_programme.consignment_draft_sales(p_programme,draft.agent_id,draft.event_ids) s
            ) is distinct from (p_data->'expected_amounts'->>resolved_id::text)::numeric then
              raise exception using errcode='PT409',message='The draft amount changed. Review it before approval.';
            end if;
            update factory_agent_programme.consignment_statement_drafts set status='approved',approved_at=at_time,approved_by=actor where id=draft.id;
            insert into public.audit_logs(user_id,action,module,description,metadata)
              values(auth.uid(),'consignment_statement_approved','factory_agents','Consignment statement draft approved',
                jsonb_build_object('programme_id',p_programme,'record_id',draft.id,'actor_employee_id',actor));
            draft.status:='approved';
          end if;
          entry:=jsonb_build_object('status',draft.status);
        end if;
        results:=results||jsonb_build_array(jsonb_build_object('id',resolved_id,'agent_id',resolved_agent,'status',entry->>'status'));
      exception when sqlstate 'PT409' or no_data_found or object_not_in_prerequisite_state then
        results:=results||jsonb_build_array(jsonb_build_object('id',resolved_id,'agent_id',resolved_agent,'status','exception','message',sqlerrm));
      end;
    end loop;
  else
    raise exception using errcode='22023',message='Choose a supported settlement action.';
  end if;

  select coalesce(jsonb_agg(j||jsonb_build_object('agent_name',
    factory_agent_programme.agent_statement_name(p_programme,(j->>'agent_id')::uuid)) order by i),'[]')
    into staged from jsonb_array_elements(results) with ordinality as r(j,i);
  return jsonb_build_object('results',staged);
end;
$$;

create function factory_agent_programme.generate_scheduled_statement_drafts(p_at timestamptz,p_start date)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  scope record;
  month date;
  rewards jsonb;
  consignments jsonb;
  exceptions integer:=0;
  drafts integer:=0;
begin
  for scope in select p.id from factory_agent_programme.programmes p where exists(
    select from factory_agent_programme.policies pol where pol.programme_id=p.id and pol.published_at<=p_at)
    order by p.id for update of p skip locked
  loop
    consignments:=factory_agent_programme.generate_consignment_drafts(scope.id,null,null,factory_agent_programme.business_day(p_at),null);
    drafts:=drafts+jsonb_array_length(consignments);
    for month in select d::date from generate_series(p_start,
      factory_agent_programme.earnings_period(null,p_at)-interval '1 month',interval '1 month') d
    loop
      rewards:=factory_agent_programme.generate_reward_drafts(scope.id,null,month,null,null,p_at);
      exceptions:=exceptions+(select count(*) from jsonb_array_elements(rewards) r where r->>'status'='exception');
    end loop;
    if exceptions>0 then raise log 'Agentship scheduled reward drafts have chronological blockers in programme %',scope.id; end if;
  end loop;
  return jsonb_build_object('consignment_drafts',drafts,'reward_exceptions',exceptions);
end;
$$;

revoke all on function
  factory_agent_programme.generate_reward_draft(uuid,uuid,text,date,uuid,timestamptz,boolean),
  factory_agent_programme.consignment_draft_sales(uuid,uuid,uuid[]),
  factory_agent_programme.generate_consignment_drafts(uuid,uuid,date,date,uuid),
  factory_agent_programme.generate_reward_drafts(uuid,uuid,date,text,uuid,timestamptz),
  factory_agent_programme.agent_statement_name(uuid,uuid),
  factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz),
  factory_agent_programme.reward_statement_evidence(uuid),
  factory_agent_programme.generate_scheduled_statement_drafts(timestamptz,date),
  public.factory_agentship_settlement_admin(uuid,text,jsonb)
from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_settlement_admin(uuid,text,jsonb) to authenticated;

-- Nonpositive completed statements are reconciliations. They remain in net rewards,
-- while the disbursement totals reflect positive company payments only.
do $migration$
declare
  f text:=pg_get_functiondef('factory_agent_programme.agent_earnings_workspace(uuid,uuid,date,timestamptz)'::regprocedure);
  previous text:=$previous$  'approved_pending_payout',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='approved'),
  'payout_received',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='settled'),$previous$;
begin
  if strpos(f,previous)=0 then raise exception 'Unexpected Agent payout projection.'; end if;
  execute replace(f,previous,$updated$  'approved_pending_payout',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='approved' and r.amount>0),
  'payout_received',(select coalesce(sum(amount),0) from rewards r where r.period=p_period and r.status='settled' and r.amount>0),$updated$);
end;
$migration$;

-- Daily at 01:22 MYT on the UTC scheduler. The fixed rollout month makes missed runs recoverable.
select cron.schedule('feedx_agentship_generate_statement_drafts','22 17 * * *',
  format('select factory_agent_programme.generate_scheduled_statement_drafts(clock_timestamp(),%L::date)',
    (factory_agent_programme.earnings_period(null,clock_timestamp())-interval '1 month')::date));
notify pgrst,'reload schema';
