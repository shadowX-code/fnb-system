-- Detach operational diagnostics when a source order is removed. The delivery ledger
-- retains no address, recipient name, email body or private link.
alter table transactional_mail.outbox
  add column audience text,
  add column order_reference text;
update transactional_mail.outbox q set
  audience=case when guest_order_id is not null then 'buyer' when delivery_order_id is not null then 'recipient' else 'agent' end,
  order_reference=(select o.number from factory_agent_programme.trade_orders o
    where o.id=coalesce(q.context_order_id,q.guest_order_id,q.delivery_order_id));
alter table transactional_mail.outbox
  alter column audience set not null,
  add constraint mail_known_audience check(audience in ('buyer','recipient','agent')),
  drop constraint mail_exactly_one_recipient,
  add constraint mail_recipient_or_terminal check(num_nonnulls(subject_id,guest_order_id,delivery_order_id)=1
    or (finished and num_nonnulls(subject_id,guest_order_id,delivery_order_id)=0)),
  drop constraint outbox_guest_order_id_fkey,
  drop constraint outbox_delivery_order_id_fkey,
  drop constraint outbox_context_order_id_fkey,
  add foreign key(guest_order_id) references factory_agent_programme.trade_orders(id) on delete set null,
  add foreign key(delivery_order_id) references factory_agent_programme.trade_orders(id) on delete set null,
  add foreign key(context_order_id) references factory_agent_programme.trade_orders(id) on delete set null;

create function transactional_mail.snapshot_delivery_reference()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  new.audience:=case when new.guest_order_id is not null then 'buyer'
    when new.delivery_order_id is not null then 'recipient' else 'agent' end;
  select o.number into new.order_reference from factory_agent_programme.trade_orders o
    where o.id=coalesce(new.context_order_id,new.guest_order_id,new.delivery_order_id);
  return new;
end $$;
create trigger snapshot_delivery_reference before insert on transactional_mail.outbox
  for each row execute function transactional_mail.snapshot_delivery_reference();

create function transactional_mail.close_source_order_mail()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  update transactional_mail.outbox set finished=true,outcome='suppressed',diagnostic='source_deleted'
    where not finished and old.id in (context_order_id,guest_order_id,delivery_order_id);
  return old;
end $$;
create trigger close_source_order_mail before delete on factory_agent_programme.trade_orders
  for each row execute function transactional_mail.close_source_order_mail();

