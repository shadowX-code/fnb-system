-- Canonical Staging only. Synthetic permissions and rows are confined to this transaction.
begin;

insert into public.outlets (id, name, code, status) values
  ('ed000000-0000-4000-8000-000000000001', 'QA Purchase Comparison', 'QA-PC-01', 'active'),
  ('ed000000-0000-4000-8000-000000000002', 'QA Purchase Comparison Out of Scope', 'QA-PC-02', 'active');
insert into public.roles (id, name, outlet_access_type) values
  ('ed000000-0000-4000-8000-000000000003', 'QA Purchase Comparison Only', 'selected'),
  ('ed000000-0000-4000-8000-000000000004', 'QA Purchase Reporting Only', 'selected');
insert into public.role_permissions (role_id, permission_id)
select case when code = 'purchase_comparison.view'
  then 'ed000000-0000-4000-8000-000000000003'::uuid
  else 'ed000000-0000-4000-8000-000000000004'::uuid end, id
from public.permissions where code in ('purchase_comparison.view', 'reports.view');
insert into public.role_outlets (role_id, outlet_id) values
  ('ed000000-0000-4000-8000-000000000003', 'ed000000-0000-4000-8000-000000000001'),
  ('ed000000-0000-4000-8000-000000000004', 'ed000000-0000-4000-8000-000000000001');
insert into auth.users (id, email, aud, role) values
  ('ed000000-0000-4000-8000-000000000005', 'purchase-comparison@example.invalid', 'authenticated', 'authenticated'),
  ('ed000000-0000-4000-8000-000000000006', 'purchase-reporting@example.invalid', 'authenticated', 'authenticated');
select set_config('request.jwt.claim.sub', 'ed000000-0000-4000-8000-000000000005', true);
insert into public.employees (id, auth_user_id, full_name, email, role_id, enable_system_login, access_state, is_active)
select id, id, fixture_name, email, role_id, true, 'active', true
from (values
  ('ed000000-0000-4000-8000-000000000005'::uuid, 'QA Purchase Comparison', 'purchase-comparison@example.invalid', 'ed000000-0000-4000-8000-000000000003'::uuid),
  ('ed000000-0000-4000-8000-000000000006'::uuid, 'QA Purchase Reporting', 'purchase-reporting@example.invalid', 'ed000000-0000-4000-8000-000000000004'::uuid)
) fixtures(id, fixture_name, email, role_id);

insert into public.sales_channels (id, name, type) values
  ('ed000000-0000-4000-8000-000000000007', 'QA PC Revenue', 'channel'),
  ('ed000000-0000-4000-8000-000000000008', 'QA PC Adjustment', 'adjustment');
insert into public.purchase_categories (id, name) values
  ('ed000000-0000-4000-8000-000000000009', 'QA PC Food'),
  ('ed000000-0000-4000-8000-000000000010', 'QA PC Packaging');
insert into public.suppliers (id, name, default_category_id) values
  ('ed000000-0000-4000-8000-000000000011', 'QA PC Cross-category Supplier', 'ed000000-0000-4000-8000-000000000009');

insert into public.sales_records (outlet_id, year, month, channel_id, channel_name, amount)
select 'ed000000-0000-4000-8000-000000000001', year, month, channel, channel_name, amount
from (values (2025, 12), (2026, 1), (2026, 2), (2026, 3), (2026, 4), (2026, 5), (2026, 6),
  (2026, 7), (2026, 8), (2026, 9), (2026, 10), (2026, 11), (2026, 12)) period(year, month)
cross join lateral (values
  ('ed000000-0000-4000-8000-000000000007'::uuid, 'QA PC Revenue', case when year = 2026 and month = 1 then 1000 when year = 2026 and month = 12 then 45 else 1045 end),
  ('ed000000-0000-4000-8000-000000000008'::uuid, 'QA PC Adjustment', 45)
) rows(channel, channel_name, amount);

insert into public.purchase_records (outlet_id, year, month, supplier_id, category_id, amount)
select 'ed000000-0000-4000-8000-000000000001', 2026, month, 'ed000000-0000-4000-8000-000000000011',
  case when packaging then 'ed000000-0000-4000-8000-000000000010'::uuid end, amount
from (values (1,400,false), (2,209.20,false), (3,605,false), (3,200,true), (4,431,false),
  (5,431,false), (6,431,false), (7,431,false), (8,431,false), (9,432.01,false), (10,598,false), (12,0,false))
