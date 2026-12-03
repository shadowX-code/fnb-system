-- Provider transport attempts are separate from the canonical Factory payment record.
create table feedx_integrations.payment_integrations (
  id uuid primary key default gen_random_uuid(),
  legal_entity_id uuid not null references public.legal_entities(id),
  environment text not null check (environment = 'staging'),
  provider text not null check (provider = 'billplz'),
  merchant_reference text not null check (merchant_reference ~ '^[A-Za-z0-9_-]{3,64}$'),
  api_secret_id uuid not null references vault.secrets(id),
  signature_secret_id uuid not null references vault.secrets(id),
  revision integer not null default 1,
  enabled boolean not null default false,
  verified_at timestamptz,
  check (not enabled or verified_at is not null),
  unique (legal_entity_id,environment,provider),
  unique (environment,provider,merchant_reference)
);

create table feedx_integrations.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null references feedx_integrations.payment_integrations(id),
  order_id uuid not null unique references factory_agent_programme.trade_orders(id),
  amount_minor bigint not null check (amount_minor between 1 and 2147483647),
  currency text not null check (currency = 'MYR'),
  merchant_reference text not null,
  provider_id text,
  hosted_url text,
  state text not null default 'creating' check (state in
    ('creating','retryable','uncertain','pending','failed','paid','closed','review')),
  paid_at timestamptz,
  received_amount_minor bigint,
  checked_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (integration_id,provider_id)
);
create index payment_attempts_reconcile on feedx_integrations.payment_attempts (checked_at,id)
  where state in ('pending','failed');

alter table feedx_integrations.payment_integrations enable row level security;
alter table feedx_integrations.payment_attempts enable row level security;
revoke all on feedx_integrations.payment_integrations,feedx_integrations.payment_attempts from public,anon,authenticated,service_role;
alter table factory_agent_programme.trade_orders add column online_payment_integration_id uuid references feedx_integrations.payment_integrations(id);
alter table factory_agent_programme.trade_payments add column provider_attempt_id uuid unique references feedx_integrations.payment_attempts(id);

create function feedx_integrations.payment_admin_allowed(p_edit boolean)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from public.employees e where e.auth_user_id=auth.uid()
    and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true))
  and case when p_edit then public.current_user_has_permission('roles.edit') and
      (public.current_user_has_permission('roles.view') or public.current_user_has_permission('roles_permissions.view'))
    else public.current_user_has_permission('roles.view') or public.current_user_has_permission('roles_permissions.view') end
$$;

