create table factory_agent_programme.password_attempts (
  programme_id uuid not null references factory_agent_programme.programmes(id) on delete cascade,
  operation text not null check (operation in ('sign-in','start','complete')),
  email_hash text not null,
  window_started_at timestamptz not null,
  requests integer not null check (requests > 0),
  primary key (programme_id,operation,email_hash)
);
alter table factory_agent_programme.password_attempts enable row level security;
revoke all on factory_agent_programme.password_attempts from public,anon,authenticated,service_role;

create table factory_agent_programme.password_challenges (
  programme_id uuid not null references factory_agent_programme.programmes(id) on delete cascade,
  subject uuid not null references auth.users(id) on delete cascade,
  reservation_id uuid not null,
  reservation_at timestamptz not null,
  reserved_purpose text not null check (reserved_purpose in ('register','setup','reset')),
  previous_delivery_at timestamptz,
  active_purpose text check (active_purpose in ('register','setup','reset')),
  active_fingerprint text,
  active_expires_at timestamptz,
  primary key (programme_id,subject)
);
alter table factory_agent_programme.password_challenges enable row level security;
revoke all on factory_agent_programme.password_challenges from public,anon,authenticated,service_role;

-- Count valid-shaped requests before checking whether the email belongs to any identity.
-- The programme budget also bounds per-address rows for unknown email addresses.
create function public.factory_agent_portal_password_attempt(p_slug text,p_email text,p_operation text)
returns boolean language plpgsql security definer set search_path = pg_catalog,pg_temp as $$
declare
  v_programme uuid;
  v_email text := lower(btrim(p_email));
  v_now timestamptz := clock_timestamp();
  v_address_limit integer;
  v_programme_limit integer;
  v_count integer;
begin
  if coalesce(length(v_email),0) not between 5 and 254
    or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then return false; end if;
  case p_operation
    when 'start' then v_address_limit := 3; v_programme_limit := 30;
    when 'complete' then v_address_limit := 8; v_programme_limit := 100;
    when 'sign-in' then v_address_limit := 10; v_programme_limit := 150;
    else return false;
  end case;
  select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  if v_programme is null then return false; end if;

  begin
    -- The empty key is the programme-wide bucket. It is always locked first.
    insert into factory_agent_programme.password_attempts as b
      values(v_programme,p_operation,'',v_now,1)
    on conflict(programme_id,operation,email_hash) do update set
      window_started_at=case when b.window_started_at<=v_now-interval '15 minutes' then v_now else b.window_started_at end,
      requests=case when b.window_started_at<=v_now-interval '15 minutes' then 1 else b.requests+1 end
    where b.window_started_at<=v_now-interval '15 minutes' or b.requests<v_programme_limit
    returning requests into v_count;
    if v_count is null then return false; end if;
    if v_count=1 then
      delete from factory_agent_programme.password_attempts
        where programme_id=v_programme and operation=p_operation and email_hash<>''
          and window_started_at<=v_now-interval '15 minutes';
    end if;

    insert into factory_agent_programme.password_attempts as b
      values(v_programme,p_operation,encode(sha256(convert_to(v_email,'UTF8')),'hex'),v_now,1)
    on conflict(programme_id,operation,email_hash) do update set
      window_started_at=case when b.window_started_at<=v_now-interval '15 minutes' then v_now else b.window_started_at end,
      requests=case when b.window_started_at<=v_now-interval '15 minutes' then 1 else b.requests+1 end
    where b.window_started_at<=v_now-interval '15 minutes' or b.requests<v_address_limit
    returning requests into v_count;
    if v_count is null then raise exception using errcode='PT429'; end if;
    return true;
  exception when sqlstate 'PT429' then
    -- Roll back the programme increment on an address-level rejection.
    return false;
  end;
end;
$$;

-- Bind an existing provider delivery to a portal subject and purpose. Only a
-- second hash of the provider OTP hash is stored or received by the RPC.
create function public.factory_agent_portal_password_challenge(
  p_slug text,p_email text,p_purpose text,p_step text,
  p_reservation uuid default null,p_fingerprint text default null
)
returns jsonb language plpgsql security definer set search_path = pg_catalog,pg_temp as $$
declare
  v_programme uuid;
  v_user auth.users%rowtype;
  v_email text := lower(btrim(p_email));
  v_now timestamptz := clock_timestamp();
  v_enabled boolean;
  v_delivery_at timestamptz;
  v_provider_fingerprint text;
  v_reservation uuid;
  v_subject uuid;
