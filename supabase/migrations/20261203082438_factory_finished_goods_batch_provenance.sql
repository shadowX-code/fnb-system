-- Keep original movement rows and batch quantities immutable. Resolve historical
-- Stock Checks from their saved item and batch links, not neighboring inventory.
create function pg_temp.patch_finished_goods(p_function regprocedure,p_old text,p_new text)
returns void language plpgsql as $$
declare body text:=pg_get_functiondef(p_function);
begin
  if strpos(body,p_old)=0 then raise exception 'Finished Goods patch anchor missing in %: %',p_function,p_old; end if;
  execute replace(body,p_old,p_new);
end;
$$;

alter table public.factory_product_stock_check_items
  add column adjustment_manufacturing_date date,
  add column adjustment_expiry_date date,
  add column adjustment_date_evidence text;

alter table public.factory_finished_good_batch_balances
  add column manufacturing_date_verified boolean,
  add column date_evidence text;

comment on column public.factory_finished_good_batch_balances.manufacturing_date_verified is
  'Null means historical provenance. A legacy Stock Check date used as the manufacturing date is not verified.';

create function feedx_integrations.finished_good_verified_manufacturing_date(b public.factory_finished_good_batch_balances)
returns date language sql stable set search_path=pg_catalog,pg_temp as $$
  select case
    when b.manufacturing_date_verified is false then null
    when b.manufacturing_date_verified is true then b.manufacturing_date
    when exists (
      select 1
      from public.factory_finished_good_batch_balances origin
      join public.factory_product_stock_checks c on c.id=origin.source_reference_id
      where origin.id=coalesce(b.origin_batch_balance_id,b.id)
        and origin.source_type='adjustment'
        and b.manufacturing_date=c.check_date
    ) then null
    else b.manufacturing_date
  end;
$$;
revoke all on function feedx_integrations.finished_good_verified_manufacturing_date(public.factory_finished_good_batch_balances) from public,anon,authenticated;

create function feedx_integrations.validate_finished_good_batch_dates(
  p_manufactured date,p_expiry date,p_evidence text,p_as_of date
) returns void language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
begin
  if (p_manufactured is not null or p_expiry is not null)
    and nullif(btrim(p_evidence),'') is null then
    raise exception using errcode='22023',message='Enter the physical evidence reference for the verified batch dates.';
  end if;
  if length(p_evidence)>500 then
    raise exception using errcode='22023',message='Use at most 500 characters for the batch date evidence reference.';
  end if;
  if p_manufactured>p_as_of then
    raise exception using errcode='22023',message='Manufacturing date cannot follow the date this stock was observed.';
  end if;
  if p_expiry<p_manufactured then
    raise exception using errcode='22023',message='Expiry date cannot be earlier than manufacturing date.';
  end if;
end;
$$;
revoke all on function feedx_integrations.validate_finished_good_batch_dates(date,date,text,date) from public,anon,authenticated;

select pg_temp.patch_finished_goods('feedx_integrations.fa_save_product_stock_check_structure(uuid,uuid,date,text,text,uuid,jsonb)',
$old$  update public.factory_product_stock_check_items item
  set positive_adjustment_confirmed$old$,
$new$  perform feedx_integrations.validate_finished_good_batch_dates(
    nullif(r->>'adjustment_manufacturing_date','')::date,
    nullif(r->>'adjustment_expiry_date','')::date,
    r->>'adjustment_date_evidence',c.check_date)
  from jsonb_array_elements(p_rows) r
  join public.factory_product_stock_check_items i on i.stock_check_id=v_saved_id
    and i.finished_good_id=(r->>'finished_good_id')::uuid
  join public.factory_product_stock_checks c on c.id=i.stock_check_id
  where i.variance_qty>0 and nullif(r->>'positive_adjustment_batch_balance_id','') is null;

  update public.factory_product_stock_check_items item
  set adjustment_manufacturing_date=case when item.variance_qty>0 and nullif(requested.row->>'positive_adjustment_batch_balance_id','') is null
        then nullif(requested.row->>'adjustment_manufacturing_date','')::date end,
      adjustment_expiry_date=case when item.variance_qty>0 and nullif(requested.row->>'positive_adjustment_batch_balance_id','') is null
        then nullif(requested.row->>'adjustment_expiry_date','')::date end,
      adjustment_date_evidence=case when item.variance_qty>0 and nullif(requested.row->>'positive_adjustment_batch_balance_id','') is null
        then nullif(btrim(requested.row->>'adjustment_date_evidence'),'') end,
      positive_adjustment_confirmed$new$);

