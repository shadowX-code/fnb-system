-- Use the same allocatable-stock result for the cart control and the existing stock-review flag.
do $migration$
declare
  definition text := pg_get_functiondef('factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz)'::regprocedure);
  old_check text := $old$  select coalesce(jsonb_agg(l->>'sku_id'),'[]') into shortages
    from jsonb_array_elements(lines->'items') l
    where (public.factory_finished_good_stock_capacity((l->>'sku_id')::uuid,null,
      factory_agent_programme.business_day(p_at),null)->>'available_to_commit')::numeric < (l->>'quantity')::int;$old$;
  new_check text := $new$  with capacity as materialized (
    select l->>'sku_id' as sku, (l->>'quantity')::int as requested,
      (public.factory_finished_good_stock_capacity((l->>'sku_id')::uuid,null,
        factory_agent_programme.business_day(p_at),null)->>'available_to_commit')::numeric as available
    from jsonb_array_elements(lines->'items') l
  )
  select coalesce(jsonb_agg(sku) filter (where available < requested),'[]'),
    coalesce(jsonb_object_agg(sku,greatest(0,least(100000,floor(available)))) filter (where available is not null),'{}')
  into shortages, stock_limits from capacity;$new$;
begin
  if strpos(definition, old_check)=0
     or strpos(definition, '  shortages jsonb;')=0
     or strpos(definition, $field$    'stock_review_products',shortages,$field$)=0 then
    raise exception 'Missing Public Shop stock quote migration anchor';
  end if;
  definition := replace(definition, '  shortages jsonb;', E'  shortages jsonb;\n  stock_limits jsonb;');
  definition := replace(definition, old_check, new_check);
  definition := replace(definition, $field$    'stock_review_products',shortages,$field$,
    $field$    'stock_review_products',shortages,'stock_limits',stock_limits,$field$);
  execute definition;
end;
$migration$;
