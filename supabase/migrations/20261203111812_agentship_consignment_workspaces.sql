create function factory_agent_programme.consignment_returns_queue(p_programme uuid,p_data jsonb)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with programme_returns as (
    select e.id,e.created_at,e.return_state,o.agent_id,o.number,e.operation_reference,e.reason,o.id order_id,
      factory_agent_programme.agent_statement_name(o.programme_id,o.agent_id) agent_name
    from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id=e.order_id
    where o.programme_id=p_programme and e.return_request_id is null and e.return_state is not null
  ), matching as materialized (
    select r.* from programme_returns r
    where (nullif(p_data->>'agent_id','') is null or r.agent_id=(p_data->>'agent_id')::uuid)
      and (nullif(btrim(p_data->>'search'),'') is null
        or strpos(lower(concat_ws(' ',r.operation_reference,r.number,r.agent_name,r.reason)),lower(btrim(p_data->>'search')))>0
        or exists(select from factory_agent_programme.trade_event_items ei
          join factory_agent_programme.trade_order_items i on i.id=ei.order_item_id
          where ei.event_id=r.id and strpos(lower(concat_ws(' ',i.price_snapshot#>>'{product,name}',i.price_snapshot#>>'{product,code}')),
            lower(btrim(p_data->>'search')))>0))
  ), page as (
    select m.id,m.created_at from matching m
    where (nullif(p_data->>'status','') is null or m.return_state=p_data->>'status')
      and (nullif(p_data->>'after','') is null or (m.created_at,m.id)<(
        select seen.created_at,seen.id from matching seen where seen.id=(p_data->>'after')::uuid))
    order by m.created_at desc,m.id desc limit 51
  ), numbered as (
    select page.*,row_number() over(order by created_at desc,id desc) ordinal,count(*) over() page_count from page
  )
  select jsonb_build_object(
    'items',coalesce(jsonb_agg(factory_agent_programme.consignment_return_json(id,true) order by ordinal)
      filter(where ordinal<=50),'[]'),
    'next_cursor',(array_agg(id) filter(where ordinal=50 and page_count>50))[1],
    'summary',(select jsonb_build_object(
      'requested',count(*) filter(where return_state='requested'),
      'awaiting_return',count(*) filter(where return_state='awaiting_return'),
      'partial',count(*) filter(where return_state='partial'),
      'completed',count(*) filter(where return_state='completed')) from matching),
    'agents',coalesce((select jsonb_agg(jsonb_build_object('id',a.agent_id,'name',a.agent_name) order by a.agent_name,a.agent_id)
      from (select distinct agent_id,agent_name from programme_returns) a),'[]'))
  from numbered;
$$;
revoke all on function factory_agent_programme.consignment_returns_queue(uuid,jsonb)
from public,anon,authenticated,service_role;

create function pg_temp.consignment_workspace_patch(signature regprocedure,old text,new text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(signature);
begin
  if strpos(definition,old)=0 then raise exception 'Unexpected Consignment projection %',signature; end if;
  execute replace(definition,old,new);
end;
$$;

select pg_temp.consignment_workspace_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$factory_agent_programme.consignment_returns_queue(p_programme,p_data->>'status',(p_data->>'after')::uuid)$old$,
$new$factory_agent_programme.consignment_returns_queue(p_programme,p_data)$new$);

select pg_temp.consignment_workspace_patch('factory_agent_programme.consignment_return_json(uuid,boolean)',
$old$'lot_id',i.lot_id,'batch_no',a.batch_no,'label',sku.price_snapshot#>>'{product,name}',$old$,
$new$'lot_id',i.lot_id,'sku_id',sku.sku_id,'batch_no',a.batch_no,'label',sku.price_snapshot#>>'{product,name}',
      'sku_code',sku.price_snapshot#>>'{product,code}',$new$);

select pg_temp.consignment_workspace_patch('factory_agent_programme.consignment_return_json(uuid,boolean)',
$old$'approved_at',e.return_approved_at,$old$,
$new$'approved_at',e.return_approved_at,'reviewed_at',e.reviewed_at,
    'requested_by',case when p_staff then (select full_name from public.employees where id=e.return_actor) end,
    'approved_by',case when p_staff then (select full_name from public.employees where id=e.return_approved_by) end,
    'reviewed_by',case when p_staff then (select full_name from public.employees where id=e.reviewed_by) end,$new$);

select pg_temp.consignment_workspace_patch('factory_agent_programme.consignment_return_json(uuid,boolean)',
$old$'condition',c.return_condition,'storage',$old$,
$new$'condition',c.return_condition,'received_by',case when p_staff then (select full_name from public.employees where id=c.reviewed_by) end,
      'storage',$new$);

select pg_temp.consignment_workspace_patch('factory_agent_programme.consignment_balances(uuid,uuid,uuid)',
$old$), sales as ($old$,
$new$), held as (
  select coalesce(sum(l.custody_quantity),0) custody,
    coalesce(sum(l.pending_return_quantity),0) pending_return,
    coalesce(sum(l.available_quantity) filter(where l.expiry_date>=factory_agent_programme.business_day(statement_timestamp())),0) sellable
  from orders o join factory_agent_programme.trade_lots l on l.order_id=o.id where o.status='received'
), sales as ($new$);
select pg_temp.consignment_workspace_patch('factory_agent_programme.consignment_balances(uuid,uuid,uuid)',
$old$'custody_packs',(select coalesce(sum(l.custody_quantity),0) from orders o join factory_agent_programme.trade_lots l
    on l.order_id=o.id where o.status='received'),$old$,
$new$'custody_packs',(select custody from held),
  'sellable_packs',(select sellable from held),'pending_return_packs',(select pending_return from held),$new$);

select pg_temp.consignment_workspace_patch('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
$old$when 'record_sales' then status='received'$old$,
$new$when 'expiry' then status='received' and exists(select from factory_agent_programme.trade_lots l
              where l.order_id=trade_orders.id and l.custody_quantity>0 and l.expiry_date<=v_today+30)
            when 'record_sales' then status='received'$new$);

select pg_temp.consignment_workspace_patch('factory_agent_programme.consignment_stock_activity(uuid,boolean,boolean)',
$old$'returnable_packs',case when o.status='received' then s.available else 0 end,$old$,
$new$'returnable_packs',case when o.status='received' then s.available else 0 end,
    'return_count',(select count(*) from factory_agent_programme.trade_events r where r.order_id=o.id
      and r.return_state is not null and r.return_request_id is null),$new$);