select pg_temp.patch_finished_goods('feedx_integrations.fa_approve_product_stock_check(uuid,uuid,uuid)',
$old$        insert into public.factory_finished_good_batch_balances (
          finished_good_id, source_type, source_reference_id, source_reference_no, batch_no, manufacturing_date,
          storage_location_id, storage_location, storage_location_type, opening_qty, current_balance, remarks
        ) values (
          v_item.finished_good_id, 'adjustment', p_stock_check_id, v_check.check_no, v_adjustment_batch_no,
          v_check.check_date, v_location.id, v_location.location_name, v_location.location_type,
          v_item.variance_qty, v_item.variance_qty, v_item.variance_reason
        );$old$,
$new$        perform feedx_integrations.validate_finished_good_batch_dates(v_item.adjustment_manufacturing_date,
          v_item.adjustment_expiry_date,v_item.adjustment_date_evidence,v_check.check_date);
        insert into public.factory_finished_good_batch_balances (
          finished_good_id, source_type, source_reference_id, source_reference_no, batch_no, manufacturing_date,
          expiry_date, manufacturing_date_verified, date_evidence,
          storage_location_id, storage_location, storage_location_type, opening_qty, current_balance, remarks
        ) values (
          v_item.finished_good_id, 'adjustment', p_stock_check_id, v_check.check_no, v_adjustment_batch_no,
          v_item.adjustment_manufacturing_date,v_item.adjustment_expiry_date,
          v_item.adjustment_manufacturing_date is not null,v_item.adjustment_date_evidence,
          v_location.id, v_location.location_name, v_location.location_type,
          v_item.variance_qty, v_item.variance_qty, v_item.variance_reason
        ) returning * into v_batch;$new$);
select pg_temp.patch_finished_goods('feedx_integrations.fa_approve_product_stock_check(uuid,uuid,uuid)',
$old$        movement_date, notes, created_by
      ) values ($old$,
$new$        movement_date, notes, created_by,stock_check_item_id,finished_good_batch_balance_id
      ) values ($new$);
select pg_temp.patch_finished_goods('feedx_integrations.fa_approve_product_stock_check(uuid,uuid,uuid)',
$old$        feedx_integrations.fa_current_active_employee_id(p_machine_identity_id)
      );$old$,
$new$        feedx_integrations.fa_current_active_employee_id(p_machine_identity_id),v_item.id,
        case when v_item.variance_qty>0 then v_batch.id end
      );$new$);

-- Direct batch provenance is preserved for positive and transfer movements.
-- Negative Stock Checks can span several balances and retain the exact item
-- plus the existing split-allocation evidence.
select pg_temp.patch_finished_goods('public.factory_list_product_movements_business_refs_v1(date,date,text,uuid,text,text)',
$old$        on balance.source_type = 'adjustment'
       and balance.finished_good_id = stock_check_item.finished_good_id
       and balance.storage_location_id = stock_check_item.adjustment_storage_location_id$old$,
$new$        on balance.id = stock_check_item.positive_adjustment_batch_balance_id$new$);
select pg_temp.patch_finished_goods('public.factory_list_product_movements_v1(date,date,text,uuid,text,text)',
$old$        join public.factory_product_stock_checks stock_check on stock_check.id = item.stock_check_id
        join public.factory_finished_good_batch_balances balance on balance.id = adjustment.batch_balance_id
        left join public.factory_storage_locations location on location.id = balance.storage_location_id
        where ledger.reference_type = 'product_stock_check'
          and stock_check.id = ledger.reference_id and item.finished_good_id = ledger.finished_good_id$old$,
$new$        join public.factory_finished_good_batch_balances balance on balance.id = adjustment.batch_balance_id
        left join public.factory_storage_locations location on location.id = balance.storage_location_id
        where ledger.reference_type = 'product_stock_check'
          and ledger.quantity < 0 and item.id = ledger.stock_check_item_id$new$);
