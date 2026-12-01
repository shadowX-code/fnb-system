-- Match submit_trade when an agreement or policy becomes effective during a request.
do $$ declare definition text := pg_get_functiondef('factory_agent_programme.assisted_trade_options(uuid,jsonb)'::regprocedure);
begin
  if strpos(definition,'at_time timestamptz := statement_timestamp()')=0 then raise exception 'Unexpected staff catalogue time basis'; end if;
  execute replace(definition,'at_time timestamptz := statement_timestamp()','at_time timestamptz := clock_timestamp()');
end $$;
