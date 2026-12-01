create function pg_temp.patch_customer_referral(target regprocedure, previous text, replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,previous)=0 then raise exception 'Missing Customer Referral anchor in %',target; end if;
  execute replace(definition,previous,replacement);
end;
$$;

create function factory_agent_programme.storefront_readiness(p_programme uuid,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object(
    'retail_customer',exists(select from factory_agent_programme.referral_settings s join public.factory_customers c on c.id=s.customer_id
      where s.programme_id=p_programme and c.status='active'),
    'policy',pol.id is not null,
    'products',exists(select from factory_agent_programme.policy_products p join public.factory_finished_goods g on g.id=p.sku_id
      where p.policy_id=pol.id and g.status='active' and p.reference_price>0
        and factory_agent_programme.sale_unit_available(programme.slug,p.sku_snapshot,g)),
    'payment',exists(select from factory_agent_programme.trade_terms t where t.programme_id=p_programme and nullif(btrim(t.payment_instructions),'') is not null),
    'delivery_or_pickup',(options->>'delivery' is not null or options->>'pickup' is not null))
  from factory_agent_programme.programmes programme
  left join lateral factory_agent_programme.applicable_policy(p_programme,p_at) pol on true
  cross join lateral factory_agent_programme.fulfilment_options(p_programme,null) options
  where programme.id=p_programme
$$;

select pg_temp.patch_customer_referral('public.factory_agentship_earnings_admin(uuid,text,jsonb)',
$old$return jsonb_build_object('month',to_char(v_period,'YYYY-MM'),$old$,
$new$return jsonb_build_object('month',to_char(v_period,'YYYY-MM'),
      'storefront_readiness',factory_agent_programme.storefront_readiness(p_programme,v_now),$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.resolve_fulfilment(uuid,uuid,text,jsonb)',
$old$if p_mode='referral' then return null; end if;$old$,
$new$if p_mode='referral' and p_input is null then return null; end if;$new$);

-- A guest quote reuses the same canonical checkout lines, fulfilment and receipt token as submit.
create function factory_agent_programme.customer_referral_quote(
  p_policy factory_agent_programme.policies,p_agent factory_agent_programme.agents,p_slug text,
  p_customer uuid,p_instructions text,p_data jsonb,p_at timestamptz
) returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  lines jsonb;
  shipping jsonb;
  token text;
  fee numeric;
  shortages jsonb;
begin
  perform factory_agent_programme.checkout_customer(p_customer);
  if nullif(btrim(p_instructions),'') is null then
    raise exception using errcode='PT409',message='Payment instructions are unavailable.',hint='storefront_setup_required';
  end if;
  if jsonb_typeof(p_data->'fulfilment') is distinct from 'object'
    or (p_data->'fulfilment')-array['method','address']<>'{}'::jsonb then
    raise exception using errcode='22023',message='Choose Delivery or Self Pickup.';
  end if;
  lines:=factory_agent_programme.checkout_lines(p_policy.programme_id,p_slug,p_agent.tier_key,'referral',p_data->'items',p_at);
  shipping:=factory_agent_programme.resolve_fulfilment(p_policy.programme_id,p_agent.id,'referral',p_data->'fulfilment');
  fee:=(shipping->>'delivery_fee')::numeric;
  p_agent.customer_id:=p_customer;
  token:=factory_agent_programme.fulfilment_token(factory_agent_programme.checkout_token(
    p_policy,p_agent,'referral',lines->'items',p_instructions,p_at),shipping);
  select coalesce(jsonb_agg(l->>'sku_id'),'[]') into shortages
    from jsonb_array_elements(lines->'items') l
    where (public.factory_finished_good_stock_capacity((l->>'sku_id')::uuid,null,
      factory_agent_programme.business_day(p_at),null)->>'available_to_commit')::numeric < (l->>'quantity')::int;
  return jsonb_build_object('token',token,'product_subtotal',lines->'amount','delivery_fee',fee,
    'payable_total',case when fee is not null then (lines->>'amount')::numeric+fee end,'fulfilment',shipping,
    'stock_review_products',shortages,
    'items',(select jsonb_agg(jsonb_build_object('sku_id',l->'sku_id','quantity',l->'quantity','unit_price',l->'unit_price',
      'name',l#>>'{price_snapshot,product,name}')) from jsonb_array_elements(lines->'items') l));
end;
$$;

-- The retail customer is a programme-level dispatch anchor. Agent customer records remain independent.
select pg_temp.patch_customer_referral('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$  perform factory_agent_programme.checkout_customer(v_customer);$old$,
$new$  perform factory_agent_programme.checkout_customer(v_customer);
  if p_mode='referral' then v_agent.customer_id:=v_customer; end if;$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.submit_trade(uuid,uuid,text,uuid,jsonb)',
$old$  if p_mode='wholesale' then
    perform factory_agent_programme.confirm_wholesale_order(v_order,clock_timestamp(),null,false);
  end if;$old$,
$new$  if p_mode='wholesale' or (p_mode='referral' and v_fulfilment is not null) then
    perform factory_agent_programme.confirm_wholesale_order(v_order,clock_timestamp(),null,false);
  end if;$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$  if member.customer_id is distinct from p_order.customer_id then$old$,
$replace$  if p_order.mode='referral' and not exists(select from factory_agent_programme.referral_settings s
      where s.programme_id=p_order.programme_id and s.customer_id=p_order.customer_id) then
    raise exception using errcode='55000',message='The retail customer setup changed. Place a replacement order using the current setup.';
  elsif p_order.mode='wholesale' and member.customer_id is distinct from p_order.customer_id then$replace$);

select pg_temp.patch_customer_referral('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$  values(p_order.programme_id,p_order.agent_id,p_order.id,'Wholesale order awaiting payment',
    format('Order %s is confirmed. Open it to see the amount due and upload your payment slip.',p_order.number),p_at)$old$,
$new$  values(p_order.programme_id,p_order.agent_id,p_order.id,
    case when p_order.mode='referral' then 'Customer Referral order confirmed' else 'Wholesale order awaiting payment' end,
    case when p_order.mode='referral' then format('The buyer can now pay for order %s.',p_order.number)
      else format('Order %s is confirmed. Open it to see the amount due and upload your payment slip.',p_order.number) end,p_at)$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.confirm_wholesale_order(factory_agent_programme.trade_orders,timestamptz,uuid,boolean)',
$old$  values('factory_agentship_wholesale_confirmed','factory_agentship',case when p_actor is not null then auth.uid() end,
    'Wholesale order released for payment',$old$,
$new$  values(case when p_order.mode='referral' then 'factory_agentship_customer_referral_confirmed' else 'factory_agentship_wholesale_confirmed' end,
    'factory_agentship',case when p_actor is not null then auth.uid() end,'Order released for payment',$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$(p_action='order_confirm_delivery_fee' and v_order.mode='wholesale')$old$,
$new$(p_action='order_confirm_delivery_fee' and v_order.mode in ('wholesale','referral'))$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$if v_order.mode='wholesale' and v_order.status='submitted' and v_order.confirmation_review_reason='shipping_quote_required' then$old$,
$new$if v_order.mode in ('wholesale','referral') and v_order.status='submitted' and v_order.confirmation_review_reason='shipping_quote_required' then$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)',
$old$    if v_order.mode='wholesale' then
      perform factory_agent_programme.confirm_wholesale_order(v_order,p_at,p_actor,true);$old$,
$new$    if v_order.mode='wholesale' or (v_order.mode='referral' and v_order.payment_window_hours is not null) then
      perform factory_agent_programme.confirm_wholesale_order(v_order,p_at,p_actor,true);$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.trade_activate_stock_commitment()',
$old$    if new.mode='wholesale' then
      select coalesce((p.settings->>'wholesale_payment_deadline_hours')::integer,24)$old$,
$new$    if new.mode='wholesale' or (new.mode='referral' and jsonb_typeof(new.submission_input->'fulfilment')='object') then
      select coalesce((p.settings->>(case when new.mode='referral' then 'referral_payment_deadline_hours'
        else 'wholesale_payment_deadline_hours' end))::integer,24)$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.trade_activate_stock_commitment()',
$old$    if new.mode='wholesale' then
      new.payment_due_at$old$,
$new$    if new.mode='wholesale' or (new.mode='referral' and new.payment_window_hours is not null) then
      new.payment_due_at$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.trade_payment_deadline_guard()',
$old$where id=new.order_id and mode='wholesale' for update$old$,
$new$where id=new.order_id and mode in ('wholesale','referral') for update$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',
$old$where o.mode='wholesale' and o.status='approved'$old$,
$new$where o.mode in ('wholesale','referral') and o.status='approved'$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.expire_unpaid_wholesale_orders(timestamptz)',
$old$values(candidate.programme_id,candidate.agent_id,candidate.id,'Wholesale order expired',
      format('The payment deadline for %s passed. Its stock has been released. Place a new order if you still need these products.',candidate.number),p_now)$old$,
$new$values(candidate.programme_id,candidate.agent_id,candidate.id,
      case when candidate.mode='referral' then 'Customer Referral order expired' else 'Wholesale order expired' end,
      format('The payment deadline for %s passed. Its stock has been released.',candidate.number),p_now)$new$);
create index trade_orders_referral_due_idx on factory_agent_programme.trade_orders(payment_due_at,id)
  where mode='referral' and status='approved' and dispatch_id is null and payment_due_at is not null;

-- Expose the shared payment state in both Admin views. Agent records retain their own payment permissions.
select pg_temp.patch_customer_referral('factory_agent_programme.wholesale_payment_readiness(text,text,text,numeric,text,timestamptz)',
$old$when p_mode='wholesale' and (p_status='expired' or$old$,
$new$when p_mode in ('wholesale','referral') and (p_status='expired' or$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.wholesale_payment_readiness(text,text,text,numeric,text,timestamptz)',
$old$factory_agent_programme.wholesale_payment_readiness(p_mode,p_status,p_payment_status,p_payable,p_instructions)$old$,
$new$factory_agent_programme.wholesale_payment_readiness(case when p_mode='referral' then 'wholesale' else p_mode end,
      p_status,p_payment_status,p_payable,p_instructions)$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.trade_order_json(uuid,boolean)',
$old$case when factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,
      factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at)='ready_to_pay' then 'order_payment' end$old$,
$new$case when o.mode='wholesale' and factory_agent_programme.wholesale_payment_readiness(o.mode,o.status,p.status,
      factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at)='ready_to_pay' then 'order_payment' end$new$);

create function factory_agent_programme.customer_referral_receipt(p_order uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select factory_agent_programme.referral_customer_order(o.id)
    || jsonb_build_object('product_subtotal',o.amount,'delivery_fee',f.delivery_fee,
      'payable_total',factory_agent_programme.order_payable(o.id,o.amount),
      'fulfilment',case when f.snapshot->>'method'='pickup' then f.snapshot
        else f.snapshot-'address'||jsonb_build_object('city',f.snapshot#>'{address,city}','postcode',f.snapshot#>'{address,postcode}') end,
      'payment_due_at',o.payment_due_at,'payment_expired_at',o.payment_expired_at,
      'confirmation_review_reason',o.confirmation_review_reason,'payment_readiness',payment.readiness,
      'can_submit_payment',payment.readiness='ready_to_pay',
      'payment_instructions',case when payment.readiness in ('ready_to_pay','under_review','paid') then o.payment_instructions end,
      'payment',history.items->0,'payment_history',history.items,
      'outstanding_amount',case when o.status in ('cancelled','expired','rejected') or p.status='verified' then 0
        else factory_agent_programme.order_payable(o.id,o.amount) end,
      'dispatch_number',d.dispatch_no,'dispatched_at',d.completed_at,
      'returns',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'status',e.status,'created_at',e.created_at,
        'reviewed_at',e.reviewed_at,'packs',(select sum(i.quantity) from factory_agent_programme.trade_event_items i where i.event_id=e.id))
        order by e.created_at,e.id) from factory_agent_programme.trade_events e where e.order_id=o.id and e.kind in ('return','refund')),'[]'))
  from factory_agent_programme.trade_orders o
  left join factory_agent_programme.trade_fulfilments f on f.order_id=o.id
  left join public.factory_finished_good_dispatches d on d.id=o.dispatch_id
  cross join lateral factory_agent_programme.agent_payment_evidence_history(o.programme_id,o.id,null) history(items)
  left join lateral (select history.items#>>'{0,status}' status) p on true
  cross join lateral (select factory_agent_programme.wholesale_payment_readiness('wholesale',o.status,p.status,
    factory_agent_programme.order_payable(o.id,o.amount),o.payment_instructions,o.payment_due_at) readiness) payment
  where o.id=p_order and o.mode='referral'
$$;

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_items jsonb;$old$,
$new$  v_items jsonb;
  v_member factory_agent_programme.agents;
  v_payment uuid;
  v_readiness jsonb;
  v_shipping jsonb;
  v_fulfilment jsonb;
  v_quote text:=p_data->>'quote_token';$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$p_action not in ('catalogue','submit','status','payment')$old$,
$new$p_action not in ('catalogue','quote','submit','status','payment','slip')$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  if p_action<>'catalogue' then$old$,
$new$  if p_action in ('submit','status','payment','slip') then$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  if p_action in ('status','payment') then$old$,
$new$  if p_action in ('status','payment','slip') then$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$    if p_action='payment' then
      perform 1 from factory_agent_programme.programmes where id=v_programme for update;$old$,
$new$    if p_action='slip' then
      v_payment:=(p_data->>'payment_id')::uuid;
      if not exists(select from factory_agent_programme.trade_payments p where p.programme_id=v_programme
        and p.order_id=v_order and p.id=v_payment) then raise exception using errcode='P0002',message='Payment slip unavailable.'; end if;
      return factory_agent_programme.read_payment_slip(v_programme,null,v_payment);
    end if;
    if p_action='payment' then
      perform 1 from factory_agent_programme.programmes where id=v_programme for update;
      if not exists(select from factory_agent_programme.trade_orders o where o.id=v_order
        and nullif(btrim(o.payment_instructions),'') is not null) then
        raise exception using errcode='PT409',message='Payment instructions are unavailable.',hint='storefront_setup_required';
      end if;$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$jsonb_build_object('reference',p_data->'reference','evidence',p_data->'evidence')$old$,
$new$jsonb_build_object('reference',p_data->'reference','evidence',p_data->'evidence')
        || case when p_data ? 'slip' then jsonb_build_object('slip',p_data->'slip') else '{}'::jsonb end$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$factory_agent_programme.referral_customer_order($old$,
$new$factory_agent_programme.customer_referral_receipt($new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$    perform factory_agent_programme.trade_require_membership(v_programme,v_link.agent_id,v_now);$old$,
$new$    v_member:=factory_agent_programme.trade_require_membership(v_programme,v_link.agent_id,v_now);$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  if v_policy.id is null or v_customer_id is null or v_terms.programme_id is null then
    raise exception using errcode='P0002',message='Storefront unavailable.';
  end if;

  if p_action='catalogue' then$old$,
$new$  v_readiness:=factory_agent_programme.storefront_readiness(v_programme,v_now);
  v_shipping:=factory_agent_programme.fulfilment_options(v_programme,null)-'addresses';
  if v_policy.id is null or v_customer_id is null or v_terms.programme_id is null then
    if p_action='catalogue' then
      return jsonb_build_object('status','setup_required','items','[]'::jsonb,'currency','MYR');
    end if;
    raise exception using errcode='PT409',message='This shop is not accepting orders yet.',hint='storefront_setup_required';
  end if;
  if p_action='quote' then
    return factory_agent_programme.customer_referral_quote(v_policy,v_member,p_slug,v_customer_id,
      v_terms.payment_instructions,p_data,v_now);
  end if;

  if p_action='catalogue' then$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$return jsonb_build_object('programme_name',v_policy.name,'currency','MYR','items',coalesce(($old$,
$new$return jsonb_build_object('programme_name',v_policy.name,'currency','MYR','fulfilment',v_shipping,
      'status',case when v_readiness->>'delivery_or_pickup'='true' and v_readiness->>'payment'='true' then 'ready' else 'setup_required' end,
      'items',coalesce(($new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$'sachets_per_pack',i.sku_snapshot->'sachets_per_pack') item$old$,
$new$'sku_code',i.sku_snapshot->>'code','sachets_per_pack',i.sku_snapshot->'sachets_per_pack',
          'grams_per_sachet',i.sku_snapshot->'grams_per_sachet') item$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_address := btrim(v_input->>'address');
  v_items := p_data->'items';$old$,
$new$  v_fulfilment:=p_data->'fulfilment';
  v_address := btrim(v_input->>'address');
  if v_fulfilment is not null then
    if v_fulfilment-array['method','address']<>'{}'::jsonb
      or coalesce(v_quote,'')!~'^[0-9a-f]{64}$' then
      raise exception using errcode='PT409',message='Review the latest checkout quote.',hint='checkout_quote_changed';
    end if;
    if v_fulfilment->>'method'='pickup' then v_address:='Self Pickup';
    else
      v_address:=concat_ws(', ',v_fulfilment#>>'{address,line1}',v_fulfilment#>>'{address,line2}',
        concat_ws(' ',v_fulfilment#>>'{address,postcode}',v_fulfilment#>>'{address,city}'),v_fulfilment#>>'{address,state}');
    end if;
  end if;
  v_items := p_data->'items';$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$    or jsonb_typeof(v_input->'address') is distinct from 'string' or coalesce(length(v_address),0) not between 5 and 500$old$,
$new$    or (v_fulfilment is null and jsonb_typeof(v_input->'address') is distinct from 'string')
    or coalesce(length(v_address),0) not between 5 and 500$new$);

select pg_temp.patch_customer_referral('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$jsonb_build_object('name',v_name,'email',v_email,'phone',v_phone,'address',v_address)));$old$,
$new$jsonb_build_object('name',v_name,'email',v_email,'phone',v_phone,'address',v_address))
    || case when v_fulfilment is not null then jsonb_build_object('fulfilment',v_fulfilment,'quote_token',v_quote)
        else '{}'::jsonb end);$new$);

revoke all on function factory_agent_programme.customer_referral_quote(factory_agent_programme.policies,
  factory_agent_programme.agents,text,uuid,text,jsonb,timestamptz),factory_agent_programme.customer_referral_receipt(uuid),
  factory_agent_programme.storefront_readiness(uuid,timestamptz)
from public,anon,authenticated,service_role;

-- Missing keys preserve the historical relationship between rank and rebate on published versions.
create function factory_agent_programme.qualifies_for_rank(p_mode text,p_settings jsonb)
returns boolean language sql immutable set search_path=pg_catalog,pg_temp as $$
  select p_mode in ('wholesale','consignment') or (p_mode='referral'
    and coalesce((p_settings->>'referral_rank_qualification')::boolean,(p_settings->>'referral_rebate')::boolean,false))
$$;

create function factory_agent_programme.rank_volume_by_channel(p_programme uuid,p_agent uuid,p_period date)
returns table(mode text,packs numeric) language sql stable set search_path=pg_catalog,pg_temp as $$
  select f.mode,sum(factory_agent_programme.qualifying_volume(f.quantity_packs,f.price_snapshot))
  from factory_agent_programme.trade_earnings f join factory_agent_programme.policies p on (p.programme_id,p.id)=(f.programme_id,f.policy_id)
  where f.programme_id=p_programme and f.agent_id=p_agent and f.quantity_packs>0 and f.net_product_amount>=0
    and f.eligible_at>=p_period::timestamp at time zone 'Asia/Kuala_Lumpur'
    and f.eligible_at<(p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur'
    and factory_agent_programme.qualifies_for_rank(f.mode,p.settings)
  group by f.mode
$$;

select pg_temp.patch_customer_referral('factory_agent_programme.defaults()',
$old$"wholesale_payment_deadline_hours":24,$old$,
$new$"wholesale_payment_deadline_hours":24,
    "referral_payment_deadline_hours":24,$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.validate_settings(jsonb)',
$old$p_settings-array['agent_referral','wholesale_payment_deadline_hours']$old$,
$new$p_settings-array['agent_referral','wholesale_payment_deadline_hours','referral_payment_deadline_hours','referral_rank_qualification']$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.validate_settings(jsonb)',
$old$ perform factory_agent_programme.validate_settings_v1(original);$old$,
$new$ if p_settings ? 'referral_rank_qualification' and jsonb_typeof(p_settings->'referral_rank_qualification') is distinct from 'boolean' then
   raise exception using errcode='22023',message='Choose whether Customer Referral counts towards rank.';
 end if;
 if p_settings ? 'referral_payment_deadline_hours' and not factory_agent_programme.valid_number(p_settings->'referral_payment_deadline_hours',1,168,0) then
   raise exception using errcode='22023',message='Enter a Customer Referral payment deadline between 1 and 168 whole hours.';
 end if;
 perform factory_agent_programme.validate_settings_v1(original);$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.earnings_source_lines(uuid,uuid,date,text)',
$old$factory_agent_programme.earnings_tier(f.settings,sum(factory_agent_programme.qualifying_volume(f.quantity_packs,f.price_snapshot)) over ())$old$,
$new$factory_agent_programme.earnings_tier(f.settings,(select coalesce(sum(r.packs),0)
             from factory_agent_programme.rank_volume_by_channel(p_programme,p_agent,p_period) r))$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.earnings_progress(uuid,uuid,date,timestamptz)',
$old$coalesce(sum(factory_agent_programme.qualifying_volume(l.quantity_packs,f.price_snapshot)),0) packs,$old$,
$new$(select coalesce(sum(r.packs),0) from factory_agent_programme.rank_volume_by_channel(p_programme,p_agent,p_period) r) packs,$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.agent_earnings_workspace(uuid,uuid,date,timestamptz)',
$old$  select l.mode,sum(factory_agent_programme.qualifying_volume(l.quantity_packs,f.price_snapshot)) packs
  from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,'rebate') l
  join factory_agent_programme.trade_earnings f on
    (f.programme_id,f.agent_id,f.source_id,f.mode)=(p_programme,p_agent,l.source_id,l.mode)
  group by l.mode$old$,
$new$  select * from factory_agent_programme.rank_volume_by_channel(p_programme,p_agent,p_period)$new$);

select pg_temp.patch_customer_referral('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
$old$rank_packs:=w+c+case when (pol.settings->>'referral_rebate')::boolean then r else 0 end;$old$,
$new$rank_packs:=w+c+case when factory_agent_programme.qualifies_for_rank('referral',pol.settings) then r else 0 end;$new$);

select pg_temp.patch_customer_referral('public.factory_agent_programme_payout_preview(uuid,uuid,text,integer,jsonb,text)',
$old$if not eligible then volume:=0;$old$,
$new$if not factory_agent_programme.qualifies_for_rank(p_channel,settings) then volume:=0;$new$);

-- New policy lines retain the exact monthly rank used at approval. Legacy statement JSON stays compatible.
select pg_temp.patch_customer_referral('factory_agent_programme.earnings_snapshot_v1(uuid,uuid,date,text)',
$old$select coalesce(jsonb_agg(to_jsonb(l) order by l.source_period nulls first,l.mode,l.source_id),'[]'::jsonb) from lines l;$old$,
$new$select coalesce(jsonb_agg(to_jsonb(l) || case when p.settings ? 'referral_rank_qualification'
      and l.line_type='qualified_sale' and l.rate_basis='monthly_volume' then jsonb_build_object('rank',
        factory_agent_programme.earnings_tier(p.settings,(select coalesce(sum(r.packs),0)
          from factory_agent_programme.rank_volume_by_channel(p_programme,p_agent,p_period) r))->>'name')
      else '{}'::jsonb end order by l.source_period nulls first,l.mode,l.source_id),'[]'::jsonb)
    from lines l left join factory_agent_programme.policies p on p.id=l.policy_id;$new$);
select pg_temp.patch_customer_referral('factory_agent_programme.reward_statement_evidence(uuid)',
$old$        factory_agent_programme.earnings_tier(l.settings,l.qualifying)->>'name'$old$,
$new$        coalesce(l.value->>'rank',factory_agent_programme.earnings_tier(l.settings,l.qualifying)->>'name')$new$);

create function factory_agent_programme.customer_referral_performance(p_programme uuid,p_agent uuid,p_period date)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
with months as materialized (
  select m::date as month from generate_series(p_period-interval '5 months',p_period,interval '1 month') m
), completed as materialized (
  select date_trunc('month',f.eligible_at at time zone 'Asia/Kuala_Lumpur')::date as month,
    sum(f.quantity_packs) packs,sum(f.net_product_amount) product_sales,
    sum(factory_agent_programme.settlement_line_amount('commission',f.quantity_packs,f.net_product_amount,(f.price_snapshot->>'unit_amount')::numeric)) commission
  from factory_agent_programme.trade_earnings f
  where f.programme_id=p_programme and f.agent_id=p_agent and f.mode='referral'
    and f.eligible_at>=(p_period-interval '5 months') at time zone 'Asia/Kuala_Lumpur'
    and f.eligible_at<(p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur'
  group by 1
), summary as (
  select coalesce(c.packs,0) packs,coalesce(c.product_sales,0) sales,coalesce(c.commission,0) qualified_commission
  from months m left join completed c using(month) where m.month=p_period
)
select jsonb_build_object('completed_packs',s.packs,'eligible_sales',s.sales,'qualified_commission',s.qualified_commission,
  'estimated_open_commission',(select coalesce(sum(factory_agent_programme.settlement_line_amount('commission',
      i.quantity,i.quantity*i.unit_price,(i.price_snapshot->>'unit_amount')::numeric)),0)
    from factory_agent_programme.trade_orders o join factory_agent_programme.trade_order_items i on i.order_id=o.id
    where o.programme_id=p_programme and o.agent_id=p_agent and o.mode='referral' and o.status in ('submitted','approved','dispatched')
      and o.created_at>=p_period::timestamp at time zone 'Asia/Kuala_Lumpur'
      and o.created_at<(p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur'),
  'shop_ready',(select count(*)=5 and bool_and(e.value='true'::jsonb)
    from jsonb_each(factory_agent_programme.storefront_readiness(p_programme,statement_timestamp())) e),
  'statement',(select factory_agent_programme.earnings_statement_json(st.id) from factory_agent_programme.earnings_statements st
    where (st.programme_id,st.agent_id,st.period_start,st.kind)=(p_programme,p_agent,p_period,'commission')
      and st.status in ('approved','settled')),
  'trend',(select jsonb_agg(jsonb_build_object('month',to_char(m.month,'YYYY-MM'),'packs',coalesce(c.packs,0),
    'sales',coalesce(c.product_sales,0)) order by m.month) from months m left join completed c using(month)),
  'recent_orders',(select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc),'[]') from (
    select o.id,o.number,o.status,o.created_at,o.quantity,coalesce(factory_agent_programme.order_payable(o.id,o.amount),o.amount) amount from factory_agent_programme.trade_orders o
    where o.programme_id=p_programme and o.agent_id=p_agent and o.mode='referral'
      and o.created_at>=p_period::timestamp at time zone 'Asia/Kuala_Lumpur'
      and o.created_at<(p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur'
    order by o.created_at desc,o.id desc limit 5
  ) r))
from summary s
$$;

select pg_temp.patch_customer_referral('factory_agent_programme.earnings_command(uuid,uuid,text,jsonb)',
$old$ return result||jsonb_build_object('policy_available'$old$,
$new$ if p_data->'referral_workspace'='true'::jsonb then
   result:=result||jsonb_build_object('customer_referral',factory_agent_programme.customer_referral_performance(p_programme,p_agent,period));
 end if;
 return result||jsonb_build_object('policy_available'$new$);

revoke all on function factory_agent_programme.qualifies_for_rank(text,jsonb),
  factory_agent_programme.rank_volume_by_channel(uuid,uuid,date),
  factory_agent_programme.customer_referral_performance(uuid,uuid,date)
from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
