-- The Agent Programme owns commercial policy, while Factory/People retain master data.
create schema factory_agent_programme;
revoke all on schema factory_agent_programme from public, anon, authenticated, service_role;

insert into public.permissions (code, module, description) values
  ('factory_agent_programme.view', 'Agent Programme', 'View Factory Agent Programme settings and price previews.'),
  ('factory_agent_programme.manage', 'Agent Programme', 'Create programmes and save or publish commercial policy.')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p
where lower(r.name) in ('owner', 'admin') and p.code in ('factory_agent_programme.view', 'factory_agent_programme.manage')
on conflict do nothing;

create table factory_agent_programme.programmes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(slug) <= 60)
);

create table factory_agent_programme.policies (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references factory_agent_programme.programmes(id),
  version integer not null check (version > 0),
  revision integer not null default 1 check (revision > 0),
  name text not null check (length(btrim(name)) between 1 and 120),
  legal_entity_id uuid references public.legal_entities(id),
  effective_from date,
  settings jsonb not null,
  operator_snapshot jsonb,
  published_at timestamptz,
  published_by uuid references public.employees(id),
  unique (programme_id, version),
  check (
    (published_at is null and published_by is null and operator_snapshot is null)
    or (published_at is not null and published_by is not null and operator_snapshot is not null
        and effective_from is not null and legal_entity_id is not null)
  )
);

create unique index agent_programme_one_draft on factory_agent_programme.policies(programme_id) where published_at is null;
create unique index agent_programme_effective_date on factory_agent_programme.policies(programme_id, effective_from) where published_at is not null;

create table factory_agent_programme.policy_products (
  policy_id uuid not null references factory_agent_programme.policies(id),
  sku_id uuid not null references public.factory_finished_goods(id),
  sku_snapshot jsonb not null,
  reference_price numeric(12,2),
  overrides jsonb not null,
  primary key (policy_id, sku_id)
);

-- Agent accounts are programme relationships to Factory customers. The portal
-- subject mapping belongs to the programme and never links to employee or Crew access.
create table factory_agent_programme.agents (
  programme_id uuid not null references factory_agent_programme.programmes(id),
  id uuid not null default gen_random_uuid(),
  customer_id uuid not null references public.factory_customers(id),
  status text not null default 'active' check (status in ('active', 'disabled')),
  tier_key text,
  consignment_approval text not null default 'pending' check (consignment_approval in ('pending', 'approved', 'declined')),
  primary key (programme_id, id),
  unique (programme_id, customer_id)
);

create table factory_agent_programme.portal_members (
  programme_id uuid not null,
  agent_id uuid not null,
  issuer text not null check (btrim(issuer) <> ''),
  subject text not null check (btrim(subject) <> ''),
  enabled boolean not null default false,
  primary key (programme_id, issuer, subject),
  foreign key (programme_id, agent_id) references factory_agent_programme.agents(programme_id, id)
);

alter table factory_agent_programme.programmes enable row level security;
alter table factory_agent_programme.policies enable row level security;
alter table factory_agent_programme.policy_products enable row level security;
alter table factory_agent_programme.agents enable row level security;
alter table factory_agent_programme.portal_members enable row level security;
revoke all on all tables in schema factory_agent_programme from public, anon, authenticated, service_role;

create function factory_agent_programme.require_admin(p_manage boolean)
returns uuid language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare v_employee uuid;
begin
  select id into v_employee from public.employees where auth_user_id = auth.uid()
    and enable_system_login and access_state = 'active' and coalesce(is_active, true);
  if v_employee is null or not public.current_user_has_permission('factory_agent_programme.view')
    or (p_manage and not public.current_user_has_permission('factory_agent_programme.manage')) then
    raise exception using errcode = '42501', message = 'Agent Programme access is required.';
  end if;
  return v_employee;
end;
$$;

