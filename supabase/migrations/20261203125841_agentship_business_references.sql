-- References belong to Agentship. Existing order numbers and external evidence stay on their owning records.
create table factory_agent_programme.permanent_references (
  code text primary key check (code ~ '^(AG|APP)-[1-9][0-9]{3,}$')
);
create table factory_agent_programme.reference_sequences (
  prefix text not null check (prefix in ('WS','CS','DS','OS','AS','SR','CR','RT','PM','RF','CA','IC','BC','ST','RP')),
  period date not null,
  last_value bigint not null check (last_value > 0),
  primary key (prefix,period)
);
alter table factory_agent_programme.permanent_references enable row level security;
alter table factory_agent_programme.reference_sequences enable row level security;
revoke all on factory_agent_programme.permanent_references,factory_agent_programme.reference_sequences
  from public,anon,authenticated,service_role;

create function factory_agent_programme.issue_permanent_reference(p_prefix text,p_digits integer default 4)
returns text language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  first_number integer := power(10,p_digits-1)::integer;
  candidate text;
begin
  if p_prefix is null or p_prefix not in ('AG','APP') or p_digits is null or p_digits not between 4 and 6 then
    raise exception using errcode='22023',message='Invalid permanent reference type.';
  end if;
  -- Serializes the assignment and exhaustion check independently for each prefix.
  perform pg_advisory_xact_lock(hashtext('factory_agent_programme.permanent_references'),hashtext(p_prefix));
  for attempt in 1..20 loop
    candidate:=p_prefix||'-'||(first_number+floor(random()*9*first_number)::integer);
    insert into factory_agent_programme.permanent_references values(candidate) on conflict do nothing;
    if found then return candidate; end if;
  end loop;
  -- Near exhaustion, choose randomly from the remaining range without losing issued codes.
  insert into factory_agent_programme.permanent_references(code)
  select p_prefix||'-'||n from generate_series(first_number,10*first_number-1) n
  where not exists(select from factory_agent_programme.permanent_references r where r.code=p_prefix||'-'||n)
  order by random() limit 1 returning code into candidate;
  if not found then
    raise exception using errcode='55000',message='The permanent reference range is full. Expand the reference length before issuing more.';
  end if;
  return candidate;
end;
$$;

create function factory_agent_programme.issue_business_reference(p_prefix text,p_day date)
returns text language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  monthly boolean:=p_prefix in ('ST','RP');
  scope_day date;
  sequence_value bigint;
begin
  if p_day is null then
    raise exception using errcode='22023',message='A business date is required to issue a reference.';
  end if;
  scope_day:=case when monthly then date_trunc('month',p_day::timestamp)::date else p_day end;
  insert into factory_agent_programme.reference_sequences as current_sequence(prefix,period,last_value)
  values(p_prefix,scope_day,1)
  on conflict(prefix,period) do update set last_value=current_sequence.last_value+1
  returning last_value into sequence_value;
  return p_prefix||'-'||to_char(scope_day,case when monthly then 'YYMM' else 'YYMMDD' end)||'-'||
    case when sequence_value<10 then '0'||sequence_value else sequence_value::text end;
end;
$$;

alter table factory_agent_programme.agents add column reference_code text unique;
alter table factory_agent_programme.applications add column reference_code text unique;
alter table factory_agent_programme.trade_payments add column reference_code text unique;
alter table factory_agent_programme.trade_events add column reference_code text unique, add column credit_code text unique;
alter table factory_agent_programme.membership_change_requests add column reference_code text unique;
alter table factory_agent_programme.retail_refunds add column reference_code text unique;
alter table factory_agent_programme.earnings_adjustments add column reference_code text unique;
alter table factory_agent_programme.earnings_statements add column payout_reference text unique;
alter table factory_agent_programme.consignment_statement_drafts add column reference_code text unique;