select pg_temp.patch_finished_goods('public.factory_list_product_movements_v1(date,date,text,uuid,text,text)',
$old$        from public.factory_finished_good_batch_balances balance
        left join public.factory_storage_locations location on location.id = balance.storage_location_id
        where ledger.reference_type = 'product_stock_check'
          and ledger.quantity > 0 and balance.source_type = 'adjustment'
          and balance.source_reference_id = ledger.reference_id
          and balance.finished_good_id = ledger.finished_good_id$old$,
$new$        from public.factory_product_stock_check_items item
        join public.factory_finished_good_batch_balances balance on balance.id=item.positive_adjustment_batch_balance_id
        left join public.factory_storage_locations location on location.id = balance.storage_location_id
        where ledger.reference_type='product_stock_check' and ledger.quantity>0 and item.id=ledger.stock_check_item_id$new$);

-- Dates are corrected only against physical evidence, never inferred. Updating
-- a balance does not rewrite quantities, movement records or dispatch snapshots.
create function public.factory_correct_finished_good_batch_dates(
  p_batch_balance_id uuid,p_manufactured date,p_expiry date,p_evidence text
) returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  b public.factory_finished_good_batch_balances;
  v_manufactured date;
  v_observed date;
  v_evidence text:=nullif(btrim(p_evidence),'');
begin
  if auth.uid() is null or not (public.current_user_has_permission('factory_batch_traceability.view')
      and public.current_user_has_permission('factory_product_stock_check.approve')) then
    raise exception using errcode='42501',message='Only authorized Stock Check approvers can correct batch dates.';
  end if;
  select * into b from public.factory_finished_good_batch_balances where id=p_batch_balance_id;
  if not found or b.source_type='legacy_unallocated' then
    raise exception using errcode='22023',message='A specific traceable batch is required.';
  end if;
  perform public.factory_lock_finished_good_stock(array[b.finished_good_id]);
  select * into strict b from public.factory_finished_good_batch_balances where id=p_batch_balance_id for update;
  v_manufactured:=feedx_integrations.finished_good_verified_manufacturing_date(b);
  select c.check_date into v_observed
  from public.factory_finished_good_batch_balances origin
  join public.factory_product_stock_checks c on c.id=origin.source_reference_id
  where origin.id=coalesce(b.origin_batch_balance_id,b.id) and origin.source_type='adjustment';
  v_observed:=coalesce(v_observed,timezone('Asia/Kuala_Lumpur',b.created_at)::date);
  if p_manufactured is null and p_expiry is null then
    raise exception using errcode='22023',message='Enter at least one verified date.';
  end if;
  if (p_manufactured is not null and v_manufactured is not null) or (p_expiry is not null and b.expiry_date is not null) then
    raise exception using errcode='22023',message='Only missing or unverified dates can be corrected here. Refresh batch traceability.';
  end if;
  perform feedx_integrations.validate_finished_good_batch_dates(
    coalesce(p_manufactured,v_manufactured),coalesce(p_expiry,b.expiry_date),v_evidence,v_observed);
  update public.factory_finished_good_batch_balances
  set manufacturing_date=coalesce(p_manufactured,b.manufacturing_date),
      manufacturing_date_verified=case when p_manufactured is not null then true else b.manufacturing_date_verified end,
      expiry_date=coalesce(p_expiry,b.expiry_date),date_evidence=v_evidence,updated_at=clock_timestamp()
  where id=b.id;
  insert into public.audit_logs(user_id,action,module,description,metadata)
  values(auth.uid(),'factory_batch_dates_corrected','factory','Verified missing Finished Goods batch dates against physical evidence',
    jsonb_build_object('record_id',b.id,'batch_no',b.batch_no,'evidence_reference',v_evidence,
      'before',jsonb_build_object('manufacturing_date',b.manufacturing_date,'manufacturing_date_verified',v_manufactured is not null,'expiry_date',b.expiry_date),
      'after',jsonb_build_object('manufacturing_date',coalesce(p_manufactured,v_manufactured),'expiry_date',coalesce(p_expiry,b.expiry_date))));
end;
$$;
revoke all on function public.factory_correct_finished_good_batch_dates(uuid,date,date,text) from public,anon;
grant execute on function public.factory_correct_finished_good_batch_dates(uuid,date,date,text) to authenticated;