-- An already in-flight provider acceptance still belongs to its original lease.
create or replace function public.transactional_email_ack(p_id uuid,p_lease uuid,p_outcome text,p_provider text,p_diagnostic text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if p_outcome not in ('accepted','retry','failed','suppressed')
    or ((p_outcome='accepted')<>(p_provider is not null))
    or (p_diagnostic is not null and p_diagnostic not in (
      'invalid_recipient','not_approved','event_obsolete','invalid_template','provider_unavailable','provider_rate_limit',
      'provider_rejected','provider_conflict','provider_unauthorized','provider_network')) then
      raise exception 'Invalid delivery result';
  end if;
  update transactional_mail.outbox set lease=null,outcome=p_outcome,diagnostic=p_diagnostic,
    finished=p_outcome<>'retry',provider_id=p_provider,
    next_at=now()+make_interval(mins=>least(90,2^attempts)::integer)
    where id=p_id and lease=p_lease and (not finished or (diagnostic='source_deleted' and p_outcome='accepted'));
end $$;

alter table transactional_mail.auth_receipts add column notification_type text;
create function public.transactional_auth_receipt(p_key text,p_brand text,p_provider text,p_notification text)
returns void language sql security definer set search_path=pg_catalog,pg_temp as $$
  insert into transactional_mail.auth_receipts(request_key,brand,provider_id,notification_type)
  values(p_key,p_brand,p_provider,case when p_notification in (
    'signup','magiclink','recovery','invite','email_change','email','reauthentication','password_changed_notification',
    'email_changed_notification','agent_registration','agent_password_setup','agent_password_recovery'
  ) then p_notification end) on conflict(request_key) do nothing
$$;

-- Old cleanup explicitly retained the event metadata and provider reference in
-- server-authored audit evidence. Join only corroborated signed receipts. Do not
-- insert historical rows or infer outcomes from audit notes alone.
create view transactional_mail.monitor_evidence as
with archived as (
  select distinct on (message->>'provider_reference')
    a.id::text||':'||(message->>'provider_reference') as id,
    coalesce(a.metadata->>'target',a.metadata->>'order_number') as reference,
    a.created_at, message->>'provider_reference' as provider_id,
    coalesce(message->>'notification',message->>'topic') as notification,
    case message->>'audience' when 'delivery recipient' then 'recipient' when 'recipient' then 'recipient'
      when 'buyer' then 'buyer' when 'agent' then 'agent' end as audience
  from public.audit_logs a
  cross join lateral jsonb_array_elements(case when jsonb_typeof(coalesce(a.metadata#>'{after,Outcomes}',a.metadata->'messages'))='array'
    then coalesce(a.metadata#>'{after,Outcomes}',a.metadata->'messages') else '[]'::jsonb end) message
  where a.module='transactional_email' and a.user_id is null
    and a.action in ('idamans_operational_email_scheduled_qa','idamans_operational_email_qa_archived')
    and message->>'outcome'='accepted'
    and exists(select from transactional_mail.deliveries d where d.provider_id=message->>'provider_reference')
    and not exists(select from transactional_mail.outbox q where q.provider_id=message->>'provider_reference')
    and not exists(select from transactional_mail.auth_receipts r where r.provider_id=message->>'provider_reference')
  order by message->>'provider_reference',a.created_at desc
), evidence as (
  select q.id::text,q.brand,'operational'::text as stream,q.topic as notification,q.state as milestone,
    q.audience,q.order_reference as reference,q.created_at as recorded_at,q.attempts,q.diagnostic,q.provider_id,
    case when not finished and attempts>0 then q.next_at end as next_attempt_at,
    case when not finished and lease is not null and next_at>now() then 'processing'
      when not finished and attempts>0 then 'retry' when not finished then 'queued' else outcome end as outcome
  from transactional_mail.outbox q
  union all
  select a.provider_id,a.brand,'auth',coalesce(a.notification_type,'auth'),null,null,null,
    a.recorded_at,null,null,a.provider_id,null,'accepted' from transactional_mail.auth_receipts a
  union all
  select a.id,'idamans','operational',a.notification,null,a.audience,a.reference,
    coalesce((select min(d.event_at) from transactional_mail.deliveries d where d.provider_id=a.provider_id),a.created_at),
    null,null,a.provider_id,null,'accepted' from archived a
)
select e.id,e.brand,e.stream,e.notification,e.milestone,e.audience,e.reference,e.recorded_at,e.attempts,
  e.diagnostic,e.provider_id,e.next_attempt_at,d.event_at as provider_updated_at,
  case when e.outcome='accepted' then case d.event_type
    when 'email.delivered' then 'delivered' when 'email.delivery_delayed' then 'delayed'
    when 'email.bounced' then 'bounced' when 'email.complained' then 'complained'
    when 'email.suppressed' then 'suppressed' when 'email.failed' then 'failed' else 'accepted' end
  else e.outcome end as status
from evidence e left join lateral (
  select event_type,event_at from transactional_mail.deliveries
  where provider_id=e.provider_id
  order by event_at desc,case event_type when 'email.sent' then 0 when 'email.delivery_delayed' then 1
    when 'email.delivered' then 2 else 3 end desc,event_id desc limit 1
) d on true;

-- Optional provider-console observation of the actual plan and included rates. Counts
-- remain account-level observations and never replace the FeedX delivery ledger.
create table transactional_mail.provider_observation (
  provider text primary key check(provider='resend'),
  captured_at timestamptz not null default now(),
  plan_name text not null,
  daily_used integer check(daily_used>=0),
  daily_limit integer check(daily_limit>0),
  monthly_used integer check(monthly_used>=0),
  monthly_limit integer check(monthly_limit>0),
  base_usd numeric(10,2) check(base_usd>=0),
  overage_per_thousand_usd numeric(10,2) check(overage_per_thousand_usd>=0)
);
alter table transactional_mail.provider_observation enable row level security;
revoke all on table transactional_mail.provider_observation from public,anon,authenticated,service_role;

create function public.transactional_email_admin_monitor(p_filters jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  since_day date:=nullif(p_filters->>'from','')::date;
  until_day date:=nullif(p_filters->>'to','')::date;
  page_offset integer:=case when p_filters->>'offset'~'^[0-9]{1,6}$' then (p_filters->>'offset')::integer else 0 end;
  match_text text:=nullif(lower(btrim(left(p_filters->>'search',100))),'');
  today timestamptz:=date_trunc('day',now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
  month_start timestamptz:=date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
  last_tick record;
  report jsonb;
begin
  if auth.uid() is null or not exists(select from public.employees e where e.auth_user_id=auth.uid()
    and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true))
    or not coalesce(public.current_user_has_permission('audit_logs.view'),false) then
    raise exception using errcode='42501',message='Audit Logs permission is required.';
  end if;
  if not exists(select from transactional_mail.channels where brand='idamans' and
    auth_issuer='https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1') then
    raise exception using errcode='55000',message='Staging email monitoring is unavailable.';
  end if;
  if p_filters->>'access_only'='true' then return '{}'::jsonb; end if;
  if since_day>until_day then raise exception using errcode='22023',message='Choose a valid date range.'; end if;
  select j.active,r.status,r.start_time into last_tick from cron.job j
    left join lateral(select status,start_time from cron.job_run_details d where d.jobid=j.jobid
      order by start_time desc limit 1) r on true where j.jobname='feedx_staging_operational_email';

  with evidence as materialized (select * from transactional_mail.monitor_evidence),
  filtered as materialized (
    select * from evidence e
    where (nullif(p_filters->>'brand','') is null or e.brand=p_filters->>'brand')
      and (nullif(p_filters->>'stream','') is null or e.stream=p_filters->>'stream')
      and (nullif(p_filters->>'type','') is null or e.notification=p_filters->>'type')
      and (nullif(p_filters->>'status','') is null or e.status=p_filters->>'status')
      and (since_day is null or e.recorded_at>=since_day::timestamp at time zone 'Asia/Kuala_Lumpur')
      and (until_day is null or e.recorded_at<(until_day+1)::timestamp at time zone 'Asia/Kuala_Lumpur')
      and (match_text is null or strpos(lower(concat_ws(' ',e.reference,e.provider_id,e.notification,e.diagnostic)),match_text)>0)
  )
  select jsonb_build_object(
    'environment','staging',
    'provider_observation',(select to_jsonb(o)-'provider' from transactional_mail.provider_observation o where provider='resend'),
    'capture_open',(select transactional_mail.capture_is_open(legal_entity_id) from transactional_mail.channels where brand='idamans'),
    'capture_until',(select capture_until from transactional_mail.channels where brand='idamans'),
    'worker_configured',exists(select from vault.secrets where name='feedx_staging_transactional_email_worker'),
    'scheduler_configured',coalesce(last_tick.active,false),'last_tick_status',last_tick.status,'last_tick_at',last_tick.start_time,
    'last_signed_at',(select max(e.provider_updated_at) from evidence e),
    'counts',coalesce((select jsonb_object_agg(status,total) from
      (select status,count(*) as total from evidence where status is not null and
       (recorded_at>=today-interval '30 days' or status in ('queued','processing','retry')) group by status) totals),'{}'),
    'usage',coalesce((select jsonb_agg(to_jsonb(u) order by u.brand) from (
      select b.brand,count(distinct e.provider_id) filter(where e.recorded_at>=today) as daily,
        count(distinct e.provider_id) filter(where e.recorded_at>=month_start) as monthly
      from (values ('feedx'),('idamans')) b(brand) left join evidence e on e.brand=b.brand group by b.brand) u),'[]'),
    'types',coalesce((select jsonb_agg(notification order by notification) from
      (select distinct notification from evidence where notification is not null) categories),'[]'),
    'matched',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.recorded_at desc,r.id desc) from
      (select * from filtered order by recorded_at desc,id desc limit 100 offset page_offset) r),'[]')
  ) into report;
  return report;
end $$;

revoke all on function transactional_mail.snapshot_delivery_reference(),transactional_mail.close_source_order_mail(),
  public.transactional_auth_receipt(text,text,text,text),public.transactional_email_admin_monitor(jsonb)
  from public,anon,authenticated,service_role;
revoke all on transactional_mail.monitor_evidence from public,anon,authenticated,service_role;
grant execute on function public.transactional_auth_receipt(text,text,text,text) to service_role;
grant execute on function public.transactional_email_admin_monitor(jsonb) to authenticated;

-- Protect provider correlation evidence from client-authored audit entries.
create function transactional_mail.guard_mail_audit_evidence()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if new.action in ('idamans_operational_email_scheduled_qa','idamans_operational_email_qa_archived',
    'idamans_operational_email_standing_approval','idamans_operational_email_standing_revocation')
    and current_user not in ('postgres','supabase_admin','service_role') then
    raise exception using errcode='42501',message='Server authority is required to write mail audit evidence.';
  end if;
  return new;
end $$;
create trigger guard_mail_audit_evidence before insert or update on public.audit_logs
  for each row execute function transactional_mail.guard_mail_audit_evidence();
revoke all on function transactional_mail.guard_mail_audit_evidence() from public,anon,authenticated,service_role;


create function public.list_system_audit_events(p_scope text default 'system',p_search text default '',p_offset integer default 0)
returns setof public.audit_logs
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select a.* from public.audit_logs a
  cross join lateral (
    select case when a.module in ('authentication','access-control','access_control','roles','users','transactional_email',
          'system','security','permissions','access','audit-logs','audit_logs','external_agents')
        or a.action ~ '^(login_|password_|role_|permission_|employee_access_|outlet_access_|month_lock|month_unlock)'
        or (a.module='operations' and a.action in ('data_health_action','export_download'))
      then 'system' else 'business' end as scope
  ) category
  where public.current_user_has_permission('audit_logs.view')
    and (p_scope='all' or category.scope=p_scope)
    and (coalesce(btrim(p_search),'')='' or strpos(lower(concat_ws(' ',a.action,a.module,a.user_name,a.description,
      a.metadata->>'target',a.metadata->>'order_number',a.metadata->>'record_id')),
      lower(left(btrim(p_search),100)))>0)
  order by a.created_at desc,a.id desc limit 101 offset greatest(coalesce(p_offset,0),0)
$$;
revoke all on function public.list_system_audit_events(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.list_system_audit_events(text,text,integer) to authenticated;

-- Existing Agentship read permissions allow the subject-scoped, redacted
-- projection. Global ledger and account investigation stay under audit_logs.view.
create function public.factory_agentship_audit_history(p_programme uuid,p_kind text,p_record uuid default null)
returns table(id uuid,action text,module text,user_name text,description text,metadata jsonb,created_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  subject_application uuid;
  can_view boolean;
begin
  if auth.uid() is null or not exists(select from public.employees e where e.auth_user_id=auth.uid()
    and e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)) then
    raise exception using errcode='42501',message='Agentship view permission is required.';
  end if;
  can_view:=case when p_kind='programme' then public.current_user_has_permission('factory_agent_programme.view')
    else public.current_user_has_permission('factory_agents.view') end;
  if not coalesce(can_view,false) then
    raise exception using errcode='42501',message='Agentship view permission is required.';
  end if;

  case p_kind
    when 'agent' then
      select a.application_id into subject_application from factory_agent_programme.agents a
        where a.programme_id=p_programme and a.id=p_record;
      if not found then return; end if;
    when 'application' then
      if not exists(select from factory_agent_programme.applications a where a.programme_id=p_programme and a.id=p_record) then return; end if;
    when 'order', 'consignment' then
      if not exists(select from factory_agent_programme.trade_orders o where o.programme_id=p_programme and o.id=p_record
        and (o.mode='consignment')=(p_kind='consignment')) then return; end if;
    when 'settlement' then
      if not (exists(select from factory_agent_programme.trade_settlements s where s.programme_id=p_programme and s.id=p_record)
        or exists(select from factory_agent_programme.consignment_statement_drafts s where s.programme_id=p_programme and s.id=p_record)
        or exists(select from factory_agent_programme.earnings_statements s where s.programme_id=p_programme and s.id=p_record))
        then return; end if;
    when 'programme' then
      if not exists(select from factory_agent_programme.programmes p where p.id=p_programme) then return; end if;
      if p_record is not null and not exists(select from factory_agent_programme.policies p where p.programme_id=p_programme and p.id=p_record) then return; end if;
    else return;
  end case;

  return query select a.id,a.action,a.module,coalesce(
      (select nullif(e.full_name,'') from public.employees e where e.auth_user_id=a.user_id limit 1),
      case when a.user_id is null then 'System' else 'Staff' end
    ),a.description,
    jsonb_strip_nulls(jsonb_build_object('from',a.metadata->'from','to',a.metadata->'to','status',a.metadata->'state',
      'version',a.metadata->'version','revision',a.metadata->'revision','effective_from',a.metadata->'effective_from',
      'automatic',a.metadata->'automatic','confirmation_source',a.metadata->'confirmation_source')),
    a.created_at
  from public.audit_logs a
  where (
    a.module in ('factory_agents','factory_agent_programme','factory_agentship') and a.metadata->>'programme_id'=p_programme::text
    and case p_kind
      when 'agent' then p_record::text in (a.metadata->>'agent_id',a.metadata->>'record_id',a.metadata->>'result_id')
        or subject_application::text=a.metadata->>'record_id'
      when 'application' then a.module='factory_agents' and p_record::text=a.metadata->>'record_id'
      when 'order' then p_record::text in (a.metadata->>'order_id',a.metadata->>'record_id')
      when 'consignment' then p_record::text in (a.metadata->>'order_id',a.metadata->>'record_id')
      when 'settlement' then p_record::text in (a.metadata->>'settlement_id',a.metadata->>'statement_id',a.metadata->>'record_id',a.metadata->>'result_id')
      when 'programme' then (a.module='factory_agent_programme' and (p_record is null or a.metadata->>'policy_id'=p_record::text))
        or a.action in ('factory_agentship_fulfilment_settings','factory_agentship_payment_settings','factory_referral_settings_saved',
          'factory_agents_publish_agreement')
    end
  ) or (
    p_kind='order' and a.module='payment_integrations' and a.action='payment_provider_verified' and
    a.metadata->>'order_id'=p_record::text
  )
  order by a.created_at desc,a.id desc limit 30;
end $$;
revoke all on function public.factory_agentship_audit_history(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_audit_history(uuid,text,uuid) to authenticated;
