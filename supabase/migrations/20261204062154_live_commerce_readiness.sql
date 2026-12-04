-- No Live UAT window, mail capture, or cron activation is created by this migration.
create table feedx_integrations.live_payment_uat (
  integration_id uuid primary key references feedx_integrations.payment_integrations(id),
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  buyer_email_sha256 text[] not null check (
    cardinality(buyer_email_sha256) between 1 and 10
    and array_to_string(buyer_email_sha256,',') ~ '^[a-f0-9]{64}(,[a-f0-9]{64})*$'
  ),
  max_amount_minor integer not null check (max_amount_minor > 0),
  check (isfinite(opens_at) and isfinite(closes_at) and closes_at > opens_at and closes_at <= opens_at + interval '2 hours')
);
alter table feedx_integrations.live_payment_uat enable row level security;
revoke all on feedx_integrations.live_payment_uat from public,anon,authenticated,service_role;

create function feedx_integrations.live_uat_open(p_integration uuid default null)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select feedx_integrations.payment_environment()='production' and exists(
    select from feedx_integrations.live_payment_uat u
    join feedx_integrations.payment_integrations i on i.id=u.integration_id
    join public.legal_entities e on e.id=i.legal_entity_id
    where (p_integration is null or i.id=p_integration) and i.environment='production'
      and i.provider='billplz' and i.merchant_reference='kncwbv2w' and i.verified_at is not null
      and e.is_active and e.legal_company_name='Idamans Food Industry Sdn Bhd'
      and statement_timestamp()>=u.opens_at and statement_timestamp()<u.closes_at
  )
$$;

create function feedx_integrations.live_uat_order_allowed(p_order factory_agent_programme.trade_orders)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select feedx_integrations.live_uat_open(p_order.online_payment_integration_id) and exists (
    select from feedx_integrations.live_payment_uat u
    join factory_agent_programme.programmes programme on programme.id=p_order.programme_id
    where u.integration_id=p_order.online_payment_integration_id and programme.slug='idamans'
      and factory_agent_programme.order_payable(p_order.id,p_order.amount)*100 between 1 and u.max_amount_minor
      and (
        (p_order.mode in ('direct','referral') and exists (
          select from factory_agent_programme.referral_checkouts c
          where c.order_id=p_order.id and c.retail_terms_id is not null
            and encode(sha256(convert_to(lower(btrim(p_order.customer_snapshot->>'email')),'UTF8')),'hex')=any(u.buyer_email_sha256)
        ))
        or (p_order.mode='dropshipping' and exists (
          select from factory_agent_programme.agents a
          join factory_agent_programme.applications app on app.id=a.application_id and app.programme_id=a.programme_id
          join auth.users identity on identity.id::text=app.subject
          where a.id=p_order.agent_id and a.programme_id=p_order.programme_id and a.status='active'
            and app.issuer='https://oyfobxdoyfuzsodogpgs.supabase.co/auth/v1'
            and identity.deleted_at is null and identity.email_confirmed_at is not null
            and coalesce(identity.banned_until,'-infinity')<=now() and identity.role='feedx_portal_agent'
            and identity.raw_app_meta_data->>'feedx_identity'='agent_portal_v1'
            and identity.raw_app_meta_data->>'feedx_agent_programme'='idamans'
            and lower(btrim(a.profile->>'email'))=lower(btrim(identity.email))
            and encode(sha256(convert_to(lower(btrim(identity.email)),'UTF8')),'hex')=any(u.buyer_email_sha256)
        ))
      )
  )
$$;
revoke all on function feedx_integrations.live_uat_open(uuid),
  feedx_integrations.live_uat_order_allowed(factory_agent_programme.trade_orders) from public,anon,authenticated,service_role;

create function transactional_mail.project_origin()
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select 'https://' || project_ref || '.supabase.co' from feedx_integrations.payment_deployment where singleton
$$;

create function transactional_mail.worker_secret_name()
returns text language sql stable set search_path=pg_catalog,pg_temp as $$
  select 'feedx_' || feedx_integrations.payment_environment() || '_transactional_email_worker'
$$;
revoke all on function transactional_mail.project_origin(), transactional_mail.worker_secret_name()
  from public,anon,authenticated,service_role;

do $$
declare
  live_operator uuid;