select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$        'batch_balance_id', balance.id,$old$,
$new$        'batch_balance_id', balance.id,
        'manufacturing_date',feedx_integrations.finished_good_verified_manufacturing_date(balance),
        'expiry_date',balance.expiry_date,
        'date_evidence',balance.date_evidence,
        'can_correct_dates',balance.source_type<>'legacy_unallocated'
          and (balance.expiry_date is null or feedx_integrations.finished_good_verified_manufacturing_date(balance) is null)
          and public.current_user_has_permission('factory_product_stock_check.approve'),
        'transfer_events',coalesce((
          select jsonb_agg(jsonb_build_object('id',m.id,'reference',m.reference_no,'date',m.movement_date,
            'quantity',m.quantity,'opening',m.quantity>0 and m.reference_id=balance.source_reference_id) order by m.movement_date,m.created_at,m.id)
          from public.factory_product_stock_movements m
          where m.finished_good_batch_balance_id=balance.id and m.reference_type='internal_transfer'
        ),'[]'::jsonb),$new$);
select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$        and item.finished_good_id = balance.finished_good_id
        and item.adjustment_storage_location_id = balance.storage_location_id$old$,
$new$        and item.positive_adjustment_batch_balance_id = balance.id$new$);
-- Increases can also credit existing Production and transferred batches.
select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$      where balance.source_type = 'adjustment'
        and lower(coalesce(stock_check.status, '')) = 'approved'$old$,
$new$      where lower(coalesce(stock_check.status, '')) = 'approved'$new$);
select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$        item.variance_qty as quantity,$old$,
$new$        item.variance_qty as quantity,
        (balance.source_type='adjustment' and stock_check.id=balance.source_reference_id) as opening_event,$new$);
select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$        coalesce(sum(exact_event.quantity), 0) as exact_quantity,$old$,
$new$        coalesce(sum(exact_event.quantity) filter(where exact_event.opening_event), 0) as exact_quantity,$new$);
select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$          'quantity', exact_event.quantity,$old$,
$new$          'quantity', exact_event.quantity,
          'opening',exact_event.opening_event,$new$);

-- Do not let a historical Stock Check date masquerade as manufacturing.
-- The reporting period includes unknown-date balances by their recorded
-- opening date, without substituting it into the displayed manufacturing date.
select pg_temp.patch_finished_goods('feedx_integrations.traceability_core(date,date,uuid,text,text,text,uuid,text,text,text)',
$old$    select balance.*,
      finished_good.product_code,$old$,
$new$    select balance.*,feedx_integrations.finished_good_verified_manufacturing_date(balance) as verified_manufacturing_date,
      finished_good.product_code,$new$);
select pg_temp.patch_finished_goods('feedx_integrations.traceability_core(date,date,uuid,text,text,text,uuid,text,text,text)',
$old$    base.manufacturing_date, base.expiry_date,$old$,
$new$    base.verified_manufacturing_date, base.expiry_date,$new$);
select pg_temp.patch_finished_goods('feedx_integrations.traceability_core(date,date,uuid,text,text,text,uuid,text,text,text)',
$old$  where (p_date_from is null or base.manufacturing_date >= p_date_from)
    and (p_date_to is null or base.manufacturing_date <= p_date_to)$old$,
$new$  where (p_date_from is null or coalesce(base.verified_manufacturing_date,timezone('Asia/Kuala_Lumpur',base.created_at)::date)>=p_date_from)
    and (p_date_to is null or coalesce(base.verified_manufacturing_date,timezone('Asia/Kuala_Lumpur',base.created_at)::date)<=p_date_to)$new$);

-- Internal transfers copy verified date provenance, not an old synthetic
-- Stock Check date. Previously posted transfers are not changed.
select pg_temp.patch_finished_goods('public.factory_complete_internal_transfer(uuid,jsonb)',
$old$v_fg.batch_no,v_fg.manufacturing_date,v_fg.expiry_date$old$,
$new$v_fg.batch_no,feedx_integrations.finished_good_verified_manufacturing_date(v_fg),v_fg.expiry_date$new$);

-- An undated balance is physical inventory. Only Consignment requires a
-- recorded, non-expired date to make that balance eligible for fulfilment.
create function factory_agent_programme.consignment_batch_expiry_issue(p_expiry date,p_date date)
returns text language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when p_expiry is null then 'Missing expiry'
    when p_expiry<p_date then 'Expired' end;
$$;

