-- The trusted Text write keeps the same bounded evidence envelope as Voice.
do $migration$
declare
 definition text:=pg_get_functiondef('public.native_assistant_service(uuid,text,jsonb)'::regprocedure);
 old_guard text:=$old$   if p_payload->>'tool_state' not in ('executing','completed','failed') or octet_length(coalesce(p_payload->'evidence','{}')::text)>16000 then raise exception 'invalid_request'; end if;$old$;
 new_guard text:=$new$   if p_payload->>'tool_state' not in ('executing','completed','failed') then raise exception 'invalid_request'; end if;
   if octet_length(coalesce(p_payload->'evidence','{}')::text)>48000 then raise exception 'business_result_limit' using errcode='54000'; end if;$new$;
 old_payload_bound text:=$old$octet_length(p_payload::text)>20000$old$;
begin
 if strpos(definition,old_guard)=0 or strpos(definition,old_payload_bound)=0 then raise exception 'Unexpected Assistant Text evidence authority'; end if;
 execute replace(replace(definition,old_guard,new_guard),old_payload_bound,
  $new$octet_length(p_payload::text)>(case when p_action='tool_record' then 50000 else 20000 end)$new$);
end $migration$;