begin
  if coalesce(length(v_email),0) not between 5 and 254
    or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or to_regrole('feedx_portal_agent') is not null then return null; end if;
  select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  if v_programme is null then return null; end if;
  select * into v_user from auth.users where lower(btrim(email))=v_email and deleted_at is null
    order by created_at,id limit 1;
  if v_user.id is null then
    if p_purpose='register' and p_step='reserve'
      and not factory_agent_programme.is_employee_identity(null,v_email) then
      return jsonb_build_object('state','new');
    end if;
    return null;
  end if;
  if public.factory_agent_portal_auth_identity(p_slug,v_email,v_user.id,false) <> 'portal' then return null; end if;
  v_enabled := coalesce(v_user.raw_app_meta_data->'feedx_agent_password_enabled'='true'::jsonb,false);

  if p_step='inspect' then
    if (p_purpose='sign-in' and v_enabled and v_user.email_confirmed_at is not null)
      or (p_purpose='legacy' and not v_enabled) then
      return jsonb_build_object('subject',v_user.id);
    end if;
    return null;
  end if;

  if not coalesce(
    (p_purpose='register' and not v_enabled and v_user.email_confirmed_at is null)
    or (p_purpose='setup' and not v_enabled and v_user.email_confirmed_at is not null)
    or (p_purpose='reset' and v_enabled and v_user.email_confirmed_at is not null),false
  ) then return null; end if;

  if p_purpose='register' then
    v_delivery_at := v_user.confirmation_sent_at;
    v_provider_fingerprint := encode(sha256(convert_to(nullif(v_user.confirmation_token,''),'UTF8')),'hex');
  else
    v_delivery_at := v_user.recovery_sent_at;
    v_provider_fingerprint := encode(sha256(convert_to(nullif(v_user.recovery_token,''),'UTF8')),'hex');
  end if;

  if p_step='reserve' then
    insert into factory_agent_programme.password_challenges as c
      (programme_id,subject,reservation_id,reservation_at,reserved_purpose,previous_delivery_at)
      values(v_programme,v_user.id,gen_random_uuid(),v_now,p_purpose,v_delivery_at)
    on conflict(programme_id,subject) do update set
      reservation_id=excluded.reservation_id,reservation_at=excluded.reservation_at,
      reserved_purpose=excluded.reserved_purpose,previous_delivery_at=excluded.previous_delivery_at
    where c.reservation_at<=v_now-interval '1 minute'
    returning reservation_id into v_reservation;
    if v_reservation is null then return null; end if;
    return jsonb_build_object('subject',v_user.id,'reservation',v_reservation);
  end if;

  if v_delivery_at is null or v_provider_fingerprint is null then return null; end if;
  if p_step='confirm' then
    update factory_agent_programme.password_challenges
      set reservation_id=gen_random_uuid(),active_purpose=p_purpose,
        active_fingerprint=v_provider_fingerprint,active_expires_at=v_now+interval '15 minutes'
      where programme_id=v_programme and subject=v_user.id and reservation_id=p_reservation
        and reserved_purpose=p_purpose and reservation_at>v_now-interval '1 minute'
        and v_delivery_at is distinct from previous_delivery_at
      returning subject into v_subject;
  elsif p_step='consume' and p_fingerprint=v_provider_fingerprint then
    update factory_agent_programme.password_challenges
      set active_purpose=null,active_fingerprint=null,active_expires_at=null,reservation_at=v_now
      where programme_id=v_programme and subject=v_user.id and active_purpose=p_purpose
        and active_fingerprint=p_fingerprint and active_expires_at>v_now
      returning subject into v_subject;
  end if;
  if v_subject is null then return null; end if;
  return jsonb_build_object('subject',v_subject);
end;
$$;

-- GoTrue invalidates sessions on an administrator password update. Check the
-- live session so previously signed access JWTs are also denied by the gateway.
create function public.factory_agent_portal_password_session(p_slug text,p_email text,p_subject uuid,p_session uuid)
returns boolean language sql stable security definer set search_path = pg_catalog,pg_temp as $$
  select public.factory_agent_portal_auth_identity(p_slug,p_email,p_subject,false)='portal'
    and exists(
      select from auth.sessions
      where id=p_session and user_id=p_subject and (not_after is null or not_after>now())
    );
$$;

revoke all on function public.factory_agent_portal_password_attempt(text,text,text),
  public.factory_agent_portal_password_challenge(text,text,text,text,uuid,text),
  public.factory_agent_portal_password_session(text,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_portal_password_attempt(text,text,text),
  public.factory_agent_portal_password_challenge(text,text,text,text,uuid,text),
  public.factory_agent_portal_password_session(text,text,uuid,uuid) to service_role;