create function factory_agent_programme.defaults()
returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$
  select '{
    "defaults": {
      "wholesale": {"kind":"percentage","value":30},
      "consignment": {"kind":"percentage","value":25},
      "referral": {"kind":"percentage","value":20}
    },
    "minimum_wholesale_packs":10,
    "consignment_eligibility":"approved_only",
    "settlement_cycle":"weekly",
    "referral_rebate":false,
    "tiers":[
      {"key":"starter","name":"Starter","minimum_packs":0,"rebate_percent":0,"consignment_limit_packs":0},
      {"key":"silver","name":"Silver","minimum_packs":50,"rebate_percent":2,"consignment_limit_packs":0},
      {"key":"gold","name":"Gold","minimum_packs":200,"rebate_percent":4,"consignment_limit_packs":0},
      {"key":"platinum","name":"Platinum","minimum_packs":500,"rebate_percent":6,"consignment_limit_packs":0}
    ],
    "products":[]
  }'::jsonb;
$$;

create function factory_agent_programme.valid_number(p_value jsonb, p_min numeric, p_max numeric, p_scale integer)
returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when jsonb_typeof(p_value) = 'number' then
    (p_value #>> '{}')::numeric between p_min and p_max
    and round((p_value #>> '{}')::numeric, p_scale) = (p_value #>> '{}')::numeric
  else false end;
$$;

create function factory_agent_programme.validate_rule(p_rule jsonb)
returns void language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if jsonb_typeof(p_rule) is distinct from 'object' or p_rule - array['kind','value'] <> '{}'::jsonb
    or coalesce(p_rule->>'kind', '') not in ('percentage','fixed')
    or not factory_agent_programme.valid_number(p_rule->'value', 0,
      case when p_rule->>'kind' = 'percentage' then 100 else 9999999999.99 end,
      case when p_rule->>'kind' = 'percentage' then 4 else 2 end) then
    raise exception using errcode = '22023', message = 'Enter a valid percentage or MYR amount for every pricing rule.';
  end if;
end;
$$;

create function factory_agent_programme.validate_settings(p_settings jsonb)
returns void language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  v_mode text;
  v_tier jsonb;
  v_product jsonb;
begin
  if jsonb_typeof(p_settings) is distinct from 'object'
    or p_settings - array['defaults','minimum_wholesale_packs','consignment_eligibility','settlement_cycle','referral_rebate','tiers','products'] <> '{}'::jsonb
    or jsonb_typeof(p_settings->'defaults') is distinct from 'object'
    or (p_settings->'defaults') - array['wholesale','consignment','referral'] <> '{}'::jsonb
    or not factory_agent_programme.valid_number(p_settings->'minimum_wholesale_packs', 1, 2147483647, 0)
    or coalesce(p_settings->>'consignment_eligibility','') not in ('disabled','approved_only')
    or coalesce(p_settings->>'settlement_cycle','') not in ('weekly','fortnightly','monthly')
    or jsonb_typeof(p_settings->'referral_rebate') is distinct from 'boolean'
    or jsonb_typeof(p_settings->'tiers') is distinct from 'array'
    or jsonb_typeof(p_settings->'products') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Complete the programme defaults, tiers and eligible product settings.';
  end if;

  foreach v_mode in array array['wholesale','consignment','referral'] loop
    perform factory_agent_programme.validate_rule(p_settings->'defaults'->v_mode);
  end loop;

  for v_tier in select value from jsonb_array_elements(p_settings->'tiers') loop
    if jsonb_typeof(v_tier) is distinct from 'object'
      or v_tier - array['key','name','minimum_packs','rebate_percent','consignment_limit_packs'] <> '{}'::jsonb
      or coalesce(v_tier->>'key','') !~ '^[a-z0-9_-]{1,64}$'
      or jsonb_typeof(v_tier->'name') is distinct from 'string'
      or length(btrim(v_tier->>'name')) not between 1 and 80
      or not factory_agent_programme.valid_number(v_tier->'minimum_packs', 0, 2147483647, 0)
      or not factory_agent_programme.valid_number(v_tier->'rebate_percent', 0, 100, 4)
      or not factory_agent_programme.valid_number(v_tier->'consignment_limit_packs', 0, 2147483647, 0) then
      raise exception using errcode = '22023', message = 'Each tier needs a name, a whole-pack threshold and limit, and a rebate percentage from 0 to 100.';
    end if;
  end loop;

  if not exists (select from jsonb_array_elements(p_settings->'tiers') t where (t->>'minimum_packs')::numeric = 0)
    or exists (
      select from jsonb_array_elements(p_settings->'tiers') t
      having count(*) <> count(distinct t->>'key')
        or count(*) <> count(distinct lower(btrim(t->>'name')))
        or count(*) <> count(distinct (t->>'minimum_packs')::numeric)
    ) then
    raise exception using errcode = '22023', message = 'Use unique tier names and thresholds, including one tier starting at 0 packs.';
  end if;

  for v_product in select value from jsonb_array_elements(p_settings->'products') loop
    if jsonb_typeof(v_product) is distinct from 'object'
      or v_product - array['sku_id','reference_price','overrides'] <> '{}'::jsonb
      or coalesce(v_product->>'sku_id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or not exists (select from public.factory_finished_goods where id = (v_product->>'sku_id')::uuid)
      or (v_product->>'reference_price' is not null
        and not factory_agent_programme.valid_number(v_product->'reference_price', 0.01, 9999999999.99, 2))
      or jsonb_typeof(v_product->'overrides') is distinct from 'object'
      or (v_product->'overrides') - array['wholesale','consignment','referral'] <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'Select a Factory product and enter a valid reference price if one is supplied.';
    end if;
    for v_mode in select jsonb_object_keys(v_product->'overrides') loop
      perform factory_agent_programme.validate_rule(v_product->'overrides'->v_mode);
    end loop;
  end loop;

  if exists (select from jsonb_array_elements(p_settings->'products') p group by p->>'sku_id' having count(*) > 1) then
    raise exception using errcode = '22023', message = 'Each eligible product can appear only once.';
  end if;
end;
$$;

create function factory_agent_programme.published_immutable()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_table_name = 'policy_products' then
    if tg_op = 'INSERT' and not exists (
      select from factory_agent_programme.policies where id = new.policy_id and published_at is not null
    ) then return new; end if;
    raise exception using errcode = '55000', message = 'Published programme product evidence is immutable.';
  end if;
  if old.published_at is not null then
    raise exception using errcode = '55000', message = 'Published programme policy evidence is immutable.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger agent_programme_published_policy_immutable
before update or delete on factory_agent_programme.policies
for each row execute function factory_agent_programme.published_immutable();

create trigger agent_programme_published_product_immutable
before insert or update or delete on factory_agent_programme.policy_products
for each row execute function factory_agent_programme.published_immutable();

create function factory_agent_programme.business_day(p_at timestamptz)
returns date language sql immutable set search_path = pg_catalog, pg_temp as $$
  select (p_at at time zone 'Asia/Kuala_Lumpur')::date;
$$;

create function public.factory_agent_programme_admin_read()
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare v_today date := factory_agent_programme.business_day(statement_timestamp());
begin
  perform factory_agent_programme.require_admin(false);
  return jsonb_build_object(
    'today', v_today,
    'programmes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'slug', g.slug,
        'policies', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('product_snapshots', coalesce((
          select jsonb_agg(sku_snapshot order by sku_id) from factory_agent_programme.policy_products
          where policy_id = p.id
        ), '[]'::jsonb)) order by p.version desc)
          from factory_agent_programme.policies p where p.programme_id = g.id), '[]'::jsonb)
      ) order by g.slug) from factory_agent_programme.programmes g
    ), '[]'::jsonb),
    'operators', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'name', coalesce(display_name, legal_company_name), 'active', is_active)
        order by coalesce(display_name, legal_company_name), id) from public.legal_entities
      where is_active or id in (select legal_entity_id from factory_agent_programme.policies)
    ), '[]'::jsonb),
    'skus', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'name', product_name, 'code', product_code, 'active', status = 'active')
        order by product_name, product_code, id) from public.factory_finished_goods
      where status = 'active' or id in (
        select (item->>'sku_id')::uuid from factory_agent_programme.policies p
        cross join lateral jsonb_array_elements(p.settings->'products') item
      )
    ), '[]'::jsonb)
  );
