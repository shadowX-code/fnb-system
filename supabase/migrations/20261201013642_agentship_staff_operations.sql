-- Programme-owned remittance instructions. Existing consumers and transaction
-- snapshots keep reading the same text projection, including legacy free text.
alter table factory_agent_programme.trade_terms rename column payment_instructions to instructions;
alter table factory_agent_programme.trade_terms
  alter column instructions drop not null,
  add column bank_name text,
  add column account_holder text,
  add column account_number text,
  add check (num_nonnulls(bank_name,account_holder,account_number) in (0,3)),
  add column payment_instructions text generated always as (
    coalesce(bank_name || E'\n' || account_holder || E'\n' || account_number ||
      case when instructions is null then '' else E'\n' end,'') || coalesce(instructions,'')
  ) stored,
  add check (length(payment_instructions) between 1 and 2000);

create function public.factory_agentship_payment_settings(p_programme uuid,p_changes jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid := factory_agent_programme.require_admin(p_changes is not null);
  terms factory_agent_programme.trade_terms;
  bank text := nullif(btrim(p_changes->>'bank_name'),'');
  holder text := nullif(btrim(p_changes->>'account_holder'),'');
  account text := nullif(btrim(p_changes->>'account_number'),'');
  note text := nullif(btrim(p_changes->>'instructions'),'');
begin
  if p_changes is not null then
    perform from factory_agent_programme.programmes where id=p_programme for update;
    if not found then raise exception 'Programme unavailable.'; end if;
    select * into terms from factory_agent_programme.trade_terms where programme_id=p_programme;
    if terms.updated_at is distinct from (p_changes->>'updated_at')::timestamptz then
      raise exception 'Payment instructions have changed. Reload before saving.';
    end if;
    if num_nonnulls(bank,holder,account) not in (0,3) or coalesce(length(bank),0)>120
      or coalesce(length(holder),0)>160 or (account is not null and account !~ '^[A-Za-z0-9 -]{3,50}$')
      or (bank is null and note is null) then raise exception 'Enter complete bank details or payment instructions.'; end if;
    insert into factory_agent_programme.trade_terms(programme_id,instructions,bank_name,account_holder,account_number,updated_by)
      values(p_programme,note,bank,holder,account,actor)
      on conflict(programme_id) do update set instructions=excluded.instructions,bank_name=excluded.bank_name,
        account_holder=excluded.account_holder,account_number=excluded.account_number,updated_by=actor,updated_at=clock_timestamp();
    insert into public.audit_logs(user_id,action,module,description,metadata) values(auth.uid(),'factory_agentship_payment_settings',
      'factory_agentship','Payment instructions updated',jsonb_build_object('programme_id',p_programme,'actor_employee_id',actor));
  end if;
  select * into terms from factory_agent_programme.trade_terms where programme_id=p_programme;
  return jsonb_build_object('bank_name',terms.bank_name,'account_holder',terms.account_holder,'account_number',terms.account_number,
    'instructions',terms.instructions,'updated_at',terms.updated_at);
end $$;
revoke all on function public.factory_agentship_payment_settings(uuid,jsonb) from public,anon,service_role;
grant execute on function public.factory_agentship_payment_settings(uuid,jsonb) to authenticated;

alter table factory_agent_programme.trade_orders add column assisted_by uuid references public.employees(id),
  add column assistance jsonb;
alter table factory_agent_programme.trade_payments add column recorded_by uuid references public.employees(id),
  add column paid_on date, add column method text, add column amount numeric(18,2), add column notes text;

create function factory_agent_programme.assisted_trade_options(p_programme uuid,p_data jsonb)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  member factory_agent_programme.agents;
  policy factory_agent_programme.policies;
  rank_terms jsonb;
  at_time timestamptz := statement_timestamp();
  channel text := p_data->>'mode';
  ceiling integer;
  exposure numeric;
  products jsonb;
begin
  if p_data->>'agent_id' is null then
    return jsonb_build_object('agents',coalesce((select jsonb_agg(to_jsonb(a) order by a.name,a.id) from (
      select id,coalesce(nullif(profile->>'business_name',''),profile->>'contact_name',id::text) name
      from factory_agent_programme.agents where programme_id=p_programme and status='active'
      and position(lower(coalesce(p_data->>'search','')) in lower(concat_ws(' ',profile->>'business_name',profile->>'contact_name',profile->>'email')))>0
      order by name,id limit 100) a),'[]'));
  end if;
  member := factory_agent_programme.trade_require_membership(p_programme,(p_data->>'agent_id')::uuid,at_time);
  policy := factory_agent_programme.applicable_policy(p_programme,at_time);
  if policy.id is null then raise exception 'No published policy currently applies.'; end if;
  if channel is null or channel not in ('wholesale','consignment','referral') then raise exception 'Choose a sales channel.'; end if;
  select t into rank_terms from jsonb_array_elements(policy.settings->'tiers') t where
    t->>'key'=member.tier_key or (member.tier_key is null and (t->>'minimum_packs')::numeric=0);
  ceiling := factory_agent_programme.consignment_price_limit(member,policy.settings,rank_terms);
  select quantity into exposure from factory_agent_programme.trade_exposure where programme_id=p_programme and agent_id=member.id;
  select coalesce(jsonb_agg(jsonb_build_object('sku_id',i.sku_id,'name',s.product_name,'code',s.product_code,
    'unit_price',case when channel='referral' then i.reference_price else (rate->>'unit_amount')::numeric end)
    order by s.product_name,s.id),'[]') into products
    from factory_agent_programme.policy_products i join public.factory_finished_goods s on s.id=i.sku_id and s.status='active'
    join factory_agent_programme.programmes g on g.id=p_programme
    cross join lateral factory_agent_programme.rank_price_terms(policy.settings,rank_terms,i.overrides,i.reference_price,channel) rate
    where i.policy_id=policy.id and factory_agent_programme.sale_unit_available(g.slug,i.sku_snapshot,s)
    and rate->>'status'='priced' and (channel<>'consignment' or ceiling>0)
    and (channel<>'referral' or (i.reference_price>0 and (rate->>'unit_amount')::numeric<=i.reference_price));
  return jsonb_build_object('products',products,'rank',rank_terms->>'name','approval',member.consignment_approval,
    'limit',ceiling,'exposure',coalesce(exposure,0),'headroom',greatest(0,ceiling-coalesce(exposure,0)));
end $$;

create function factory_agent_programme.staff_trade_write(p_programme uuid,p_actor uuid,p_action text,p_data jsonb,p_request uuid)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  member uuid := (p_data->>'agent_id')::uuid;
  channel text := p_data->>'mode';
  target uuid := (p_data->>'id')::uuid;
  statement_payment boolean := p_action='staff_statement_payment';
  total numeric;
  result jsonb;
  slug text;
  info jsonb := jsonb_strip_nulls(jsonb_build_object('source',p_data->>'source','fulfilment',nullif(btrim(p_data->>'fulfilment'),''),
    'notes',nullif(btrim(p_data->>'notes'),'')));
begin
  if p_actor is null then raise insufficient_privilege; end if;
  if exists(select from factory_agent_programme.trade_payments where programme_id=p_programme and request_id=p_request)
    or exists(select from factory_agent_programme.trade_orders where programme_id=p_programme and submission_request=p_request) then
    raise exception 'The request ID has already been used.'; end if;
  if p_action='staff_create_trade' then
    if info->>'source' is null or info->>'source' not in ('phone','whatsapp','email','in_person','other')
      or info->>'fulfilment' is null or length(info->>'fulfilment')>1000 or length(info->>'notes')>1000 then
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
      target := factory_agent_programme.submit_trade(p_programme,member,channel,p_request,jsonb_build_object('items',p_data->'items'));
    else raise exception 'Choose a sales channel.'; end if;
    update factory_agent_programme.trade_orders set assisted_by=p_actor,assistance=info where id=target;
    return factory_agent_programme.trade_order_json(target,true);
  end if;
  if statement_payment then
    select amount into total from factory_agent_programme.trade_settlements where programme_id=p_programme and id=target;
  else
    select amount into total from factory_agent_programme.trade_orders where programme_id=p_programme and id=target and mode<>'consignment';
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
end $$;
revoke all on function factory_agent_programme.staff_trade_write(uuid,uuid,text,jsonb,uuid),
  factory_agent_programme.assisted_trade_options(uuid,jsonb) from public,anon,authenticated,service_role;

-- Extend the existing scoped dispatch, receipt lock and detail projections in place.
create function pg_temp.amend(sig regprocedure,needle text,replacement text) returns void language plpgsql as $$
declare definition text := pg_get_functiondef(sig);
begin
  if strpos(definition,needle)=0 then raise exception 'Missing insertion point in %',sig; end if;
  execute replace(definition,needle,replacement);
end $$;
select pg_temp.amend('public.factory_agentship_trade_admin(uuid,text,jsonb)',
  'return factory_agent_programme.trade_call', $s$if p_action='staff_options' then
    return factory_agent_programme.assisted_trade_options(p_programme,p_data);
  end if;
  return factory_agent_programme.trade_call$s$);
select pg_temp.amend('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
  'if coalesce(length(v_reason)', $s$if p_action in ('staff_create_trade','staff_order_payment','staff_statement_payment') and v_admin then
    return factory_agent_programme.staff_trade_write(p_programme,p_actor,p_action,p_data,p_request);
  end if;
  if coalesce(length(v_reason)$s$);
select pg_temp.amend('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
  'insert into factory_agent_programme.trade_terms(programme_id,payment_instructions,updated_by,updated_at)',
  $s$perform factory_agent_programme.require_admin(true);
    if exists(select from factory_agent_programme.trade_terms where programme_id=p_programme and bank_name is not null) then
      raise exception 'Use Programme Settings to edit structured bank details.'; end if;
    insert into factory_agent_programme.trade_terms(programme_id,instructions,updated_by,updated_at)$s$);
select pg_temp.amend('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
  'payment_instructions=excluded.payment_instructions','instructions=excluded.instructions');

-- Staff review dialogs bind the observed submission, preventing a stale review
-- from deciding a replacement payment. Existing clients retain their v1 contract.
select pg_temp.amend('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
  'if coalesce(length(v_reason)', $s$if p_action in ('order_verify_payment','consignment_settlement_verify_payment') and p_data ? 'payment_id'
    and not exists(select from factory_agent_programme.trade_payments where programme_id=p_programme and id=(p_data->>'payment_id')::uuid
      and status='submitted' and (case when p_action='order_verify_payment' then order_id else settlement_id end)=v_id) then
    raise exception 'Payment submission changed. Reopen the record.'; end if;
  if coalesce(length(v_reason)$s$);

select pg_temp.amend('factory_agent_programme.trade_order_json(uuid,boolean)',
  '''customer_snapshot'',o.customer_snapshot', $s$'customer_snapshot',o.customer_snapshot,'assistance',o.assistance,
  'staff_name',(select e.full_name from public.employees e where e.id=o.assisted_by),
  'agent_name',(select coalesce(nullif(a.profile->>'business_name',''),a.profile->>'contact_name') from factory_agent_programme.agents a where a.id=o.agent_id),
  'outstanding',case when o.mode<>'consignment' then case when o.status in ('cancelled','rejected') or p.status='verified' then 0 else o.amount end end$s$);
select pg_temp.amend('factory_agent_programme.trade_settlement_json(uuid,boolean)',
  '''payment_status'',coalesce', '''outstanding'',case when p.status=''verified'' then 0 else s.amount end,''payment_status'',coalesce');
do $$ declare sig regprocedure;
begin
  foreach sig in array array['factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure,
    'factory_agent_programme.trade_settlement_json(uuid,boolean)'::regprocedure] loop
    perform pg_temp.amend(sig,'''evidence'',p.evidence',$s$'evidence',p.evidence,'id',p.id,'amount',p.amount,'paid_on',p.paid_on,
      'method',p.method,'notes',p.notes,'recorded_by',(select e.full_name from public.employees e where e.id=p.recorded_by)$s$);
  end loop;
end $$;
notify pgrst,'reload schema';
