-- Deploy the trusted operations before retiring the older browser write grants.
create or replace function public.product_analytics_save_report(
  p_request_id uuid,
  p_operation text,
  p_payload jsonb,
  p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_operation text := lower(coalesce(nullif(btrim(p_operation),''), ''));
  v_outlet_id uuid := nullif(p_payload->>'outlet_id','')::uuid;
  v_month integer := nullif(p_payload->>'report_month','')::integer;
  v_year integer := nullif(p_payload->>'report_year','')::integer;
  v_expected_report_id uuid := nullif(p_payload->>'existing_report_id','')::uuid;
  v_file_name text := nullif(btrim(p_payload->>'file_name'),'');
  v_metadata jsonb := coalesce(p_payload->'raw_metadata','{}'::jsonb);
  v_fingerprint text := md5(coalesce(p_operation,'') || '|' || coalesce(p_payload,'{}'::jsonb)::text || '|' || coalesce(p_items,'[]'::jsonb)::text);
  v_result jsonb;
  v_existing public.product_sales_reports%rowtype;
  v_report public.product_sales_reports%rowtype;
  v_total_quantity numeric := 0;
  v_total_net_sales numeric := 0;
  v_total_discount numeric := 0;
  v_now timestamptz := now();
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'Authentication is required.'; end if;
  if p_request_id is null or v_outlet_id is null or v_month is null or v_year is null or v_file_name is null then raise exception 'Request, outlet, reporting period and file name are required.'; end if;
  if v_operation not in ('new','replace') then raise exception 'Invalid product report save operation.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'A product report requires at least one item.'; end if;
  if not public.current_user_has_permission('product_analytics.upload') then raise exception using errcode = '42501', message = 'Missing permission to upload product reports.'; end if;
  if v_operation = 'replace' and not public.current_user_has_permission('product_analytics.manage') then raise exception using errcode = '42501', message = 'Missing permission to replace product reports.'; end if;
  if not public.current_user_can_access_outlet(v_outlet_id) then raise exception using errcode = '42501', message = 'You cannot upload product reports for this outlet.'; end if;

  perform pg_advisory_xact_lock(hashtext('product_analytics_request_' || p_request_id::text));
  select result into v_result from public.product_analytics_lifecycle_requests where request_id = p_request_id;
  if found then
    if exists (
      select 1 from public.product_analytics_lifecycle_requests
      where request_id = p_request_id and operation = v_operation and actor_id = v_actor and outlet_id = v_outlet_id
        and report_month = v_month and report_year = v_year and payload_fingerprint = v_fingerprint
    ) then return v_result; end if;
    raise exception 'Request ID was already used for a different product report action.';
  end if;

  perform pg_advisory_xact_lock(hashtext('product_analytics_period_' || v_outlet_id::text || ':' || v_year::text || ':' || v_month::text));
  if exists (
    select 1 from jsonb_array_elements(p_items) as entries(item)
    where jsonb_typeof(item->'quantity') is distinct from 'number'
       or jsonb_typeof(item->'nett_sales') is distinct from 'number'
  ) then raise exception using errcode = '22023', message = 'Every product row requires valid Quantity and Net Sales.'; end if;

  if exists (
    select 1 from jsonb_to_recordset(p_items) as item(
      category_name text, product_name text, variant_name text, quantity numeric, gross_sales numeric,
      discount numeric, sst numeric, service_charge numeric, nett_sales numeric
    )
    where nullif(btrim(item.category_name),'') is null or nullif(btrim(item.product_name),'') is null
  ) then raise exception 'Every product report item requires a category and product name.'; end if;

  select * into v_existing from public.product_sales_reports
  where outlet_id = v_outlet_id and report_month = v_month and report_year = v_year for update;
  if v_operation = 'new' and found then raise exception using errcode = '23505', message = 'A product report already exists for this outlet and period.'; end if;
  if v_operation = 'replace' and not found then
    raise exception using errcode = 'PT409', message = 'There is no product report to replace for this outlet and period.';
  end if;
  if v_operation = 'replace' and v_expected_report_id is not null and v_expected_report_id <> v_existing.id then
    raise exception using errcode = 'PT409', message = 'This report changed. Refresh before replacing it.';
  end if;

  select
    coalesce(sum(item.quantity),0),
    coalesce(sum(item.nett_sales),0),
    coalesce(sum(coalesce(item.discount,0)),0)
  into v_total_quantity, v_total_net_sales, v_total_discount
  from jsonb_to_recordset(p_items) as item(
    category_name text, product_name text, variant_name text, quantity numeric, gross_sales numeric,
    discount numeric, sst numeric, service_charge numeric, nett_sales numeric
  );

  if v_operation = 'replace' then delete from public.product_sales_reports where id = v_existing.id; end if;

  insert into public.product_sales_reports(
    outlet_id, report_month, report_year, file_name, uploaded_by, uploaded_at, status,
    total_net_sales, total_quantity, total_discount, raw_metadata
  ) values (
    v_outlet_id, v_month, v_year, v_file_name, v_actor, v_now, 'completed',
    v_total_net_sales, v_total_quantity, v_total_discount, v_metadata
  ) returning * into v_report;

  insert into public.product_sales_items(
    report_id, outlet_id, category_name, product_name, variant_name, quantity, gross_sales,
    discount, sst, service_charge, nett_sales, created_at
  )
  select v_report.id, v_outlet_id, item.category_name, item.product_name, nullif(btrim(item.variant_name),''),
    item.quantity, coalesce(item.gross_sales,0), coalesce(item.discount,0),
    coalesce(item.sst,0), coalesce(item.service_charge,0), item.nett_sales, v_now
  from jsonb_to_recordset(p_items) as item(
    category_name text, product_name text, variant_name text, quantity numeric, gross_sales numeric,
    discount numeric, sst numeric, service_charge numeric, nett_sales numeric
  );

  v_result := jsonb_build_object(
    'request_id', p_request_id,
    'operation', v_operation,
    'report', jsonb_build_object(
      'id', v_report.id, 'outlet_id', v_report.outlet_id, 'report_month', v_report.report_month,
      'report_year', v_report.report_year, 'file_name', v_report.file_name, 'uploaded_by', v_report.uploaded_by,
      'uploaded_at', v_report.uploaded_at, 'status', v_report.status, 'total_net_sales', v_report.total_net_sales,
      'total_quantity', v_report.total_quantity, 'total_discount', v_report.total_discount, 'raw_metadata', v_report.raw_metadata
    )
  );
  insert into public.product_analytics_lifecycle_requests(
    request_id, operation, actor_id, outlet_id, report_month, report_year, payload_fingerprint, result
  ) values (p_request_id, v_operation, v_actor, v_outlet_id, v_month, v_year, v_fingerprint, v_result);
  insert into public.audit_logs (action, module, user_id, description, metadata)
  values (
    case v_operation when 'replace' then 'product_sales_report_replaced' else 'product_sales_report_uploaded' end,
    'product_analytics', v_actor,
    case v_operation when 'replace' then 'Product sales report replaced.' else 'Product sales report uploaded.' end,
    jsonb_build_object(
      'target', v_report.file_name, 'outlet_id', v_outlet_id, 'request_id', p_request_id,
      'before', case when v_operation = 'replace' then to_jsonb(v_existing) else null end,
      'after', v_result->'report'
    )
  );
  return v_result;
end; $$;

revoke all on function public.product_analytics_save_report(uuid,text,jsonb,jsonb) from public, anon;
grant execute on function public.product_analytics_save_report(uuid,text,jsonb,jsonb) to authenticated;

create function public.product_analytics_delete_report(p_report_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_report public.product_sales_reports%rowtype;
begin
  if v_actor is null or not public.current_user_has_permission('product_analytics.manage') then
    raise exception using errcode = '42501', message = 'Missing permission to delete product reports.';
  end if;

  select * into v_report from public.product_sales_reports
  where id = p_report_id and public.current_user_can_access_outlet(outlet_id);
  if not found then
    raise exception using errcode = '42501', message = 'This product report is unavailable or outside your outlet scope.';
  end if;

  perform pg_advisory_xact_lock(hashtext('product_analytics_period_' || v_report.outlet_id::text || ':' || v_report.report_year::text || ':' || v_report.report_month::text));
  delete from public.product_sales_reports where id = p_report_id returning * into v_report;
  if not found then
    raise exception using errcode = 'PT409', message = 'This report changed. Refresh before deleting it.';
  end if;

  insert into public.audit_logs (action, module, user_id, description, metadata)
  values (
    'product_sales_report_deleted', 'product_analytics', v_actor, 'Product sales report deleted.',
    jsonb_build_object('target', v_report.file_name, 'outlet_id', v_report.outlet_id, 'before', to_jsonb(v_report))
  );
  return true;
end;
$$;

revoke all on function public.product_analytics_delete_report(uuid) from public, anon, authenticated;
grant execute on function public.product_analytics_delete_report(uuid) to authenticated;
