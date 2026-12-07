-- Extend only the existing administrator operation allow-list. No grant or policy change.
do $register$
declare
 d text:=pg_get_functiondef('public.native_assistant_service(uuid,text,jsonb)'::regprocedure);
 anchor text:=$a$'read_factory_product_movements','read_factory_agentship_overview'$a$;
begin
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 or strpos(d,'read_factory_programme_agreement')>0 then
  raise exception 'Unexpected operation allow-list';
 end if;
 execute replace(d,anchor,anchor||$a$,'read_factory_programme_agreement'$a$);
end $register$;
