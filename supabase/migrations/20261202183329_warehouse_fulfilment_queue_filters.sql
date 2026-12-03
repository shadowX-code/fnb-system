-- Filter the existing read-only queue before its 25-row page is selected.
-- Preserve the function's authorization, grants, and all write branches.
do $$
declare
  definition text:=pg_get_functiondef('public.factory_agentship_fulfilment(text,uuid,jsonb)'::regprocedure);
  anchor text:='        and factory_agent_programme.fulfilment_blocker(o,now_at) is null';
begin
  if strpos(definition,anchor)=0 then
    raise exception 'Warehouse fulfilment queue predicate changed';
  end if;
  execute replace(definition,anchor,$filter$
        and (nullif(p_data->>'mode','') is null or o.mode=p_data->>'mode')
        and (nullif(p_data->>'method','') is null or f.snapshot->>'method'=p_data->>'method')
        and (nullif(p_data->>'progress','') is null
          or factory_agent_programme.fulfilment_progress(o,f.snapshot->>'method','pending')=p_data->>'progress')
        and factory_agent_programme.fulfilment_blocker(o,now_at) is null$filter$);
end
$$;