create function public.feedx_payment_admin(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  entity uuid := (p_data->>'legal_entity_id')::uuid;
  merchant text := btrim(p_data->>'merchant_reference');
  api_key text := p_data->>'api_key';
  signing_key text := p_data->>'signing_key';
  entry feedx_integrations.payment_integrations;
  result jsonb;
begin
  if not feedx_integrations.payment_admin_allowed(p_action <> 'list') then
    raise exception using errcode='42501',message='Payment Integrations permission is required.';
  end if;
  if p_action in ('list','authorize') then
    return jsonb_build_object('can_manage',feedx_integrations.payment_admin_allowed(true),'environment','staging',
      'entities',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',coalesce(nullif(e.display_name,''),e.legal_company_name),
        'active',e.is_active,'merchant_reference',i.merchant_reference,'integration_id',i.id,
        'enabled',coalesce(i.enabled,false),'verified_at',i.verified_at,'revision',i.revision) order by e.legal_company_name)
        from public.legal_entities e left join feedx_integrations.payment_integrations i
          on i.legal_entity_id=e.id and i.environment='staging' and i.provider='billplz'
        where (e.is_active or i.id is not null) and (entity is null or e.id=entity)),'[]'),
      'transactions',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
        select a.id,a.provider_id,a.state,a.amount_minor,a.received_amount_minor,a.paid_at,a.created_at,o.number as order_number
        from feedx_integrations.payment_attempts a join feedx_integrations.payment_integrations i on i.id=a.integration_id
        join factory_agent_programme.trade_orders o on o.id=a.order_id
        where i.legal_entity_id=entity and i.environment='staging'
        order by (a.state in ('uncertain','review','creating')) desc,a.created_at desc limit 50
      ) x),'[]'));
  end if;
  perform 1 from public.legal_entities e where e.id=entity for update;
  if not found then raise exception using errcode='P0002', message='Select a Legal Entity.'; end if;
  select * into entry from feedx_integrations.payment_integrations where legal_entity_id=entity and environment='staging' and provider='billplz' for update;
  if entry.revision is distinct from (p_data->>'revision')::integer then
    raise exception using errcode='40001',message='Settings changed. Reload before saving.';
  end if;

  if p_action='confirm_no_bill' and entry.id is not null then
    -- The operator attests that they searched by this exact FeedX reference in the merchant dashboard.
    update feedx_integrations.payment_attempts set state='closed',checked_at=clock_timestamp()
      where id=(p_data->>'attempt_id')::uuid and integration_id=entry.id and state='uncertain' and provider_id is null
        and p_data->>'confirmed_reference'=id::text;
    if not found then raise exception using errcode='55000',message='Only an unlinked attempt can be closed this way.'; end if;
  elsif p_action='save' then
    if not exists(select from public.legal_entities where id=entity and is_active) or
      coalesce(merchant,'') !~ '^[A-Za-z0-9_-]{3,64}$' or
      coalesce(api_key,'') !~ '^[A-Za-z0-9_-]{16,160}$' or
      coalesce(signing_key,'') !~ '^[!-~]{16,160}$' then
      raise exception using errcode='22023',message='Enter a sandbox collection ID, API key and X Signature key.';
    end if;
    if entry.id is null then
      insert into feedx_integrations.payment_integrations(legal_entity_id,environment,provider,merchant_reference,api_secret_id,signature_secret_id)
      values(entity,'staging','billplz',merchant,vault.create_secret(api_key),vault.create_secret(signing_key)) returning * into entry;
    else
      if entry.merchant_reference<>merchant and exists(select from factory_agent_programme.trade_orders
        where online_payment_integration_id=entry.id) then
        raise exception using errcode='55000',message='This collection has transaction history. Its merchant mapping is fixed.';
      end if;
      perform vault.update_secret(entry.api_secret_id,api_key);
      perform vault.update_secret(entry.signature_secret_id,signing_key);
      update feedx_integrations.payment_integrations set merchant_reference=merchant,enabled=false,verified_at=null,revision=revision+1
        where id=entry.id returning * into entry;
    end if;
  elsif p_action='enable' and entry.verified_at is not null and exists(select from public.legal_entities where id=entity and is_active) then
    update feedx_integrations.payment_integrations set enabled=true,revision=revision+1 where id=entry.id returning * into entry;
  elsif p_action='disable' and entry.id is not null then
    update feedx_integrations.payment_integrations set enabled=false,revision=revision+1 where id=entry.id returning * into entry;
  else
    raise exception using errcode='55000',message='Test the sandbox connection before enabling online checkout.';
  end if;

  insert into public.audit_logs(action,module,user_id,description,metadata)
  values('payment_integration_'||p_action,'payment_integrations',auth.uid(),'Payment integration updated',
    jsonb_build_object('integration_id',entry.id,'legal_entity_id',entity,'environment','staging','attempt_id',p_data->>'attempt_id'));
  return public.feedx_payment_admin('list',jsonb_build_object('legal_entity_id',entity));
end
$$;

create function feedx_integrations.payment_options(p_policy uuid)
returns uuid language sql stable set search_path=pg_catalog,pg_temp as $$
  select i.id from factory_agent_programme.policies p join public.legal_entities e on e.id=p.legal_entity_id and e.is_active
  join feedx_integrations.payment_integrations i on i.legal_entity_id=e.id
    and i.environment='staging' and i.provider='billplz' and i.enabled and i.verified_at is not null
  where p.id=p_policy
$$;

create function factory_agent_programme.referral_payment_terms(p_policy uuid,p_offline text)
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce('online:'||feedx_integrations.payment_options(p_policy),p_offline)
$$;

create function pg_temp.patch_payment(target regprocedure,previous text,replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,previous)=0 then raise exception 'Missing payment anchor in %',target; end if;
  execute replace(definition,previous,replacement);
end
$$;

