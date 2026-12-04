create or replace function public.factory_finished_goods_catalogue_presentation(p_skus uuid[])
returns table(sku_id uuid, presentation jsonb) language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select f.id, jsonb_build_object(
    'names',jsonb_strip_nulls(jsonb_build_object('default',f.product_name,
      'en',nullif(btrim(f.product_name_en),''),'ms',nullif(btrim(f.product_name_bm),''),'zh',nullif(btrim(f.product_name_cn),''))),
    'packaging',jsonb_strip_nulls(jsonb_build_object('variant',nullif(btrim(f.variant_name),''),
      'quantity',f.pack_size_qty,'unit',nullif(btrim(f.pack_size_uom),''),'type',nullif(btrim(f.packaging_type),''),
      'sachets_per_pack',dimensions.parts[2]::integer,'grams_per_sachet',dimensions.parts[1]::integer)),
    'images',factory_product_media.image_list(f.id))
  from public.factory_finished_goods f
  -- Some Product Masters record inner packaging as a complete pack declaration in remarks.
  -- Expose numeric dimensions only when the declaration agrees with the master net mass.
  left join lateral regexp_match(f.remarks,
    '^[[:space:]]*([1-9][0-9]{0,3})[[:space:]]*g[[:space:]]*[x×][[:space:]]*([1-9][0-9]{0,3})[[:space:]]+sachets?([[:space:]]+pack)?[[:space:]]*$',
    'i') as dimensions(parts)
    on lower(btrim(f.pack_size_uom))='g'
    and dimensions.parts[1]::integer * dimensions.parts[2]::integer=f.pack_size_qty
  where cardinality(p_skus) between 1 and 400 and f.id=any(p_skus) and f.status='active'
$$;