end;
$$;

create function public.factory_agent_programme_admin_save(
  p_action text, p_programme_id uuid default null, p_policy_id uuid default null,
  p_revision integer default null, p_payload jsonb default '{}'::jsonb
)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_actor uuid := factory_agent_programme.require_admin(true);
  v_programme uuid := p_programme_id;
  v_policy factory_agent_programme.policies;
  v_latest factory_agent_programme.policies;
  v_now timestamptz;
  v_today date;
  v_operator jsonb;
  v_name text;
  v_slug text;
  v_entity uuid;
  v_date date;
  v_settings jsonb;
begin
  if p_action is null or p_action not in ('start','save','publish') then
    raise exception using errcode = '22023', message = 'Choose a valid programme action.';
  end if;
  if p_action = 'start' and v_programme is null then
    v_slug := lower(btrim(p_payload->>'slug'));
    v_name := btrim(p_payload->>'name');
    if coalesce(v_slug,'') !~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' or length(v_slug) > 60
      or coalesce(length(v_name),0) not between 1 and 120 then
      raise exception using errcode = '22023', message = 'Enter a programme name and a code using letters, numbers and single hyphens.';
    end if;
    insert into factory_agent_programme.programmes(slug) values (v_slug)
      on conflict (slug) do nothing returning id into v_programme;
    if v_programme is null then
      raise exception using errcode = '23505', message = 'This programme code is already in use.';
    end if;
  end if;

  -- Serialize draft creation, edits and publication for the same programme.
  perform 1 from factory_agent_programme.programmes where id = v_programme for update;
  if not found then raise exception using errcode = '22023', message = 'Programme unavailable.'; end if;
  select * into v_latest from factory_agent_programme.policies
    where programme_id = v_programme and published_at is not null order by version desc limit 1;

  if p_action = 'start' then
    select * into v_policy from factory_agent_programme.policies where programme_id = v_programme and published_at is null;
    if found then return v_policy.id; end if;
    insert into factory_agent_programme.policies(programme_id, version, name, legal_entity_id, settings)
    values (v_programme, coalesce(v_latest.version,0) + 1, coalesce(v_latest.name,v_name),
      v_latest.legal_entity_id, coalesce(v_latest.settings,factory_agent_programme.defaults()))
    returning * into v_policy;
  else
    select * into v_policy from factory_agent_programme.policies where programme_id = v_programme and id = p_policy_id;
    if not found or p_revision is null then
      raise exception using errcode = '22023', message = 'Policy unavailable. Reload Programme Settings.';
    end if;
    if p_action = 'publish' and v_policy.published_at is not null and v_policy.revision = p_revision then
      return v_policy.id;
    end if;
    if v_policy.published_at is not null or v_policy.revision <> p_revision then
      raise exception using errcode = '55000', message = 'This draft changed. Reload Programme Settings before continuing.';
    end if;

    if p_action = 'save' then
      v_name := btrim(p_payload->>'name');
      v_entity := (p_payload->>'legal_entity_id')::uuid;
      v_date := (p_payload->>'effective_from')::date;
      v_settings := p_payload->'settings';
      if coalesce(length(v_name),0) not between 1 and 120
        or (v_date is not null and not isfinite(v_date)) then
        raise exception using errcode = '22023', message = 'Enter a programme name and a valid effective date.';
      end if;
      if v_entity is not null and not exists (select from public.legal_entities where id = v_entity) then
        raise exception using errcode = '22023', message = 'Select an operating Legal Entity.';
      end if;
      perform factory_agent_programme.validate_settings(v_settings);
      if (v_policy.name, v_policy.legal_entity_id, v_policy.effective_from, v_policy.settings)
        is not distinct from (v_name, v_entity, v_date, v_settings) then return v_policy.id; end if;
      update factory_agent_programme.policies set name = v_name, legal_entity_id = v_entity, effective_from = v_date,
        settings = v_settings, revision = revision + 1 where id = v_policy.id returning * into v_policy;
    else
      v_now := clock_timestamp();
      v_today := factory_agent_programme.business_day(v_now);
      if v_policy.effective_from is null or v_policy.effective_from < v_today
        or v_policy.effective_from <= v_latest.effective_from then
        raise exception using errcode = '22023', message = 'Choose today or a future effective date after the latest published policy.';
      end if;
      select jsonb_build_object('id', id, 'name', coalesce(display_name, legal_company_name),
        'legal_company_name', legal_company_name, 'registration_no', company_registration_no)
      into v_operator from public.legal_entities where id = v_policy.legal_entity_id and is_active for share;
      if v_operator is null then
        raise exception using errcode = '22023', message = 'Select an active operating Legal Entity before publishing.';
      end if;
      if jsonb_array_length(v_policy.settings->'products') = 0 then
        raise exception using errcode = '22023', message = 'Select at least one eligible product before publishing.';
      end if;
      -- Lock the canonical SKU rows while validating and snapshotting the catalogue.
      perform 1 from public.factory_finished_goods
      where id in (select (i->>'sku_id')::uuid from jsonb_array_elements(v_policy.settings->'products') i)
      order by id for share;
      if exists (
        select from jsonb_array_elements(v_policy.settings->'products') i
        left join public.factory_finished_goods s on s.id = (i->>'sku_id')::uuid
        where s.status is distinct from 'active'
      ) then
        raise exception using errcode = '22023', message = 'Remove inactive products before publishing.';
      end if;
      if exists (
        select from jsonb_array_elements(v_policy.settings->'products') i
        cross join unnest(array['wholesale','consignment','referral']) as m(mode)
        where i->>'reference_price' is null
          and coalesce(i->'overrides'->m.mode, v_policy.settings->'defaults'->m.mode)->>'kind' = 'percentage'
          and (m.mode <> 'consignment' or v_policy.settings->>'consignment_eligibility' <> 'disabled')
      ) then
        raise exception using errcode = '22023', message = 'Add a reference price to each product using a percentage rule.';
      end if;
      if exists (
        select from factory_agent_programme.agents a where a.programme_id = v_programme and a.status = 'active'
          and a.tier_key is not null and not exists (
            select from jsonb_array_elements(v_policy.settings->'tiers') t where t->>'key' = a.tier_key
          )
      ) then
        raise exception using errcode = '22023', message = 'A tier assigned to an active agent cannot be removed.';
      end if;
      insert into factory_agent_programme.policy_products(policy_id, sku_id, sku_snapshot, reference_price, overrides)
      select v_policy.id, s.id, jsonb_build_object('id', s.id, 'name', s.product_name, 'code', s.product_code, 'uom', s.uom),
        (i->>'reference_price')::numeric, i->'overrides'
      from jsonb_array_elements(v_policy.settings->'products') i
      join public.factory_finished_goods s on s.id = (i->>'sku_id')::uuid;
      update factory_agent_programme.policies set published_at = v_now, published_by = v_actor, operator_snapshot = v_operator
        where id = v_policy.id returning * into v_policy;
    end if;
  end if;

  insert into public.audit_logs(action, module, user_id, description, metadata)
  values ('factory_agent_programme_' || p_action, 'factory_agent_programme', auth.uid(), v_policy.name,
    jsonb_build_object('programme_id', v_programme, 'policy_id', v_policy.id, 'version', v_policy.version,
      'revision', v_policy.revision, 'effective_from', v_policy.effective_from, 'actor_employee_id', v_actor));
  return v_policy.id;