select pg_temp.patch_payment('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$v_instructions text;$old$,$new$v_instructions text; v_online_integration uuid;$new$);
select pg_temp.patch_payment('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;$old$,
$new$select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  if p_mode='referral' and jsonb_typeof(p_input->'fulfilment')='object' then
    v_online_integration:=feedx_integrations.payment_options(v_policy.id);
    v_instructions:=coalesce('online:'||v_online_integration,v_instructions);
  end if;$new$);
select pg_temp.patch_payment('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$policy_id,quantity,amount,payment_instructions,submission_request,submission_input,created_at,updated_at)$old$,
$new$policy_id,quantity,amount,payment_instructions,online_payment_integration_id,submission_request,submission_input,created_at,updated_at)$new$);
select pg_temp.patch_payment('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$v_policy.id,v_total,v_amount,v_instructions,p_request,p_input,v_now,v_now)$old$,
$new$v_policy.id,v_total,v_amount,case when v_online_integration is null then v_instructions end,
    v_online_integration,p_request,p_input,v_now,v_now)$new$);

select pg_temp.patch_payment('factory_agent_programme.wholesale_confirmation_blocker(factory_agent_programme.trade_orders,timestamptz,boolean)',
$old$if nullif(btrim(p_order.payment_instructions),'') is null then$old$,
$new$if p_order.online_payment_integration_id is null and nullif(btrim(p_order.payment_instructions),'') is null then$new$);
select pg_temp.patch_payment('factory_agent_programme.storefront_readiness(uuid,timestamptz)',
$old$'payment',exists$old$,$new$'payment',feedx_integrations.payment_options(pol.id) is not null or exists$new$);
select pg_temp.patch_payment('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$v_policy.id is null or v_customer_id is null or v_terms.programme_id is null$old$,
$new$v_policy.id is null or v_customer_id is null or
      (v_terms.programme_id is null and feedx_integrations.payment_options(v_policy.id) is null)$new$);
select pg_temp.patch_payment('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$v_terms.payment_instructions,p_data,v_now);$old$,
$new$factory_agent_programme.referral_payment_terms(v_policy.id,v_terms.payment_instructions),p_data,v_now);$new$);
select pg_temp.patch_payment('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$'currency','MYR','fulfilment',v_shipping,$old$,
$new$'currency','MYR','fulfilment',v_shipping,'payment_method',
      case when feedx_integrations.payment_options(v_policy.id) is not null then 'online' else 'bank_transfer' end,$new$);
select pg_temp.patch_payment('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$and nullif(btrim(o.payment_instructions),'') is not null)$old$,
$new$and o.online_payment_integration_id is null and nullif(btrim(o.payment_instructions),'') is not null)$new$);
select pg_temp.patch_payment('factory_agent_programme.customer_referral_receipt(uuid)',
$old$'can_submit_payment',payment.readiness='ready_to_pay',$old$,
$new$'can_submit_payment',o.online_payment_integration_id is null and payment.readiness='ready_to_pay',
      'payment_method',case when o.online_payment_integration_id is not null then 'online' else 'bank_transfer' end,
      'online_payment_status',case when o.online_payment_integration_id is not null
        then coalesce((select a.state from feedx_integrations.payment_attempts a where a.order_id=o.id),'unstarted') end,
      'can_start_online_payment',o.online_payment_integration_id is not null and payment.readiness='ready_to_pay'
        and not exists(select from feedx_integrations.payment_attempts a where a.order_id=o.id and a.state in ('paid','review','uncertain','closed')),$new$);
select pg_temp.patch_payment('factory_agent_programme.customer_referral_receipt(uuid)',
$old$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at) readiness$old$,
$new$factory_agent_programme.order_payable(o.id,o.amount),case when o.online_payment_integration_id is not null
      then 'Online' else o.payment_instructions end,o.payment_due_at) readiness$new$);
select pg_temp.patch_payment('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$'dispatch_number',d.dispatch_no,$old$,
$new$'dispatch_number',d.dispatch_no,'online_payment',o.online_payment_integration_id is not null,$new$);

select pg_temp.patch_payment('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at)$old$,
$new$factory_agent_programme.order_payable(o.id,o.amount),
      case when o.online_payment_integration_id is not null then 'Online' else o.payment_instructions end,o.payment_due_at)$new$);

select pg_temp.patch_payment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at)$old$,
$new$factory_agent_programme.order_payable(o.id,o.amount),
      case when o.online_payment_integration_id is not null then 'Online' else o.payment_instructions end,o.payment_due_at)$new$);

select pg_temp.patch_payment('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)',
$old$o.confirmation_review_reason,o.dispatch_id,$old$,
$new$o.confirmation_review_reason,o.dispatch_id,o.online_payment_integration_id is not null as online_payment,$new$);

