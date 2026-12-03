-- A legacy dispatch link posts an Agentship lifecycle change in addition to
-- using a Warehouse dispatch. Preserve the trade permission on this path.
do $migration$
declare
  definition text:=pg_get_functiondef('public.factory_agentship_trade_admin(uuid,text,jsonb)'::regprocedure);
  old_guard text:=$old$  if p_action in ('order_dispatch_link','consignment_dispatch_link') then
    perform factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.view');
  end if;$old$;
  new_guard text:=$new$  if p_action in ('order_dispatch_link','consignment_dispatch_link') then
    perform factory_agent_programme.require_agent_admin(true);
    perform factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.view');
  end if;$new$;
begin
  if (length(definition)-length(replace(definition,old_guard,'')))/length(old_guard)<>1 then
    raise exception 'Legacy Agentship dispatch guard changed';
  end if;
  execute replace(definition,old_guard,new_guard);
end
$migration$;
