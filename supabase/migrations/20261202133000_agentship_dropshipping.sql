-- Dropshipping uses the existing Factory buyer, order, inventory and payment authorities.
alter table factory_agent_programme.trade_orders drop constraint trade_orders_sales_mode_check;
alter table factory_agent_programme.trade_orders add constraint trade_orders_sales_mode_check
  check(mode in ('wholesale','consignment','referral','direct','dropshipping'));
alter table factory_agent_programme.trade_fulfilments add column recipient_lookup_hash bytea
  check(recipient_lookup_hash is null or octet_length(recipient_lookup_hash)=32);
create index trade_orders_dropshipping_due_idx on factory_agent_programme.trade_orders(payment_due_at,id)
  where mode='dropshipping' and status='approved' and dispatch_id is null and payment_due_at is not null;

create function factory_agent_programme.dropshipping_payment_methods(p_policy uuid,p_instructions text)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(jsonb_agg(method),'[]') from (
    select 'bank_transfer' method where nullif(btrim(p_instructions),'') is not null
    union all select 'online' where feedx_integrations.payment_options(p_policy) is not null
  ) available;
$$;

create function factory_agent_programme.dropshipping_payment_terms(
  p_policy uuid,p_member factory_agent_programme.agents,p_channel text,p_instructions text
) returns text language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
  if not coalesce(factory_agent_programme.dropshipping_payment_methods(p_policy,p_instructions) ? p_channel,false) then
    raise exception using errcode='PT409',message='Choose an available Dropshipping payment method.',hint='checkout_quote_changed';
  end if;
  if p_channel='online' then
    if not factory_agent_programme.verified_member_customer_email(p_member) then
      raise exception using errcode='PT409',message='Verify the agent’s billing email before choosing online payment.',hint='checkout_customer_required';
    end if;
    return 'online:'||feedx_integrations.payment_options(p_policy);
  end if;
  return p_instructions;
end
$$;

-- The recipient link has a separate bearer and a strictly allowlisted delivery projection.
create function public.factory_agentship_recipient_delivery(p_order uuid,p_token text)
returns jsonb language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('reference',o.number,'status',case
    when o.status in ('cancelled','rejected','expired') then 'closed'
    when o.status in ('dispatched','delivered') then o.status else 'preparing' end,
    'carrier',case when o.status in ('dispatched','delivered') then f.carrier_name end,
    'tracking_reference',case when o.status in ('dispatched','delivered') then f.tracking_reference end,
    'delivered_at',o.delivered_at,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',line.price_snapshot#>>'{product,name}',
      'quantity',line.quantity) order by line.sku_id),'[]')
      from factory_agent_programme.trade_order_items line where line.order_id=o.id))
  from factory_agent_programme.trade_orders o
  join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
  join factory_agent_programme.programmes g on g.id=o.programme_id and g.slug='idamans'
  where o.id=p_order and o.mode='dropshipping'
    and f.recipient_lookup_hash=case when p_token~'^[0-9a-f]{64}$' then extensions.digest(decode(p_token,'hex'),'sha256') end;
$$;
revoke all on function factory_agent_programme.dropshipping_payment_methods(uuid,text),
  factory_agent_programme.dropshipping_payment_terms(uuid,factory_agent_programme.agents,text,text),
  public.factory_agentship_recipient_delivery(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_recipient_delivery(uuid,text) to service_role;

create function pg_temp.patch_dropshipping(target regprocedure,previous text,replacement text)
returns void language plpgsql as $$
declare source text:=pg_get_functiondef(target);
begin
  if strpos(source,previous)=0 then raise exception 'Missing Dropshipping anchor in %',target; end if;
  execute replace(source,previous,replacement);
end
$$;


select pg_temp.patch_dropshipping('factory_agent_programme.validate_settings(jsonb)',
$old$'referral_rank_qualification'];$old$,
$new$'referral_rank_qualification','dropshipping'];$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.validate_settings(jsonb)',
$old$begin
 for product$old$,
