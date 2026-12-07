-- Extend the existing policy and receipt authorities. No allowance is enabled by migration.
alter table feedx_integrations.assistant_voice_policy add column usage_limits jsonb not null default '{}';
alter table feedx_integrations.native_assistant_requests add column usage_organizations uuid[] not null default '{}';
alter table feedx_integrations.assistant_voice_leases
 add column usage_organizations uuid[] not null default '{}',
 add column usage_reserved_seconds integer check (usage_reserved_seconds between 30 and 180);

create function feedx_integrations.assistant_usage_organizations(p_actor uuid)
returns uuid[] language sql stable set search_path=public,feedx_integrations,pg_temp as $$
 select coalesce(array_agg(distinct m.organization_id order by m.organization_id),'{}')
 from public.employees e join public.organization_memberships m on m.employee_id=e.id
 where e.auth_user_id=p_actor and e.is_active;
$$;

-- Standard uncached model list rates, in nano-USD. Unknown Text usage keeps a
-- conservative monetary hold separately from the task-based token reservation.
create function feedx_integrations.assistant_text_usage_cost(p_model text,p_input integer,p_output integer)
returns bigint language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case p_model when 'gpt-4o-mini' then p_input::bigint*150+p_output::bigint*600
                     when 'gpt-4.1-mini' then p_input::bigint*400+p_output::bigint*1600 end;
$$;

create view feedx_integrations.assistant_usage_receipts as
 select q.created_at,q.user_id as actor,q.usage_organizations,'text'::text as channel,
  case when q.state='completed' and q.input_tokens is not null and q.output_tokens is not null
       then q.input_tokens::bigint+q.output_tokens else q.reserved_tokens end as tokens,
  null::integer as connected_seconds,null::integer as allowance_seconds,
  case when q.state='completed' and q.input_tokens is not null and q.output_tokens is not null
   then q.input_tokens::bigint+q.output_tokens end as recorded_text_tokens,
  actual.nano as recorded_nano,
  coalesce(actual.nano,feedx_integrations.assistant_text_usage_cost(q.model,120000,1150)) as allowance_nano
 from feedx_integrations.native_assistant_requests q
 cross join lateral (select case when q.state='completed'
  then feedx_integrations.assistant_text_usage_cost(q.model,q.input_tokens,q.output_tokens) end as nano) actual
 where q.voice_lease_id is null
 union all
 select l.created_at,l.actor,l.usage_organizations,'voice',null,
  duration.connected,seconds.allowance,null,(r.observed_usage->>'estimated_cost_nano_usd')::bigint,
  seconds.allowance::bigint*2500000 -- USD 0.15 per connected minute for admission
 from feedx_integrations.assistant_voice_leases l
 left join feedx_integrations.native_assistant_realtime_reservations r using(actor,request_id,session_id,provider)
 cross join lateral (select case when l.connected_at is not null
  then greatest(0,ceil(extract(epoch from (coalesce(l.closed_at,now())-l.connected_at)))::integer) end as connected,
  coalesce(l.usage_reserved_seconds,
   case when l.claimed_at is not null then greatest(30,least(180,ceil(extract(epoch from (l.expires_at-l.claimed_at)))::integer)) end,180) as reserved) duration
 cross join lateral (select case
  when l.state not in ('closed','failed') then greatest(duration.reserved,coalesce(duration.connected,0))
  when duration.connected is not null then duration.connected
  when l.claimed_at is not null and l.reason='unknown_connection_expired' then duration.reserved
  else 0 end as allowance) seconds
 where l.environment='staging';

