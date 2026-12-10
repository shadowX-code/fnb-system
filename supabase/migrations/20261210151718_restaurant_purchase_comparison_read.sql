-- Share Reporting's Net Sales aggregate without granting access to sales source rows.
create function finance_private.restaurant_net_sales(p_outlet_ids uuid[], p_year integer, p_month integer)
returns table(outlet_count integer, net_sales numeric)
language sql stable
set search_path = ''
as $$
  select count(distinct s.outlet_id)::integer, coalesce(sum(case
    when coalesce(c.type, 'channel') = 'channel' then s.amount
    when coalesce(c.type, 'channel') = 'adjustment' then -abs(s.amount)
    else 0
  end), 0)
  from public.sales_records s
  left join public.sales_channels c on c.id = s.channel_id
  where s.outlet_id = any(p_outlet_ids) and s.year = p_year and s.month = p_month
$$;

revoke all on function finance_private.restaurant_net_sales(uuid[], integer, integer) from public, anon, authenticated;

-- Preserve the existing Reporting guards, response, and closing-stock evidence.
do $migration$
declare
  scope_definition text := pg_get_functiondef('public.reporting_monthly_scope_financials(uuid,integer,integer)'::regprocedure);
  outlet_definition text := pg_get_functiondef('feedx_integrations.ra_reporting_monthly_outlet_financials(uuid,uuid,integer,integer)'::regprocedure);
  scope_sales text := $old$select count(distinct s.outlet_id), coalesce(sum(case
    when coalesce(c.type, 'channel') = 'channel' then s.amount
    when coalesce(c.type, 'channel') = 'adjustment' then -abs(s.amount)
    else 0
  end), 0)
  into v_sales_outlet_count, v_revenue
  from public.sales_records s
  left join public.sales_channels c on c.id = s.channel_id
  where s.outlet_id in (select outlet_id from public.reporting_scope_outlets(p_outlet_id))
    and s.year = p_year and s.month = p_month;$old$;
  outlet_sales text := $old$select exists(select 1 from public.sales_records s where s.outlet_id = p_outlet_id and s.year = p_year and s.month = p_month)
    into v_has_sales;
  select coalesce(sum(case
    when coalesce(c.type, 'channel') = 'channel' then s.amount
    when coalesce(c.type, 'channel') = 'adjustment' then -abs(s.amount)
    else 0
  end), 0)
  into v_revenue
  from public.sales_records s
  left join public.sales_channels c on c.id = s.channel_id
  where s.outlet_id = p_outlet_id and s.year = p_year and s.month = p_month;$old$;
begin
  if strpos(scope_definition, scope_sales) = 0 or strpos(outlet_definition, outlet_sales) = 0 then
    raise exception 'Unexpected Restaurant Reporting Net Sales implementation.';
  end if;

  execute replace(scope_definition, scope_sales, $new$select sales.outlet_count, sales.net_sales
  into v_sales_outlet_count, v_revenue
  from finance_private.restaurant_net_sales(
    array(select outlet_id from public.reporting_scope_outlets(p_outlet_id)), p_year, p_month
  ) sales;$new$);

  execute replace(outlet_definition, outlet_sales, $new$select sales.outlet_count > 0, sales.net_sales
  into v_has_sales, v_revenue
  from finance_private.restaurant_net_sales(array[p_outlet_id], p_year, p_month) sales;$new$);
end;
$migration$;

create function public.restaurant_purchase_comparison(p_outlet_id uuid, p_year integer)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
    or public.current_user_has_permission('purchase_comparison.view') is not true
    or p_outlet_id is null
    or public.current_user_can_access_outlet(p_outlet_id) is not true then
    raise exception using errcode = '42501', message = 'You cannot view purchase comparison for this outlet.';
  end if;

  if p_year is null or p_year not between 2000 and 2100 then
    raise exception using errcode = '22023', message = 'A valid comparison year is required.';
  end if;
  if not exists (select 1 from public.outlets where id = p_outlet_id) then
    raise exception using errcode = 'P0002', message = 'Outlet not found.';
  end if;

  -- A scalar response gives both complete years from one snapshot, independent of API row limits.
  return (
    with purchase_groups as (
      select p.year, p.month, p.supplier_id, coalesce(p.category_id, s.default_category_id) as category_id,
        coalesce(s.name, 'Unknown Supplier') as supplier_name,
        coalesce(c.name, s.category, 'Unknown Category') as category_name,
        sum(p.amount) as amount
      from public.purchase_records p
      left join public.suppliers s on s.id = p.supplier_id
      left join public.purchase_categories c on c.id = coalesce(p.category_id, s.default_category_id)
      where p.outlet_id = p_outlet_id and p.year between p_year - 1 and p_year
      group by 1, 2, 3, 4, 5, 6
    ),
    purchase_months as (
      select year, month, sum(amount) as total, count(*) as group_count,
        jsonb_agg(jsonb_build_object(
          'supplierId', supplier_id, 'supplierName', supplier_name,
          'categoryId', category_id, 'categoryName', category_name, 'amount', amount
        ) order by supplier_id, category_id, category_name) as purchases
      from purchase_groups
      group by year, month
    )
    select jsonb_build_object(
      'outletId', p_outlet_id, 'year', p_year,
      'years', array(
        select s.year from public.sales_records s where s.outlet_id = p_outlet_id
        union
        select p.year from public.purchase_records p where p.outlet_id = p_outlet_id
        order by 1
      ),
      'months', jsonb_agg(jsonb_build_object(
        'year', y.year, 'month', m.month,
        'netSales', case when sales.outlet_count > 0 then sales.net_sales end,
        'totalPurchase', p.total, 'purchaseGroupCount', coalesce(p.group_count, 0),
        'purchases', coalesce(p.purchases, '[]'::jsonb)
      ) order by y.year, m.month)
    )
    from generate_series(p_year - 1, p_year) y(year)
    cross join generate_series(1, 12) m(month)
    cross join lateral finance_private.restaurant_net_sales(array[p_outlet_id], y.year, m.month) sales
    left join purchase_months p on p.year = y.year and p.month = m.month
  );
end;
$$;

revoke all on function public.restaurant_purchase_comparison(uuid, integer) from public, anon, authenticated;
grant execute on function public.restaurant_purchase_comparison(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
