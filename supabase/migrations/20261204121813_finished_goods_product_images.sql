create schema factory_product_media;
revoke all on schema factory_product_media from public, anon, authenticated, service_role;
grant usage on schema factory_product_media to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('finished-goods-images', 'finished-goods-images', false, 2097152, array['image/webp']);

create table factory_product_media.images (
  finished_good_id uuid not null references public.factory_finished_goods(id) on delete cascade,
  object_id uuid primary key references storage.objects(id),
  object_path text unique not null,
  position smallint not null check (position between 1 and 8),
  is_primary boolean not null,
  width smallint not null check (width between 1 and 1200),
  height smallint not null check (height between 1 and 1200),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  check (split_part(object_path, '/', 1) = finished_good_id::text)
);
create index finished_good_image_order on factory_product_media.images(finished_good_id, position);
create unique index finished_good_primary_image on factory_product_media.images(finished_good_id) where is_primary;
alter table factory_product_media.images enable row level security;
revoke all on factory_product_media.images from public, anon, authenticated, service_role;

create function factory_product_media.can_access_object(p_name text, p_write boolean, p_unattached boolean default false)
returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select auth.uid() is not null
    and p_name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}[.]webp$'
    and public.current_user_has_permission('factory_finished_goods.view')
    and (not p_write or public.current_user_has_permission('factory_finished_goods.edit'))
    and exists (select from public.factory_finished_goods f where f.id::text=split_part(p_name,'/',1))
    and (not p_unattached or not exists(select from factory_product_media.images m where m.object_path=p_name))
$$;
revoke all on function factory_product_media.can_access_object(text,boolean,boolean) from public, anon, authenticated, service_role;
grant execute on function factory_product_media.can_access_object(text,boolean,boolean) to authenticated;

create policy "Finished Goods staff can read product image objects" on storage.objects for select to authenticated
  using (bucket_id='finished-goods-images' and factory_product_media.can_access_object(name,false));
create policy "Finished Goods editors can upload product image objects" on storage.objects for insert to authenticated
  with check (bucket_id='finished-goods-images' and factory_product_media.can_access_object(name,true));
create policy "Finished Goods editors can remove unlinked product images" on storage.objects for delete to authenticated
  using (bucket_id='finished-goods-images' and factory_product_media.can_access_object(name,true,true));

create function factory_product_media.image_list(p_sku uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('path',object_path,'width',width,'height',height,'primary',is_primary)
    order by position,object_path),'[]'::jsonb)
  from factory_product_media.images where finished_good_id=p_sku
$$;
revoke all on function factory_product_media.image_list(uuid) from public, anon, authenticated, service_role;