-- Each new receipt keeps its admission-time memberships. Shared employees split
-- the same amount evenly across memberships; the environment always counts it once.
create function feedx_integrations.assistant_usage_period(p_month timestamptz,p_org uuid default null)
returns jsonb language sql stable set search_path=public,feedx_integrations,pg_temp as $$
 select jsonb_build_object(
  'text_turns',count(*) filter(where channel='text'),
  'text_tokens',sum(recorded_text_tokens),
  'voice_connections',count(connected_seconds) filter(where channel='voice'),
  'voice_seconds',coalesce(sum(connected_seconds),0),
  'text_recorded_nano',sum(recorded_nano::numeric/share) filter(where channel='text'),
  'voice_recorded_nano',sum(recorded_nano::numeric/share) filter(where channel='voice'),
  'text_allowance_nano',coalesce(sum(allowance_nano::numeric/share) filter(where channel='text'),0),
  'voice_allowance_nano',coalesce(sum(allowance_nano::numeric/share) filter(where channel='voice'),0),
  'allowance_nano',coalesce(sum(allowance_nano::numeric/share),0),
  'unattributed_receipts',count(*) filter(where cardinality(usage_organizations)=0),
  'missing_text_cost',count(*) filter(where channel='text' and recorded_nano is null),
  'missing_voice_cost',count(connected_seconds) filter(where channel='voice' and recorded_nano is null))
 from feedx_integrations.assistant_usage_receipts
 cross join lateral (select case when p_org is null then 1 else greatest(1,cardinality(usage_organizations)) end as share) parts
 where created_at>=p_month and (p_org is null or p_org=any(usage_organizations));
$$;

create function feedx_integrations.assistant_usage_admit(p_actor uuid,p_channel text,p_orgs uuid[],p_tokens integer,p_seconds integer,p_model text)
returns void language plpgsql set search_path=public,feedx_integrations,pg_temp as $$
declare
 limits jsonb; scope_key text; scope_policy jsonb; organization uuid;
 day_start timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 month_start timestamptz:=date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
 daily_count bigint; user_count bigint; daily_usage bigint; user_usage bigint;
 hold_nano bigint;
begin
 -- Shared with Voice admission and configuration saves so concurrent requests
 -- cannot consume the same allowance through separate modalities.
 perform pg_advisory_xact_lock(hashtextextended('assistant-voice-policy:staging',0));
 select p.usage_limits into strict limits from feedx_integrations.assistant_voice_policy p where environment='staging';
 scope_policy:=coalesce(limits->'environment','{}');
 if p_channel='text' and (scope_policy->>'text_daily_requests' is not null or scope_policy->>'text_daily_tokens' is not null
  or scope_policy->>'text_user_daily_requests' is not null or scope_policy->>'text_user_daily_tokens' is not null) then
  select count(*),count(*) filter(where actor=p_actor),coalesce(sum(tokens),0),
   coalesce(sum(tokens) filter(where actor=p_actor),0) into daily_count,user_count,daily_usage,user_usage
  from feedx_integrations.assistant_usage_receipts where channel='text' and created_at>=day_start;
  if daily_count>=(scope_policy->>'text_daily_requests')::integer
    or user_count>=(scope_policy->>'text_user_daily_requests')::integer then
   raise exception 'daily_request_limit' using errcode='54000';
  end if;
  if daily_usage+p_tokens>(scope_policy->>'text_daily_tokens')::integer
    or user_usage+p_tokens>(scope_policy->>'text_user_daily_tokens')::integer then
   raise exception 'daily_token_budget' using errcode='54000';
  end if;
 elsif p_channel='voice' and (scope_policy->>'voice_daily_minutes' is not null or scope_policy->>'voice_user_daily_minutes' is not null) then
  select coalesce(sum(allowance_seconds),0),coalesce(sum(allowance_seconds) filter(where actor=p_actor),0) into daily_usage,user_usage
  from feedx_integrations.assistant_usage_receipts where channel='voice' and created_at>=day_start;
  if daily_usage+p_seconds>(scope_policy->>'voice_daily_minutes')::bigint*60
    or user_usage+p_seconds>(scope_policy->>'voice_user_daily_minutes')::bigint*60 then
   raise exception 'feedx_voice_minutes_exhausted' using errcode='54000';
  end if;
 end if;
 hold_nano:=case when p_channel='text' then feedx_integrations.assistant_text_usage_cost(p_model,120000,1150)
                 else p_seconds::bigint*2500000 end;
 for scope_key,scope_policy in select key,value from jsonb_each(limits)
  where (value->>'enforce_monthly')::boolean and (key='environment' or key=any(p_orgs::text[])) loop
  organization:=nullif(scope_key,'environment')::uuid;
  if hold_nano is null or
    (feedx_integrations.assistant_usage_period(month_start,organization)->>'allowance_nano')::numeric+
     hold_nano::numeric/(case when organization is null then 1 else cardinality(p_orgs) end)
    >(scope_policy->>'monthly_budget_cents')::bigint*10000000 then
   raise exception 'feedx_monthly_budget_exhausted' using errcode='54000';
  end if;
 end loop;
