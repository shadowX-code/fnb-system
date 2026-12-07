-- Meter Voice work inside the existing service-only lease transaction.
alter table feedx_integrations.native_assistant_requests
 drop constraint native_assistant_voice_tool_budget,
 add column voice_tool_budget jsonb not null default '{}';

do $migration$
declare
 definition text:=pg_get_functiondef('public.native_assistant_voice_lease(uuid,text,jsonb)'::regprocedure);
 old_branch text:=$old$
  if not p_payload ? 'tool_fingerprint' then
   update feedx_integrations.native_assistant_realtime_reservations set tool_reads=tool_reads+1 where actor=p_actor and request_id=rid and session_id=sid and ended_at is null and tool_reads<6;
   if not found then raise exception 'voice_request_limit' using errcode='54000'; end if;
  else
   declare
    target feedx_integrations.native_assistant_requests%rowtype;
    fingerprint text:=p_payload->>'tool_fingerprint';
   begin
    if fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$' or p_payload->>'turn_id' is null then
     raise exception 'voice_tool_turn_unavailable' using errcode='40001';
    end if;
    -- Match Voice History's lock order before touching the turn row.
    perform 1 from feedx_integrations.native_assistant_realtime_reservations
     where actor=p_actor and request_id=rid and session_id=sid and ended_at is null for update;
    if not found then raise exception 'voice_request_limit' using errcode='54000'; end if;
    select * into target from feedx_integrations.native_assistant_requests
     where user_id=p_actor and session_id=sid and voice_lease_id=rid and request_id=(p_payload->>'turn_id')::uuid
      and error_code='voice_unfinished' and finished_at is null and voice_input_available
     for update;
    if not found or exists(select 1 from feedx_integrations.native_assistant_requests
     where user_id=p_actor and session_id=sid and voice_lease_id=rid and seq>target.seq) then
     raise exception 'voice_tool_turn_unavailable' using errcode='40001';
    end if;
    if fingerprint=any(target.voice_tool_fingerprints) then
     return jsonb_build_object('duplicate',true);
    end if;
    if cardinality(target.voice_tool_fingerprints)>=6 then
     raise exception 'voice_turn_tool_limit' using errcode='54000';
    end if;
    update feedx_integrations.native_assistant_realtime_reservations
     set tool_reads=tool_reads+1 where actor=p_actor and request_id=rid and session_id=sid and ended_at is null and tool_reads<24;
    if not found then raise exception 'voice_request_limit' using errcode='54000'; end if;
    update feedx_integrations.native_assistant_requests
     set voice_tool_fingerprints=array_append(voice_tool_fingerprints,fingerprint) where id=target.id;
   end;
  end if;$old$;
 new_branch text:=$new$
  declare
   target feedx_integrations.native_assistant_requests%rowtype;
   fingerprint text:=p_payload->>'tool_fingerprint';
   budget jsonb;
   prior_keys text[];
   new_keys text[];
   progress integer;
   stalls integer;
   work_ms integer;
   admitted_at timestamptz;
   checked_at timestamptz:=clock_timestamp();
  begin
   if fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$' or p_payload->>'turn_id' is null then
    raise exception 'voice_tool_turn_unavailable' using errcode='40001';
   end if;
   perform 1 from feedx_integrations.native_assistant_realtime_reservations
    where actor=p_actor and request_id=rid and session_id=sid and ended_at is null for update;
   if not found then raise exception 'voice_session_expired' using errcode='42501'; end if;
   select * into target from feedx_integrations.native_assistant_requests
    where user_id=p_actor and session_id=sid and voice_lease_id=rid and request_id=(p_payload->>'turn_id')::uuid
     and error_code='voice_unfinished' and finished_at is null and voice_input_available
    for update;
   if not found or exists(select 1 from feedx_integrations.native_assistant_requests
    where user_id=p_actor and session_id=sid and voice_lease_id=rid and seq>target.seq) then
    raise exception 'voice_tool_turn_unavailable' using errcode='40001';
   end if;
   budget:=target.voice_tool_budget;
   admitted_at:=coalesce((budget->>'admitted_at')::timestamptz,checked_at);
   progress:=coalesce((budget->>'progress')::integer,0);
   stalls:=coalesce((budget->>'stalls')::integer,0);
   work_ms:=coalesce((budget->>'work_ms')::integer,0);

   if p_action='tool_result' then
    if budget->>'pending' is distinct from fingerprint then return '{}'::jsonb; end if;
    prior_keys:=array(select jsonb_array_elements_text(coalesce(budget->'keys','[]')));
    new_keys:=array(select distinct key from jsonb_array_elements_text(coalesce(p_payload->'progress_keys','[]')) key
                    where key ~ '^[0-9a-f]{64}$' and not (key=any(prior_keys)) limit 20);
    update feedx_integrations.native_assistant_requests set voice_tool_budget=(budget-'pending'-'pending_at')||
     jsonb_build_object('keys',prior_keys||new_keys,'progress',progress+case when cardinality(new_keys)>0 then 1 else 0 end,
      'stalls',case when cardinality(new_keys)>0 then 0 else stalls+1 end,
      'work_ms',work_ms+least(10000,greatest(0,(extract(epoch from (checked_at-(budget->>'pending_at')::timestamptz))*1000)::integer))
       +least(12000,greatest(0,coalesce((p_payload->>'result_bytes')::integer,0)))/8)
     where id=target.id;
    return '{}'::jsonb;
   end if;

   if stalls>=3 then raise exception 'voice_investigation_stalled' using errcode='54000'; end if;
   if checked_at>=admitted_at+make_interval(secs=>least(52,18+progress*7))
    or work_ms>=9000+least(progress,4)*1800 then
    raise exception 'voice_investigation_budget' using errcode='54000';
   end if;
   if fingerprint=any(target.voice_tool_fingerprints) then
    update feedx_integrations.native_assistant_requests
     set voice_tool_budget=budget||jsonb_build_object('stalls',stalls+1) where id=target.id;
    return jsonb_build_object('duplicate',true);
   end if;
   if budget ? 'pending' then
    -- An interrupted Edge request cannot release an in-flight tool twice.
    if checked_at<(budget->>'pending_at')::timestamptz+interval '10 seconds' then
     return jsonb_build_object('busy',true);
    end if;
    raise exception 'voice_investigation_budget' using errcode='54000';
   end if;
   update feedx_integrations.native_assistant_realtime_reservations
    set tool_reads=tool_reads+1 where actor=p_actor and request_id=rid and session_id=sid and ended_at is null;
   update feedx_integrations.native_assistant_requests
    set voice_tool_fingerprints=array_append(voice_tool_fingerprints,fingerprint),
        voice_tool_budget=budget||jsonb_build_object('admitted_at',admitted_at,
         'work_ms',work_ms+450+least(8000,greatest(0,coalesce((p_payload->>'request_bytes')::integer,0)))/8)
         ||case when p_payload ? 'request_bytes' then jsonb_build_object('pending',fingerprint,'pending_at',checked_at) else '{}'::jsonb end
    where id=target.id;
   return jsonb_build_object('remaining_ms',floor(extract(epoch from (admitted_at+make_interval(secs=>least(52,18+(progress+1)*7))-checked_at))*1000));
  end;$new$;
begin
 if (length(definition)-length(replace(definition,old_branch,'')))<>length(old_branch)
  or strpos(definition,'elsif p_action=''tool'' then')=0 then
  raise exception 'Unexpected Assistant Voice lease authority';
 end if;
 execute replace(replace(definition,old_branch,new_branch),'elsif p_action=''tool'' then','elsif p_action in (''tool'',''tool_result'') then');
end
$migration$;

-- Retention stays thread-scoped. The transport connection can be renewed in that thread.
do $migration$
declare
 definition text:=pg_get_functiondef('public.native_assistant_voice_history(uuid,jsonb)'::regprocedure);
 old_guard text:=$old$  if (select count(*) from feedx_integrations.native_assistant_requests where user_id=p_actor and voice_lease_id=lease)>=12
   or (select count(*) from feedx_integrations.native_assistant_requests where session_id=sid)>=200 then$old$;
begin
 if strpos(definition,old_guard)=0 then raise exception 'Unexpected Assistant Voice history authority'; end if;
 execute replace(replace(definition,old_guard,
  '  if (select count(*) from feedx_integrations.native_assistant_requests where session_id=sid)>=200 then'),
  '''session_ended'',''session_expired''','''session_ended'',''session_expired'',''session_renewed''');
end
$migration$;
