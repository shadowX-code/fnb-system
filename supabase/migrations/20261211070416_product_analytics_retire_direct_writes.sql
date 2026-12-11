-- Apply after authenticated callers have verified all three trusted operations.
revoke insert, update, delete, truncate on table public.product_sales_reports, public.product_sales_items
  from public, anon, authenticated;

drop policy "product analytics uploaders can create reports" on public.product_sales_reports;
drop policy "product analytics managers can update reports" on public.product_sales_reports;
drop policy "product analytics uploaders can delete reports" on public.product_sales_reports;
drop policy "product analytics uploaders can create items" on public.product_sales_items;
drop policy "product analytics uploaders can delete items" on public.product_sales_items;
