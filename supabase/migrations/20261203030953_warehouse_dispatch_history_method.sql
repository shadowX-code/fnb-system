-- Dispatch History needs the method only, not the private order or recipient snapshot.
create function public.factory_finished_good_dispatch_methods(p_dispatch_ids uuid[])
returns table(dispatch_id uuid, method text)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if not public.current_user_has_permission('factory_finished_goods_dispatch.view')
    or not exists (
      select from public.employees where auth_user_id = auth.uid()
        and enable_system_login and access_state = 'active' and coalesce(is_active, true)
        and lower(coalesce(employment_status, '')) = 'active'
    ) then
    raise exception using errcode = '42501', message = 'Warehouse Dispatch access is required.';
  end if;
  if cardinality(p_dispatch_ids) > 100 then
    raise exception using errcode = '22023', message = 'Choose at most 100 dispatches.';
  end if;

  return query
    select d.id, min(f.snapshot->>'method')
    from public.factory_finished_good_dispatches d
    join factory_agent_programme.trade_orders o
      on o.id = d.agentship_order_id or (d.agentship_order_id is null and o.number = btrim(d.reference_no) and o.dispatch_id = d.id)
    join factory_agent_programme.trade_fulfilments f on f.order_id = o.id
    where d.id = any(p_dispatch_ids) and f.snapshot->>'method' in ('delivery', 'pickup')
    group by d.id having count(*) = 1;
end;
$$;

revoke all on function public.factory_finished_good_dispatch_methods(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.factory_finished_good_dispatch_methods(uuid[]) to authenticated;
