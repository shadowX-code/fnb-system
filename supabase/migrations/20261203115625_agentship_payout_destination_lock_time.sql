-- Choose the current bank version after waiting for concurrent account approval.
do $$
declare
  body text:=pg_get_functiondef('public.factory_agentship_earnings_admin(uuid,text,jsonb)'::regprocedure);
  anchor text:=$needle$    update factory_agent_programme.earnings_statements set status='settled'$needle$;
begin
  if strpos(body,anchor)=0 then raise exception 'Earnings administration lock changed'; end if;
  execute replace(body,anchor,'    v_now:=clock_timestamp();'||chr(10)||anchor);
end
$$;
