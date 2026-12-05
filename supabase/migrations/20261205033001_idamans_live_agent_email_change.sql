-- Keep GoTrue as the token authority. This reservation serializes the two
-- generateLink calls and binds the native confirmation to the same request.
create table factory_agent_programme.live_email_change_requests (
  subject uuid primary key references auth.users(id) on delete cascade,
  issuer text not null,
  id uuid not null unique default gen_random_uuid(),
  destination_hash bytea not null,
  requested_at timestamptz not null
);

alter table factory_agent_programme.live_email_change_requests enable row level security;
revoke all on factory_agent_programme.live_email_change_requests from public, anon, authenticated, service_role;

create function public.factory_agent_reserve_live_email_change(
  p_slug text, p_issuer text, p_subject uuid, p_current_email text, p_new_email text
) returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  reservation uuid;
  requested timestamptz := clock_timestamp();
begin
  if p_slug is distinct from 'idamans' or p_new_email is null or p_new_email = p_current_email
    or not exists (
      select from auth.users u where u.id = p_subject and u.email_confirmed_at is not null
        and lower(u.email) = p_current_email and u.role = 'feedx_portal_agent'
        and u.raw_app_meta_data->>'feedx_identity' = 'agent_portal_v1'
        and u.raw_app_meta_data->>'feedx_agent_programme' = 'idamans'
    )
    or not public.factory_agent_email_change_allowed(p_slug, p_issuer, p_subject, p_new_email)
  then return null; end if;

  insert into factory_agent_programme.live_email_change_requests as q (subject, issuer, destination_hash, requested_at)
  values (p_subject, p_issuer, sha256(convert_to(p_new_email, 'UTF8')), requested)
  on conflict (subject) do update
    set id = excluded.id, issuer = excluded.issuer, destination_hash = excluded.destination_hash, requested_at = excluded.requested_at
    where q.requested_at <= requested - interval '60 seconds'
  returning id into reservation;
  return reservation;
end;
$$;
revoke all on function public.factory_agent_reserve_live_email_change(text,text,uuid,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.factory_agent_reserve_live_email_change(text,text,uuid,text,text) to service_role;

create function factory_agent_programme.finish_live_agent_email_change()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  pending factory_agent_programme.live_email_change_requests;
  destination text := lower(btrim(new.email));
begin
  if old.email is not distinct from new.email or destination is null or new.email_confirmed_at is null
    or old.role is distinct from 'feedx_portal_agent'
    or old.raw_app_meta_data->>'feedx_identity' is distinct from 'agent_portal_v1'
    or old.raw_app_meta_data->>'feedx_agent_programme' is distinct from 'idamans'
    or lower(old.email_change) is distinct from destination
  then return new; end if;

  select * into pending from factory_agent_programme.live_email_change_requests
  where subject = old.id for update;
  if not found then return new; end if;

  if pending.destination_hash is distinct from sha256(convert_to(destination, 'UTF8'))
    or pending.requested_at <= clock_timestamp() - interval '5 minutes'
    or old.email_change_sent_at is null or old.email_change_sent_at < pending.requested_at
    or old.email_change_confirm_status is distinct from 1
    or not public.factory_agent_email_change_allowed('idamans', pending.issuer, old.id, destination)
  then raise exception using errcode = '42501', message = 'The Agent email change is no longer valid.'; end if;

  delete from auth.sessions where user_id = old.id;
  -- Retain the cooldown until it expires, including after a successful change.
  return new;
end;
$$;
revoke all on function factory_agent_programme.finish_live_agent_email_change()
  from public, anon, authenticated, service_role;
create trigger agentship_live_email_change_sessions before update of email on auth.users
for each row execute function factory_agent_programme.finish_live_agent_email_change();
notify pgrst, 'reload schema';