create function public.factory_finished_good_stock_capacity_for_mode(
  p_sku uuid,p_dispatch uuid,p_date date,p_own_order uuid,p_mode text
) returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  physical jsonb:=public.factory_finished_good_physical_batch_availability(p_sku,p_dispatch,p_date);
  eligible jsonb;
  undated jsonb;
  physical_qty numeric;
  eligible_qty numeric;
  missing_qty numeric;
  reserved numeric;
  own_quantity numeric;
  other_consignment numeric;
  general_available numeric;
begin
  select least((physical->>'aggregate_balance')::numeric,coalesce(sum(floor((b->>'available_qty')::numeric)),0))
    into physical_qty from jsonb_array_elements(physical->'batches') b;
  select coalesce(sum(i.quantity),0),coalesce(sum(i.quantity) filter(where o.id=p_own_order),0),
    coalesce(sum(i.quantity) filter(where o.mode='consignment' and o.id is distinct from p_own_order),0)
    into reserved,own_quantity,other_consignment
    from factory_agent_programme.trade_order_items i
    join factory_agent_programme.trade_orders o on o.id=i.order_id
    where i.sku_id=p_sku and o.status='approved' and o.dispatch_id is null;
  general_available:=greatest(physical_qty-reserved+own_quantity,0);

  if p_mode='consignment' then
    select coalesce(jsonb_agg(b order by seq) filter(where issue is null),'[]'::jsonb),
      least(physical_qty,coalesce(sum(floor((b->>'available_qty')::numeric)) filter(where issue is null),0)),
      coalesce(jsonb_agg(b || jsonb_build_object('exclusion_reason',issue,'unavailable_qty',b->'available_qty',
        'available_qty',0) order by seq) filter(where issue is not null),'[]'::jsonb),
      coalesce(sum(floor((b->>'available_qty')::numeric)) filter(where issue='Missing expiry'),0)
      into eligible,eligible_qty,undated,missing_qty
      from jsonb_array_elements(physical->'batches') with ordinality e(b,seq)
      cross join lateral (select factory_agent_programme.consignment_batch_expiry_issue((b->>'expiry_date')::date,p_date) issue) risk;
    physical:=physical || jsonb_build_object('batches',eligible,'allocatable_batch_balance',eligible_qty,
      'unavailable_balance',greatest((physical->>'aggregate_balance')::numeric-eligible_qty,0),
      'unavailable_batches',(physical->'unavailable_batches')||undated,
      'missing_expiry_quantity',missing_qty);
    -- Non-consignment reservations already constrain overall stock, but do
    -- not themselves require eligible dated packs. Do not subtract them twice.
    general_available:=least(general_available,greatest(eligible_qty-other_consignment,0));
  end if;
  return physical || jsonb_build_object('agentship_reserved_quantity',reserved,
    'own_reserved_quantity',own_quantity,'available_to_commit',general_available,
    'reservation_shortfall',greatest(reserved-own_quantity-physical_qty,0));
end;
$$;
revoke all on function factory_agent_programme.consignment_batch_expiry_issue(date,date),
  public.factory_finished_good_stock_capacity_for_mode(uuid,uuid,date,uuid,text) from public,anon,authenticated;

create or replace function public.factory_finished_good_stock_capacity(p_sku uuid,p_dispatch uuid,p_date date,p_own_order uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select public.factory_finished_good_stock_capacity_for_mode(p_sku,p_dispatch,p_date,p_own_order,
    (select o.mode from factory_agent_programme.trade_orders o where o.id=p_own_order));
$$;

select pg_temp.patch_finished_goods('factory_agent_programme.checkout_quote(uuid,text,uuid,jsonb)',
$old$public.factory_finished_good_stock_capacity((item->>'sku_id')::uuid,null,
        factory_agent_programme.business_day(v_now),null)$old$,
$new$public.factory_finished_good_stock_capacity_for_mode((item->>'sku_id')::uuid,null,
        factory_agent_programme.business_day(v_now),null,v_mode)$new$);

create function factory_agent_programme.consignment_stock_shortages(p_order uuid,p_dispatch uuid,p_date date)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('sku_id',i.sku_id,'code',g.product_code,
    'required',i.quantity,'eligible',(capacity->>'available_to_commit')::numeric,
    'shortfall',i.quantity-(capacity->>'available_to_commit')::numeric,
    'missing_expiry_quantity',capacity->'missing_expiry_quantity') order by g.product_code),'[]'::jsonb)
  from factory_agent_programme.trade_order_items i
  join public.factory_finished_goods g on g.id=i.sku_id
  cross join lateral (select public.factory_finished_good_stock_capacity_for_mode(i.sku_id,p_dispatch,p_date,p_order,'consignment') capacity) c
  where i.order_id=p_order and (capacity->>'available_to_commit')::numeric<i.quantity;
