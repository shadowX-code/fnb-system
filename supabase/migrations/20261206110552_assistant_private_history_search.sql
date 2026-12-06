set local lock_timeout = '3s';

-- An earlier read may no longer be visible under the actor's current scope.
-- Search and recall must not disclose whether a withheld business reply matched.
do $migration$
declare
  definition text := pg_get_functiondef('public.native_assistant_service(uuid,text,jsonb)'::regprocedure);
  old_expression text := $expr$q.prompt||' '||coalesce(q.reply,'')$expr$;
  new_expression text := $expr$q.prompt||' '||case when q.evidence is null then coalesce(q.reply,'') else '' end$expr$;
begin
  if length(definition) - length(replace(definition, old_expression, '')) <> 2 * length(old_expression) then
    raise exception 'Native Assistant history search contract changed';
  end if;
  execute replace(definition, old_expression, new_expression);
end;
$migration$;