rows(month, amount, packaging);

-- One month returns more groups than PostgREST's usual row cap.
with extra_suppliers as (
  insert into public.suppliers (name, default_category_id)
  select 'QA PC Zero Group ' || i, 'ed000000-0000-4000-8000-000000000009'
  from generate_series(1, 1001) i
  returning id
)
insert into public.purchase_records (outlet_id, year, month, supplier_id, amount)
select 'ed000000-0000-4000-8000-000000000001', 2026, 4, id, 0 from extra_suppliers;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'ed000000-0000-4000-8000-000000000005', true);
do $test$
declare
  outlet constant uuid := 'ed000000-0000-4000-8000-000000000001';
  payload jsonb := public.restaurant_purchase_comparison(outlet, 2026);
  months jsonb := payload->'months';
  october jsonb := months->21;
  january jsonb := months->12;
  march jsonb := months->14;
  february jsonb := months->13;
  comparable_ratio numeric;
begin
  if not public.current_user_has_permission('purchase_comparison.view')
    or public.current_user_has_permission('sales_input.view')
    or public.current_user_has_permission('sales_channels.view')
    or exists (select 1 from public.sales_records)
    or exists (select 1 from public.sales_channels)
    or has_function_privilege(current_user, (
      select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'finance_private' and p.proname = 'restaurant_net_sales'
    ), 'execute') then
    raise exception 'Purchase-only role was allowed to read sales sources';
  end if;

  if jsonb_array_length(months) is distinct from 24 or jsonb_array_length(months->15->'purchases') <> 1002
    or (months->15->>'purchaseGroupCount')::integer <> 1002
    or jsonb_array_length(march->'purchases') <> 2
    or (select count(distinct value->>'supplierId') from jsonb_array_elements(march->'purchases')) <> 1 then
    raise exception 'Annual snapshot was incomplete or the cross-category supplier was split';
  end if;

  select round(sum((period->>'totalPurchase')::numeric) / sum((period->>'netSales')::numeric) * 100, 1)
  into comparable_ratio
  from jsonb_array_elements(months) period
  where (period->>'year')::integer = 2026 and period->>'totalPurchase' is not null and period->>'netSales' is not null;

  if (months->11->>'totalPurchase') is not null
    or round(((january->>'netSales')::numeric / (months->11->>'netSales')::numeric - 1) * 100, 1) <> -4.5
    or round((october->>'totalPurchase')::numeric / (october->>'netSales')::numeric * 100, 1) <> 59.8
    or comparable_ratio is distinct from 46.2
    or (months->22->>'totalPurchase') is not null or (months->22->>'netSales')::numeric <> 1000
    or (months->23->>'totalPurchase')::numeric is distinct from 0
    or (months->23->>'netSales')::numeric is distinct from 0
    or round(((march->>'totalPurchase')::numeric / (february->>'totalPurchase')::numeric - 1) * 100, 1) <> 284.8 then
    raise exception 'Monthly totals and record presence do not reconcile';
  end if;

  begin
    perform public.restaurant_purchase_comparison('ed000000-0000-4000-8000-000000000002', 2026);
    raise exception 'Cross-outlet aggregate was readable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.restaurant_purchase_comparison(null, 2026);
    raise exception 'Null outlet scope was accepted';
  exception when insufficient_privilege then null;
  end;
end
$test$;

select set_config('request.jwt.claim.sub', 'ed000000-0000-4000-8000-000000000006', true);
do $test$
declare
  outlet constant uuid := 'ed000000-0000-4000-8000-000000000001';
begin
  if (public.reporting_monthly_scope_financials(outlet, 2026, 1)#>>'{financials,revenue,amount}')::numeric is distinct from 955
    or (public.reporting_monthly_outlet_financials(outlet, 2026, 1)#>>'{financials,revenue,amount}')::numeric is distinct from 955 then
    raise exception 'Reporting contracts changed Net Sales';
  end if;

  begin
    perform public.restaurant_purchase_comparison(outlet, 2026);
    raise exception 'Comparison data was readable without the permission';
  exception when insufficient_privilege then null;
  end;
end
$test$;

rollback;
select 'Purchase Comparison outlet scope, totals, provenance and annual completeness passed' as result;