$$;

create function factory_agent_programme.assert_consignment_stock(p_order uuid,p_dispatch uuid,p_date date)
returns void language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare shortage jsonb:=factory_agent_programme.consignment_stock_shortages(p_order,p_dispatch,p_date)->0;
begin
  if shortage is not null then
    raise exception using errcode='55000',
      message=format('Consignment stock shortage for %s. Required %s packs, eligible %s, short %s. Use stock with a verified expiry or resolve the order.',
        shortage->>'code',shortage->>'required',shortage->>'eligible',shortage->>'shortfall');
  end if;
end;
$$;
revoke all on function factory_agent_programme.consignment_stock_shortages(uuid,uuid,date),
  factory_agent_programme.assert_consignment_stock(uuid,uuid,date) from public,anon,authenticated;

select pg_temp.patch_finished_goods('factory_agent_programme.trade_activate_stock_commitment()',
$old$      for line in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=new.id loop
        if (public.factory_finished_good_stock_capacity(line.sku_id,null,
          factory_agent_programme.business_day(clock_timestamp()),new.id)->>'available_to_commit')::numeric<line.quantity then
          raise exception using errcode='55000',message='There is not enough stock after existing Agentship commitments.';
        end if;
      end loop;$old$,
$new$      if new.mode='consignment' then
        perform factory_agent_programme.assert_consignment_stock(new.id,null,factory_agent_programme.business_day(clock_timestamp()));
      else
        for line in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=new.id loop
          if (public.factory_finished_good_stock_capacity(line.sku_id,null,
            factory_agent_programme.business_day(clock_timestamp()),new.id)->>'available_to_commit')::numeric<line.quantity then
            raise exception using errcode='55000',message='There is not enough stock after existing Agentship commitments.';
          end if;
        end loop;
      end if;$new$);

select pg_temp.patch_finished_goods('public.factory_replace_finished_good_dispatch_draft_items(uuid,date,jsonb)',
$old$  v_finished_good public.factory_finished_goods%rowtype;
begin$old$,
$new$  v_finished_good public.factory_finished_goods%rowtype;
  v_consignment boolean:=exists(select 1 from factory_agent_programme.trade_orders o
    where o.id=factory_agent_programme.dispatch_own_commitment(p_dispatch_id) and o.mode='consignment');
begin$new$);
select pg_temp.patch_finished_goods('public.factory_replace_finished_good_dispatch_draft_items(uuid,date,jsonb)',
$old$      if v_batch.expiry_date is not null and v_batch.expiry_date < p_dispatch_date then$old$,
$new$      if v_consignment and factory_agent_programme.consignment_batch_expiry_issue(v_batch.expiry_date,p_dispatch_date)='Missing expiry' then
        raise exception using errcode='55000',message='This batch has no expiry date and cannot be used for Consignment. Choose a verified, unexpired batch.';
      end if;
      if v_batch.expiry_date is not null and v_batch.expiry_date < p_dispatch_date then$new$);

