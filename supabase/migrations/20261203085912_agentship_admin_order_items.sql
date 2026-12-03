-- Project saved line metadata only for the requested Admin Orders page.
-- The existing trade RPC retains programme authorization and pagination.
do $migration$
declare
  definition text := pg_get_functiondef('factory_agent_programme.admin_order_workspace(uuid,uuid,jsonb)'::regprocedure);
  original text := $old$)
select jsonb_build_object('summary',(select to_jsonb(summary) from summary),
  'items',coalesce(jsonb_agg(to_jsonb(n)-array['ordinal','page_count'] order by n.ordinal)$old$;
  replacement text := $new$), order_lines as (
  select n.id as order_id, jsonb_agg(jsonb_build_object(
    'id',line.id,
    'label',nullif(btrim(saved.product->>'name'),''),
    'sku_code',nullif(btrim(saved.product->>'code'),''),
    'quantity',line.quantity,
    'variant',coalesce(
      nullif(btrim(saved.product->>'variant_name'),''),
      case when nullif(saved.product->>'sachets_per_pack','') is not null
          and nullif(saved.product->>'grams_per_sachet','') is not null
        then concat(saved.product->>'sachets_per_pack',' × ',saved.product->>'grams_per_sachet',' g sachets')
        end,
      nullif(concat_ws(' ',
        coalesce(nullif(saved.product->>'net_quantity',''),nullif(saved.product->>'base_quantity','')),
        coalesce(nullif(saved.product->>'net_uom',''),nullif(saved.product->>'base_uom',''),nullif(saved.product->>'uom','')),
        nullif(saved.product->>'inventory_packaging_type','')
      ),'')
    )
  ) order by line.sku_id) as items
  from numbered n
  join factory_agent_programme.trade_order_items line on line.order_id=n.id
  cross join lateral (select line.price_snapshot->'product' as product) saved
  where n.ordinal<=coalesce((p_data->>'limit')::integer,50)
  group by n.id
)
select jsonb_build_object('summary',(select to_jsonb(summary) from summary),
  'items',coalesce(jsonb_agg((to_jsonb(n)-array['ordinal','page_count'])
    || jsonb_build_object('items',coalesce(lines.items,'[]'::jsonb)) order by n.ordinal)$new$;
begin
  if strpos(definition,original)=0 or strpos(definition,'from numbered n')=0 then
    raise exception 'Admin Orders projection changed before adding order-line metadata.';
  end if;
  definition:=replace(definition,'from numbered n','from numbered n left join order_lines lines on lines.order_id=n.id');
  execute replace(definition,original,replacement);
end;
$migration$;