$new$begin
 if p_settings ? 'dropshipping' then
   if jsonb_typeof(p_settings->'dropshipping') is distinct from 'object'
     or (p_settings->'dropshipping')-array['eligibility','minimum_units','payment_deadline_hours','rank_qualification','rebate']<>'{}'
     or coalesce(p_settings#>>'{dropshipping,eligibility}','') not in ('all_active','disabled')
     or not factory_agent_programme.valid_number(p_settings#>'{dropshipping,minimum_units}',1,100000,0)
     or not factory_agent_programme.valid_number(p_settings#>'{dropshipping,payment_deadline_hours}',1,168,0)
     or jsonb_typeof(p_settings#>'{dropshipping,rank_qualification}') is distinct from 'boolean'
     or jsonb_typeof(p_settings#>'{dropshipping,rebate}') is distinct from 'boolean'
   then raise exception using errcode='22023',message='Complete Dropshipping eligibility, minimum sale units, payment deadline, rank and rebate settings.'; end if;
   perform factory_agent_programme.validate_rule(p_settings#>'{defaults,dropshipping}');
 end if;
 for product$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.validate_settings(jsonb)',
$old$array['wholesale','consignment','referral']$old$,
$new$array['wholesale','consignment','referral','dropshipping']$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.validate_settings_before_rebates(jsonb)',
$old$array['wholesale','consignment','referral']$old$,
$new$array['wholesale','consignment','referral','dropshipping']$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.validate_settings_before_rebates(jsonb)',
$old$foreach v_mode in array array['wholesale','consignment','referral','dropshipping'] loop$old$,
$new$foreach v_mode in array array['wholesale','consignment','referral'] loop$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.price_terms(jsonb, jsonb, numeric, text)',
$old$  if p_mode = 'consignment'$old$,
$new$  if p_mode='dropshipping' and p_settings#>>'{dropshipping,eligibility}' is distinct from 'all_active' then
    v_status := 'disabled';
  elsif p_mode='dropshipping' and p_reference is null then
    v_status := 'reference_price_required';
  elsif p_mode = 'consignment'$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.price_terms(jsonb, jsonb, numeric, text)',
$old$    end if;
  end if;
  return$old$,
$new$    end if;
    if p_mode='dropshipping' and (round(v_amount,2)<=0 or round(v_amount,2)>p_reference) then
      v_status:='invalid_dropshipping_price';
    end if;
  end if;
  return$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.resolve_price(uuid, uuid, text, timestamp with time zone, text)',
$old$('wholesale','consignment','referral','direct')$old$,
$new$('wholesale','consignment','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.submit_trade(uuid, uuid, text, uuid, jsonb)',
$old$('wholesale','consignment','referral','direct')$old$,
$new$('wholesale','consignment','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.resolve_price(uuid, uuid, text, timestamp with time zone, text)',
$old$'rebate_percent', case when p_mode='direct' then 0$old$,
$new$'rebate_percent', case when p_mode='direct' or (p_mode='dropshipping' and not coalesce((v_policy.settings#>>'{dropshipping,rebate}')::boolean,false)) then 0$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.resolve_price(uuid, uuid, text, timestamp with time zone, text)',
$old$case p_mode when 'wholesale' then 'delivery_and_payment'
      when 'consignment' then 'confirmed_sale_and_settlement' when 'direct' then 'excluded' else 'confirmed_paid_sale_if_enabled' end$old$,
$new$case when p_mode in ('wholesale','dropshipping') then 'delivery_and_payment'
      when p_mode='consignment' then 'confirmed_sale_and_settlement' when p_mode='direct' then 'excluded' else 'confirmed_paid_sale_if_enabled' end$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.resolve_fulfilment(uuid, uuid, text, jsonb)',
$old$  if p_mode='referral'$old$,
$new$  if p_mode='dropshipping' and (method is distinct from 'delivery' or p_input ? 'save_address') then
    raise exception using errcode='22023',message='Dropshipping requires the recipient’s delivery address. It cannot be saved as an agent address.';
  end if;
  if p_mode='referral'$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.checkout_quote(uuid, text, uuid, jsonb)',
$old$('wholesale','consignment')$old$,
$new$('wholesale','consignment','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.checkout_quote(uuid, text, uuid, jsonb)',
$old$Choose wholesale or consignment.$old$,
$new$Choose Wholesale, Dropshipping or Consignment.$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.checkout_quote(uuid, text, uuid, jsonb)',
$old$  v_fulfilment:=$old$,
$new$  if v_mode='dropshipping' then
    v_instructions:=factory_agent_programme.dropshipping_payment_terms(v_policy.id,v_agent,p_data->>'payment_method',v_instructions);
  end if;
  v_fulfilment:=$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.checkout_quote(uuid, text, uuid, jsonb)',
$old$'minimum_wholesale_packs', v_policy.settings->'minimum_wholesale_packs',$old$,
$new$'minimum_wholesale_packs', v_policy.settings->'minimum_wholesale_packs',
    'minimum_dropshipping_packs',v_policy.settings#>'{dropshipping,minimum_units}',$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.submit_trade(uuid, uuid, text, uuid, jsonb)',
$old$  if p_mode in ('referral','direct') and jsonb_typeof(p_input->'fulfilment')='object' then$old$,
$new$  if p_mode='dropshipping' then
    v_instructions:=factory_agent_programme.dropshipping_payment_terms(v_policy.id,v_agent,p_input->>'payment_method',v_instructions);
    if p_input->>'payment_method'='online' then v_online_integration:=split_part(v_instructions,':',2)::uuid; end if;
  elsif p_mode in ('referral','direct') and jsonb_typeof(p_input->'fulfilment')='object' then$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.submit_trade(uuid, uuid, text, uuid, jsonb)',
$old$  if p_mode='consignment' then$old$,
$new$  if p_mode='dropshipping' and v_total<(v_policy.settings#>>'{dropshipping,minimum_units}')::int then
    raise exception using errcode='22023',message=format('The minimum Dropshipping order is %s packs.',v_policy.settings#>>'{dropshipping,minimum_units}');
  end if;
  if p_mode='consignment' then$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.submit_trade(uuid, uuid, text, uuid, jsonb)',
$old$when 'direct' then 'ID-' else$old$,
$new$when 'direct' then 'ID-' when 'dropshipping' then 'AG-D-' else$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.submit_trade(uuid, uuid, text, uuid, jsonb)',
$old$if p_mode='wholesale' or (p_mode in ('referral','direct')$old$,
$new$if p_mode in ('wholesale','dropshipping') or (p_mode in ('referral','direct')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_activate_stock_commitment()',
$old$  if tg_op='INSERT' then
    if new.mode='wholesale' or$old$,
$new$  if tg_op='INSERT' then
    if new.mode='dropshipping' then
      select (p.settings#>>'{dropshipping,payment_deadline_hours}')::integer into new.payment_window_hours
        from factory_agent_programme.policies p where p.id=new.policy_id;
    elsif new.mode='wholesale' or$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_activate_stock_commitment()',
$old$    if new.mode='wholesale' or (new.mode in ('referral','direct') and new.payment_window_hours$old$,
$new$    if new.mode in ('wholesale','dropshipping') or (new.mode in ('referral','direct') and new.payment_window_hours$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.expire_unpaid_wholesale_orders(timestamp with time zone)',
$old$case when candidate.mode='referral' then 'Customer Referral order expired' else 'Wholesale order expired' end$old$,
$new$case candidate.mode when 'referral' then 'Customer Referral order expired' when 'dropshipping' then 'Dropshipping order expired' else 'Wholesale order expired' end$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders, timestamp with time zone, uuid, boolean)',
$old$p_order.mode='wholesale' and member.customer_id$old$,
$new$p_order.mode in ('wholesale','dropshipping') and member.customer_id$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders, timestamp with time zone, uuid, boolean)',
$old$case when p_order.mode='referral' then 'Customer Referral order confirmed' else 'Wholesale order awaiting payment' end$old$,
$new$case p_order.mode when 'referral' then 'Customer Referral order confirmed' when 'dropshipping' then 'Dropshipping order awaiting payment' else 'Wholesale order awaiting payment' end$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders, timestamp with time zone, uuid, boolean)',
$old$else format('Order %s is confirmed. Open it to see the amount due and upload your payment slip.',p_order.number) end$old$,
$new$when p_order.mode='dropshipping' then format('Order %s is confirmed. Open it to pay or see the amount due.',p_order.number)
      else format('Order %s is confirmed. Open it to see the amount due and upload your payment slip.',p_order.number) end$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders, timestamp with time zone, uuid, boolean)',
$old$then 'factory_agentship_customer_referral_confirmed' else$old$,
$new$then 'factory_agentship_customer_referral_confirmed' when 'dropshipping' then 'factory_agentship_dropshipping_confirmed' else$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.expire_unpaid_wholesale_orders(timestamp with time zone)',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_payment_deadline_guard()',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.wholesale_payment_readiness(text, text, text, numeric, text, timestamp with time zone)',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_read(uuid, uuid, text, jsonb)',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.admin_order_workspace(uuid, uuid, jsonb)',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_review_event(factory_agent_programme.trade_orders, text, uuid, jsonb, uuid, timestamp with time zone)',
$old$('wholesale','referral','direct')$old$,
$new$('wholesale','referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_save_payment(uuid, uuid, uuid, uuid, jsonb)',
$old$('wholesale','referral')$old$,
$new$('wholesale','referral','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_read(uuid, uuid, text, jsonb)',
$old$('wholesale','referral')$old$,
$new$('wholesale','referral','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$case when p_action='order_submit' then 'wholesale' else 'consignment' end,$old$,
$new$case when p_action='order_submit' then case when p_data->>'mode'='dropshipping' then 'dropshipping' else 'wholesale' end else 'consignment' end,$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$case when p_data ? 'fulfilment' then jsonb_build_object('fulfilment',p_data->'fulfilment') else '{}'::jsonb end);$old$,
$new$case when p_data ? 'fulfilment' then jsonb_build_object('fulfilment',p_data->'fulfilment') else '{}'::jsonb end ||
        case when p_data->>'mode'='dropshipping' then jsonb_build_object('payment_method',p_data->'payment_method') else '{}'::jsonb end);$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$if v_order.mode='wholesale' or$old$,
$new$if v_order.mode in ('wholesale','dropshipping') or$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$and v_order.mode='wholesale' then$old$,
$new$and v_order.mode in ('wholesale','dropshipping') and v_order.online_payment_integration_id is null then$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$elsif v_payment.status is distinct from 'verified' then$old$,
$new$elsif v_payment.status is distinct from 'verified' or (v_order.mode='dropshipping'
        and v_payment.amount is distinct from factory_agent_programme.order_payable(v_order.id,v_order.amount)) then$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$(v_admin or v_order.mode='wholesale')$old$,
$new$(v_admin or v_order.mode in ('wholesale','dropshipping'))$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$('direct','referral')$old$,
$new$('direct','referral','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_write(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone)',
$old$  elsif p_action='order_deliver'$old$,
$new$  elsif p_action='order_delivery_link' and not v_admin and v_order.mode='dropshipping' then
    if coalesce(p_data->>'lookup_token','')!~'^[0-9a-f]{64}$' then
      raise exception using errcode='22023',message='Provide a valid recipient link token.';
    end if;
    update factory_agent_programme.trade_fulfilments
      set recipient_lookup_hash=extensions.digest(decode(p_data->>'lookup_token','hex'),'sha256')
      where order_id=v_id and snapshot->>'method'='delivery';
    if not found then raise exception no_data_found; end if;
    return jsonb_build_object('order_id',v_id);
  elsif p_action='order_deliver'$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_call(uuid, uuid, uuid, text, jsonb)',
$old$'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request',$old$,
$new$'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request','order_delivery_link',$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_call(uuid, uuid, uuid, text, jsonb)',
$old$v_payload:=case when p_data ? 'slip' then$old$,
$new$v_payload:=case when p_action='order_delivery_link' then p_data-'lookup_token'||
    jsonb_build_object('lookup_digest',encode(extensions.digest(coalesce(p_data->>'lookup_token',''),'sha256'),'hex'))
    when p_data ? 'slip' then$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_call(uuid, uuid, uuid, text, jsonb)',
$old$v_result->>'mode'='wholesale'$old$,
$new$v_result->>'mode' in ('wholesale','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.wholesale_payment_readiness(text, text, text, numeric, text, timestamp with time zone)',
$old$case when p_mode in ('referral','direct')$old$,
$new$case when p_mode in ('referral','direct','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_read(uuid, uuid, text, jsonb)',
$old$case when o.mode='wholesale' then$old$,
$new$case when o.mode in ('wholesale','dropshipping') then$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_read(uuid, uuid, text, jsonb)',
$old$factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at) payment_readiness$old$,
$new$factory_agent_programme.order_payable(o.id,o.amount),case when o.online_payment_integration_id is not null then 'Online' else o.payment_instructions end,o.payment_due_at) payment_readiness$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.staff_trade_write(uuid, uuid, text, jsonb, uuid)',
$old$('wholesale','consignment')$old$,
$new$('wholesale','consignment','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.assisted_trade_options(uuid, jsonb)',
$old$('wholesale','consignment','referral')$old$,
$new$('wholesale','consignment','referral','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.staff_trade_write(uuid, uuid, text, jsonb, uuid)',
$old$channel,p_request,jsonb_build_object('items',p_data->'items') ||$old$,
$new$channel,p_request,jsonb_build_object('items',p_data->'items') ||
        case when channel='dropshipping' then jsonb_build_object('payment_method',p_data->'payment_method') else '{}'::jsonb end ||$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.assisted_trade_options(uuid, jsonb)',
$old$'minimum_wholesale_packs',(policy.settings->>'minimum_wholesale_packs')::integer,$old$,
$new$'minimum_wholesale_packs',(policy.settings->>'minimum_wholesale_packs')::integer,
    'minimum_dropshipping_packs',policy.settings#>'{dropshipping,minimum_units}',
    'payment_methods',case when channel='dropshipping' then factory_agent_programme.dropshipping_payment_methods(policy.id,
      (select payment_instructions from factory_agent_programme.trade_terms where programme_id=p_programme)) end,$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_order_json(uuid, boolean)',
$old$case when o.mode='wholesale' and$old$,
$new$case when o.mode in ('wholesale','dropshipping') and$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_order_json(uuid, boolean)',
$old$'online_payment',o.online_payment_integration_id is not null,$old$,
$new$'online_payment',o.online_payment_integration_id is not null,
  'online_payment_status',case when o.mode='dropshipping' and o.online_payment_integration_id is not null
    then coalesce((select a.state from feedx_integrations.payment_attempts a where a.order_id=o.id),'unstarted') end,$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_order_json(uuid, boolean)',
$old$and factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,$old$,
$new$and o.online_payment_integration_id is null and factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_order_json(uuid, boolean)',
$old$and o.status in ('submitted','approved') and coalesce(p.status,'') not in ('submitted','verified') then 'order_cancel'$old$,
$new$and (o.mode<>'dropshipping' or factory_agent_programme.referral_payment_release_allowed(o.id)) and o.status in ('submitted','approved') and coalesce(p.status,'') not in ('submitted','verified') then 'order_cancel'$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_order_json(uuid, boolean)',
$old$n.title='Wholesale order awaiting payment'$old$,
$new$n.title in ('Wholesale order awaiting payment','Dropshipping order awaiting payment')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_on_dispatch_completed()',
$old$^AG-[CW]-[0-9]+$$old$,
$new$^AG-[CDW]-[0-9]+$$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.trade_on_dispatch_completed()',
$old$  elsif not exists (select from factory_agent_programme.trade_payments where order_id=v_order.id and status='verified') then$old$,
$new$  elsif not exists (select from factory_agent_programme.trade_payments where order_id=v_order.id and status='verified'
    and (v_order.mode<>'dropshipping' or amount=factory_agent_programme.order_payable(v_order.id,v_order.amount))) then$new$);

select pg_temp.patch_dropshipping('public.factory_agent_portal_v1(text, text, text, text, text, jsonb)',
$old$'available_modes',case when v_limit>0 then '["wholesale","consignment","referral"]'::jsonb else '["wholesale","referral"]'::jsonb end);$old$,
$new$'dropshipping',v_policy.settings->'dropshipping',
      'available_modes',(case when v_limit>0 then '["wholesale","consignment","referral"]'::jsonb else '["wholesale","referral"]'::jsonb end)
        || case when v_policy.settings#>>'{dropshipping,eligibility}'='all_active' then '["dropshipping"]'::jsonb else '[]'::jsonb end);$new$);

select pg_temp.patch_dropshipping('public.factory_agent_portal_v1(text, text, text, text, text, jsonb)',
$old$from unnest(array['wholesale','consignment','referral']) mode$old$,
$new$from unnest(array['wholesale','consignment','referral','dropshipping']) mode$new$);

select pg_temp.patch_dropshipping('public.factory_agent_portal_v1(text, text, text, text, text, jsonb)',
$old$where mode<>'consignment' or v_limit>0$old$,
$new$where (mode<>'consignment' or v_limit>0)
              and (mode<>'dropshipping' or v_policy.settings#>>'{dropshipping,eligibility}'='all_active')$new$);

select pg_temp.patch_dropshipping('public.factory_agentship_portal(text, text, text, text, text, text, jsonb)',
$old$    'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request',$old$,
$new$    'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request','order_delivery_link',$new$);

select pg_temp.patch_dropshipping('public.factory_agentship_portal(text, text, text, text, text, text, jsonb)',
$old$  elsif p_scope='trade' and p_action='checkout_quote' then$old$,
$new$  elsif p_scope='trade' and p_action='dropshipping_payment_options' then
    return factory_agent_programme.dropshipping_payment_methods(
      (factory_agent_programme.applicable_policy(v_programme,clock_timestamp())).id,
      (select payment_instructions from factory_agent_programme.trade_terms where programme_id=v_programme));
  elsif p_scope='trade' and p_action='checkout_quote' then$new$);

select pg_temp.patch_dropshipping('public.factory_agentship_portal(text, text, text, text, text, text, jsonb)',
$old$  elsif p_scope='trade' and p_action='checkout_quote' then$old$,
$new$  elsif p_scope='trade' and p_action='dropshipping_online_payment' then
    if not exists(select from factory_agent_programme.trade_orders where programme_id=v_programme
      and agent_id=v_agent and id=(p_data->>'id')::uuid and mode='dropshipping' and online_payment_integration_id is not null) then
      raise exception using errcode='P0002',message='This Dropshipping payment is unavailable.';
    end if;
    return jsonb_build_object('agent_id',v_agent,'id',p_data->>'id');
  elsif p_scope='trade' and p_action='checkout_quote' then$new$);

select pg_temp.patch_dropshipping('public.feedx_payment_worker(text, jsonb)',
$old$    data:=public.factory_agent_referral_storefront(p_data->>'programme',p_data->>'code','status',p_data->'lookup');
    select * into strict trade_order from factory_agent_programme.trade_orders where id=(data->>'order_id')::uuid for update;$old$,
$new$    if p_data ? 'agent_order' then
      select o.* into strict trade_order from factory_agent_programme.trade_orders o
        join factory_agent_programme.programmes g on g.id=o.programme_id and g.slug=p_data->>'programme'
        where o.id=(p_data#>>'{agent_order,id}')::uuid and o.agent_id=(p_data#>>'{agent_order,agent_id}')::uuid
          and o.mode='dropshipping' for update of o;
    else
      data:=public.factory_agent_referral_storefront(p_data->>'programme',p_data->>'code','status',p_data->'lookup');
      select * into strict trade_order from factory_agent_programme.trade_orders where id=(data->>'order_id')::uuid for update;
    end if;$new$);

select pg_temp.patch_dropshipping('public.feedx_payment_worker(text, jsonb)',
$old$'buyer_name',case when new_attempt then trade_order.customer_snapshot->>'name' end,
    'buyer_email',case when new_attempt then trade_order.customer_snapshot->>'email' end$old$,
$new$'buyer_name',case when new_attempt then case when trade_order.mode='dropshipping' then
      (select coalesce(nullif(a.profile->>'business_name',''),a.profile->>'contact_name') from factory_agent_programme.agents a where a.id=trade_order.agent_id)
      else trade_order.customer_snapshot->>'name' end end,
    'buyer_email',case when new_attempt then case when trade_order.mode='dropshipping' then
      (select a.profile->>'email' from factory_agent_programme.agents a where a.id=trade_order.agent_id)
      else trade_order.customer_snapshot->>'email' end end$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_payments_workspace(uuid, uuid, jsonb)',
$old$('wholesale','consignment')$old$,
$new$('wholesale','consignment','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_payments_workspace(uuid, uuid, jsonb)',
$old$'wholesale'::text as type$old$,
$new$o.mode as type$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_payments_workspace(uuid, uuid, jsonb)',
$old$o.payment_instructions,o.payment_due_at
    from factory_agent_programme.trade_orders$old$,
$new$case when o.online_payment_integration_id is not null then 'Online' else o.payment_instructions end as payment_instructions,o.payment_due_at
    from factory_agent_programme.trade_orders$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_payments_workspace(uuid, uuid, jsonb)',
$old$o.mode='wholesale'$old$,
$new$o.mode in ('wholesale','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_payments_workspace(uuid, uuid, jsonb)',
$old$o.type='wholesale'$old$,
$new$o.type in ('wholesale','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_earnings_workspace(uuid, uuid, date, timestamp with time zone)',
$old$('wholesale','consignment')$old$,
$new$('wholesale','consignment','dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_earnings_workspace(uuid, uuid, date, timestamp with time zone)',
$old$values ('wholesale'),('consignment')$old$,
$new$values ('wholesale'),('consignment'),('dropshipping')$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_earnings_workspace(uuid, uuid, date, timestamp with time zone)',
$old$then v.packs else coalesce(g.packs,0) end$old$,
$new$then v.packs when k.mode='consignment' then coalesce(g.packs,0) else 0 end$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_earnings_workspace(uuid, uuid, date, timestamp with time zone)',
$old$select f.period,f.mode,sum(f.quantity_packs) as packs,$old$,
$new$select f.period,f.mode,sum(f.quantity_packs) as packs,sum(f.net_product_amount) as net_product_amount,$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.agent_earnings_workspace(uuid, uuid, date, timestamp with time zone)',
$old$  'rewards',(select coalesce$old$,
$new$  'dropshipping',(select jsonb_build_object(
    'fulfilled_packs',coalesce(g.packs,0),'net_agent_product_payments',coalesce(g.net_product_amount,0),
    'rebate',coalesce((select sum((line->>'amount')::numeric) from jsonb_array_elements(coalesce(s.lines,
      factory_agent_programme.earnings_snapshot(p_programme,p_agent,p_period,'rebate'))) line
      where line->>'mode'='dropshipping'),0),'rebate_status',coalesce(s.status,'estimate'))
    from (select 1) anchor
    left join margins g on g.period=p_period and g.mode='dropshipping'
    left join factory_agent_programme.earnings_statements s on s.programme_id=p_programme and s.agent_id=p_agent
      and s.period_start=p_period and s.kind='rebate' and s.status in ('approved','settled')),
  'rewards',(select coalesce$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.earnings_source_lines(uuid, uuid, date, text)',
$old$f.mode in ('wholesale','consignment') or$old$,
$new$f.mode in ('wholesale','consignment')
        or (f.mode='dropshipping' and p.settings#>>'{dropshipping,rebate}'='true') or$new$);

select pg_temp.patch_dropshipping('factory_agent_programme.qualifies_for_rank(text, jsonb)',
$old$p_mode in ('wholesale','consignment') or$old$,
$new$p_mode in ('wholesale','consignment') or (p_mode='dropshipping' and p_settings#>>'{dropshipping,rank_qualification}'='true') is true or$new$);

select pg_temp.patch_dropshipping('public.factory_agent_programme_rank_preview(uuid, uuid, jsonb)',
$old$array['wholesale','consignment','referral']$old$,
$new$array['wholesale','consignment','referral','dropshipping']$new$);

select pg_temp.patch_dropshipping('public.factory_agent_programme_payout_preview(uuid, uuid, text, integer, jsonb, text)',
$old$('wholesale','consignment','referral')$old$,
$new$('wholesale','consignment','referral','dropshipping')$new$);

select pg_temp.patch_dropshipping('public.factory_agent_programme_payout_preview(uuid, uuid, text, integer, jsonb, text)',
$old$eligible:=p_channel<>'referral' or (settings->>'referral_rebate')::boolean;$old$,
$new$eligible:=case p_channel when 'dropshipping' then coalesce((settings#>>'{dropshipping,rebate}')::boolean,false)
    when 'referral' then (settings->>'referral_rebate')::boolean else true end;$new$);

create or replace view factory_agent_programme.trade_earnings as
 SELECT o.programme_id,
    o.agent_id,
    o.mode,
    i.id AS source_id,
    GREATEST(o.delivered_at, p.reviewed_at) AS eligible_at,
    ((i.quantity - COALESCE(r.quantity, (0)::bigint)))::numeric AS quantity_packs,
    (((i.quantity - COALESCE(r.quantity, (0)::bigint)))::numeric * i.unit_price) AS net_product_amount,
    o.policy_id,
    i.price_snapshot
   FROM (((factory_agent_programme.trade_orders o
     JOIN factory_agent_programme.trade_order_items i ON ((i.order_id = o.id)))
     JOIN factory_agent_programme.trade_payments p ON (((p.order_id = o.id) AND (p.status = 'verified'::text))))
     LEFT JOIN LATERAL ( SELECT sum(j.quantity) AS quantity
           FROM (factory_agent_programme.trade_event_items j
             JOIN factory_agent_programme.trade_events e ON ((e.id = j.event_id)))
          WHERE ((j.order_item_id = i.id) AND (e.kind = 'return'::text) AND (e.status = 'approved'::text))) r ON (true))
  WHERE ((o.mode = ANY (ARRAY['wholesale'::text, 'referral'::text, 'dropshipping'::text])) AND (o.status = 'delivered'::text) AND (o.delivered_at IS NOT NULL) AND (i.quantity > COALESCE(r.quantity, (0)::bigint)))
UNION ALL
 SELECT o.programme_id,
    o.agent_id,
    o.mode,
    j.id AS source_id,
    GREATEST(e.reviewed_at, s.settled_at) AS eligible_at,
    (j.quantity)::numeric AS quantity_packs,
    ((j.quantity)::numeric * i.unit_price) AS net_product_amount,
    o.policy_id,
    i.price_snapshot
   FROM ((((factory_agent_programme.trade_orders o
     JOIN factory_agent_programme.trade_events e ON ((e.order_id = o.id)))
     JOIN factory_agent_programme.trade_event_items j ON ((j.event_id = e.id)))
     JOIN factory_agent_programme.trade_order_items i ON ((i.id = j.order_item_id)))
     JOIN factory_agent_programme.trade_settlements s ON (((s.id = e.settlement_id) AND (s.status = 'settled'::text))))
  WHERE ((o.mode = 'consignment'::text) AND (e.kind = 'sale'::text) AND (e.status = 'approved'::text));

select pg_temp.patch_dropshipping('public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb)',
$old$      -- Lock the canonical SKU rows while validating and snapshotting the catalogue.$old$,
$new$      if v_policy.settings#>>'{dropshipping,eligibility}'='all_active' and exists (
        select from jsonb_array_elements(v_policy.settings->'products') item
        cross join jsonb_array_elements(v_policy.settings->'tiers') rank
        where factory_agent_programme.rank_price_terms(v_policy.settings,rank,item->'overrides',
          (item->>'reference_price')::numeric,'dropshipping')->>'status' is distinct from 'priced'
      ) then
        raise exception using errcode='22023',
          message='For Dropshipping, enter a reference retail price and a positive agent price at or below retail for every product and rank.';
      end if;
      -- Lock the canonical SKU rows while validating and snapshotting the catalogue.$new$);

notify pgrst,'reload schema';