select pg_temp.patch_finished_goods('factory_agent_programme.trade_check_dispatch_lines(factory_agent_programme.trade_orders,uuid)',
$old$begin
  if exists ($old$,
$new$begin
  if p_order.mode='consignment' then
    if exists(select 1 from public.factory_finished_good_dispatch_items i
      join public.factory_finished_good_dispatch_batch_allocations a on a.dispatch_item_id=i.id
      join public.factory_finished_good_batch_balances b on b.id=a.batch_balance_id
      join public.factory_finished_good_dispatches d on d.id=i.dispatch_id
      where i.dispatch_id=p_dispatch and factory_agent_programme.consignment_batch_expiry_issue(b.expiry_date,
        greatest(d.dispatch_date,case when d.status='draft' then factory_agent_programme.business_day(clock_timestamp()) end)) is not null) then
      raise exception using errcode='55000',message='The picking list includes an undated or expired batch. Replace it with verified, unexpired stock before packing.';
    end if;
  end if;
  if exists ($new$);
select pg_temp.patch_finished_goods('factory_agent_programme.trade_check_dispatch_lines(factory_agent_programme.trade_orders,uuid)',
$old$ or (p_order.mode='consignment' and a.expiry_date is null)$old$,$new$$new$);

select pg_temp.patch_finished_goods('public.factory_agentship_fulfilment(text,uuid,jsonb)',
$old$          if p_action='pack' then
            for item in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=source.id loop$old$,
$new$          if p_action='pack' and source.mode='consignment' then
            perform factory_agent_programme.assert_consignment_stock(source.id,draft.id,business_date);
          elsif p_action='pack' then
            for item in select sku_id,quantity from factory_agent_programme.trade_order_items where order_id=source.id loop$new$);
select pg_temp.patch_finished_goods('public.factory_agentship_fulfilment(text,uuid,jsonb)',
$old$    'blocked',case when source.dispatch_id is null then blocked end,$old$,
$new$    'blocked',case when source.dispatch_id is null then blocked end,
    'stock_shortages',case when source.mode='consignment' and source.status='approved' and source.dispatch_id is null
      then factory_agent_programme.consignment_stock_shortages(source.id,draft.id,business_date) else '[]'::jsonb end,$new$);

select pg_temp.patch_finished_goods('public.factory_agentship_fulfilment(text,uuid,jsonb)',
$old$          update public.factory_finished_good_dispatches set dispatch_date=business_date where id=draft.id;$old$,
$new$          if source.mode='consignment' then
            perform public.factory_lock_finished_good_stock(array(select sku_id from factory_agent_programme.trade_order_items where order_id=source.id));
            perform factory_agent_programme.assert_consignment_stock(source.id,draft.id,business_date);
          end if;
          update public.factory_finished_good_dispatches set dispatch_date=business_date where id=draft.id;$new$);

select pg_temp.patch_finished_goods('public.factory_finished_good_physical_batch_availability(uuid,uuid,date)',
$old$      balance.batch_no, balance.manufacturing_date, balance.expiry_date,$old$,
$new$      balance.batch_no, feedx_integrations.finished_good_verified_manufacturing_date(balance) as manufacturing_date, balance.expiry_date,$new$);

select pg_temp.patch_finished_goods('feedx_integrations.traceability_core(date,date,uuid,text,text,text,uuid,text,text,text)',
$old$        'dispatch_status', dispatch.status$old$,
$new$        'dispatch_status', dispatch.status, 'reversed_at',dispatch.reversed_at$new$);

select pg_temp.patch_finished_goods('public.factory_finished_good_batch_traceability_summary(date,date,uuid,text,text,text,uuid,text,text)',
$old$current_balance > 0 and (expiry_date is null or expiry_date >= current_date)$old$,
$new$current_balance > 0 and expiry_date >= timezone('Asia/Kuala_Lumpur',now())::date$new$);
select pg_temp.patch_finished_goods('public.factory_finished_good_batch_traceability_summary(date,date,uuid,text,text,text,uuid,text,text)',
$old$or expiry_date < current_date$old$,
$new$or (current_balance>0 and expiry_date is null) or expiry_date < timezone('Asia/Kuala_Lumpur',now())::date$new$);

select pg_temp.patch_finished_goods('public.factory_get_finished_good_batch_traceability_detail(uuid)',
$old$        'transfer_events',coalesce(($old$,
$new$        'return_events',coalesce((
          select jsonb_agg(jsonb_build_object('id',m.id,'reference',m.reference_no,'date',m.movement_date,
            'quantity',m.quantity) order by m.movement_date,m.created_at,m.id)
          from public.factory_product_stock_movements m
          where m.finished_good_batch_balance_id=balance.id and m.reference_type='factory_agent_return'
        ),'[]'::jsonb),
        'transfer_events',coalesce(($new$);

-- A historical dispatch could have no expiry at handover. Allow its exact
-- batch to receive a return after a missing date is verified, without
-- altering its original allocation snapshot or admitting expired returns.
select pg_temp.patch_finished_goods('factory_agent_programme.trade_restock(factory_agent_programme.trade_orders,uuid,uuid,timestamp with time zone)',
$old$      and expiry_date is not distinct from v_row.expiry_date;$old$,
$new$      and (expiry_date is not distinct from v_row.expiry_date
        or (v_row.expiry_date is null and expiry_date>=factory_agent_programme.business_day(p_at)));$new$);