-- Both payment writers lock the order. A provider payment is still a Factory trade payment.
select pg_temp.patch_payment('factory_agent_programme.trade_payment_deadline_guard()',
$old$if tg_op='INSERT' then
    if v_order.status='expired' or$old$,
$new$if tg_op='INSERT' then
    if new.provider_attempt_id is not null then return new; end if;
    if v_order.online_payment_integration_id is not null then
      raise exception using errcode='PT409',message='Use online payment for this order.',hint='online_payment_required';
    end if;
    if v_order.status='expired' or$new$);

create function factory_agent_programme.referral_payment_release_allowed(p_order uuid)
returns boolean language sql volatile set search_path=pg_catalog,pg_temp as $$
  select not exists(select from feedx_integrations.payment_attempts a where a.order_id=p_order
    and a.state in ('creating','uncertain','pending','failed','review'))
$$;
select pg_temp.patch_payment('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',
$old$and not exists (select from factory_agent_programme.trade_payments p where p.order_id=o.id and p.status in ('submitted','verified'))$old$,
$new$and factory_agent_programme.referral_payment_release_allowed(o.id)
      and not exists (select from factory_agent_programme.trade_payments p where p.order_id=o.id and p.status in ('submitted','verified'))$new$);
select pg_temp.patch_payment('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',
$old$    if exists(select from factory_agent_programme.trade_payments p$old$,
$new$    if not factory_agent_programme.referral_payment_release_allowed(candidate.id) or exists(select from factory_agent_programme.trade_payments p$new$);

create function factory_agent_programme.referral_payment_release_guard()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if not factory_agent_programme.referral_payment_release_allowed(new.id) then
    raise exception using errcode='PT409',message='Reconcile the online payment in Payment Integrations before releasing this order.';
  end if;
  return new;
end
$$;
create trigger agentship_referral_payment_release before update of status on factory_agent_programme.trade_orders
  for each row when (old.status is distinct from new.status and new.status in ('expired','cancelled','rejected')
    and new.online_payment_integration_id is not null) execute function factory_agent_programme.referral_payment_release_guard();

-- Browser-facing RPCs never return merchant credentials. The worker is service-only.
create function public.feedx_payment_worker(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  integration feedx_integrations.payment_integrations;
  attempt feedx_integrations.payment_attempts;
  trade_order factory_agent_programme.trade_orders;
  attempt_id uuid := (p_data->>'attempt_id')::uuid;
  merchant_id uuid := (p_data->>'integration_id')::uuid;
  data jsonb;
  minor bigint;
  paid_at_value timestamptz;
  settled_amount bigint;
  bill_id text := p_data->>'provider_id';
  next_state text := p_data->>'state';
  verified_payment uuid;
  new_attempt boolean:=false;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501'; end if;

  if p_action='start' then
    -- Authorize the exact private order using the existing storefront boundary.
    data:=public.factory_agent_referral_storefront(p_data->>'programme',p_data->>'code','status',p_data->'lookup');
    select * into strict trade_order from factory_agent_programme.trade_orders where id=(data->>'order_id')::uuid for update;
    if trade_order.online_payment_integration_id is null or trade_order.status<>'approved'
      or coalesce(trade_order.payment_due_at<=clock_timestamp(),true) or exists(select from factory_agent_programme.trade_payments
        where order_id=trade_order.id and status in ('submitted','verified')) then
      return jsonb_build_object('state','unavailable');
    end if;
    select * into strict integration from feedx_integrations.payment_integrations where id=trade_order.online_payment_integration_id for share;
    select * into attempt from feedx_integrations.payment_attempts where order_id=trade_order.id for update;
    if not found or attempt.state='retryable' then
      minor:=factory_agent_programme.order_payable(trade_order.id,trade_order.amount)*100;
      if minor is null or minor not between 1 and 2147483647 then return jsonb_build_object('state','unavailable'); end if;
      if attempt.id is null then
        insert into feedx_integrations.payment_attempts(integration_id,order_id,amount_minor,currency,merchant_reference)
        values(integration.id,trade_order.id,minor,'MYR',integration.merchant_reference) returning * into attempt;
      else
        update feedx_integrations.payment_attempts set state='creating',checked_at=clock_timestamp()
          where id=attempt.id returning * into attempt;
      end if;
      new_attempt:=true;
    end if;
    if not new_attempt then
      return jsonb_build_object('state',attempt.state,'hosted_url',
        case when attempt.state in ('pending','failed') then attempt.hosted_url end);
    end if;
  elsif p_action in ('inspect','test','test_finish') then
    if p_action='inspect' then
      select * into strict attempt from feedx_integrations.payment_attempts where id=attempt_id
        and (merchant_id is null or integration_id=merchant_id);
      select * into strict trade_order from factory_agent_programme.trade_orders where id=attempt.order_id;
      merchant_id:=attempt.integration_id;
    end if;
    select * into strict integration from feedx_integrations.payment_integrations where id=merchant_id;
    if p_action='test_finish' then
      update feedx_integrations.payment_integrations set verified_at=clock_timestamp()
        where id=merchant_id and revision=(p_data->>'revision')::integer;
      if not found then raise exception using errcode='40001'; end if;
      return '{}'::jsonb;
    end if;
  elsif p_action='observe' then
    -- All observers use the order -> attempt lock order, including checkout and expiry.
    select o.* into strict trade_order from factory_agent_programme.trade_orders o
      join feedx_integrations.payment_attempts a on a.order_id=o.id where a.id=attempt_id for update of o;
    select * into strict attempt from feedx_integrations.payment_attempts where id=attempt_id for update;
    if next_state in ('retryable','uncertain') then
      if attempt.state='creating' and attempt.provider_id is null then
        update feedx_integrations.payment_attempts set state=next_state,checked_at=clock_timestamp() where id=attempt.id;
      end if;
      return '{}'::jsonb;
    end if;
    if coalesce(bill_id,'') !~ '^[A-Za-z0-9_-]{3,80}$'
      or (attempt.provider_id is not null and attempt.provider_id<>bill_id)
      or attempt.merchant_reference is distinct from p_data->>'merchant_reference'
      or attempt.id::text is distinct from p_data->>'reference'
      or attempt.amount_minor is distinct from (p_data->>'amount_minor')::bigint
      or attempt.currency is distinct from p_data->>'currency'
      or coalesce(next_state,'') not in ('pending','failed','paid','closed') then
      raise exception using errcode='22023',message='Provider bill does not match this order.';
    end if;
    if attempt.state in ('paid','review') then return jsonb_build_object('state',attempt.state); end if;
    if next_state='paid' then
      paid_at_value:=(p_data->>'paid_at')::timestamptz;
      settled_amount:=(p_data->>'paid_amount_minor')::bigint;
      if settled_amount is distinct from attempt.amount_minor or paid_at_value is null
        or trade_order.status<>'approved' or trade_order.online_payment_integration_id is distinct from attempt.integration_id
        or factory_agent_programme.order_payable(trade_order.id,trade_order.amount)*100 is distinct from attempt.amount_minor::numeric
        or exists(select from factory_agent_programme.trade_payments where order_id=trade_order.id and status in ('submitted','verified')) then
        next_state:='review';
      else
        insert into factory_agent_programme.trade_payments(programme_id,order_id,request_id,status,reference,evidence,amount,reviewed_at,provider_attempt_id,method,paid_on)
        values(trade_order.programme_id,trade_order.id,attempt.id,'verified',bill_id,'Verified online payment',
          attempt.amount_minor::numeric/100,paid_at_value,attempt.id,'online',factory_agent_programme.business_day(paid_at_value)) returning id into verified_payment;
      end if;
      insert into public.audit_logs(action,module,description,metadata)
      values(case when next_state='paid' then 'payment_provider_verified' else 'payment_provider_review_required' end,
        'payment_integrations','Online payment reconciled',jsonb_build_object('attempt_id',attempt.id,'order_id',trade_order.id,
          'payment_id',verified_payment,'provider_id',bill_id,'amount_minor',settled_amount,'currency',attempt.currency));
    elsif attempt.state='closed' or (attempt.state='failed' and next_state='pending') then
      return jsonb_build_object('state',attempt.state);
    end if;
    update feedx_integrations.payment_attempts set provider_id=bill_id,hosted_url=p_data->>'hosted_url',state=next_state,
      checked_at=clock_timestamp(),paid_at=paid_at_value,received_amount_minor=settled_amount where id=attempt.id;
    return jsonb_build_object('state',next_state,'hosted_url',case when next_state in ('pending','failed') then p_data->>'hosted_url' end);
  else
    raise exception using errcode='22023';
  end if;
  return jsonb_build_object('attempt_id',attempt.id,'state',attempt.state,'provider_id',attempt.provider_id,'environment',integration.environment,
    'provider',integration.provider,'merchant_reference',coalesce(attempt.merchant_reference,integration.merchant_reference),
    'api_key',(select decrypted_secret from vault.decrypted_secrets where id=integration.api_secret_id),
    'signing_key',(select decrypted_secret from vault.decrypted_secrets where id=integration.signature_secret_id),
    'revision',integration.revision,'amount_minor',attempt.amount_minor,'currency',attempt.currency,
    'order_number',trade_order.number,'order_status',trade_order.status,'due_at',trade_order.payment_due_at,
    'buyer_name',case when new_attempt then trade_order.customer_snapshot->>'name' end,
    'buyer_email',case when new_attempt then trade_order.customer_snapshot->>'email' end);
end
$$;

revoke all on function feedx_integrations.payment_admin_allowed(boolean),feedx_integrations.payment_options(uuid),
  factory_agent_programme.referral_payment_terms(uuid,text),
  factory_agent_programme.referral_payment_release_allowed(uuid),factory_agent_programme.referral_payment_release_guard(),
  public.feedx_payment_worker(text,jsonb),public.feedx_payment_admin(text,jsonb) from public,anon,authenticated,service_role;

grant execute on function public.feedx_payment_admin(text,jsonb) to authenticated;
grant execute on function public.feedx_payment_worker(text,jsonb) to service_role;

-- Short-lived queue claims authenticate the DB scheduler without sharing a permanent Edge credential.
create table feedx_integrations.payment_tick_claim (
  singleton boolean primary key default true check (singleton),
  token uuid,
  created_at timestamptz not null default clock_timestamp()
);
alter table feedx_integrations.payment_tick_claim enable row level security;
revoke all on feedx_integrations.payment_tick_claim from public,anon,authenticated,service_role;

create function feedx_integrations.queue_payment_reconciliation()
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare claim uuid;
begin
  if not exists(select from feedx_integrations.payment_attempts where (state in ('pending','failed')
    and (checked_at is null or checked_at<clock_timestamp()-interval '1 minute'))
    or (state='creating' and coalesce(checked_at,created_at)<clock_timestamp()-interval '2 minutes')) then return; end if;
  insert into feedx_integrations.payment_tick_claim(singleton,token) values(true,gen_random_uuid())
    on conflict(singleton) do update set token=excluded.token,created_at=excluded.created_at returning token into claim;
  perform net.http_post(url:='https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/payment-integrations/tick',
    headers:=jsonb_build_object('content-type','application/json','x-feedx-payment-claim',claim),body:='{}'::jsonb,timeout_milliseconds:=25000);
end
$$;

create function public.feedx_payment_claim_tick(p_token uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare ids jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception using errcode='42501'; end if;
  update feedx_integrations.payment_tick_claim set token=null where token=p_token and created_at>clock_timestamp()-interval '1 minute';
  if not found then raise exception using errcode='42501'; end if;
  select coalesce(jsonb_agg(a.id),'[]') into ids from (
    select a.id from feedx_integrations.payment_attempts a join factory_agent_programme.trade_orders o on o.id=a.order_id
    where a.state in ('pending','failed') and (a.checked_at is null or a.checked_at<clock_timestamp()-interval '1 minute')
    order by (o.payment_due_at<=clock_timestamp()) desc,a.checked_at nulls first limit 12 for update of a skip locked
  ) a;
  update feedx_integrations.payment_attempts a set checked_at=clock_timestamp()
    where a.id in (select value::uuid from jsonb_array_elements_text(ids));
  -- A worker interrupted during bill creation must be recovered by bill ID; it cannot safely retry the POST.
  update feedx_integrations.payment_attempts set state='uncertain'
    where state='creating' and coalesce(checked_at,created_at)<clock_timestamp()-interval '2 minutes';
  return ids;
end
$$;
revoke all on function feedx_integrations.queue_payment_reconciliation(),public.feedx_payment_claim_tick(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.feedx_payment_claim_tick(uuid) to service_role;
select cron.schedule('feedx_payment_integrations_reconcile','* * * * *','select feedx_integrations.queue_payment_reconciliation()');