create function public.factory_finished_good_images(p_sku uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare images jsonb;
begin
  if auth.uid() is null or public.current_user_has_permission('factory_finished_goods.view') is not true then
    raise exception using errcode='42501',message='Finished Goods view permission is required.';
  end if;
  if not exists(select from public.factory_finished_goods where id=p_sku) then
    raise exception using errcode='P0002',message='Finished Good not found.';
  end if;
  images:=factory_product_media.image_list(p_sku);
  return jsonb_build_object('images',images,'revision',md5(images::text));
end
$$;

create function public.factory_finished_good_images_save(p_sku uuid,p_revision text,p_images jsonb,p_primary text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  before_images jsonb;
  after_images jsonb;
  removed jsonb;
  image_count integer;
begin
  if auth.uid() is null or public.current_user_has_permission('factory_finished_goods.view') is not true
    or public.current_user_has_permission('factory_finished_goods.edit') is not true then
    raise exception using errcode='42501',message='Finished Goods edit permission is required.';
  end if;
  perform 1 from public.factory_finished_goods where id=p_sku for update;
  if not found then raise exception using errcode='P0002',message='Finished Good not found.'; end if;

  before_images:=factory_product_media.image_list(p_sku);
  if md5(before_images::text) is distinct from p_revision then
    raise exception using errcode='PT409',message='Product images changed. Refresh the list before updating it.';
  end if;
  if jsonb_typeof(p_images) is distinct from 'array' then
    raise exception using errcode='22023',message='Choose a valid list of product images.';
  end if;
  image_count:=jsonb_array_length(p_images);
  if image_count>8
    or (image_count=0 and p_primary is not null)
    or (image_count>0 and not exists(select from jsonb_array_elements(p_images) i where i->>'path'=p_primary))
    or (select count(distinct i->>'path') from jsonb_array_elements(p_images) i)<>image_count then
    raise exception using errcode='22023',message='Use up to eight distinct product images and choose one primary.';
  end if;
  if exists (
    select from jsonb_array_elements(p_images) i
    left join storage.objects o on o.bucket_id='finished-goods-images' and o.name=i->>'path'
    where o.id is null or o.name !~ '^[a-f0-9-]{36}/[a-f0-9-]{36}[.]webp$' or split_part(o.name,'/',1)<>p_sku::text
      or o.metadata->>'mimetype' is distinct from 'image/webp'
      or coalesce(i->>'width','') !~ '^[1-9][0-9]{0,3}$' or coalesce(i->>'height','') !~ '^[1-9][0-9]{0,3}$'
  ) then raise exception using errcode='22023',message='Choose valid optimized images uploaded to this Finished Good.'; end if;
  if exists(select from jsonb_array_elements(p_images) i where (i->>'width')::int>1200 or (i->>'height')::int>1200) then
    raise exception using errcode='22023',message='Product images must be within 1200 pixels on the longest side.';
  end if;

  with retired as (
    delete from factory_product_media.images m
    where m.finished_good_id=p_sku and not exists(select from jsonb_array_elements(p_images) i where i->>'path'=m.object_path)
    returning object_path
  ) select coalesce(jsonb_agg(object_path),'[]'::jsonb) into removed from retired;
  update factory_product_media.images set is_primary=false where finished_good_id=p_sku and is_primary;

  insert into factory_product_media.images(finished_good_id,object_id,object_path,position,is_primary,width,height,created_by)
  select p_sku,o.id,o.name,i.ordinality::smallint,o.name=p_primary,
    (i.value->>'width')::smallint,(i.value->>'height')::smallint,auth.uid()
  from jsonb_array_elements(p_images) with ordinality i
  join storage.objects o on o.bucket_id='finished-goods-images' and o.name=i.value->>'path'
  on conflict (object_id) do update set position=excluded.position,is_primary=excluded.is_primary
    where factory_product_media.images.finished_good_id=p_sku;

  after_images:=factory_product_media.image_list(p_sku);
  if jsonb_array_length(after_images)<>image_count then
    raise exception using errcode='PT409',message='An uploaded image is no longer available. Refresh before retrying.';
  end if;
  if before_images is distinct from after_images then
    insert into public.audit_logs(action,module,user_id,description,metadata)
    values('finished_good_images_updated','factory',auth.uid(),'Finished Goods product images updated',
      jsonb_build_object('finished_good_id',p_sku,'before',before_images,'after',after_images));
  end if;
  return jsonb_build_object('images',after_images,'revision',md5(after_images::text),'removed',removed);
end
$$;

-- The gateway supplies only SKU IDs already returned by its authorized catalogue.
create function public.factory_finished_goods_catalogue_presentation(p_skus uuid[])
returns table(sku_id uuid, presentation jsonb) language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select f.id, jsonb_build_object(
    'names',jsonb_strip_nulls(jsonb_build_object('default',f.product_name,
      'en',nullif(btrim(f.product_name_en),''),'ms',nullif(btrim(f.product_name_bm),''),'zh',nullif(btrim(f.product_name_cn),''))),
    'packaging',jsonb_strip_nulls(jsonb_build_object('variant',nullif(btrim(f.variant_name),''),
      'quantity',f.pack_size_qty,'unit',nullif(btrim(f.pack_size_uom),''),'type',nullif(btrim(f.packaging_type),''))),
    'images',factory_product_media.image_list(f.id))
  from public.factory_finished_goods f
  where cardinality(p_skus) between 1 and 400 and f.id=any(p_skus) and f.status='active'
$$;
revoke all on function public.factory_finished_good_images(uuid),public.factory_finished_good_images_save(uuid,text,jsonb,text),
  public.factory_finished_goods_catalogue_presentation(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.factory_finished_good_images(uuid),public.factory_finished_good_images_save(uuid,text,jsonb,text) to authenticated;
grant execute on function public.factory_finished_goods_catalogue_presentation(uuid[]) to service_role;
