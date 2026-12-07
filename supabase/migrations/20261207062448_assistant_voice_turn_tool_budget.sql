-- Budgets for model-driven SDK Voice. Existing clients retain the legacy
-- allowance until they send a fingerprint for a finalized user turn.
alter table feedx_integrations.native_assistant_requests
 add column voice_tool_fingerprints text[] not null default '{}',
 add constraint native_assistant_voice_tool_budget
  check (cardinality(voice_tool_fingerprints) <= 6);

do $migration$
declare
 definition text:=pg_get_functiondef('public.native_assistant_voice_lease(uuid,text,jsonb)'::regprocedure);
 old_branch text:=$old$  update feedx_integrations.native_assistant_realtime_reservations set tool_reads=tool_reads+1 where actor=p_actor and request_id=rid and session_id=sid and ended_at is null and tool_reads<6;
  if not found then raise exception 'voice_request_limit' using errcode='54000'; end if;$old$;
 new_branch text:=$new$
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
  end if;$new$;
begin
 if (length(definition)-length(replace(definition,old_branch,'')))<>length(old_branch) then
  raise exception 'Unexpected Assistant Voice lease authority';
 end if;
 execute replace(definition,old_branch,new_branch);
end
$migration$;
