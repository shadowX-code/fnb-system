-- Resolve the stored order reference before deciding whether a dispatch is manual.
-- Unknown references in the reserved Agentship namespace still fail closed.
do $$
declare
  definition text:=pg_get_functiondef('factory_agent_programme.trade_on_dispatch_completed()'::regprocedure);
  previous text:=$old$  if new.agentship_order_id is null and coalesce(btrim(new.reference_no),'') !~ '^(AG-[CDW]|ID)-[0-9]+$' then return new; end if;
  select * into v_order from factory_agent_programme.trade_orders
    where id=new.agentship_order_id or (new.agentship_order_id is null and number=btrim(new.reference_no));
  if not found then
    if new.agentship_order_id is null and btrim(new.reference_no) ~ '^ID-[0-9]+$' then return new; end if;$old$;
  next text:=$new$  if new.agentship_order_id is not null then
    select * into v_order from factory_agent_programme.trade_orders where id=new.agentship_order_id;
  else
    select * into v_order from factory_agent_programme.trade_orders where number=btrim(new.reference_no);
  end if;
  if not found then
    if new.agentship_order_id is null and coalesce(btrim(new.reference_no),'')
      !~ '^(AG-[CDW]-[0-9]+|(WS|CS|DS|OS|AS)-[0-9]{6}-[0-9]{2,})$' then return new; end if;$new$;
begin
  if strpos(definition,previous)=0 then raise exception 'Warehouse fulfilment reference guard changed'; end if;
  execute replace(definition,previous,next);
end;
$$;