end $$;

create function feedx_integrations.assistant_usage_governance(p_actor uuid,p_action text,p_payload jsonb,
 p_policy feedx_integrations.assistant_voice_policy,p_editable boolean)
returns jsonb language plpgsql set search_path=public,feedx_integrations,pg_temp as $$
declare
 allowed_orgs uuid[]:='{}'; scope_key text; limits jsonb; field text;
 scopes jsonb;
 month_start timestamptz:=date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
begin
 if not p_editable then
  if p_action='save_governance' then raise exception 'settings_edit_required' using errcode='42501'; end if;
  return jsonb_build_object('can_edit',false,'scopes','[]'::jsonb);
 end if;
 if public.current_user_has_permission('platform_organizations.manage') then
  allowed_orgs:=feedx_integrations.assistant_usage_organizations(p_actor);
 end if;
 if p_action='save_governance' then
  if (p_payload->>'revision')::integer is distinct from p_policy.revision then
   raise exception 'configuration_changed' using errcode='40001';
  end if;
  scope_key:=p_payload->>'scope';
  if scope_key is null or (scope_key<>'environment' and not scope_key=any(allowed_orgs::text[])) then
   raise exception 'settings_edit_required' using errcode='42501';
  end if;
  limits:=p_payload->'limits';
  if jsonb_typeof(limits) is distinct from 'object' or jsonb_typeof(limits->'enforce_monthly') is distinct from 'boolean' then
   raise exception 'configuration_invalid' using errcode='22023';
  end if;
  for field in select jsonb_object_keys(limits) loop
   if field='enforce_monthly' then continue; end if;
   if field<>'monthly_budget_cents' and (scope_key<>'environment' or field not in
    ('text_daily_requests','text_daily_tokens','text_user_daily_requests','text_user_daily_tokens','voice_daily_minutes','voice_user_daily_minutes')) then
    raise exception 'configuration_invalid' using errcode='22023';
   end if;
   if limits->field='null'::jsonb then continue; end if;
   if jsonb_typeof(limits->field)<>'number' or (limits->>field) !~ '^[1-9][0-9]{0,8}$'
    or (limits->>field)::numeric>(case when field in ('monthly_budget_cents','text_daily_tokens','text_user_daily_tokens')
      then 100000000 else 1000000 end) then
    raise exception 'configuration_invalid' using errcode='22023';
   end if;
  end loop;
  if (limits->>'enforce_monthly')::boolean and limits->>'monthly_budget_cents' is null then
   raise exception 'configuration_invalid' using errcode='22023';
  end if;
  update feedx_integrations.assistant_voice_policy p
   set usage_limits=jsonb_set(p.usage_limits,array[scope_key],limits),revision=p.revision+1
   where p.environment='staging' returning p.* into p_policy;
  insert into feedx_integrations.assistant_voice_policy_audit(actor,policy) values(p_actor,to_jsonb(p_policy));
  return jsonb_build_object('saved',true,'revision',p_policy.revision);
 end if;
 select jsonb_agg(jsonb_build_object('id',s.id,'label',s.label,'limits',coalesce(p_policy.usage_limits->s.id,'{}'),
  'usage',feedx_integrations.assistant_usage_period(month_start,nullif(s.id,'environment')::uuid)) order by s.priority,s.label)
 into scopes from (select 'environment' as id,'Staging environment' as label,0 as priority union all
  select o.id::text,o.name,1 from public.organizations o where o.id=any(allowed_orgs)) s;
 return jsonb_build_object('can_edit',true,'revision',p_policy.revision,'scopes',scopes,
  'monthly_reset_at',(date_trunc('month',now() at time zone 'Asia/Kuala_Lumpur')+interval '1 month') at time zone 'Asia/Kuala_Lumpur');
