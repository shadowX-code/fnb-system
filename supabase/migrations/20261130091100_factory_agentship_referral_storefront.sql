-- A retail checkout attributes one canonical Factory order and retains only a
-- digest of its customer-held lookup token. Buyer details stay on the private order.
create table factory_agent_programme.referral_checkouts (
  order_id uuid primary key references factory_agent_programme.trade_orders(id),
  programme_id uuid not null,
  agent_id uuid not null,
  request_id uuid not null,
  lookup_hash bytea not null check (octet_length(lookup_hash)=32),
  request_fingerprint bytea not null check (octet_length(request_fingerprint)=32),
  created_at timestamptz not null default clock_timestamp(),
  unique(programme_id,request_id),
  foreign key(programme_id,agent_id) references factory_agent_programme.referral_links(programme_id,agent_id),
  foreign key(programme_id,request_id) references factory_agent_programme.trade_orders(programme_id,submission_request)
);
create index referral_checkouts_attribution on factory_agent_programme.referral_checkouts(programme_id,agent_id,created_at desc);
create table factory_agent_programme.referral_write_windows (
  programme_id uuid not null references factory_agent_programme.programmes(id),
  scope_key text not null,
  window_start timestamptz not null,
  used integer not null check (used>0),
  primary key(programme_id,scope_key)
);
alter table factory_agent_programme.referral_checkouts enable row level security;
alter table factory_agent_programme.referral_write_windows enable row level security;
revoke all on factory_agent_programme.referral_checkouts,factory_agent_programme.referral_write_windows from public,anon,authenticated,service_role;

create function factory_agent_programme.referral_write_quota(p_programme uuid,p_code text,p_clock timestamptz)
returns boolean language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_scope text;
  v_count integer;
  v_limit integer;
  v_window timestamptz := date_trunc('minute',p_clock);
begin
  foreach v_scope in array array['programme',p_code] loop
    v_limit := case when v_scope='programme' then 120 else 15 end;
    insert into factory_agent_programme.referral_write_windows as w(programme_id,scope_key,window_start,used)
    values(p_programme,v_scope,v_window,1)
    on conflict(programme_id,scope_key) do update set window_start=excluded.window_start,
      used=case when w.window_start<excluded.window_start then 1 else w.used+1 end
    where w.window_start<excluded.window_start or w.used<v_limit returning used into v_count;
    if not found then return false; end if;
  end loop;
  return true;
end;
$$;

create function factory_agent_programme.referral_customer_order(p_order uuid)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('order_id',o.id,'order_no',o.number,'status',o.status,'total',o.amount,'currency','MYR',
    'created_at',o.created_at,'delivered_at',o.delivered_at,'payment_instructions',o.payment_instructions,
    'payment_status',coalesce(p.status,'unsubmitted'),
    'can_submit_payment',o.status='approved' and coalesce(p.status,'unsubmitted') not in ('submitted','verified'),
    'items',(select coalesce(jsonb_agg(jsonb_build_object('sku_id',i.sku_id,'name',i.price_snapshot#>>'{product,name}',
      'quantity',i.quantity,'unit_price',i.unit_price,'amount',i.quantity*i.unit_price) order by i.sku_id),'[]'::jsonb)
      from factory_agent_programme.trade_order_items i where i.order_id=o.id))
  from factory_agent_programme.trade_orders o
  left join lateral (select e.status from factory_agent_programme.trade_payments e where e.order_id=o.id
    order by e.submitted_at desc,e.id desc limit 1) p on true
  where o.id=p_order and o.mode='referral';
$$;