end;
$$;

-- Trusted callers must supply the transaction's server-owned time and tier.
-- This function prices a line. It does not grant a transaction mode to an agent.
create function factory_agent_programme.resolve_price(
  p_programme_id uuid, p_sku_id uuid, p_mode text, p_at timestamptz, p_tier_key text
)
returns jsonb language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  v_policy factory_agent_programme.policies;
  v_product factory_agent_programme.policy_products;
  v_tier jsonb;
  v_rule jsonb;
  v_source text;
  v_amount numeric;
begin
  if p_at is null or p_mode is null or p_mode not in ('wholesale','consignment','referral') then
    raise exception using errcode = '22023', message = 'Choose a valid pricing mode and effective time.';
  end if;
  select * into v_policy from factory_agent_programme.policies
  where programme_id = p_programme_id and published_at <= p_at
    and effective_from <= factory_agent_programme.business_day(p_at)
  order by effective_from desc limit 1;
  if not found then raise exception using errcode = 'P0002', message = 'No published policy applies at the selected time.'; end if;
  if p_mode = 'consignment' and v_policy.settings->>'consignment_eligibility' = 'disabled' then
    raise exception using errcode = '22023', message = 'Consignment is disabled by this policy.';
  end if;
  select * into v_product from factory_agent_programme.policy_products where policy_id = v_policy.id and sku_id = p_sku_id;
  if not found then raise exception using errcode = 'P0002', message = 'The product is not eligible under this policy.'; end if;
  select t into v_tier from jsonb_array_elements(v_policy.settings->'tiers') t
  where (p_tier_key is null and (t->>'minimum_packs')::numeric = 0) or t->>'key' = p_tier_key;
  if not found then raise exception using errcode = '22023', message = 'The tier is unavailable under this policy.'; end if;

  v_rule := v_product.overrides->p_mode;
  v_source := case when v_rule is null then 'programme_default' else 'product_override' end;
  v_rule := coalesce(v_rule, v_policy.settings->'defaults'->p_mode);
  v_amount := (v_rule->>'value')::numeric;
  if v_rule->>'kind' = 'percentage' then
    v_amount := v_product.reference_price * case when p_mode = 'referral' then v_amount / 100 else 1 - v_amount / 100 end;
  end if;

  return jsonb_build_object(
    'snapshot_version', 1, 'programme_id', p_programme_id, 'programme_name', v_policy.name,
    'policy_id', v_policy.id, 'policy_version', v_policy.version,
    'effective_from', v_policy.effective_from, 'published_at', v_policy.published_at, 'priced_at', p_at,
    'operator', v_policy.operator_snapshot, 'product', v_product.sku_snapshot, 'mode', p_mode,
    'currency', 'MYR', 'reference_price', v_product.reference_price, 'rule', v_rule, 'rule_source', v_source,
    'unit_amount', round(v_amount,2), 'tier', v_tier,
    'rebate_percent', case when p_mode = 'referral' and not (v_policy.settings->>'referral_rebate')::boolean
      then 0 else (v_tier->>'rebate_percent')::numeric end,
    'rebate_basis', 'eligible_net_product_amount',
    'rebate_qualification', case p_mode when 'wholesale' then 'delivery_and_payment'
      when 'consignment' then 'confirmed_sale_and_settlement' else 'confirmed_paid_sale_if_enabled' end,
    'minimum_wholesale_packs', v_policy.settings->'minimum_wholesale_packs',
    'consignment_eligibility', v_policy.settings->'consignment_eligibility',
    'settlement_cycle', v_policy.settings->'settlement_cycle'
  );
