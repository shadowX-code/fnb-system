-- pg_net persists request headers with platform-wide extension grants.
-- The permanent worker credential stays in Vault and the Edge secret store.
create function transactional_mail.request_operational_worker(p_route text)
returns bigint language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  worker text;
  signed_at text;
  signature text;
begin
  if p_route is null or p_route not in ('dispatch','worker-health') then return null; end if;
  if not exists(select from transactional_mail.channels where brand='idamans'
    and auth_issuer='https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1' and legal_entity_id is not null) then return null; end if;
  select decrypted_secret into worker from vault.decrypted_secrets where name='feedx_staging_transactional_email_worker';
  if worker is null then return null; end if;
  signed_at:=floor(extract(epoch from clock_timestamp()))::bigint::text;
  signature:=encode(extensions.hmac(
    convert_to('feedx-idamans-mail/'||p_route||'/'||signed_at,'UTF8'),
    convert_to(worker,'UTF8'),'sha256'),'hex');
  return net.http_post(
    url:='https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/'||p_route,
    headers:=jsonb_build_object('Authorization','FeedX-Scheduler '||signed_at||'.'||signature,'Content-Type','application/json'),
    body:='{}'::jsonb, timeout_milliseconds:=20000);
end
$$;
revoke all on function transactional_mail.request_operational_worker(text) from public,anon,authenticated,service_role;

create or replace function transactional_mail.operational_tick()
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not exists(select from transactional_mail.channels c where c.brand='idamans'
    and transactional_mail.capture_is_open(c.legal_entity_id)) then return; end if;
  perform transactional_mail.request_operational_worker('dispatch');
end
$$;
