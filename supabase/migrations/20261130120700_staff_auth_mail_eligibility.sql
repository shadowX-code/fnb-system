-- Permission-checked employee onboarding can request recovery for a preexisting
-- identity before the employee's first login link commits. Leases authorize mail only.
create table transactional_mail.staff_setup_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  subject_id uuid not null references auth.users(id) on delete cascade,
  email_hash text not null,
  expires_at timestamptz not null default (clock_timestamp() + interval '1 minute')
);
create index staff_setup_requests_subject on transactional_mail.staff_setup_requests(subject_id, expires_at);
revoke all on transactional_mail.staff_setup_requests from public, anon, authenticated, service_role;

create function public.transactional_staff_setup_begin(p_employee uuid, p_subject uuid) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare request_id uuid;
begin
  delete from transactional_mail.staff_setup_requests where expires_at <= now();
  insert into transactional_mail.staff_setup_requests(employee_id,subject_id,email_hash)
    select e.id,u.id,encode(sha256(convert_to(lower(btrim(u.email)), 'UTF8')), 'hex')
    from public.employees e join public.roles r on r.id=e.role_id and r.is_active
    join auth.users u on u.id=p_subject and lower(btrim(u.email))=lower(btrim(e.email))
    where e.id=p_employee and e.auth_user_id is null and e.is_active
      and e.access_state in ('no_access','not_sent','invited') and nullif(btrim(e.email),'') is not null
      and u.role='authenticated' and u.deleted_at is null and u.is_anonymous is not true
      and (u.banned_until is null or u.banned_until<=now())
      and not (coalesce(u.raw_app_meta_data,'{}'::jsonb) ?| array['feedx_identity','feedx_agent_programme'])
      and not exists(select from public.employees other where other.auth_user_id=u.id and other.id<>e.id)
    returning id into request_id;
  if request_id is null then raise exception 'Staff setup recipient unavailable'; end if;
  return request_id;
end;
$$;
create function public.transactional_staff_setup_end(p_request uuid) returns void
language sql security definer set search_path = pg_catalog, pg_temp as $$
  delete from transactional_mail.staff_setup_requests where id=p_request;
$$;
revoke all on function public.transactional_staff_setup_begin(uuid,uuid),public.transactional_staff_setup_end(uuid)
  from public, anon, authenticated;
grant execute on function public.transactional_staff_setup_begin(uuid,uuid),public.transactional_staff_setup_end(uuid)
  to service_role;

-- Authorizes a fixed native Auth email. It never changes credentials, employee access, or the destination.
create function public.transactional_staff_auth_mail_eligible(
  p_subject uuid, p_email_hash text, p_action text, p_previous_hash text default null
) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  subject record;
  known boolean;
  current_hash text;
  eligible boolean;
begin
  if p_subject is null or p_email_hash is null or p_email_hash !~ '^[a-f0-9]{64}$'
    or p_action is null or p_action not in (
      'invite','signup','email','magiclink','recovery','reauthentication','email_change',
      'email_changed_notification','password_changed_notification','phone_changed_notification',
      'identity_linked_notification','identity_unlinked_notification',
      'mfa_factor_enrolled_notification','mfa_factor_unenrolled_notification'
    ) then return false; end if;
  if p_previous_hash is not null and
     (p_action <> 'email_changed_notification' or p_previous_hash !~ '^[a-f0-9]{64}$') then return false; end if;

  select u.email, u.role, u.raw_app_meta_data, u.invited_at, u.deleted_at, u.banned_until, u.is_anonymous
    into subject from auth.users u where u.id = p_subject;
  known := found;
  if known then
    if subject.role is distinct from 'authenticated' or subject.deleted_at is not null
      or subject.is_anonymous is true or subject.banned_until > now()
      or coalesce(subject.raw_app_meta_data, '{}'::jsonb) ?| array['feedx_identity','feedx_agent_programme']
      or nullif(btrim(subject.email),'') is null then return false; end if;
    current_hash := encode(sha256(convert_to(lower(btrim(subject.email)), 'UTF8')), 'hex');
    -- Native address-change notification may run before or after the new address commits.
    if current_hash <> p_email_hash and current_hash is distinct from p_previous_hash then return false; end if;
  elsif p_action not in ('invite','signup') then
    return false;
  end if;
  if not known and exists (
    select from public.employees e where e.auth_user_id is not null and e.auth_user_id<>p_subject
      and encode(sha256(convert_to(lower(btrim(e.email)), 'UTF8')), 'hex')=p_email_hash
  ) then return false; end if;

  -- Use the canonical employee link, then legacy ID or unlinked work email. A disabled
  -- employee takes precedence over both an old privileged invitation and a legacy profile.
  with candidates as (
    select case when e.auth_user_id=p_subject then 1 when e.id=p_subject then 2 else 3 end as priority,
      e.is_active and r.is_active and (
    (e.enable_system_login and e.access_state in ('active','invited','not_sent','temp_password_active'))
    or (e.auth_user_id is null and e.access_state in ('no_access','not_sent','invited') and
        (p_action='invite' or (p_action='recovery' and exists (
          select from transactional_mail.staff_setup_requests setup
           where setup.subject_id=p_subject and setup.employee_id=e.id
             and setup.email_hash=p_email_hash and setup.expires_at>now()
        ))))
      ) as allowed
    from public.employees e left join public.roles r on r.id = e.role_id
    where e.auth_user_id = p_subject or (e.auth_user_id is null and
      ((known and (e.id = p_subject or lower(btrim(e.email)) = lower(btrim(subject.email))))
       or (not known and encode(sha256(convert_to(lower(btrim(e.email)), 'UTF8')), 'hex') = p_email_hash)))
  ), best as (select * from candidates order by priority fetch first 1 row with ties)
  select count(*)=1 and bool_and(allowed) into eligible from best group by priority;
  if found then return coalesce(eligible, false); end if;

  select p.is_active and r.is_active and coalesce(p.access_state,'active') <> 'disabled'
    into eligible from public.user_profiles p left join public.roles r on r.id = p.role_id
    where p.id = p_subject;
  if found then return coalesce(eligible, false); end if;

  -- The admin-only native invite is signed before a newly created subject or invited_at
  -- is visible outside GoTrue's transaction. Public signup alone provides no authority.
  return p_action = 'invite' or (known and subject.invited_at is not null);
end;
$$;
revoke all on function public.transactional_staff_auth_mail_eligible(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.transactional_staff_auth_mail_eligible(uuid,text,text,text) to service_role;