-- Agents and applications previously had UUIDs only. Add their permanent codes without changing those identities.
update factory_agent_programme.agents set reference_code=factory_agent_programme.issue_permanent_reference('AG');
update factory_agent_programme.applications set reference_code=factory_agent_programme.issue_permanent_reference('APP');
alter table factory_agent_programme.agents alter column reference_code set not null;
alter table factory_agent_programme.applications alter column reference_code set not null;

create function factory_agent_programme.assign_record_reference()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  entry jsonb:=to_jsonb(new);
begin
  if tg_op='UPDATE' then
    if new.reference_code is distinct from old.reference_code then
      raise exception using errcode='55000',message='An issued business reference cannot be changed.';
    end if;
    return new;
  end if;

  new.reference_code:=case tg_table_name
    when 'agents' then factory_agent_programme.issue_permanent_reference('AG')
    when 'applications' then factory_agent_programme.issue_permanent_reference('APP')
    when 'trade_payments' then factory_agent_programme.issue_business_reference('PM',
      factory_agent_programme.business_day((entry->>'submitted_at')::timestamptz))
    when 'membership_change_requests' then factory_agent_programme.issue_business_reference(
      case when entry->>'kind'='identity' then 'IC' else 'BC' end,factory_agent_programme.business_day((entry->>'requested_at')::timestamptz))
    when 'retail_refunds' then factory_agent_programme.issue_business_reference('RF',factory_agent_programme.business_day((entry->>'recorded_at')::timestamptz))
    when 'earnings_adjustments' then factory_agent_programme.issue_business_reference('CA',factory_agent_programme.business_day((entry->>'created_at')::timestamptz))
    when 'consignment_statement_drafts' then factory_agent_programme.issue_business_reference('ST',(entry->>'due_date')::date)
  end;
  return new;
end;
$$;

create function factory_agent_programme.assign_trade_event_reference()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  mode text;
begin
  if tg_op='UPDATE' then
    if new.reference_code is distinct from old.reference_code or new.credit_code is distinct from old.credit_code
      or (old.operation_reference is not null and new.operation_reference is distinct from old.operation_reference)
      or (old.kind='sale' and old.operation_reference is not null and new.sale_reference is distinct from old.sale_reference) then
      raise exception using errcode='55000',message='An issued business reference cannot be changed.';
    end if;
    if old.return_credit_recorded_at is null and new.return_credit_recorded_at is not null then
      new.credit_code:=factory_agent_programme.issue_business_reference('CA',factory_agent_programme.business_day(new.return_credit_recorded_at));
    end if;
    return new;
  end if;
  new.reference_code:=null;
  new.credit_code:=null;
  if new.kind in ('return','refund') and new.return_request_id is null then
    select o.mode into mode from factory_agent_programme.trade_orders o where o.id=new.order_id;
    if mode<>'consignment' then
      new.reference_code:=factory_agent_programme.issue_business_reference(case when new.kind='return' then 'RT' else 'RF' end,
        factory_agent_programme.business_day(new.created_at));
    end if;
  end if;
  return new;
end;
$$;

create function factory_agent_programme.assign_payout_reference()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' then
    if new.payout_reference is distinct from old.payout_reference then
      raise exception using errcode='55000',message='An issued payout reference cannot be changed.';
    end if;
    if old.status<>'settled' and new.status='settled' and new.payout_anchor_id is null then
      new.payout_reference:=factory_agent_programme.issue_business_reference('RP',new.period_start);
    end if;
  else
    new.payout_reference:=null;
  end if;
  return new;
end;
$$;

revoke all on function factory_agent_programme.issue_permanent_reference(text,integer),
  factory_agent_programme.issue_business_reference(text,date),factory_agent_programme.assign_record_reference(),
  factory_agent_programme.assign_trade_event_reference(),factory_agent_programme.assign_payout_reference()
  from public,anon,authenticated,service_role;

do $$
declare
  source_table text;
