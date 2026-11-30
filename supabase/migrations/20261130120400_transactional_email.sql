create schema transactional_mail;
revoke all on schema transactional_mail from public,anon,authenticated,service_role;
create table transactional_mail.channels (brand text primary key, auth_issuer text, capture_enabled boolean not null default false);
insert into transactional_mail.channels(brand) values ('feedx'),('idamans');
create table transactional_mail.outbox (
 id uuid primary key default gen_random_uuid(), brand text not null references transactional_mail.channels(brand),
 subject_id uuid not null references auth.users(id) on delete cascade, topic text not null, state text not null,
 source_id uuid not null, created_at timestamptz not null default clock_timestamp(), next_at timestamptz not null default now(),
 lease uuid, attempts integer not null default 0, finished boolean not null default false, outcome text,
 first_attempt timestamptz, provider_id text unique
);
create index outbox_due on transactional_mail.outbox(next_at) where not finished;
create table transactional_mail.deliveries (
 event_id text primary key, provider_id text not null, event_type text not null, event_at timestamptz not null
);
create index deliveries_provider on transactional_mail.deliveries(provider_id,event_at);
create table transactional_mail.auth_receipts (
 request_key text primary key, brand text not null, provider_id text unique not null, recorded_at timestamptz not null default now()
);
-- No content, codes, bearer links, evidence or recipient addresses in the delivery history.
create function transactional_mail.enqueue_agent_event() returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare agent uuid; app uuid; programme uuid; source uuid:=new.id; topic text; state text:=new.status; identity_id uuid;
begin
 if tg_op='UPDATE' and old.status=new.status then return new; end if;
 if not exists(select from transactional_mail.channels where brand='idamans' and capture_enabled) then return new; end if;
 case tg_table_name
 when 'applications' then app:=new.id; programme:=new.programme_id;topic:='application';
 when 'agents' then agent:=new.id; programme:=new.programme_id;topic:='membership';
 when 'trade_orders' then agent:=new.agent_id;programme:=new.programme_id;topic:=case new.mode when 'consignment' then 'consignment' when 'referral' then 'customer_referral' else 'order' end;
 when 'trade_settlements' then agent:=new.agent_id;programme:=new.programme_id;topic:='settlement';
 when 'trade_payments' then programme:=new.programme_id;topic:='payment';
   if new.order_id is not null then select agent_id into agent from factory_agent_programme.trade_orders where id=new.order_id;
   else select agent_id into agent from factory_agent_programme.trade_settlements where id=new.settlement_id;end if;
 when 'trade_events' then select o.agent_id,o.programme_id,case when o.mode='consignment' then 'consignment' else 'order' end into agent,programme,topic from factory_agent_programme.trade_orders o where o.id=new.order_id;
 when 'earnings_statements' then
   if state='draft' then return new; end if;
   agent:=new.agent_id;programme:=new.programme_id;topic:=case new.kind when 'rebate' then 'rebate' when 'agent_referral' then 'agent_referral' else 'customer_referral' end;
 end case;
 if app is null then select application_id into app from factory_agent_programme.agents where id=agent and programme_id=programme;end if;
 select u.id into identity_id from factory_agent_programme.applications a join factory_agent_programme.programmes g on g.id=a.programme_id
 join auth.users u on u.id::text=a.subject where a.id=app and g.id=programme and g.slug='idamans'
 and a.issuer=(select auth_issuer from transactional_mail.channels where brand=g.slug) and u.email_confirmed_at is not null
 and u.role='feedx_portal_agent' and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' and u.raw_app_meta_data->>'feedx_agent_programme'=g.slug;
 if identity_id is not null then insert into transactional_mail.outbox(brand,subject_id,topic,state,source_id)
 values('idamans',identity_id,topic,state,source);end if;
 return new;
end $$;
do $$ declare t text;begin
 foreach t in array array['applications','agents','trade_orders','trade_settlements','trade_payments','trade_events','earnings_statements'] loop
 execute format('create trigger notify_operational_event after insert or update of status on factory_agent_programme.%I for each row execute function transactional_mail.enqueue_agent_event()',t);
 end loop;
end $$;
create function public.transactional_email_claim() returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
 update transactional_mail.outbox set finished=true,outcome='expired',lease=null where not finished and (created_at<now()-interval '1 day' or attempts>=8) and next_at<=now();
 with due as (select o.id from transactional_mail.outbox o join transactional_mail.channels c on c.brand=o.brand and c.capture_enabled
 where not o.finished and o.next_at<=now() order by o.next_at,o.id limit 8 for update of o skip locked),
 claimed as (update transactional_mail.outbox o set lease=gen_random_uuid(),attempts=attempts+1,
 first_attempt=coalesce(first_attempt,now()),next_at=now()+interval '3 minutes' from due where o.id=due.id returning o.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'lease',o.lease,'brand',o.brand,'topic',o.topic,'state',o.state,'email',
 case when u.email_confirmed_at is not null and u.role='feedx_portal_agent' and u.raw_app_meta_data->>'feedx_agent_programme'=o.brand and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' then u.email end)),'[]') into result from claimed o join auth.users u on u.id=o.subject_id;
 return result;
end $$;
create function public.transactional_email_ack(p_id uuid,p_lease uuid,p_outcome text,p_provider text) returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if p_outcome not in ('accepted','retry','failed','suppressed') or ((p_outcome='accepted')<>(p_provider is not null)) then raise exception 'Invalid delivery result'; end if;
 update transactional_mail.outbox set lease=null,outcome=p_outcome,finished=p_outcome<>'retry',provider_id=p_provider,
 next_at=now()+make_interval(mins=>least(90,2^attempts)::integer) where id=p_id and lease=p_lease and not finished;
end $$;
create function public.transactional_email_event(p_event text,p_provider text,p_type text,p_at timestamptz) returns void language sql security definer set search_path=pg_catalog,pg_temp as $$
 insert into transactional_mail.deliveries values(p_event,p_provider,p_type,p_at) on conflict(event_id) do nothing;
$$;
create function public.transactional_auth_receipt(p_key text,p_brand text,p_provider text) returns void language sql security definer set search_path=pg_catalog,pg_temp as $$
 insert into transactional_mail.auth_receipts(request_key,brand,provider_id) values(p_key,p_brand,p_provider) on conflict(request_key) do nothing;
$$;
revoke all on all tables in schema transactional_mail from public,anon,authenticated,service_role;
revoke all on function transactional_mail.enqueue_agent_event() from public,anon,authenticated,service_role;
do $$ declare f regprocedure;begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('transactional_email_claim','transactional_email_ack','transactional_email_event','transactional_auth_receipt') loop
 execute format('revoke all on function %s from public,anon,authenticated',f);
 execute format('grant execute on function %s to service_role',f);
 end loop;
end $$;