end;
$$;

create function public.factory_agent_programme_admin_preview(
  p_programme_id uuid, p_sku_id uuid, p_mode text, p_on date
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_at timestamptz;
begin
  perform factory_agent_programme.require_admin(false);
  if p_on is null or not isfinite(p_on) then
    raise exception using errcode = '22023', message = 'Choose a date for the preview.';
  end if;
  v_at := case when p_on = factory_agent_programme.business_day(v_now) then v_now
    else ((p_on + 1)::timestamp at time zone 'Asia/Kuala_Lumpur') - interval '1 microsecond' end;
  return factory_agent_programme.resolve_price(p_programme_id, p_sku_id, p_mode, v_at, null);
end;
$$;

revoke all on all functions in schema factory_agent_programme from public, anon, authenticated, service_role;
revoke all on function public.factory_agent_programme_admin_read(),
  public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb),
  public.factory_agent_programme_admin_preview(uuid,uuid,text,date) from public, anon, authenticated, service_role;
grant execute on function public.factory_agent_programme_admin_read(),
  public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb),
  public.factory_agent_programme_admin_preview(uuid,uuid,text,date) to authenticated;

with seeded as (insert into factory_agent_programme.programmes(slug) values ('idamans') returning id)
insert into factory_agent_programme.policies(programme_id, version, name, settings)
select id, 1, 'Idamans Agent Programme', factory_agent_programme.defaults() from seeded;
