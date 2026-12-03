-- FeedX Staging only. Run inside BEGIN / ROLLBACK.
do $test$
declare
  operator_auth uuid;
  stock uuid;
  location uuid;
  destination uuid;
  sku uuid;
  qa_sku uuid;
  checks uuid;
  reconciliation uuid;
  batch_row public.factory_finished_good_batch_balances;
  finding jsonb;
  shortage jsonb;
  r record;
  day date:=timezone('Asia/Kuala_Lumpur',now())::date;
  label text:='QA-BATCH-'||left(gen_random_uuid()::text,8);
begin
  for operator_auth in select auth_user_id from public.employees where access_state='active'
    and auth_user_id is not null and enable_system_login loop
    perform set_config('request.jwt.claim.sub',operator_auth::text,true);
    exit when public.current_user_has_permission('factory_batch_traceability.view')
      and public.current_user_has_permission('factory_product_stock_check.approve')
      and public.current_user_has_permission('factory_product_stock_check.create')
      and public.current_user_has_permission('factory_product_stock_check.submit')
      and public.current_user_has_permission('factory_finished_goods_dispatch.view')
      and public.current_user_has_permission('factory_internal_transfer.create');
    operator_auth:=null;
  end loop;
  assert operator_auth is not null,'No authorized Factory test operator found.';
  select id into strict sku from public.factory_finished_goods where product_code='S40';
  select id into strict reconciliation from public.factory_finished_good_batch_balances
    where finished_good_id=sku and batch_no='ADJ-FGSC261201-01';
  assert (select opening_qty=30 and current_balance=99 and expiry_date is null
    from public.factory_finished_good_batch_balances where id=reconciliation);
  assert exists(select 1 from public.factory_finished_good_batch_balances where finished_good_id=sku
    and batch_no='QA-SHOP-MOVE-20261202' and current_balance=1 and expiry_date is not null);
  for r in select * from public.factory_list_product_movements(date '2026-12-01',date '2026-12-03','S40')
      where reference_no in ('FGSC261201-01','FGSC261203-01') loop
    assert r.batch_count=1 and r.batch_allocations#>>'{0,batch_balance_id}'=reconciliation::text;
    assert r.batch_no='ADJ-FGSC261201-01' and r.storage_location_name is not null and r.expiry_date is null;
    assert r.quantity=case r.reference_no when 'FGSC261201-01' then 30 else 69 end;
  end loop;
  assert (select count(*) from public.factory_list_product_movements(date '2026-12-01',date '2026-12-03','S40')
    where reference_no in ('FGSC261201-01','FGSC261203-01'))=2;
  finding:=public.factory_get_finished_good_batch_traceability_detail(reconciliation);
  assert finding->>'manufacturing_date' is null;
  assert finding#>>'{positive_adjustment_events,0,stock_check_reference}'='FGSC261201-01'
    and finding#>>'{positive_adjustment_events,0,opening}'='true'
    and finding#>>'{positive_adjustment_events,1,stock_check_reference}'='FGSC261203-01'
    and finding#>>'{positive_adjustment_events,1,quantity}'='69'
    and finding#>>'{positive_adjustment_events,1,opening}'='false';
  finding:=(select public.factory_agentship_fulfilment('detail',id) from factory_agent_programme.trade_orders where number='AG-C-373');
  assert finding#>>'{dispatch,dispatch_no}'='D261203-03';
  shortage:=finding#>'{stock_shortages,0}';
  assert shortage->>'code'='S40' and (shortage->>'required')::numeric=20 and (shortage->>'eligible')::numeric=1
    and (shortage->>'shortfall')::numeric=19 and (shortage->>'missing_expiry_quantity')::numeric=99;
  assert jsonb_array_length(public.factory_get_finished_good_batch_availability(sku,(finding#>>'{dispatch,id}')::uuid,day)->'batches')=1;

  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values(label,'active',true,'Finished Goods Area') returning id into location;
  insert into public.factory_storage_locations(location_name,status,is_storage_location,location_type)
    values(label||'-TO','active',true,'Finished Goods Area') returning id into destination;
  insert into public.factory_finished_goods(product_name,product_code,status,packaging_type,uom,current_balance,storage_location_id)
    values(label,label,'active','Pack','Packs',0,location) returning id into qa_sku;
  select id into strict checks from public.factory_save_product_stock_check_structure(null,day,'Isolated unknown date batch','submitted',null,
    jsonb_build_array(jsonb_build_object('finished_good_id',qa_sku,'count_status','counted','physical_qty',5,
      'variance_reason','Isolated count','positive_adjustment_confirmed',true,'allocations','[]'::jsonb)));
  perform public.factory_approve_product_stock_check(checks,null);
  select * into strict batch_row from public.factory_finished_good_batch_balances where source_reference_id=checks;
  assert batch_row.opening_qty=5 and batch_row.current_balance=5 and batch_row.manufacturing_date is null and batch_row.expiry_date is null;
  stock:=batch_row.id;
  assert exists(select 1 from public.factory_product_stock_movements m join public.factory_product_stock_check_items i
    on i.id=m.stock_check_item_id and i.positive_adjustment_batch_balance_id=m.finished_good_batch_balance_id
    where m.reference_id=checks and m.finished_good_batch_balance_id=stock);
  select id into strict checks from public.factory_save_product_stock_check_structure(null,day,'Isolated existing batch credit','submitted',null,
    jsonb_build_array(jsonb_build_object('finished_good_id',qa_sku,'count_status','counted','physical_qty',8,
      'variance_reason','Isolated existing batch recount','positive_adjustment_confirmed',true,
      'positive_adjustment_batch_balance_id',stock,'adjustment_expiry_date',day+1,'allocations','[]'::jsonb)));
  perform public.factory_approve_product_stock_check(checks,null);
  assert (select current_balance=8 and expiry_date is null from public.factory_finished_good_batch_balances where id=stock);
  begin
    perform public.factory_correct_finished_good_batch_dates(stock,day-1,day+30,'');
    raise exception 'Missing evidence was accepted.';
  exception when invalid_parameter_value then null;
  end;
  perform public.factory_correct_finished_good_batch_dates(stock,day-1,day+30,'QA physical lot label evidence');
  assert exists(select 1 from public.audit_logs where action='factory_batch_dates_corrected' and metadata->>'record_id'=stock::text);
  begin
    perform public.factory_correct_finished_good_batch_dates(stock,null,day+31,'QA conflicting date');
    raise exception 'Existing verified date was overwritten.';
  exception when invalid_parameter_value then null;
  end;
  select id into strict checks from public.factory_save_product_stock_check_structure(null,day,'Isolated verified date batch','submitted',null,
    jsonb_build_array(jsonb_build_object('finished_good_id',qa_sku,'count_status','counted','physical_qty',11,
      'variance_reason','Isolated new batch recount','positive_adjustment_confirmed',true,'adjustment_manufacturing_date',day-1,
      'adjustment_expiry_date',day+40,'adjustment_date_evidence','QA physical lot label','allocations','[]'::jsonb)));
  perform public.factory_approve_product_stock_check(checks,null);
  assert (select current_balance=3 and manufacturing_date=day-1 and expiry_date=day+40 and date_evidence='QA physical lot label'
    from public.factory_finished_good_batch_balances where source_reference_id=checks);
  select id into strict checks from public.factory_save_product_stock_check_structure(null,day,'Isolated signed adjustment','submitted',null,
    jsonb_build_array(jsonb_build_object('finished_good_id',qa_sku,'count_status','counted','physical_qty',10,
      'variance_reason','Isolated correction','allocations',jsonb_build_array(jsonb_build_object('batch_balance_id',stock,'quantity',1)))));
  perform public.factory_approve_product_stock_check(checks,null);
  finding:=public.factory_complete_internal_transfer(gen_random_uuid(),jsonb_build_object(
    'inventory_type','finished_good','from_location_id',location,'to_location_id',destination,'reason','QA transfer',
    'items',jsonb_build_array(jsonb_build_object('batch_balance_id',stock,'quantity',2))));
  assert exists(select from public.factory_finished_good_batch_balances where origin_batch_balance_id=stock and current_balance=2
    and manufacturing_date=day-1 and expiry_date=day+30);
  finding:=public.factory_get_finished_good_batch_traceability_detail(stock);
  assert finding#>>'{stock_check_adjustments,0,quantity}'='1' and (finding#>>'{transfer_events,0,quantity}')::numeric=-2;
  assert (select opening_qty=5 and current_balance=5 from public.factory_finished_good_batch_balances where id=stock);
  assert (select current_balance=10 from public.factory_finished_goods where id=qa_sku);
end;
$test$;
