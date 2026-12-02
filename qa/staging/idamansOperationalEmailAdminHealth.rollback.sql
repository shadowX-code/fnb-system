-- FeedX Staging only. Projection and permission checks; no queued work can leave this transaction.
begin;
set local lock_timeout='5s';
do $$
declare
  fixture_identity uuid;
  viewer uuid;
begin
  assert (select not capture_enabled from transactional_mail.channels where brand='idamans');
  select id into strict fixture_identity from auth.users where role='feedx_portal_agent'
    and raw_app_meta_data->>'feedx_agent_programme'='idamans' limit 1;
  select e.auth_user_id into strict viewer from public.employees e
    join public.roles r on r.id=e.role_id
    where e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
      and e.auth_user_id is not null and lower(r.name) in ('owner','admin')
    limit 1;
  perform set_config('request.jwt.claim.sub',viewer::text,true);
  assert not has_function_privilege('anon','public.transactional_email_admin_health(text)','EXECUTE');
  perform set_config('mail_monitor_qa.agent',fixture_identity::text,true);
  assert not has_table_privilege('authenticated','transactional_mail.outbox','SELECT');
  assert not has_table_privilege('authenticated','transactional_mail.tracking_grants','SELECT');

  insert into transactional_mail.outbox(brand,subject_id,topic,state,source_id,attempts,finished,outcome,next_at,provider_id,diagnostic)
  select 'idamans',fixture_identity,'payment_result','verified',gen_random_uuid(),
    f.attempts,f.finished,f.outcome,now()+interval '5 minutes',f.provider_id,f.diagnostic
  from (values
    (0,false,null,null,null),
    (2,false,'retry',null,'provider_rate_limit'),
    (1,true,'suppressed',null,'not_approved'),
    (1,true,'failed',null,'provider_rejected'),
    (1,true,'accepted','em_qa_monitor_delivered',null),
    (1,true,'accepted','em_qa_monitor_bounced',null)
  ) as f(attempts,finished,outcome,provider_id,diagnostic);
  insert into transactional_mail.deliveries(event_id,provider_id,event_type,event_at)
  values ('evt_qa_monitor_sent','em_qa_monitor_delivered','email.sent',now()),
    ('evt_qa_monitor_delivered','em_qa_monitor_delivered','email.delivered',now()),
    ('evt_qa_monitor_bounced','em_qa_monitor_bounced','email.bounced',now());
end
$$;

set local role authenticated;
do $$
declare
  all_health jsonb;
  retry_health jsonb;
begin
  all_health:=public.transactional_email_admin_health();
  retry_health:=public.transactional_email_admin_health('retry');
  assert not (all_health->>'capture_open')::boolean;
  assert (all_health->>'scheduler_configured')::boolean;
  assert (select count(*) from jsonb_each_text(all_health->'counts')
    where key in ('queued','retry','failed','suppressed','delivered','bounced') and value::integer>=1)=6;
  assert exists(select from jsonb_array_elements(retry_health->'rows') r where
    r->>'status'='retry' and r->>'diagnostic'='provider_rate_limit' and r->>'next_attempt_at' is not null);
  assert not exists(select from jsonb_array_elements(retry_health->'rows') r where r->>'status'<>'retry');
  assert all_health->'counts'=retry_health->'counts','Filters only change rows';
  assert not exists(select from jsonb_array_elements(all_health->'rows') r where r ?|
    array['email','recipient_email','subject_id','lease','tracking_token','seed','body']);
  perform set_config('request.jwt.claim.sub',current_setting('mail_monitor_qa.agent'),true);
  begin
    perform public.transactional_email_admin_health();
    raise exception 'Agent identity read the delivery monitor';
  exception when insufficient_privilege then null;
  end;
end
$$;
select 'Authorized and redacted queue, retry, suppressed, failed and signed delivery projections verified' as result;
rollback;
