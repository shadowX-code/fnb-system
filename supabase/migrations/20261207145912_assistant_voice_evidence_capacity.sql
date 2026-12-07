-- Keep evidence for productive reads within the existing per-turn execution budget.
-- Byte bounds protect saved history without an independent result-count limit.
create or replace function feedx_integrations.assistant_merge_evidence(previous jsonb,incoming jsonb) returns jsonb
language plpgsql immutable set search_path=pg_catalog as $$
declare items jsonb; result jsonb;
begin
 if incoming is null or previous=incoming then return previous;end if;
 if previous is null then
  result:=incoming;
 else
  items:=case when previous->>'capability'='business_evidence' then previous->'items' else jsonb_build_array(previous) end;
  if items @> jsonb_build_array(incoming) then return previous;end if;
  result:=jsonb_build_object('capability','business_evidence','items',items||jsonb_build_array(incoming));
 end if;
 if octet_length(result::text)>48000 then raise exception 'business_result_limit' using errcode='54000';end if;
 return result;
end $$;
revoke all on function feedx_integrations.assistant_merge_evidence(jsonb,jsonb) from public,anon,authenticated;
