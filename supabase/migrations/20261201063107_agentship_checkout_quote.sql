-- Quote and submit resolve the same sellable units and canonical price snapshots.
create function factory_agent_programme.checkout_lines(
  p_programme uuid, p_slug text, p_tier text, p_mode text, p_items jsonb, p_at timestamptz
) returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_record jsonb;
  v_snapshot jsonb;
  v_lines jsonb := '[]';
  v_sku public.factory_finished_goods;
  v_quantity integer;
  v_total integer := 0;
  v_amount numeric := 0;
  v_unit numeric;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode='22023',message='Select product lines.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception using errcode='22023',message='Use 1 to 50 product lines.';
  end if;
  if (select count(distinct value->>'sku_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then
    raise exception using errcode='22023',message='Each order line must use a distinct product.';
  end if;
  for v_record in select value from jsonb_array_elements(p_items) loop
    if not factory_agent_programme.valid_number(v_record->'quantity',1,100000,0) then
      raise exception using errcode='22023',message='Enter a positive whole-pack quantity for each product.';
    end if;
    v_quantity := (v_record->>'quantity')::int;
    select * into v_sku from public.factory_finished_goods where id=(v_record->>'sku_id')::uuid and status='active' for share;
    if not found then
      raise exception using errcode='P0002',message='An eligible retail pack is unavailable.';
    end if;
    v_snapshot := factory_agent_programme.resolve_price(p_programme,v_sku.id,p_mode,p_at,p_tier);
    if not coalesce(factory_agent_programme.sale_unit_available(p_slug,v_snapshot->'product',v_sku),false) then
      raise exception using errcode='P0002',message='The programme retail pack is unavailable.';
    end if;
    v_unit := case when p_mode='referral' then (v_snapshot->>'reference_price')::numeric
      else (v_snapshot->>'unit_amount')::numeric end;
    if p_mode='referral' and (coalesce(v_unit,0)<=0 or (v_snapshot->>'unit_amount')::numeric>v_unit) then
      raise exception using errcode='55000',message='The retail price and commission must be configured for checkout.';
    end if;
    v_amount := v_amount + v_quantity*v_unit;
    v_total := v_total + v_quantity;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('sku_id',v_sku.id,'quantity',v_quantity,
      'unit_price',v_unit,'price_snapshot',v_snapshot));
  end loop;
  return jsonb_build_object('items',v_lines,'quantity',v_total,'amount',v_amount);
end;
$$;

create function factory_agent_programme.checkout_customer(p_customer uuid)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  perform 1 from public.factory_customers where id=p_customer and status='active' for share;
  if not found then
    raise exception using errcode='PT409',message='Link an active Factory Customer before placing this transaction.',
      hint='checkout_customer_required';
  end if;
end;
$$;

create function factory_agent_programme.checkout_token(
  p_policy factory_agent_programme.policies, p_agent factory_agent_programme.agents,
  p_mode text, p_lines jsonb, p_instructions text, p_at timestamptz
) returns text language sql stable set search_path=pg_catalog,pg_temp as $$
select encode(sha256(convert_to(jsonb_build_object(
  'policy_id',p_policy.id,'policy_revision',p_policy.revision,'mode',p_mode,'customer_id',p_agent.customer_id,
  'agreement_id',(factory_agent_programme.required_agreement(p_agent.programme_id,p_agent.id,p_at)).id,
  'instructions',p_instructions,'consignment_limit',case when p_mode='consignment' then p_agent.consignment_limit_packs end,
  'items',(select jsonb_agg(jsonb_set(item,'{price_snapshot}',(item->'price_snapshot')-'priced_at') order by item->>'sku_id')
    from jsonb_array_elements(p_lines) item)
)::text,'UTF8')),'hex');
$$;

create function factory_agent_programme.checkout_quote(p_programme uuid, p_slug text, p_agent uuid, p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_policy factory_agent_programme.policies;
  v_agent factory_agent_programme.agents;
  v_mode text := p_data->>'mode';
  v_quote jsonb;
  v_instructions text;
begin
  if v_mode is null or v_mode not in ('wholesale','consignment') then
    raise exception using errcode='22023',message='Choose wholesale or consignment.';
  end if;
  v_agent := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
  v_policy := factory_agent_programme.applicable_policy(p_programme,v_now);
  if v_policy.id is null then raise exception using errcode='P0002',message='No programme policy applies.'; end if;
  perform factory_agent_programme.checkout_customer(v_agent.customer_id);
  v_quote := factory_agent_programme.checkout_lines(p_programme,p_slug,v_agent.tier_key,v_mode,p_data->'items',v_now);
  if v_mode='consignment' then
    perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,(v_quote->>'quantity')::int,v_now);
  end if;
  select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  return jsonb_build_object(
    'items',(select jsonb_agg(item - 'price_snapshot') from jsonb_array_elements(v_quote->'items') item),
    'quantity',v_quote->'quantity','amount',v_quote->'amount',
    'rank',v_quote#>>'{items,0,price_snapshot,tier,name}',
    'settlement_cycle',case when v_mode='consignment' then v_policy.settings->>'settlement_cycle' end,
    'payment_instructions',case when v_mode='wholesale' then v_instructions end,
    'minimum_wholesale_packs', v_policy.settings->'minimum_wholesale_packs',
    'policy_version',v_policy.version,'policy_revision',v_policy.revision,
    'token',factory_agent_programme.checkout_token(v_policy,v_agent,v_mode,v_quote->'items',v_instructions,v_now)
  );
end;
$$;

revoke all on function factory_agent_programme.checkout_lines(uuid,text,text,text,jsonb,timestamptz),
  factory_agent_programme.checkout_customer(uuid),
  factory_agent_programme.checkout_token(factory_agent_programme.policies,factory_agent_programme.agents,text,jsonb,text,timestamptz),
  factory_agent_programme.checkout_quote(uuid,text,uuid,jsonb)
from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION factory_agent_programme.submit_trade(p_programme uuid, p_agent uuid, p_mode text, p_request uuid, p_input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_agent factory_agent_programme.agents;
  v_policy factory_agent_programme.policies;
  v_order factory_agent_programme.trade_orders;
  v_existing factory_agent_programme.trade_orders;
  v_now timestamptz;
  v_customer uuid;
  v_instructions text;
  v_quote jsonb;
  v_lines jsonb;
  v_total integer;
  v_amount numeric;
  v_slug text;
begin
  if p_request is null or p_mode not in ('wholesale','consignment','referral') then
    raise exception using errcode='22023',message='Select a valid request ID, transaction type and product lines.';
  end if;
  select slug into v_slug from factory_agent_programme.programmes where id=p_programme for update;
  if not found then raise exception using errcode='P0002',message='Programme unavailable.'; end if;
  v_now := clock_timestamp();
  v_agent := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
  select * into v_existing from factory_agent_programme.trade_orders
    where programme_id=p_programme and submission_request=p_request;
  if found then
    if v_existing.agent_id<>p_agent or v_existing.mode<>p_mode or v_existing.submission_input<>p_input then
      raise exception using errcode='55000',message='The request ID has already been used.';
    end if;
    return v_existing.id;
  end if;
  v_policy := factory_agent_programme.applicable_policy(p_programme,v_now);
  if v_policy.id is null then raise exception using errcode='P0002',message='No programme policy applies.'; end if;
  v_customer := case when p_mode='referral' then (p_input->>'customer_id')::uuid else v_agent.customer_id end;
  perform factory_agent_programme.checkout_customer(v_customer);
  if p_mode='referral' and (jsonb_typeof(p_input->'customer_snapshot') is distinct from 'object'
     or octet_length((p_input->'customer_snapshot')::text)>4000) then
    raise exception using errcode='22023',message='Enter a retail checkout contact and delivery address.';
  end if;
  select payment_instructions into v_instructions from factory_agent_programme.trade_terms where programme_id=p_programme;
  begin
    v_quote := factory_agent_programme.checkout_lines(p_programme,v_slug,v_agent.tier_key,p_mode,p_input->'items',v_now);
  exception when no_data_found then
    if not (p_input ? 'quote_token') then raise; end if;
    raise exception using errcode='PT409',message='An eligible product changed. Review the refreshed cart.',
      hint='checkout_quote_changed';
  end;
  v_lines := v_quote->'items';
  v_total := (v_quote->>'quantity')::int;
  v_amount := (v_quote->>'amount')::numeric;
  if p_input ? 'quote_token' and (p_input->>'quote_token' is distinct from
    factory_agent_programme.checkout_token(v_policy,v_agent,p_mode,v_lines,v_instructions,v_now)) then
    raise exception using errcode='PT409',message='Your pricing or programme terms changed. Review them before submitting.',
      hint='checkout_quote_changed';
  end if;
  if p_mode='wholesale' and v_total<(v_policy.settings->>'minimum_wholesale_packs')::int then
    raise exception using errcode='22023',message=format('The minimum wholesale order is %s packs.',v_policy.settings->>'minimum_wholesale_packs');
  end if;
  if p_mode='consignment' then
    perform factory_agent_programme.trade_check_consignment(v_agent,v_policy,v_total,v_now);
  end if;
  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,customer_snapshot,mode,number,
    policy_id,quantity,amount,payment_instructions,submission_request,submission_input,created_at,updated_at)
  values(p_programme,p_agent,v_customer,case when p_mode='referral' then p_input->'customer_snapshot' end,p_mode,
    case p_mode when 'consignment' then 'AG-C-' else 'AG-W-' end || nextval('factory_agent_programme.trade_order_number'),
    v_policy.id,v_total,v_amount,v_instructions,p_request,p_input,v_now,v_now) returning * into v_order;
  insert into factory_agent_programme.trade_order_items(order_id,sku_id,quantity,unit_price,price_snapshot)
    select v_order.id,r.sku_id,r.quantity,r.unit_price,r.price_snapshot
    from jsonb_to_recordset(v_lines) r(sku_id uuid,quantity int,unit_price numeric,price_snapshot jsonb);
  return v_order.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.factory_agentship_portal(p_slug text, p_issuer text, p_subject text, p_email text, p_scope text, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_programme uuid;
  v_session jsonb;
  v_agent uuid;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode='22023',message='Check the request fields.';
  end if;

  -- Write commands and membership/policy administration take the same programme lock.
  if p_scope in ('trade','earnings') and p_action not in (
    'order_list','order_detail','consignment_list','consignment_detail','consignment_settlement_list',
    'consignment_settlement_detail','trade_payment_instructions','earnings_dashboard','earnings_statement','simulate'
  ) then
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug for update;
  else
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  end if;
  if v_programme is null then raise exception using errcode='P0002',message='Programme unavailable.'; end if;

  v_session := public.factory_agent_portal_v1(p_slug,p_issuer,p_subject,p_email,'session');
  if v_session->>'state' is distinct from 'active' then
    raise exception using errcode='42501',message='An active membership and current agreement acceptance are required.';
  end if;
  v_agent := (v_session->>'agent_id')::uuid;

  if p_scope='workspace' and p_action='overview' and p_data='{}'::jsonb then
    return jsonb_build_object(
      'trade',factory_agent_programme.trade_command(v_programme,v_agent,'trade_overview','{}'),
      'earnings',factory_agent_programme.earnings_command(v_programme,v_agent,'earnings_dashboard','{}')
    );
  elsif p_scope='trade' and p_action='checkout_quote' then
    return factory_agent_programme.checkout_quote(v_programme,p_slug,v_agent,p_data);
  elsif p_scope='trade' and p_action in (
    'order_list','order_detail','retail_submit','order_submit','order_payment','order_cancel','order_return_request',
    'consignment_list','consignment_detail','consignment_request','consignment_cancel','consignment_receive','consignment_sale_declare',
    'consignment_disposition_request','consignment_settlement_list','consignment_settlement_detail',
    'consignment_settlement_payment','trade_payment_instructions'
  ) then
    return factory_agent_programme.trade_command(v_programme,v_agent,p_action,p_data);
  elsif p_scope='earnings' and p_action in ('earnings_dashboard','earnings_statement','referral_link','notification_read','agent_invitation','simulate') then
    return factory_agent_programme.earnings_command(v_programme,v_agent,p_action,p_data);
  end if;
  raise exception using errcode='22023',message='Choose an available Agent Portal action.';
end;
$function$;

-- Older portal versions and staff calls retain their original submission payload.
do $$
declare
  definition text := pg_get_functiondef('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamptz)'::regprocedure);
  original text := $old$p_request,jsonb_build_object('items',p_data->'items'));$old$;
  updated text := $new$p_request,jsonb_build_object('items',p_data->'items') ||
        case when p_data ? 'quote_token' then jsonb_build_object('quote_token',p_data->'quote_token') else '{}'::jsonb end);$new$;
begin
  if position(original in definition)=0 then raise exception 'Checkout submission contract changed'; end if;
  execute replace(definition,original,updated);
end;
$$;
