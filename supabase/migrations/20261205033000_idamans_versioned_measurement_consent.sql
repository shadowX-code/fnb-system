-- Mark the published bilingual bundle explicitly. This migration publishes no notice.
alter table factory_agent_programme.retail_terms_versions
  add column measurement_notice boolean not null default false;

alter table idamans_measurement.sessions
  add column privacy_notice_id uuid references factory_agent_programme.retail_terms_versions(id);

create table idamans_measurement.consent_evidence (
  id bigint generated always as identity primary key,
  session_id uuid not null,
  privacy_notice_id uuid not null references factory_agent_programme.retail_terms_versions(id),
  notice_locale text not null check (notice_locale in ('ms', 'en')),
  analytics boolean not null,
  marketing boolean not null,
  adult_confirmed boolean not null check (adult_confirmed or not (analytics or marketing)),
  recorded_at timestamptz not null default clock_timestamp()
);

-- Keep proof when a session expires. Legal retention and disposal remain privileged.
create index consent_evidence_session_latest
  on idamans_measurement.consent_evidence(session_id, id desc);
alter table idamans_measurement.consent_evidence enable row level security;
revoke all on table idamans_measurement.consent_evidence from public, anon, authenticated, service_role;

create function idamans_measurement.current_privacy_notice(p_entity uuid)
returns table (id uuid, version text) language sql stable set search_path = '' as $$
  select current_notice.id, current_notice.version
  from (
    select t.id, t.version, t.measurement_notice
    from factory_agent_programme.retail_terms_versions t
    join factory_agent_programme.programmes p on p.id = t.programme_id and p.slug = 'idamans'
    where t.legal_entity_id = p_entity
      and t.effective_from <= factory_agent_programme.business_day(now())
    order by t.effective_from desc limit 1
  ) current_notice
  where current_notice.measurement_notice;
$$;
revoke all on function idamans_measurement.current_privacy_notice(uuid) from public, anon, authenticated, service_role;

create or replace view idamans_measurement.eligible with (security_invoker = true) as
select o.id as order_id, c.session_id, c.agent, o.amount as product_subtotal, f.delivery_fee,
       a.paid_at, v.provider, i.environment::text as environment
from idamans_measurement.orders c
join idamans_measurement.sessions s on s.id = c.session_id and s.expires_at > now()
join factory_agent_programme.trade_orders o on o.id = c.order_id
join factory_agent_programme.programmes g on g.id = o.programme_id and g.slug = 'idamans'
join factory_agent_programme.trade_fulfilments f on f.order_id = o.id and f.delivery_fee is not null
join factory_agent_programme.trade_payments p on p.order_id = o.id
  and p.status = 'verified' and p.method = 'online'
join feedx_integrations.payment_attempts a on a.id = p.provider_attempt_id and a.order_id = o.id
  and a.state = 'paid' and a.currency = 'MYR' and a.received_amount_minor = a.amount_minor
  and a.amount_minor = p.amount * 100 and p.amount = o.amount + f.delivery_fee
join feedx_integrations.payment_integrations i on i.id = a.integration_id
  and o.online_payment_integration_id = i.id and i.provider = 'billplz'
left join idamans_measurement.live_gate gate on i.environment = 'production' and i.legal_entity_id = gate.legal_entity_id
left join public.legal_entities entity on entity.id = gate.legal_entity_id and entity.is_active
cross join lateral (values
  ('ga4', s.analytics_since is not null and s.analytics_since <= o.created_at),
  ('meta', s.marketing_since is not null and s.marketing_since <= o.created_at and c.agent is not null)
) v(provider, permitted)
where v.permitted and (i.environment = 'staging' or (
    i.environment = 'production' and entity.id is not null
    and s.privacy_notice_id = (select n.id from idamans_measurement.current_privacy_notice(entity.id) n)
    and gate.enabled_from <= o.created_at and gate.enabled_from <= now()
    and case v.provider when 'ga4' then s.analytics_since else s.marketing_since end >= gate.enabled_from
  )) and o.mode in ('direct', 'referral')
  and a.paid_at >= greatest(o.created_at, now() - interval '23 hours') and a.paid_at <= now();