begin
  foreach source_table in array array['agents','applications','trade_payments','membership_change_requests',
    'retail_refunds','earnings_adjustments','consignment_statement_drafts'] loop
    execute format('create trigger assign_business_reference before insert or update of reference_code on factory_agent_programme.%I
      for each row execute function factory_agent_programme.assign_record_reference()',source_table);
  end loop;
end;
$$;
create trigger assign_business_reference before insert or update of reference_code,credit_code,operation_reference,sale_reference,return_credit_recorded_at
  on factory_agent_programme.trade_events for each row execute function factory_agent_programme.assign_trade_event_reference();
create trigger assign_payout_reference before insert or update of status,payout_reference
  on factory_agent_programme.earnings_statements for each row execute function factory_agent_programme.assign_payout_reference();

create function pg_temp.patch_reference(target regprocedure,anchor text,replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,anchor)=0 then raise exception 'Reference patch anchor missing in %',target; end if;
  execute replace(definition,anchor,replacement);
end;
$$;

select pg_temp.patch_reference('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
  $old$case p_mode when 'consignment' then 'AG-C-' when 'direct' then 'ID-' when 'dropshipping' then 'AG-D-' else 'AG-W-' end || nextval('factory_agent_programme.trade_order_number')$old$,
  $new$factory_agent_programme.issue_business_reference(case p_mode when 'wholesale' then 'WS' when 'consignment' then 'CS'
      when 'dropshipping' then 'DS' when 'direct' then 'OS' when 'referral' then 'AS' end,factory_agent_programme.business_day(v_now))$new$);
select pg_temp.patch_reference('factory_agent_programme.record_consignment_sale(factory_agent_programme.trade_orders,jsonb,uuid,timestamptz)',
  $old$'SR-'||nextval('factory_agent_programme.consignment_operation_number')$old$,
  $new$factory_agent_programme.issue_business_reference('SR',factory_agent_programme.business_day(p_at))$new$);
select pg_temp.patch_reference('factory_agent_programme.consignment_return_transition(factory_agent_programme.trade_orders,uuid,text,jsonb,timestamptz)',
  $old$'CR-'||nextval('factory_agent_programme.consignment_operation_number')$old$,
  $new$factory_agent_programme.issue_business_reference(case when source_sale is null then 'CR' else 'RT' end,
    factory_agent_programme.business_day(p_at))$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_create_statement(uuid,jsonb,uuid)',
  $old$'ASS-' || nextval('factory_agent_programme.trade_settlement_number')$old$,
  $new$coalesce((select d.reference_code from factory_agent_programme.consignment_statement_drafts d
      where d.id=(p_data->>'request_id')::uuid and d.programme_id=p_programme and d.agent_id=v_agent
        and d.status='approved' and d.due_date=v_due and d.event_ids @> v_ids and d.event_ids <@ v_ids),
      factory_agent_programme.issue_business_reference('ST',v_due))$new$);
select pg_temp.patch_reference('factory_agent_programme.protect_earnings_statement()',
  $old$'settled_by','settlement_reference','payout_anchor_id','payout_destination_snapshot'$old$,
  $new$'settled_by','settlement_reference','payout_anchor_id','payout_destination_snapshot','payout_reference'$new$);
select pg_temp.patch_reference('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$'application_id',v_app.id,'status'$old$,
  $new$'application_id',v_app.id,'application_code',v_app.reference_code,'status'$new$);
select pg_temp.patch_reference('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$'agent_id',v_agent.id,$old$,
  $new$'agent_id',v_agent.id,'agent_code',v_agent.reference_code,$new$);
select pg_temp.patch_reference('public.factory_agents_admin_read(uuid,text,integer,text,text)',
  $old$'id',a.id,'revision',a.revision,'readiness'$old$,
  $new$'id',a.id,'reference_code',a.reference_code,'revision',a.revision,'readiness'$new$);
select pg_temp.patch_reference('public.factory_agents_admin_read(uuid,text,integer,text,text)',
  $old$concat_ws(' ',a.profile->>'contact_name'$old$,
  $new$concat_ws(' ',a.reference_code,a.id,a.profile->>'contact_name'$new$);
select pg_temp.patch_reference('public.factory_agents_admin_read(uuid,text,integer,text,text)',
  $old$concat_ws(' ',item->>'name'$old$,
  $new$concat_ws(' ',item->>'reference_code',item->>'name'$new$);
select pg_temp.patch_reference('factory_agent_programme.registered_agent_workspace(uuid,integer,text,jsonb)',
  $old$concat_ws(' ',m.id,m.identity$old$,
  $new$concat_ws(' ',m.reference_code,m.id,m.identity$new$);
select pg_temp.patch_reference('factory_agent_programme.registered_agent_workspace(uuid,integer,text,jsonb)',
  $old$'id',p.id,'status',p.status,'revision'$old$,
  $new$'id',p.id,'reference_code',p.reference_code,'status',p.status,'revision'$new$);
select pg_temp.patch_reference('factory_agent_programme.membership_change_summary(factory_agent_programme.membership_change_requests)',
  $old$'id',r.id,'agent_id'$old$,
  $new$'id',r.id,'reference_code',r.reference_code,'agent_id'$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_order_json(uuid,boolean)',
  $old$'status',p.status,'reference',p.reference$old$,
  $new$'status',p.status,'reference_code',p.reference_code,'reference',p.reference$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_settlement_json(uuid,boolean)',
  $old$'status',p.status,'reference',p.reference$old$,
  $new$'status',p.status,'reference_code',p.reference_code,'reference',p.reference$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_order_json(uuid,boolean)',
  $old$'id',h.id,'status',h.status,'reference',h.reference$old$,
  $new$'id',h.id,'status',h.status,'reference_code',h.reference_code,'reference',h.reference$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_order_json(uuid,boolean)',
  $old$'sold_on',e.sold_on,'sale_reference'$old$,
  $new$'reference_code',coalesce(e.reference_code,e.operation_reference),'sold_on',e.sold_on,'sale_reference'$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_order_json(uuid,boolean)',
  $old$'packs',r.packs,'sold_on',r.sold_on$old$,
  $new$'refunds',(select coalesce(jsonb_agg(jsonb_build_object('reference_code',x.reference_code,'packs',x.packs,
        'recorded_at',x.recorded_at) order by x.recorded_at,x.id),'[]') from factory_agent_programme.retail_refunds x where x.receipt_id=r.id),
      'packs',r.packs,'sold_on',r.sold_on$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_settlement_json(uuid,boolean)',
  $old$'amount',c.amount,'reference',c.return_credit_reference$old$,
  $new$'amount',c.amount,'reference_code',c.credit_code,'reference',c.return_credit_reference$new$);
select pg_temp.patch_reference('factory_agent_programme.agent_payment_evidence_history(uuid,uuid,uuid)',
  $old$'id',p.id,'reference',p.reference$old$,
  $new$'id',p.id,'reference_code',p.reference_code,'reference',p.reference$new$);
select pg_temp.patch_reference('factory_agent_programme.consignment_return_json(uuid,boolean)',
  $old$'credit_reference',c.return_credit_reference$old$,
  $new$'credit_code',c.credit_code,'credit_reference',c.return_credit_reference$new$);
select pg_temp.patch_reference('factory_agent_programme.settlement_workspace(uuid,text,jsonb,timestamptz)',
  $old$d.agent_id,'Unissued' reference$old$,
  $new$d.agent_id,coalesce(d.reference_code,'Unissued') reference$new$);
select pg_temp.patch_reference('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$'id',draft.id,'agent_id',draft.agent_id$old$,
  $new$'id',draft.id,'number',draft.reference_code,'agent_id',draft.agent_id$new$);
select pg_temp.patch_reference('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$'id',p.id,'status',p.status,'reference',p.reference$old$,
  $new$'id',p.id,'status',p.status,'reference_code',p.reference_code,'reference',p.reference$new$);
select pg_temp.patch_reference('factory_agent_programme.earnings_statement_json(uuid,boolean)',
  $old$'settlement_group_id',case$old$,
  $new$'payout_reference',coalesce(s.payout_reference,(select anchor.payout_reference
      from factory_agent_programme.earnings_statements anchor where anchor.id=s.payout_anchor_id)),
    'settlement_group_id',case$new$);
select pg_temp.patch_reference('factory_agent_programme.earnings_statement_json(uuid,boolean)',
  $old$'amount',a.amount,'reason',a.reason$old$,
  $new$'amount',a.amount,'reference_code',a.reference_code,'reason',a.reason$new$);
select pg_temp.patch_reference('factory_agent_programme.reward_payout_months(uuid,jsonb)',
  $old$s.kind,s.status,$old$,
  $new$s.kind,s.status,coalesce(s.payout_reference,(select a.payout_reference
      from factory_agent_programme.earnings_statements a where a.id=s.payout_anchor_id)) payout_reference,$new$);
select pg_temp.patch_reference('factory_agent_programme.reward_payout_months(uuid,jsonb)',
  $old$sum(amount) amount,$old$,
  $new$array_agg(distinct payout_reference order by payout_reference) filter(where payout_reference is not null) payout_references,
    sum(amount) amount,$new$);
select pg_temp.patch_reference('factory_agent_programme.reward_payout_months(uuid,jsonb)',
  $old$strpos(lower(g.agent_name),lower(btrim(p_data->>'search')))>0$old$,
  $new$strpos(lower(concat_ws(' ',g.agent_name,array_to_string(g.payout_references,' '))),lower(btrim(p_data->>'search')))>0$new$);
select pg_temp.patch_reference('factory_agent_programme.agent_payments_workspace(uuid,uuid,jsonb)',
  $old$p.reference,p.submitted_at$old$,
  $new$p.reference,p.reference_code,p.submitted_at$new$);
select pg_temp.patch_reference('factory_agent_programme.agent_payments_workspace(uuid,uuid,jsonb)',
  $old$as payment_reference,o.amount,$old$,
  $new$as payment_reference,o.reference_code as payment_code,o.amount,$new$);
select pg_temp.patch_reference('factory_agent_programme.agent_payments_workspace(uuid,uuid,jsonb)',
  $old$as payment_reference,p.amount,$old$,
  $new$as payment_reference,p.reference_code as payment_code,p.amount,$new$);
select pg_temp.patch_reference('factory_agent_programme.agent_payments_workspace(uuid,uuid,jsonb)',
  $old$c.reference,c.payment_reference$old$,
  $new$c.reference,c.payment_reference,c.payment_code$new$);
select pg_temp.patch_reference('public.factory_agentship_payment_monitor(text,jsonb)',
  $old$'refund_reference',e.reason)$old$,
  $new$'refund_reference',e.reason,'reference_code',coalesce(p.reference_code,e.reference_code))$new$);
select pg_temp.patch_reference('public.factory_agentship_payment_monitor(text,jsonb)',
  $old$return (with page as (
      select r.* from factory_agent_programme.agentship_payment_records(entity) r
      where coalesce$old$,
  $new$return (with page as (
      select r.*,coalesce(p.reference_code,e.reference_code) reference_code
      from factory_agent_programme.agentship_payment_records(entity) r
      left join factory_agent_programme.trade_payments p on p.id=r.id and r.kind='payment'
      left join factory_agent_programme.trade_events e on e.id=r.id and r.kind='refund'
      where coalesce$new$);
select pg_temp.patch_reference('public.factory_agentship_payment_monitor(text,jsonb)',
  $old$r.number,r.reference,r.provider_id,r.attempt_id$old$,
  $new$r.number,p.reference_code,e.reference_code,r.reference,r.provider_id,r.attempt_id$new$);
select pg_temp.patch_reference('public.factory_agents_admin_member_details(uuid,uuid)',
  $old$'revision',v_member.revision,'status',v_member.status$old$,
  $new$'reference_code',v_member.reference_code,'revision',v_member.revision,'status',v_member.status$new$);
select pg_temp.patch_reference('factory_agent_programme.customer_referral_receipt(uuid)',
  $old$'id',e.id,'kind',e.kind,'status',e.status,'created_at',e.created_at$old$,
  $new$'id',e.id,'kind',e.kind,'reference_code',e.reference_code,'status',e.status,'created_at',e.created_at$new$);

-- Keep the existing order/statement and bank references. Include the source record's own reference in new mail evidence.
alter table transactional_mail.outbox add column record_reference text;
select pg_temp.patch_reference('transactional_mail.snapshot_delivery_reference()',
  $old$  return new;$old$,
  $new$  new.record_reference:=case new.topic
    when 'application' then (select reference_code from factory_agent_programme.applications where id=new.source_id)
    when 'membership' then (select reference_code from factory_agent_programme.agents where id=new.source_id)
    when 'payment_result' then (select reference_code from factory_agent_programme.trade_payments where id=new.source_id)
    when 'refund' then (select reference_code from factory_agent_programme.trade_events where id=new.source_id)
    when 'consignment_statement' then (select number from factory_agent_programme.trade_settlements where id=new.source_id)
    when 'reward_paid' then (select coalesce(s.payout_reference,a.payout_reference)
      from factory_agent_programme.earnings_statements s
      left join factory_agent_programme.earnings_statements a on a.id=s.payout_anchor_id where s.id=new.source_id)
  end;
  return new;$new$);
select pg_temp.patch_reference('public.transactional_email_claim()',
  $old$'related_id',q.source_id,$old$,
  $new$'related_id',q.source_id,'record_reference',q.record_reference,$new$);

create function factory_agent_programme.protect_business_number()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if new.number is distinct from old.number then
    raise exception using errcode='55000',message='An issued business reference cannot be changed.';
  end if;
  return new;
end;
$$;
revoke all on function factory_agent_programme.protect_business_number() from public,anon,authenticated,service_role;
create trigger protect_business_number before update of number on factory_agent_programme.trade_orders
  for each row execute function factory_agent_programme.protect_business_number();
create trigger protect_business_number before update of number on factory_agent_programme.trade_settlements
  for each row execute function factory_agent_programme.protect_business_number();
select pg_temp.patch_reference('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
  $old$lower(btrim(p_data->>'search')))>0)
    and case p_data->>'queue'$old$,
  $new$lower(btrim(p_data->>'search')))>0
      or exists(select from factory_agent_programme.trade_events e where e.order_id=o.id
        and strpos(lower(e.reference_code),lower(btrim(p_data->>'search')))>0))
    and case p_data->>'queue'$new$);
select pg_temp.patch_reference('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
  $old$(select concat_ws(' ',a.profile->>'contact_name',a.profile->>'business_name') from factory_agent_programme.agents a where a.id=trade_orders.agent_id))),
            lower(btrim(p_data->>'search')))>0)$old$,
  $new$(select concat_ws(' ',a.reference_code,a.profile->>'contact_name',a.profile->>'business_name') from factory_agent_programme.agents a
              where (a.programme_id,a.id)=(trade_orders.programme_id,trade_orders.agent_id)))),
            lower(btrim(p_data->>'search')))>0 or exists(select from factory_agent_programme.trade_events e
              where e.order_id=trade_orders.id and strpos(lower(e.operation_reference),lower(btrim(p_data->>'search')))>0))$new$);
select pg_temp.patch_reference('factory_agent_programme.consignment_returns_queue(uuid,jsonb)',
  $old$or exists(select from factory_agent_programme.trade_event_items ei$old$,
  $new$or exists(select from factory_agent_programme.trade_events receipt where receipt.return_request_id=r.id
          and strpos(lower(receipt.credit_code),lower(btrim(p_data->>'search')))>0)
        or exists(select from factory_agent_programme.trade_event_items ei$new$);