end $$;

revoke all on feedx_integrations.assistant_usage_receipts from public,anon,authenticated,service_role;
revoke all on function feedx_integrations.assistant_usage_organizations(uuid),
 feedx_integrations.assistant_text_usage_cost(text,integer,integer),
 feedx_integrations.assistant_usage_period(timestamptz,uuid),
 feedx_integrations.assistant_usage_admit(uuid,text,uuid[],integer,integer,text),
 feedx_integrations.assistant_usage_governance(uuid,text,jsonb,feedx_integrations.assistant_voice_policy,boolean)
 from public,anon,authenticated,service_role;

-- Preserve the existing public RPCs, grants and all non-admission behavior.
do $migration$
declare
 def text:=pg_get_functiondef('public.native_assistant_service(uuid,text,jsonb)'::regprocedure);
 old_value text;
 new_value text;
begin
 old_value:=$old$reserve integer; lease uuid;$old$;
 new_value:=$new$reserve integer; lease uuid; usage_orgs uuid[];$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_service authority';
 end if;
 def:=replace(def,old_value,new_value);
 old_value:=$old$  if (select count(*) from feedx_integrations.native_assistant_requests where created_at>now()-interval '1 minute')>=12 or (select count(*) from feedx_integrations.native_assistant_requests where user_id=p_actor and created_at>now()-interval '1 minute')>=6 then raise exception 'request_rate_limit' using errcode='54000'; end if;$old$;
 new_value:=$new$  if (select count(*) from feedx_integrations.native_assistant_requests where voice_lease_id is null and created_at>now()-interval '1 minute')>=12 or (select count(*) from feedx_integrations.native_assistant_requests where voice_lease_id is null and user_id=p_actor and created_at>now()-interval '1 minute')>=6 then raise exception 'request_rate_limit' using errcode='54000'; end if;$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_service authority';
 end if;
 def:=replace(def,old_value,new_value);
 old_value:=$old$  if (select count(*) from feedx_integrations.native_assistant_requests where created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')>=100 then raise exception 'daily_request_limit' using errcode='54000'; end if;$old$;
 new_value:=$new$$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_service authority';
 end if;
 def:=replace(def,old_value,new_value);
 old_value:=$old$  select least(24000,coalesce(sum(octet_length(q.prompt)+octet_length(coalesce(q.reply,''))),0))::integer+octet_length(requested_text)+12000 into reserve
   from (select prompt,reply from feedx_integrations.native_assistant_requests where session_id=sid and state='completed' order by seq desc limit 6) q;
  reserve:=greatest(reserve,24000);
  if coalesce((select sum(case when state='completed' and input_tokens is not null and output_tokens is not null then input_tokens+output_tokens else reserved_tokens end) from feedx_integrations.native_assistant_requests where created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC'),0)+reserve>100000 then raise exception 'daily_token_budget' using errcode='54000'; end if;
  insert into feedx_integrations.native_assistant_requests(user_id,request_id,session_id,kind,prompt,provider_revision,model,reserved_tokens)
   values(p_actor,rid,sid,case when p_action='test_begin' then 'test' else 'turn' end,requested_text,c.provider_revision,c.model,reserve) returning * into t;$old$;
 new_value:=$new$  select least(3000,coalesce(sum(octet_length(q.prompt)+octet_length(coalesce(q.reply,''))),0)/4)::integer
   into reserve from (select prompt,reply from feedx_integrations.native_assistant_requests
    where session_id=sid and state='completed' and voice_input_available order by seq desc limit 6) q;
  reserve:=case when p_action='test_begin' then 800 else
   case p_payload->>'effort' when 'quick' then 3500 when 'deep' then 12500 when 'report' then 12500 else 7200 end
     +reserve+(octet_length(requested_text)+3)/4 end;
  usage_orgs:=feedx_integrations.assistant_usage_organizations(p_actor);
  perform feedx_integrations.assistant_usage_admit(p_actor,'text',usage_orgs,reserve,0,c.model);
  insert into feedx_integrations.native_assistant_requests(user_id,request_id,session_id,kind,prompt,provider_revision,model,reserved_tokens,usage_organizations)
   values(p_actor,rid,sid,case when p_action='test_begin' then 'test' else 'turn' end,requested_text,c.provider_revision,c.model,reserve,usage_orgs)
   returning * into t;$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_service authority';
 end if;
 def:=replace(def,old_value,new_value);
 execute def;
end
$migration$;

do $migration$
declare
 def text:=pg_get_functiondef('public.native_assistant_voice_lease(uuid,text,jsonb)'::regprocedure);
 old_value text;
 new_value text;
begin
 old_value:=$old$authority jsonb;$old$;
 new_value:=$new$authority jsonb; usage_orgs uuid[];$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_voice_lease authority';
 end if;
 def:=replace(def,old_value,new_value);
 old_value:=$old$  insert into feedx_integrations.assistant_voice_leases(actor,request_id,session_id,provider,expires_at) values(p_actor,rid,sid,'openai',now()+interval '60 seconds') returning * into l;$old$;
 new_value:=$new$  usage_orgs:=feedx_integrations.assistant_usage_organizations(p_actor);
  perform feedx_integrations.assistant_usage_admit(p_actor,'voice',usage_orgs,0,pol.max_seconds,null);
  insert into feedx_integrations.assistant_voice_leases(actor,request_id,session_id,provider,expires_at,usage_organizations,usage_reserved_seconds)
   values(p_actor,rid,sid,'openai',now()+interval '60 seconds',usage_orgs,pol.max_seconds) returning * into l;$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_voice_lease authority';
 end if;
 def:=replace(def,old_value,new_value);
 if strpos(def,'expires_at=now()+make_interval(secs=>pol.max_seconds)')=0
  or strpos(def,'''maximum_seconds'',pol.max_seconds')=0 then raise exception 'Unexpected Voice duration authority'; end if;
 def:=replace(replace(def,'expires_at=now()+make_interval(secs=>pol.max_seconds)',
  'expires_at=now()+make_interval(secs=>coalesce(usage_reserved_seconds,pol.max_seconds))'),
  '''maximum_seconds'',pol.max_seconds','''maximum_seconds'',coalesce(l.usage_reserved_seconds,pol.max_seconds)');
 execute def;
end
$migration$;

do $migration$
declare
 def text:=pg_get_functiondef('public.native_assistant_voice_connection(text,jsonb)'::regprocedure);
begin
 if strpos(def,'expires_at=now()+make_interval(secs=>pol.max_seconds)')=0
  or strpos(def,'''maximum_seconds'',pol.max_seconds')=0 then raise exception 'Unexpected Voice connection duration authority'; end if;
 execute replace(replace(def,'expires_at=now()+make_interval(secs=>pol.max_seconds)',
  'expires_at=now()+make_interval(secs=>coalesce(l.usage_reserved_seconds,pol.max_seconds))'),
  '''maximum_seconds'',pol.max_seconds','''maximum_seconds'',coalesce(l.usage_reserved_seconds,pol.max_seconds)');
end
$migration$;

do $migration$
declare
 def text:=pg_get_functiondef('public.native_assistant_voice_usage(uuid,text,jsonb)'::regprocedure);
 old_value text;
 new_value text;
begin
 old_value:=$old$ select * into pol from feedx_integrations.assistant_voice_policy where environment='staging' for update;
 if p_action='save' then$old$;
 new_value:=$new$ select * into pol from feedx_integrations.assistant_voice_policy where environment='staging' for update;
 if p_action in ('usage_governance','save_governance') then
  return feedx_integrations.assistant_usage_governance(p_actor,p_action,p_payload,pol,editable);
 end if;
 if p_action='save' then$new$;
 if (length(def)-length(replace(def,old_value,'')))<>length(old_value) then
  raise exception 'Unexpected native_assistant_voice_usage authority';
 end if;
 def:=replace(def,old_value,new_value);
 execute def;
end
$migration$;