-- Keep the existing payment workload and Staging protocol behind the same public RPC.
alter function public.idamans_measurement_workload(text, jsonb) set schema idamans_measurement;
revoke all on function idamans_measurement.idamans_measurement_workload(text, jsonb)
  from public, anon, authenticated, service_role;

create function public.idamans_measurement_workload(p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  browser uuid := (p_data->>'session')::uuid;
  current_notice uuid;
  current_version text;
  previous_choice idamans_measurement.consent_evidence;
  saved_session idamans_measurement.sessions;
  notice_id uuid;
  locale text;
  allow_analytics boolean;
  allow_marketing boolean;
  result jsonb;
begin
  if p_data->>'environment' is distinct from 'production'
    or p_action not in ('notice', 'choice', 'consent', 'link') then
    return idamans_measurement.idamans_measurement_workload(p_action, p_data);
  end if;

  select n.id, n.version into current_notice, current_version
  from idamans_measurement.live_gate g
  join public.legal_entities e on e.id = g.legal_entity_id and e.is_active
  cross join lateral idamans_measurement.current_privacy_notice(e.id) n
  where g.enabled_from <= now();

  if p_action = 'notice' then
    if current_notice is null then return null; end if;
    return jsonb_build_object('id', current_notice, 'version', current_version);
  elsif p_action in ('consent', 'link') then
    if current_notice is null or not exists (
      select from idamans_measurement.sessions s where s.id = browser and s.privacy_notice_id = current_notice
    ) then return '{}'::jsonb; end if;
    return idamans_measurement.idamans_measurement_workload(p_action, p_data);
  end if;

  if browser is null or jsonb_typeof(p_data->'analytics') is distinct from 'boolean'
    or jsonb_typeof(p_data->'marketing') is distinct from 'boolean' then
    raise exception using errcode = '22023', message = 'Invalid optional measurement choice.';
  end if;
  allow_analytics := (p_data->>'analytics')::boolean;
  allow_marketing := (p_data->>'marketing')::boolean;

  -- Serialize decisions so retries and tab races read the previous committed choice.
  perform pg_advisory_xact_lock(hashtextextended('idamans-measurement:' || browser::text, 0));
  select * into saved_session from idamans_measurement.sessions s where s.id = browser;
  select * into previous_choice from idamans_measurement.consent_evidence c
  where c.session_id = browser order by c.id desc limit 1;

  if allow_analytics or allow_marketing then
    if current_notice is null or p_data->>'notice_id' is distinct from current_notice::text then
      raise exception using errcode = 'PT409', message = 'Review the current privacy notice.';
    end if;
    locale := p_data->>'notice_locale';
    if locale is null or locale not in ('ms', 'en') or p_data->'adult_confirmed' is distinct from 'true'::jsonb then
      raise exception using errcode = '22023', message = 'Notice language and adult confirmation are required.';
    end if;
    notice_id := current_notice;

    if saved_session.privacy_notice_id is distinct from current_notice then
      update idamans_measurement.sessions set analytics_since = null, marketing_since = null where id = browser;
    end if;
  else
    -- Withdrawal can use the prior consent's notice even after a new notice is published.
    notice_id := previous_choice.privacy_notice_id;
    locale := previous_choice.notice_locale;
  end if;

  result := idamans_measurement.idamans_measurement_workload(p_action, p_data);
  update idamans_measurement.sessions set privacy_notice_id = notice_id where id = browser;

  if notice_id is not null and (
    (previous_choice.privacy_notice_id, previous_choice.notice_locale, previous_choice.analytics, previous_choice.marketing)
      is distinct from (notice_id, locale, allow_analytics, allow_marketing)
    or ((allow_analytics or allow_marketing) and saved_session.expires_at <= now())
  ) then
    insert into idamans_measurement.consent_evidence
      (session_id, privacy_notice_id, notice_locale, analytics, marketing, adult_confirmed)
    values (browser, notice_id, locale, allow_analytics, allow_marketing, allow_analytics or allow_marketing);
  end if;
  return result;
end;
$$;
revoke all on function public.idamans_measurement_workload(text, jsonb) from public, anon, authenticated;
grant execute on function public.idamans_measurement_workload(text, jsonb) to service_role;

notify pgrst, 'reload schema';
