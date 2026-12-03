-- A portal JWT carries an Auth role marker that deliberately has no database role.
do $$
begin
  if to_regrole('feedx_portal_agent') is not null then
    raise exception 'The Agent Portal Auth role must never be a PostgreSQL role.';
  end if;
end;
$$;

create table factory_agent_programme.auth_issuance (
  programme_id uuid primary key references factory_agent_programme.programmes(id),
  window_started_at timestamptz not null,
  requests integer not null check (requests > 0)
);
alter table factory_agent_programme.auth_issuance enable row level security;
revoke all on factory_agent_programme.auth_issuance from public, anon, authenticated, service_role;

create function factory_agent_programme.is_employee_identity(p_id uuid, p_email text)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists(select from public.employees where auth_user_id=p_id or id=p_id or lower(btrim(email))=p_email)
    or exists(select from public.user_profiles where id=p_id or lower(btrim(email))=p_email);
$$;

create function factory_agent_programme.enforce_portal_auth_user()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_user auth.users%rowtype;
begin
  select * into v_user from auth.users where id=new.id;
  if not found then return null; end if;
  if (v_user.role is distinct from 'feedx_portal_agent') or
    (v_user.raw_app_meta_data->>'feedx_identity' is distinct from 'agent_portal_v1') or
    (v_user.raw_app_meta_data->>'feedx_agent_programme' is null) or
    (v_user.email is null) or (v_user.is_anonymous is true) or
    to_regrole('feedx_portal_agent') is not null or
    factory_agent_programme.is_employee_identity(v_user.id,lower(btrim(v_user.email))) or
    not exists (select from factory_agent_programme.programmes where slug=v_user.raw_app_meta_data->>'feedx_agent_programme') then
    raise exception using errcode='23514',message='The Agent Portal Auth identity must remain isolated.';
  end if;
  if tg_op='UPDATE' and old.raw_app_meta_data->>'feedx_identity'='agent_portal_v1'
    and old.raw_app_meta_data->>'feedx_agent_programme' is distinct from v_user.raw_app_meta_data->>'feedx_agent_programme' then
    raise exception using errcode='23514',message='The assigned Agent Portal programme cannot be changed.';
  end if;
  return null;
end;
$$;

-- GoTrue creates the user, assigns its role, and updates app_metadata in one
-- transaction. Check the completed row. Both triggers are portal-specific.
create constraint trigger feedx_portal_auth_insert
after insert on auth.users deferrable initially deferred for each row
when (new.role='feedx_portal_agent' or new.raw_app_meta_data->>'feedx_identity'='agent_portal_v1')
execute function factory_agent_programme.enforce_portal_auth_user();
create constraint trigger feedx_portal_auth_update
after update on auth.users deferrable initially deferred for each row
when (old.role='feedx_portal_agent' or new.role='feedx_portal_agent'
  or old.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' or new.raw_app_meta_data->>'feedx_identity'='agent_portal_v1')
execute function factory_agent_programme.enforce_portal_auth_user();

create function public.factory_agent_portal_auth_identity(
  p_slug text,p_email text,p_subject uuid default null,p_issue boolean default false
)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_programme uuid;
  v_user auth.users%rowtype;
  v_email text := lower(btrim(p_email));
  v_now timestamptz := clock_timestamp();
  v_budget integer;
begin
  if coalesce(length(v_email),0) not between 5 and 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or to_regrole('feedx_portal_agent') is not null then return 'blocked'; end if;
  select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  if v_programme is null then return 'blocked'; end if;

  if p_issue then
    insert into factory_agent_programme.auth_issuance as w(programme_id,window_started_at,requests)
      values(v_programme,v_now,1)
    on conflict(programme_id) do update set
      requests=case when w.window_started_at <= v_now-interval '15 minutes' then 1 else w.requests+1 end,
      window_started_at=case when w.window_started_at <= v_now-interval '15 minutes' then v_now else w.window_started_at end
    where w.window_started_at <= v_now-interval '15 minutes' or w.requests<30
    returning requests into v_budget;
    if v_budget is null then return 'limited'; end if;
  end if;

  if p_subject is not null then
    select * into v_user from auth.users where id=p_subject and lower(btrim(email))=v_email;
  else
    select * into v_user from auth.users where lower(btrim(email))=v_email and deleted_at is null
      order by created_at,id limit 1;
  end if;
  if factory_agent_programme.is_employee_identity(v_user.id,v_email) then return 'blocked'; end if;
  if v_user.id is null then return case when p_issue and p_subject is null then 'new' else 'blocked' end; end if;
  if v_user.role='feedx_portal_agent' and v_user.raw_app_meta_data->>'feedx_identity'='agent_portal_v1'
    and v_user.raw_app_meta_data->>'feedx_agent_programme'=p_slug and v_user.deleted_at is null
    and (v_user.banned_until is null or v_user.banned_until<=v_now) and v_user.is_anonymous is not true then
    return 'portal';
  end if;
  return 'blocked';
end;
$$;

revoke all on function factory_agent_programme.is_employee_identity(uuid,text),
  factory_agent_programme.enforce_portal_auth_user(),
  public.factory_agent_portal_auth_identity(text,text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_portal_auth_identity(text,text,uuid,boolean) to service_role;
