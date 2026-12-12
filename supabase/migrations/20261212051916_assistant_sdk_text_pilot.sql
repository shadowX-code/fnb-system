-- The default model remains the configured Legacy model. Only explicit pilot
-- admissions may use this snapshot. Pricing and reservations use the stored model.
alter table feedx_integrations.native_assistant_config
  add column sdk_text_pilot_enabled boolean not null default false;

create or replace function feedx_integrations.assistant_text_usage_cost(p_model text,p_input integer,p_output integer)
returns bigint language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case p_model when 'gpt-4o-mini' then p_input::bigint*150+p_output::bigint*600
                     when 'gpt-4.1-mini' then p_input::bigint*400+p_output::bigint*1600
                     when 'gpt-5.4-mini-2026-03-17' then p_input::bigint*750+p_output::bigint*4500 end;
$$;

do $migration$
declare
 body text:=pg_get_functiondef('public.native_assistant_service(uuid,text,jsonb)'::regprocedure);
 admission text:=$old$  rid:=(p_payload->>'request_id')::uuid;$old$;
 original_claim text:=$old$  elsif p_action='claim' then$old$;
begin
 if strpos(body,admission)=0 or strpos(body,original_claim)=0 or strpos(body,'if t.session_id is distinct from sid or t.prompt')=0
    or strpos(body,$old$'can_edit',can_edit$old$)=0 then raise exception 'Unexpected Text admission authority'; end if;
 body:=replace(body,$old$'can_edit',can_edit$old$,$new$'can_edit',can_edit,'sdk_text_pilot',can_view and c.sdk_text_pilot_enabled$new$);
 body:=replace(body,admission,$new$
  if p_action='begin' and p_payload->>'text_runtime'='sdk' then
   if not c.sdk_text_pilot_enabled or not can_view then raise exception 'pilot_unavailable' using errcode='42501'; end if;
   c.model:='gpt-5.4-mini-2026-03-17';
  end if;
$new$||admission);
 body:=replace(body,'if t.session_id is distinct from sid or t.prompt',
  'if (t.model=''gpt-5.4-mini-2026-03-17'') is distinct from (c.model=''gpt-5.4-mini-2026-03-17'') or t.session_id is distinct from sid or t.prompt');
 body:=replace(body,original_claim,original_claim||$new$
   if t.model='gpt-5.4-mini-2026-03-17' and (not can_view or not c.sdk_text_pilot_enabled)
    then raise exception 'pilot_unavailable' using errcode='42501'; end if;
$new$);
 execute body;
end $migration$;

-- A failed pilot call with known tokens still consumed allowance. Unknown usage
-- keeps the existing conservative hold. Voice and Legacy retain their semantics.
do $migration$
declare
 definition text:=pg_get_viewdef('feedx_integrations.assistant_usage_receipts'::regclass,true);
 completed text:=$old$q.state = 'completed'::text$old$;
 settled text:=$new$(q.state = 'completed'::text or (q.model='gpt-5.4-mini-2026-03-17' and q.state='failed'))$new$;
begin
 if (length(definition)-length(replace(definition,completed,'')))/length(completed)<>3 then
  raise exception 'Unexpected Text usage receipt authority';
 end if;
 execute 'create or replace view feedx_integrations.assistant_usage_receipts as '||replace(definition,completed,settled);
end $migration$;
