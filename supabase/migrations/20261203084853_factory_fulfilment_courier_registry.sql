-- Store a stable registry identifier alongside the name shown on existing tracking surfaces.
alter table factory_agent_programme.trade_fulfilments add column carrier_id text;

create function public.factory_courier_options()
returns table(id text, name text)
language sql immutable set search_path=pg_catalog,pg_temp as $$
  select courier.id,courier.name
  from (values
    (1,'jt_express','J&T Express'),
    (2,'pos_laju','Pos Laju'),
    (3,'ninja_van','Ninja Van'),
    (4,'dhl_ecommerce','DHL eCommerce'),
    (5,'dhl_express','DHL Express'),
    (6,'gdex','GDEX'),
    (7,'city_link_express','City-Link Express'),
    (8,'skynet','Skynet'),
    (9,'flash_express','Flash Express'),
    (10,'spx_express','SPX Express'),
    (11,'lalamove','Lalamove'),
    (12,'grabexpress','GrabExpress'),
    (13,'own_delivery','Own Delivery'),
    (14,'other','Other')
  ) as courier(position,id,name)
  order by courier.position;
$$;
revoke all on function public.factory_courier_options() from public,anon,service_role;
grant execute on function public.factory_courier_options() to authenticated;

create function factory_agent_programme.resolve_fulfilment_courier(p_data jsonb)
returns table(id text, name text)
language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare
  selected_id text:=p_data->>'carrier_id';
  supplied_name text:=nullif(regexp_replace(p_data->>'carrier','^[[:space:]]+|[[:space:]]+$','','g'),'');
begin
  if p_data ? 'carrier_id' then
    select choice.name into name from public.factory_courier_options() choice where choice.id=selected_id;
    if not found then
      raise exception using errcode='22023',message='Select a courier from the list.';
    end if;
  end if;

  if selected_id is null or selected_id='other' then
    if jsonb_typeof(p_data->'carrier') is distinct from 'string' or coalesce(length(supplied_name),0) not between 1 and 80 then
      raise exception using errcode='22023',message=case when selected_id='other'
        then 'Enter a custom courier name of up to 80 characters.'
        else 'Enter a courier name of up to 80 characters.' end;
    end if;
    name:=supplied_name;
  end if;
  -- Existing callers send only the saved display name. Accept their payload
  -- without guessing an identifier or allowing a name to override a registry choice.
  id:=selected_id;
  return next;
end;
$$;
revoke all on function factory_agent_programme.resolve_fulfilment_courier(jsonb) from public,anon,authenticated,service_role;

create function pg_temp.patch_courier_registry(p_function regprocedure,p_old text,p_new text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(p_function);
begin
  if strpos(definition,p_old)=0 then raise exception 'Courier registry anchor missing in %',p_function; end if;
  execute replace(definition,p_old,p_new);
end;
$$;

select pg_temp.patch_courier_registry('public.factory_agentship_fulfilment(text,uuid,jsonb)',
$old$            if coalesce(length(btrim(p_data->>'carrier')),0) not between 1 and 80
              or coalesce(length(btrim(p_data->>'tracking_reference')),0)>100 then
              raise exception using errcode='22023',message='Enter the courier and a tracking reference of up to 100 characters when available.';
            end if;
            update factory_agent_programme.trade_fulfilments set carrier_name=btrim(p_data->>'carrier'),
              tracking_reference=nullif(btrim(p_data->>'tracking_reference'),'') where order_id=source.id returning * into shipment;$old$,
$new$            if coalesce(length(btrim(p_data->>'tracking_reference')),0)>100 then
              raise exception using errcode='22023',message='Enter a tracking reference of up to 100 characters.';
            end if;
            update factory_agent_programme.trade_fulfilments f set carrier_name=courier.name,
              carrier_id=coalesce(courier.id,case when f.carrier_name=courier.name then f.carrier_id end),
              tracking_reference=nullif(btrim(p_data->>'tracking_reference'),'')
              from factory_agent_programme.resolve_fulfilment_courier(p_data) courier
              where f.order_id=source.id returning f.* into shipment;$new$);

select pg_temp.patch_courier_registry('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamp with time zone)',
$old$    if coalesce(length(btrim(p_data->>'carrier')),0) not between 1 and 80
      or coalesce(length(btrim(p_data->>'tracking_reference')),0) not between 1 and 100 then
      raise exception using errcode='22023',message='Enter the carrier and tracking reference.';
    end if;
    update factory_agent_programme.trade_fulfilments set
      carrier_name=btrim(p_data->>'carrier'), tracking_reference=btrim(p_data->>'tracking_reference')
    where order_id=v_id and snapshot->>'method'='delivery';$old$,
$new$    if coalesce(length(btrim(p_data->>'tracking_reference')),0) not between 1 and 100 then
      raise exception using errcode='22023',message='Enter a tracking reference of up to 100 characters.';
    end if;
    update factory_agent_programme.trade_fulfilments f set carrier_name=courier.name,
      carrier_id=coalesce(courier.id,case when f.carrier_name=courier.name then f.carrier_id end),
      tracking_reference=btrim(p_data->>'tracking_reference')
    from factory_agent_programme.resolve_fulfilment_courier(p_data) courier
    where f.order_id=v_id and f.snapshot->>'method'='delivery';$new$);

select pg_temp.patch_courier_registry('public.factory_agentship_fulfilment(text,uuid,jsonb)',
$old$'carrier',shipment.carrier_name,'tracking_reference',shipment.tracking_reference,$old$,
$new$'carrier',shipment.carrier_name,'carrier_id',shipment.carrier_id,'tracking_reference',shipment.tracking_reference,$new$);

select pg_temp.patch_courier_registry('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$|| jsonb_build_object('retail_reporting',$old$,
$new$|| case when p_admin then jsonb_build_object('carrier_id',f.carrier_id) else '{}'::jsonb end
|| jsonb_build_object('retail_reporting',$new$);