create function public.factory_agent_referral_storefront(p_slug text,p_code text,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_programme uuid;
  v_link factory_agent_programme.referral_links;
  v_policy factory_agent_programme.policies;
  v_checkout factory_agent_programme.referral_checkouts;
  v_terms factory_agent_programme.trade_terms;
  v_customer_id uuid;
  v_order uuid;
  v_request uuid;
  v_token text;
  v_token_hash bytea;
  v_input jsonb;
  v_input_hash bytea;
  v_name text;
  v_email text;
  v_phone text;
  v_address text;
  v_items jsonb;
begin
  if coalesce(p_code,'') !~ '^[a-f0-9]{32}$' or jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode='P0002',message='Storefront unavailable.';
  end if;
  if p_action is null or p_action not in ('catalogue','submit','status','payment') then
    raise exception using errcode='22023',message='Choose a supported storefront action.';
  end if;
  select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  select * into v_link from factory_agent_programme.referral_links where programme_id=v_programme and code=p_code;
  if not found then raise exception using errcode='P0002',message='Storefront unavailable.'; end if;

  if p_action<>'catalogue' then
    v_token := p_data->>'lookup_token';
    if coalesce(v_token,'') !~ '^[a-f0-9]{64}$' then raise exception using errcode='P0002',message='Order unavailable.'; end if;
    v_token_hash := extensions.digest(decode(v_token,'hex'),'sha256');
  end if;
  if p_action in ('status','payment') then
    v_order := (p_data->>'order_id')::uuid;
    if not exists (select 1 from factory_agent_programme.referral_checkouts c join factory_agent_programme.trade_orders o on o.id=c.order_id
      where c.order_id=v_order and c.programme_id=v_programme and c.agent_id=v_link.agent_id and c.lookup_hash=v_token_hash
        and o.programme_id=v_programme and o.agent_id=v_link.agent_id and o.mode='referral') then
      raise exception using errcode='P0002',message='Order unavailable.';
    end if;
    if p_action='payment' then
      perform 1 from factory_agent_programme.programmes where id=v_programme for update;
      if not factory_agent_programme.referral_write_quota(v_programme,p_code,v_now) then
        raise exception using errcode='PT429',message='Please wait before submitting more payment evidence.';
      end if;
      perform factory_agent_programme.trade_payment(v_programme,v_order,(p_data->>'request_id')::uuid,
        jsonb_build_object('reference',p_data->'reference','evidence',p_data->'evidence'));
    end if;
    return factory_agent_programme.referral_customer_order(v_order);
  end if;

  if p_action='submit' then
    v_request := (p_data->>'request_id')::uuid;
    if v_request is null then raise exception using errcode='22023',message='A checkout request ID is required.'; end if;
    -- Serialize the idempotency lookup with the canonical order submission.
    perform 1 from factory_agent_programme.programmes where id=v_programme for update;
    v_input_hash := extensions.digest((p_data - array['lookup_token','code','request_id'])::text,'sha256');
    select * into v_checkout from factory_agent_programme.referral_checkouts where programme_id=v_programme and request_id=v_request;
    if found then
      if v_checkout.agent_id<>v_link.agent_id or v_checkout.lookup_hash<>v_token_hash or v_checkout.request_fingerprint<>v_input_hash then
        raise exception using errcode='PT409',message='This checkout request was already used.';
      end if;
      return factory_agent_programme.referral_customer_order(v_checkout.order_id);
    end if;
  end if;

  begin
    perform factory_agent_programme.trade_require_membership(v_programme,v_link.agent_id,v_now);
  exception when insufficient_privilege then
    raise exception using errcode='P0002',message='Storefront unavailable.';
  end;
  v_policy := factory_agent_programme.applicable_policy(v_programme,v_now);
  select r.customer_id into v_customer_id from factory_agent_programme.referral_settings r
  join public.factory_customers c on c.id=r.customer_id and c.status='active' where r.programme_id=v_programme;
  select * into v_terms from factory_agent_programme.trade_terms where programme_id=v_programme;
  if v_policy.id is null or v_customer_id is null or v_terms.programme_id is null then
    raise exception using errcode='P0002',message='Storefront unavailable.';
  end if;

  if p_action='catalogue' then
    return jsonb_build_object('programme_name',v_policy.name,'currency','MYR','items',coalesce((
      select jsonb_agg(x.item order by x.title,x.sku_id) from (
        select jsonb_build_object('sku_id',i.sku_id,'name',i.sku_snapshot->>'name','unit_price',i.reference_price,
          'pack_size',nullif(btrim(concat_ws(' ',i.sku_snapshot->>'net_quantity',i.sku_snapshot->>'net_uom')),''),
          'sachets_per_pack',i.sku_snapshot->'sachets_per_pack') item,i.sku_id,i.sku_snapshot->>'name' title
        from factory_agent_programme.policy_products i join public.factory_finished_goods f on f.id=i.sku_id and f.status='active'
        cross join lateral (select factory_agent_programme.price_terms(v_policy.settings,i.overrides,i.reference_price,'referral') terms) price
        where i.policy_id=v_policy.id and i.reference_price>0 and price.terms->>'status'='priced'
          and (price.terms->>'unit_amount')::numeric<=i.reference_price
          and (p_slug<>'idamans' or (factory_agent_programme.is_idamans_retail_pack(f) and i.sku_snapshot->>'sachets_per_pack'='6'))
        order by title,i.sku_id limit 250
      ) x),'[]'::jsonb));
  end if;

  v_input := p_data->'customer';
  v_name := btrim(v_input->>'name');
  v_email := lower(btrim(v_input->>'email'));
  v_phone := nullif(btrim(v_input->>'phone'),'');
  v_address := btrim(v_input->>'address');
  v_items := p_data->'items';
  if jsonb_typeof(v_input) is distinct from 'object' or v_input - array['name','email','phone','address']<>'{}'
    or jsonb_typeof(v_input->'name') is distinct from 'string' or coalesce(length(v_name),0) not between 1 and 120
    or jsonb_typeof(v_input->'email') is distinct from 'string' or coalesce(length(v_email),0) not between 5 and 254
    or v_email!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or (v_phone is not null and v_phone !~ '^[+0-9() .-]{5,32}$')
    or jsonb_typeof(v_input->'address') is distinct from 'string' or coalesce(length(v_address),0) not between 5 and 500
    or jsonb_typeof(v_items) is distinct from 'array' then
    raise exception using errcode='22023',message='Enter valid buyer contact, delivery address and product lines.';
  end if;
  if jsonb_array_length(v_items) not between 1 and 50 or exists(select 1 from jsonb_array_elements(v_items) i
    where jsonb_typeof(i) is distinct from 'object' or i - array['sku_id','quantity']<>'{}'
      or coalesce(i->>'sku_id','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      or not factory_agent_programme.valid_number(i->'quantity',1,100000,0)) then
    raise exception using errcode='22023',message='Enter valid products and whole-pack quantities.';
  end if;
  if not factory_agent_programme.referral_write_quota(v_programme,p_code,v_now) then
    raise exception using errcode='PT429',message='Please wait before placing more checkout requests.';
  end if;
  v_order := factory_agent_programme.submit_trade(v_programme,v_link.agent_id,'referral',v_request,
    jsonb_build_object('items',v_items,'customer_id',v_customer_id,'customer_snapshot',
      jsonb_build_object('name',v_name,'email',v_email,'phone',v_phone,'address',v_address)));
  insert into factory_agent_programme.referral_checkouts(order_id,programme_id,agent_id,request_id,lookup_hash,request_fingerprint)
    values(v_order,v_programme,v_link.agent_id,v_request,v_token_hash,v_input_hash);
  insert into public.audit_logs(action,module,description,metadata)
    values('factory_referral_checkout_submitted','factory_agents','Referral order submitted',
      jsonb_build_object('programme_id',v_programme,'order_id',v_order,'agent_id',v_link.agent_id));
  return factory_agent_programme.referral_customer_order(v_order);
end;
$$;

revoke all on function factory_agent_programme.referral_write_quota(uuid,text,timestamptz),
  factory_agent_programme.referral_customer_order(uuid),public.factory_agent_referral_storefront(text,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_referral_storefront(text,text,text,jsonb) to service_role;
