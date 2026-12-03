-- The Admin monitor is a read-only projection of the operational outbox and signed provider ledger.
create function public.transactional_email_admin_health(p_status text default null)
returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  channel transactional_mail.channels%rowtype;
  cutoff timestamptz := now()-interval '30 days';
  report jsonb;
begin
  if auth.uid() is null or not exists (
    select from public.employees e where e.auth_user_id=auth.uid()
      and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
  ) or not coalesce(public.current_user_has_permission('audit_logs.view'),false) then
    raise exception using errcode='42501', message='Audit Logs permission is required.';
  end if;
  select * into channel from transactional_mail.channels where brand='idamans'
    and auth_issuer='https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1';
  if not found then
    raise exception using errcode='55000', message='Operational email monitoring is unavailable.';
  end if;
  if p_status is not null and p_status not in (
    'queued','processing','retry','accepted','delivered','delayed','failed','bounced','complained','suppressed','expired'
  ) then
    raise exception using errcode='22023', message='Invalid delivery status.';
  end if;

  with activity as materialized (
    select q.id,q.created_at,q.topic,q.state as milestone,q.attempts,q.provider_id,q.diagnostic,
      case when q.guest_order_id is not null then 'buyer'
        when q.delivery_order_id is not null then 'recipient' else 'agent' end as audience,
      case
        when not q.finished and q.lease is not null and q.next_at>now() then 'processing'
        when not q.finished and q.attempts>0 then 'retry'
        when not q.finished then 'queued'
        when q.outcome='accepted' then case delivery.event_type
          when 'email.delivered' then 'delivered'
          when 'email.delivery_delayed' then 'delayed'
          when 'email.bounced' then 'bounced'
          when 'email.complained' then 'complained'
          when 'email.suppressed' then 'suppressed'
          when 'email.failed' then 'failed'
          else 'accepted' end
        else q.outcome end as status,
      case when not q.finished and q.attempts>0 then q.next_at end as next_attempt_at,
      delivery.event_at as provider_updated_at
    from transactional_mail.outbox q
    left join lateral (
      select d.event_type,d.event_at from transactional_mail.deliveries d
      where d.provider_id=q.provider_id
      order by d.event_at desc,
        case d.event_type when 'email.sent' then 0 when 'email.delivery_delayed' then 1
          when 'email.delivered' then 2 else 3 end desc, d.event_id desc
      limit 1
    ) delivery on true
    where q.brand='idamans' and (not q.finished or q.created_at>=cutoff or delivery.event_at>=cutoff)
  )
  select jsonb_build_object(
    'capture_open',transactional_mail.capture_is_open(channel.legal_entity_id),
    'capture_until',channel.capture_until,
    'worker_configured',exists(select from vault.secrets where name='feedx_staging_transactional_email_worker'),
    'scheduler_configured',exists(select from cron.job where jobname='feedx_staging_operational_email' and active),
    'counts',coalesce((select jsonb_object_agg(s.status,s.total) from
      (select status,count(*) as total from activity group by status) s),'{}'::jsonb),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc) from
      (select * from activity where p_status is null or status=p_status order by created_at desc,id desc limit 100) r),'[]'::jsonb)
  ) into report;
  return report;
end
$$;

revoke all on function public.transactional_email_admin_health(text) from public,anon,authenticated,service_role;
grant execute on function public.transactional_email_admin_health(text) to authenticated;