begin
  if feedx_integrations.payment_environment() is null then
    raise exception 'Bind the reviewed Supabase deployment first';
  end if;
  if feedx_integrations.payment_environment() <> 'production' then return; end if;
  if exists(select from cron.job where jobname='feedx_staging_operational_email' and active)
     or exists(select from transactional_mail.channels where capture_enabled) then
    raise exception 'Keep the Production mail schedule and capture disabled during preparation';
  end if;
  select i.legal_entity_id into strict live_operator
    from feedx_integrations.payment_integrations i join public.legal_entities e on e.id=i.legal_entity_id
    where i.environment='production' and i.provider='billplz' and i.merchant_reference='kncwbv2w'
      and i.verified_at is not null and not i.enabled
      and e.is_active and e.legal_company_name='Idamans Food Industry Sdn Bhd';
  update transactional_mail.channels set auth_issuer=transactional_mail.project_origin()||'/auth/v1', legal_entity_id=live_operator
    where brand='idamans' and (legal_entity_id is null or legal_entity_id=live_operator)
      and (auth_issuer is null or auth_issuer=transactional_mail.project_origin()||'/auth/v1');
  if not found then raise exception 'Idamans mail operator or issuer changed'; end if;
end
$$;

-- Preserve grants, locking, provider observation and the existing transaction authorities.
create function pg_temp.replace_live_definition(target regprocedure, old_text text, new_text text)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare definition text := pg_get_functiondef(target);
begin
  if strpos(definition,old_text)=0 then
    raise exception 'Expected readiness anchor missing in %',target;
  end if;
  execute replace(definition,old_text,new_text);
end
$$;

select pg_temp.replace_live_definition('feedx_integrations.payment_options(uuid)',
  $old$i.environment='staging' and i.provider='billplz' and i.enabled$old$,
  $new$i.provider='billplz' and ((i.environment='staging' and i.enabled) or feedx_integrations.live_uat_open(i.id))$new$);
select pg_temp.replace_live_definition('feedx_integrations.checkout_methods(uuid)',
  $old$i.environment='staging' and i.enabled$old$,
  $new$((i.environment='staging' and i.enabled) or feedx_integrations.live_uat_open(i.id))$new$);
select pg_temp.replace_live_definition('public.feedx_payment_worker(text,jsonb)',
  $old$if feedx_integrations.payment_environment() is distinct from 'staging' then$old$,
  $new$if feedx_integrations.payment_environment() is distinct from 'staging' and not coalesce(feedx_integrations.live_uat_open(),false) then$new$);
select pg_temp.replace_live_definition('public.feedx_payment_worker(text,jsonb)',
  $old$    if trade_order.online_payment_integration_id is null or trade_order.status<>'approved'$old$,
  $new$    if feedx_integrations.payment_environment()='production' and not coalesce(feedx_integrations.live_uat_order_allowed(trade_order),false) then
      return jsonb_build_object('state','unavailable');
    end if;
    if trade_order.online_payment_integration_id is null or trade_order.status<>'approved'$new$);
select pg_temp.replace_live_definition('public.factory_agent_referral_storefront(text,text,text,jsonb)',
  $old$  if p_action='submit' and (v_retail_terms.id is not null or v_terms_acceptance is not null) then$old$,
  $new$  if online_only and feedx_integrations.payment_environment()='production' and p_action in ('quote','submit') and v_retail_terms.id is null then
    raise exception using errcode='PT409',message='Current Shop terms are unavailable.',hint='retail_terms_unavailable';
  end if;
  if p_action='submit' and (v_retail_terms.id is not null or v_terms_acceptance is not null) then$new$);

select pg_temp.replace_live_definition(target,
  $old$'https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1'$old$,
  $new$(transactional_mail.project_origin()||'/auth/v1')$new$)
from unnest(array[
  'transactional_mail.capture_is_open(uuid)'::regprocedure,
  'transactional_mail.enqueue_idamans_event(uuid,uuid,uuid,uuid,uuid,text,text,uuid,text)'::regprocedure,
  'transactional_mail.request_operational_worker(text)'::regprocedure,
  'public.transactional_email_admin_monitor(jsonb)'::regprocedure,
  'public.transactional_email_admin_health(text)'::regprocedure
]) as target;
select pg_temp.replace_live_definition(target, $old$'feedx_staging_transactional_email_worker'$old$, 'transactional_mail.worker_secret_name()')
from unnest(array[
  'transactional_mail.request_operational_worker(text)'::regprocedure,
  'public.transactional_email_admin_monitor(jsonb)'::regprocedure,
  'public.transactional_email_admin_health(text)'::regprocedure
]) as target;
select pg_temp.replace_live_definition('transactional_mail.request_operational_worker(text)',
  $old$'https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/'$old$,
  $new$(transactional_mail.project_origin()||'/functions/v1/transactional-email/')$new$);
select pg_temp.replace_live_definition('public.transactional_email_admin_monitor(jsonb)',
  $old$'environment','staging'$old$, $new$'environment',feedx_integrations.payment_environment()$new$);
select pg_temp.replace_live_definition('public.transactional_email_admin_monitor(jsonb)',
  'Staging email monitoring is unavailable.', 'Email monitoring is unavailable.');
