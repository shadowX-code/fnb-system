-- The Auth Hook runs before GoTrue returns to the gateway. Only the recent server-held
-- reservation can distinguish a register/setup/reset email from a legacy email sign-in.
create function public.transactional_agent_mail_purpose(p_subject uuid) returns text
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select c.reserved_purpose from factory_agent_programme.password_challenges c
 join factory_agent_programme.programmes g on g.id=c.programme_id and g.slug='idamans'
 join auth.users u on u.id=c.subject and u.role='feedx_portal_agent'
 where c.subject=p_subject and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1'
 and u.raw_app_meta_data->>'feedx_agent_programme'=g.slug
 and c.reservation_at between now()-interval '2 minutes' and now();
$$;
revoke all on function public.transactional_agent_mail_purpose(uuid) from public,anon,authenticated;
grant execute on function public.transactional_agent_mail_purpose(uuid) to service_role;
