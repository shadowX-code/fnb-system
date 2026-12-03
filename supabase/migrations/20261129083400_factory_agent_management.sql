insert into public.permissions (code, module, description) values
  ('factory_agents.view', 'Factory Agents', 'View agent applications, memberships and agreements.'),
  ('factory_agents.manage', 'Factory Agents', 'Review applications and manage memberships and agreement versions.')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r cross join public.permissions p
where lower(r.name) in ('owner', 'admin') and p.code in ('factory_agents.view', 'factory_agents.manage')
on conflict do nothing;

create table factory_agent_programme.applications (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references factory_agent_programme.programmes(id),
  issuer text not null,
  subject text not null,
  profile jsonb not null,
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  submitted_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.employees(id),
  review_reason text,
  unique (programme_id, issuer, subject),
  unique (programme_id, id),
  check ((status = 'submitted') = (reviewed_at is null and reviewed_by is null))
);

alter table factory_agent_programme.agents
  alter column customer_id drop not null,
  drop constraint agents_status_check,
  add column application_id uuid unique,
  add column profile jsonb,
  add column revision integer not null default 1 check (revision > 0),
  add column consignment_limit_packs integer check (consignment_limit_packs >= 0),
  add column updated_at timestamptz not null default clock_timestamp(),
  add constraint agents_application_fk foreign key (programme_id, application_id)
    references factory_agent_programme.applications(programme_id, id);
update factory_agent_programme.agents set status = 'suspended' where status = 'disabled';
alter table factory_agent_programme.agents
  alter column status set default 'pending_activation',
  add constraint agents_status_check check (status in ('pending_activation','active','suspended','terminated'));

create table factory_agent_programme.agreements (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references factory_agent_programme.programmes(id),
  version integer not null check (version > 0),
  title text not null check (length(btrim(title)) between 1 and 120),
  terms text not null check (length(btrim(terms)) between 1 and 16000),
  effective_from date not null check (isfinite(effective_from)),
  published_at timestamptz not null default clock_timestamp(),
  published_by uuid not null references public.employees(id),
  unique (programme_id, version),
  unique (programme_id, effective_from),
  unique (programme_id, id)
);

create table factory_agent_programme.agreement_acceptances (
  programme_id uuid not null,
  agent_id uuid not null,
  agreement_id uuid not null,
  issuer text not null,
  subject text not null,
  accepted_at timestamptz not null default clock_timestamp(),
  primary key (programme_id, agent_id, agreement_id),
  foreign key (programme_id, agent_id) references factory_agent_programme.agents(programme_id, id),
  foreign key (programme_id, agreement_id) references factory_agent_programme.agreements(programme_id, id),
  foreign key (programme_id, issuer, subject) references factory_agent_programme.portal_members(programme_id, issuer, subject)
);

alter table factory_agent_programme.applications enable row level security;
alter table factory_agent_programme.agreements enable row level security;
alter table factory_agent_programme.agreement_acceptances enable row level security;
revoke all on all tables in schema factory_agent_programme from public, anon, authenticated, service_role;

create function factory_agent_programme.agreement_immutable()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  raise exception using errcode = '55000', message = 'Agreement evidence is immutable.';
end;
$$;
create trigger agreement_immutable before update or delete on factory_agent_programme.agreements
for each row execute function factory_agent_programme.agreement_immutable();
create trigger agreement_acceptance_immutable before update or delete on factory_agent_programme.agreement_acceptances
for each row execute function factory_agent_programme.agreement_immutable();

create function factory_agent_programme.require_agent_admin(p_manage boolean)
returns uuid language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare v_employee uuid;
begin
  select id into v_employee from public.employees where auth_user_id = auth.uid()
    and enable_system_login and access_state = 'active' and coalesce(is_active,true);
  if v_employee is null or not public.current_user_has_permission('factory_agents.view')
    or (p_manage and not public.current_user_has_permission('factory_agents.manage')) then
    raise exception using errcode = '42501', message = 'Factory Agents access is required.';
  end if;
  return v_employee;
end;
$$;

create function factory_agent_programme.normalize_profile(p jsonb, p_email text)
returns jsonb language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  v_contact text := btrim(p->>'contact_name');
  v_business text := nullif(btrim(p->>'business_name'),'');
  v_registration text := nullif(btrim(p->>'registration_number'),'');
  v_phone text := nullif(btrim(p->>'phone'),'');
  v_kind text := p->>'kind';
  v_channels jsonb := p->'sales_channels';
begin
  if jsonb_typeof(p) is distinct from 'object'
    or p - array['kind','contact_name','business_name','registration_number','phone','sales_channels'] <> '{}'::jsonb
    or jsonb_typeof(p->'contact_name') is distinct from 'string'
    or coalesce(length(v_contact),0) not between 1 and 120
    or coalesce(v_kind,'') not in ('individual','business')
    or (v_kind = 'business' and coalesce(length(v_business),0) not between 1 and 160)
    or (v_kind = 'individual' and (v_business is not null or v_registration is not null))
    or coalesce(length(v_registration),0) > 80
    or (v_phone is not null and v_phone !~ '^[+0-9() .-]{5,32}$')
    or p_email is null or length(p_email)>254 or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or jsonb_typeof(v_channels) is distinct from 'array' then
    raise exception using errcode='22023', message='Enter a valid contact name, profile type, phone and sales channels.';
  end if;
  if jsonb_array_length(v_channels) > 12 or exists (
    select from jsonb_array_elements(v_channels) channel
    where jsonb_typeof(channel) <> 'string' or length(btrim(channel #>> '{}')) not between 1 and 80
  ) then
    raise exception using errcode='22023', message='Enter up to 12 sales channels of 80 characters or fewer.';
  end if;
  return jsonb_build_object('kind',v_kind, 'contact_name',v_contact, 'business_name',v_business,
    'registration_number',v_registration, 'phone',v_phone, 'email',lower(btrim(p_email)),
    'sales_channels',coalesce((select jsonb_agg(channel order by channel) from (
      select distinct btrim(value) as channel from jsonb_array_elements_text(v_channels)
    ) c),'[]'::jsonb));
end;
$$;

create function factory_agent_programme.applicable_agreement(p_programme uuid, p_at timestamptz)
returns factory_agent_programme.agreements language sql stable set search_path = pg_catalog, pg_temp as $$
  select a from factory_agent_programme.agreements a
  where programme_id = p_programme and published_at <= p_at
    and effective_from <= factory_agent_programme.business_day(p_at)
  order by effective_from desc limit 1;
$$;

create function factory_agent_programme.applicable_policy(p_programme uuid, p_at timestamptz)
returns factory_agent_programme.policies language sql stable set search_path = pg_catalog, pg_temp as $$
  select p from factory_agent_programme.policies p
  where programme_id = p_programme and published_at <= p_at
    and effective_from <= factory_agent_programme.business_day(p_at)
  order by effective_from desc limit 1;
$$;

create function public.factory_agents_admin_read(
  p_programme uuid default null, p_view text default 'applications', p_page integer default 1,
  p_search text default '', p_customer_search text default null
)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_programme uuid := p_programme;
  v_programmes jsonb;
  v_rows jsonb;
  v_total bigint;
  v_agreements jsonb;
  v_options jsonb;
  v_policy factory_agent_programme.policies;
begin
  perform factory_agent_programme.require_agent_admin(false);
  if p_view not in ('applications','agents','agreements') or coalesce(p_page,0) not between 1 and 100000 then
    raise exception using errcode='22023', message='Invalid Agents view.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'slug',g.slug,'name',coalesce(p.name,g.slug)) order by g.slug),'[]'::jsonb)
    into v_programmes from factory_agent_programme.programmes g
    left join lateral (select name from factory_agent_programme.policies where programme_id=g.id order by version desc limit 1) p on true;
  v_programme := coalesce(v_programme,(v_programmes->0->>'id')::uuid);
  if p_programme is not null and not exists (select from factory_agent_programme.programmes where id=p_programme) then
    raise exception using errcode='P0002', message='Programme unavailable.';
  end if;
  if p_customer_search is not null then
    perform factory_agent_programme.require_agent_admin(true);
    select coalesce(jsonb_agg(to_jsonb(c) order by c.name,c.id),'[]'::jsonb) into v_options
    from (select id,customer_name as name,customer_code as code from public.factory_customers
      where status='active' and position(lower(left(p_customer_search,120)) in lower(concat_ws(' ',customer_name,customer_code))) > 0
      order by customer_name,id limit 40) c;
    return jsonb_build_object('customers',v_options);
  end if;
  v_policy := factory_agent_programme.applicable_policy(v_programme,statement_timestamp());
  with records as (
    select a.id, a.submitted_at as ordering,
      jsonb_build_object('id',a.id,'profile',a.profile,'status',a.status,'submitted_at',a.submitted_at,
        'reviewed_at',a.reviewed_at,'review_reason',a.review_reason) as item
    from factory_agent_programme.applications a
    where p_view='applications' and a.programme_id=v_programme and
      position(lower(coalesce(left(p_search,120),'')) in lower(concat_ws(' ',a.profile->>'contact_name',a.profile->>'business_name',a.profile->>'email'))) > 0
    union all
    select a.id,a.updated_at,jsonb_build_object('id',a.id,'profile',coalesce(a.profile,jsonb_build_object(
      'contact_name',coalesce(c.contact_person,c.customer_name),'business_name',c.customer_name,'email',c.email,'phone',c.phone)),
      'status',a.status,'revision',a.revision,'tier_key',a.tier_key,'customer_id',a.customer_id,'customer_name',c.customer_name,
      'consignment_approval',a.consignment_approval,'consignment_limit_packs',a.consignment_limit_packs,
      'accepted_agreement_version',accepted.version,'accepted_at',accepted.accepted_at)
    from factory_agent_programme.agents a
    left join public.factory_customers c on c.id=a.customer_id
    left join lateral (
      select g.version,x.accepted_at from factory_agent_programme.agreement_acceptances x
      join factory_agent_programme.agreements g on g.programme_id=x.programme_id and g.id=x.agreement_id
      where x.programme_id=a.programme_id and x.agent_id=a.id order by g.version desc limit 1
    ) accepted on true
    where p_view='agents' and a.programme_id=v_programme and
      position(lower(coalesce(left(p_search,120),'')) in lower(concat_ws(' ',a.profile->>'contact_name',a.profile->>'business_name',a.profile->>'email',c.customer_name))) > 0
  )
  select (select count(*) from records), coalesce((
    select jsonb_agg(item order by ordering desc,id) from (
      select * from records order by ordering desc,id limit 20 offset ((p_page-1)*20)
    ) paged
  ),'[]'::jsonb) into v_total,v_rows;
  select coalesce(jsonb_agg(to_jsonb(g) order by version desc),'[]'::jsonb) into v_agreements
  from (select id,version,title,effective_from,published_at, case when p_view='agreements' then terms end as terms
    from factory_agent_programme.agreements where programme_id=v_programme order by version desc limit 50) g;
  return jsonb_build_object('programmes',v_programmes,'programme_id',v_programme,'rows',v_rows,'total',v_total,
    'agreements',v_agreements,'tiers',coalesce(v_policy.settings->'tiers','[]'::jsonb),
    'today',factory_agent_programme.business_day(statement_timestamp()),
    'current_agreement_version',(factory_agent_programme.applicable_agreement(v_programme,statement_timestamp())).version);
end;
$$;

create function public.factory_agents_admin_command(
  p_programme uuid, p_action text, p_id uuid default null, p_revision integer default null, p_data jsonb default '{}'
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_actor uuid := factory_agent_programme.require_agent_admin(true);
  v_app factory_agent_programme.applications;
  v_agent factory_agent_programme.agents;
  v_agreement factory_agent_programme.agreements;
  v_policy factory_agent_programme.policies;
  v_customer uuid := (p_data->>'customer_id')::uuid;
  v_reason text := nullif(btrim(p_data->>'reason'),'');
  v_when timestamptz;
  v_date date;
  v_result uuid := p_id;
  v_from text;
  v_to text;
begin
  perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  if not found then raise exception using errcode='P0002', message='Programme unavailable.'; end if;
  v_when := clock_timestamp();
  if length(v_reason)>1000 then raise exception using errcode='22023', message='Reason must be at most 1,000 characters.'; end if;

  if p_action='publish_agreement' then
    v_date := (p_data->>'effective_from')::date;
    if v_date is null or not isfinite(v_date) or v_date<factory_agent_programme.business_day(v_when)
      or v_date<=(select max(effective_from) from factory_agent_programme.agreements where programme_id=p_programme)
      or coalesce(length(btrim(p_data->>'title')),0) not between 1 and 120
      or coalesce(length(btrim(p_data->>'terms')),0) not between 1 and 16000 then
      raise exception using errcode='22023', message='Enter a title, terms and an effective date after the latest version.';
    end if;
    insert into factory_agent_programme.agreements(programme_id,version,title,terms,effective_from,published_by)
      values(p_programme,(select coalesce(max(version),0)+1 from factory_agent_programme.agreements where programme_id=p_programme),
      btrim(p_data->>'title'),btrim(p_data->>'terms'),v_date,v_actor) returning id into v_result;
  elsif p_action in ('approve','reject') then
    select * into v_app from factory_agent_programme.applications where programme_id=p_programme and id=p_id for update;
    if not found then raise exception using errcode='P0002', message='Application unavailable.'; end if;
    if v_app.status<>'submitted' then
      raise exception using errcode='55000', message='This application has already been reviewed.';
    end if;
    if p_action='reject' and v_reason is null then
      raise exception using errcode='22023', message='Enter a rejection reason.';
    end if;
    v_from := v_app.status;
    v_to := case when p_action='approve' then 'approved' else 'rejected' end;
    if p_action='approve' then
      if v_customer is not null and not exists (select from public.factory_customers where id=v_customer and status='active') then
        raise exception using errcode='22023', message='Select an active Factory Customer.';
      end if;
      if exists (select from factory_agent_programme.agents where programme_id=p_programme and customer_id=v_customer) then
        raise exception using errcode='55000', message='This Factory Customer is already linked to an agent in this programme.';
      end if;
      insert into factory_agent_programme.agents(programme_id,customer_id,application_id,profile)
        values(p_programme,v_customer,p_id,v_app.profile) returning id into v_result;
      insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
        values(p_programme,v_result,v_app.issuer,v_app.subject,true);
    end if;
    update factory_agent_programme.applications set status=v_to, reviewed_at=v_when, reviewed_by=v_actor, review_reason=v_reason
      where id=p_id;
  elsif p_action in ('activate','suspend','reactivate','terminate','update') then
    select * into v_agent from factory_agent_programme.agents where programme_id=p_programme and id=p_id for update;
    if not found then raise exception using errcode='P0002', message='Agent unavailable.'; end if;
    if v_agent.revision is distinct from p_revision then
      raise exception using errcode='55000', message='This agent changed. Reload before continuing.';
    end if;
    v_from := v_agent.status;
    v_to := case
      when p_action='activate' and v_from='pending_activation' then 'active'
      when p_action='suspend' and v_from='active' then 'suspended'
      when p_action='reactivate' and v_from='suspended' then 'active'
      when p_action='terminate' and v_from<>'terminated' then 'terminated'
      when p_action='update' and v_from<>'terminated' then v_from end;
    if v_to is null then raise exception using errcode='55000', message='This action is unavailable for the membership state.'; end if;
    if p_action in ('suspend','terminate') and v_reason is null then
      raise exception using errcode='22023', message='Enter a reason for this membership change.';
    end if;
    if p_action in ('activate','reactivate') then
      v_agreement := factory_agent_programme.applicable_agreement(p_programme,v_when);
      if v_agreement.id is null or not exists (select from factory_agent_programme.agreement_acceptances
        where programme_id=p_programme and agent_id=p_id and agreement_id=v_agreement.id) then
        raise exception using errcode='55000', message='The agent must accept the applicable agreement before becoming active.';
      end if;
    end if;
    if p_action='update' then
      v_policy := factory_agent_programme.applicable_policy(p_programme,v_when);
      if p_data->>'tier_key' is not null and p_data->>'tier_key' is distinct from v_agent.tier_key and not exists (
        select from jsonb_array_elements(v_policy.settings->'tiers') t where t->>'key'=p_data->>'tier_key'
      ) then raise exception using errcode='22023', message='Select a tier from the applicable programme policy.'; end if;
      if coalesce(p_data->>'consignment_approval','') not in ('pending','approved','declined')
        or (p_data->>'consignment_limit_packs' is not null and not factory_agent_programme.valid_number(p_data->'consignment_limit_packs',0,2147483647,0)) then
        raise exception using errcode='22023', message='Select a consignment decision and enter a whole-pack limit if applicable.';
      end if;
      if v_customer is distinct from v_agent.customer_id and v_customer is not null and not exists (
        select from public.factory_customers where id=v_customer and status='active'
      ) then raise exception using errcode='22023', message='Select an active Factory Customer.'; end if;
      if exists (select from factory_agent_programme.agents where programme_id=p_programme and customer_id=v_customer and id<>p_id) then
        raise exception using errcode='55000', message='This Factory Customer is already linked to an agent in this programme.';
      end if;
      update factory_agent_programme.agents set customer_id=v_customer, tier_key=p_data->>'tier_key',
        consignment_approval=p_data->>'consignment_approval', consignment_limit_packs=(p_data->>'consignment_limit_packs')::integer,
        revision=revision+1, updated_at=v_when where programme_id=p_programme and id=p_id;
    else
      update factory_agent_programme.agents set status=v_to, revision=revision+1, updated_at=v_when
        where programme_id=p_programme and id=p_id;
      if v_to='terminated' then update factory_agent_programme.portal_members set enabled=false
        where programme_id=p_programme and agent_id=p_id; end if;
    end if;
  else
    raise exception using errcode='22023', message='Choose a valid Agents action.';
  end if;
  insert into public.audit_logs(action,module,user_id,description,metadata)
    values('factory_agents_'||p_action,'factory_agents',auth.uid(),'Agent Programme decision',
      jsonb_build_object('programme_id',p_programme,'record_id',p_id,'result_id',v_result,'from',v_from,'to',v_to,
        'reason',v_reason,'actor_employee_id',v_actor,
        'consignment_approval',case when p_action='update' then p_data->'consignment_approval' end,
        'consignment_limit_packs',case when p_action='update' then p_data->'consignment_limit_packs' end));
  return jsonb_build_object('id',v_result,'status',v_to);
end;
$$;

create function factory_agent_programme.price_terms(p_settings jsonb, p_overrides jsonb, p_reference numeric, p_mode text)
returns jsonb language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  v_override jsonb := p_overrides->p_mode;
  v_rule jsonb := coalesce(v_override,p_settings->'defaults'->p_mode);
  v_kind text := v_rule->>'kind';
  v_amount numeric;
  v_status text := 'priced';
begin
  if p_mode = 'consignment' and p_settings->>'consignment_eligibility' = 'disabled' then
    v_status := 'disabled';
  elsif v_kind is null or v_kind not in ('percentage','fixed') or not factory_agent_programme.valid_number(v_rule->'value',0,
    case when v_kind='percentage' then 100 else 9999999999.99 end,
    case when v_kind='percentage' then 4 else 2 end) then
    v_status := 'incomplete_rule';
  elsif v_kind='percentage' and p_reference is null then
    v_status := 'reference_price_required';
  else
    v_amount := (v_rule->>'value')::numeric;
    if v_kind='percentage' then
      v_amount := p_reference * case when p_mode='referral' then v_amount/100 else 1-v_amount/100 end;
    end if;
  end if;
  return jsonb_build_object('rule',v_rule,'rule_source',case when v_override is null then 'programme_default' else 'product_override' end,
    'unit_amount',round(v_amount,2),'status',v_status);
end;
$$;

-- Keep the published resolver and both previews on one calculation.
do $$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)'::regprocedure);
  v_definition := replace(v_definition, '  v_rule jsonb;
  v_source text;
  v_amount numeric;', '  v_terms jsonb;');
  if position('  v_rule := v_product.overrides' in v_definition)=0 or position('  v_terms jsonb;' in v_definition)=0 then
    raise exception 'Unable to attach canonical price terms to the current resolver.';
  end if;
  v_definition := substr(v_definition,1,position('  v_rule := v_product.overrides' in v_definition)-1)
    || '  v_terms := factory_agent_programme.price_terms(v_policy.settings,v_product.overrides,v_product.reference_price,p_mode);

' || substr(v_definition,position('  return jsonb_build_object(' in v_definition));
  v_definition := replace(v_definition, '''rule'', v_rule, ''rule_source'', v_source,', '''rule'', v_terms->''rule'', ''rule_source'', v_terms->''rule_source'',');
  v_definition := replace(v_definition, '''unit_amount'', round(v_amount,2)', '''unit_amount'', v_terms->''unit_amount''');
  if position('factory_agent_programme.price_terms' in v_definition)=0 or position('v_source' in v_definition)>0 then
    raise exception 'Unable to attach canonical price terms to the current resolver output.';
  end if;
  execute v_definition;
end;
$$;

create function factory_agent_programme.is_idamans_retail_pack(p_sku public.factory_finished_goods)
returns boolean language sql immutable set search_path=pg_catalog,pg_temp as $$
  select coalesce(lower(btrim(p_sku.packaging_type))='pack'
    and case lower(btrim(p_sku.pack_size_uom)) when 'g' then p_sku.pack_size_qty when 'kg' then p_sku.pack_size_qty*1000 end = 120
    and case lower(btrim(p_sku.base_uom)) when 'g' then p_sku.base_qty when 'kg' then p_sku.base_qty*1000 end = 120, false);
$$;

do $$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('factory_agent_programme.validate_settings(jsonb)'::regprocedure);
  if position('array[''sku_id'',''reference_price'',''overrides'']' in v_definition)=0 then
    raise exception 'Unable to extend the current programme product validator.';
  end if;
  v_definition := replace(v_definition,'array[''sku_id'',''reference_price'',''overrides'']',
    'array[''sku_id'',''reference_price'',''overrides'',''retail_pack_confirmed'']');
  v_definition := replace(v_definition, 'or coalesce(v_product->>''sku_id'','''') !~',
    'or (v_product ? ''retail_pack_confirmed'' and jsonb_typeof(v_product->''retail_pack_confirmed'') is distinct from ''boolean'')
      or coalesce(v_product->>''sku_id'','''') !~');
  execute v_definition;
  v_definition := pg_get_functiondef('public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb)'::regprocedure);
  if position('and a.status = ''active''' in v_definition)=0 then
    raise exception 'Unable to retain tiers assigned to pending or suspended agents.';
  end if;
  execute replace(v_definition,'and a.status = ''active''','and a.status <> ''terminated''');
  v_definition := pg_get_functiondef('public.factory_agent_programme_admin_read()'::regprocedure);
  if position('''code'', product_code, ''active'', status = ''active''' in v_definition)=0 then
    raise exception 'Unable to project canonical SKU packaging to Programme Settings.';
  end if;
  execute replace(v_definition,'''code'', product_code, ''active'', status = ''active''',
    '''code'', product_code, ''active'', status = ''active'', ''idamans_retail_pack'', factory_agent_programme.is_idamans_retail_pack(factory_finished_goods)');
end;
$$;

create function factory_agent_programme.freeze_programme_pack()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_slug text;
  v_settings jsonb;
  v_sku public.factory_finished_goods;
begin
  select g.slug,p.settings into v_slug,v_settings from factory_agent_programme.policies p
    join factory_agent_programme.programmes g on g.id=p.programme_id where p.id=new.policy_id;
  select * into strict v_sku from public.factory_finished_goods where id=new.sku_id;
  new.sku_snapshot := new.sku_snapshot || jsonb_build_object('inventory_units_per_pack',1,
    'inventory_packaging_type',v_sku.packaging_type,'net_quantity',v_sku.pack_size_qty,'net_uom',v_sku.pack_size_uom,
    'base_quantity',v_sku.base_qty,'base_uom',v_sku.base_uom);
  if v_slug='idamans' then
    if not factory_agent_programme.is_idamans_retail_pack(v_sku) or not exists (
      select from jsonb_array_elements(v_settings->'products') s
      where s->>'sku_id'=new.sku_id::text and s->'retail_pack_confirmed'='true'::jsonb
    ) then raise exception using errcode='22023',
      message='Idamans publication requires an explicitly confirmed 20g × 6 retail pack with a matching 120g Factory SKU.'; end if;
    new.sku_snapshot := new.sku_snapshot || jsonb_build_object('sachets_per_pack',6,'grams_per_sachet',20);
  end if;
  return new;
end;
$$;
create trigger agent_programme_pack_snapshot before insert on factory_agent_programme.policy_products
for each row execute function factory_agent_programme.freeze_programme_pack();

create function public.factory_agent_programme_admin_prices(p_policy uuid,p_draft jsonb default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_policy factory_agent_programme.policies;
  v_settings jsonb;
begin
  perform factory_agent_programme.require_admin(false);
  select * into v_policy from factory_agent_programme.policies where id=p_policy;
  if not found then raise exception using errcode='P0002',message='Programme policy unavailable.'; end if;
  v_settings := v_policy.settings;
  if p_draft is not null then
    perform factory_agent_programme.require_admin(true);
    if v_policy.published_at is not null or jsonb_typeof(p_draft->'products') is distinct from 'array'
      or jsonb_array_length(p_draft->'products')>1000 then
      raise exception using errcode='22023',message='Preview edits on an editable draft.';
    end if;
    v_settings := p_draft;
  end if;
  return coalesce((
    select jsonb_object_agg(i->>'sku_id', (
      select jsonb_object_agg(mode,factory_agent_programme.price_terms(v_settings,i->'overrides',
        case when factory_agent_programme.valid_number(i->'reference_price',0.01,9999999999.99,2)
          then (i->>'reference_price')::numeric end,mode))
      from unnest(array['wholesale','consignment','referral']) mode
    ))
    from jsonb_array_elements(v_settings->'products') i
    where i->>'sku_id' is not null
  ),'{}'::jsonb);
end;
$$;

create function public.factory_agent_portal_v1(
  p_slug text, p_issuer text, p_subject text, p_email text, p_action text, p_data jsonb default '{}'
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_programme uuid;
  v_app factory_agent_programme.applications;
  v_agent factory_agent_programme.agents;
  v_member factory_agent_programme.portal_members;
  v_agreement factory_agent_programme.agreements;
  v_policy factory_agent_programme.policies;
  v_profile jsonb;
  v_now timestamptz;
  v_accepted timestamptz;
  v_tier jsonb;
  v_limit integer;
  v_products jsonb;
  v_after uuid := (p_data->>'after')::uuid;
  v_sku uuid := (p_data->>'sku_id')::uuid;
  v_page_size integer := coalesce((p_data->>'limit')::integer,25);
begin
  -- PostgREST grants this command only to the gateway's server transport.
  if coalesce(length(p_subject),0) not between 1 and 255 or coalesce(length(p_issuer),0) not between 1 and 512 then
    raise exception using errcode='42501',message='Portal identity is unavailable.';
  end if;
  if p_action in ('register','accept_agreement','update_profile') then
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug for update;
  else
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  end if;
  if v_programme is null then raise exception using errcode='P0002',message='Programme unavailable.'; end if;
  v_now := clock_timestamp();
  select * into v_app from factory_agent_programme.applications
    where programme_id=v_programme and issuer=p_issuer and subject=p_subject;
  if p_action='register' then
    v_profile := factory_agent_programme.normalize_profile(p_data,p_email);
    if v_app.id is not null then
      if v_app.profile<>v_profile then
        raise exception using errcode='55000',message='An application already exists for this identity.';
      end if;
    else
      insert into factory_agent_programme.applications(programme_id,issuer,subject,profile)
        values(v_programme,p_issuer,p_subject,v_profile) returning * into v_app;
      insert into public.audit_logs(action,module,description,metadata)
        values('factory_agents_registered','factory_agents','Agent application submitted',
          jsonb_build_object('programme_id',v_programme,'record_id',v_app.id));
    end if;
    return jsonb_build_object('application_id',v_app.id,'status',v_app.status,'submitted_at',v_app.submitted_at);
  end if;
  select * into v_member from factory_agent_programme.portal_members
    where programme_id=v_programme and issuer=p_issuer and subject=p_subject;
  select * into v_agent from factory_agent_programme.agents where programme_id=v_programme and id=v_member.agent_id;
  if p_action='application' then
    if v_app.id is null then raise exception using errcode='P0002',message='Application unavailable.'; end if;
    return jsonb_build_object('application_id',v_app.id,'status',v_app.status,'submitted_at',v_app.submitted_at,
      'reviewed_at',v_app.reviewed_at,'membership_status',v_agent.status);
  end if;
  if p_action='session' and v_app.id is null and v_member.agent_id is null then
    return jsonb_build_object('programme_code',p_slug,'state','registration_required');
  elsif p_action='session' and v_app.status in ('submitted','rejected') then
    return jsonb_build_object('programme_code',p_slug,'state',v_app.status);
  end if;
  if v_member.enabled is distinct from true or v_agent.status is null or v_agent.status='terminated' then
    raise exception using errcode='42501',message='Agent membership is unavailable.';
  end if;
  v_agreement := factory_agent_programme.applicable_agreement(v_programme,v_now);
  select accepted_at into v_accepted from factory_agent_programme.agreement_acceptances
    where programme_id=v_programme and agent_id=v_agent.id and agreement_id=v_agreement.id;
  if p_action='session' then
    return jsonb_build_object('programme_code',p_slug,'agent_id',v_agent.id,'membership_status',v_agent.status,
      'state',case when v_agent.status='suspended' then 'suspended' when v_agreement.id is null then 'agreement_unavailable'
        when v_accepted is null then 'agreement_required' when v_agent.status='active' then 'active' else 'pending_activation' end);
  elsif p_action='agreement' or p_action='accept_agreement' then
    if v_agreement.id is null then raise exception using errcode='P0002',message='No applicable agent agreement.'; end if;
    if p_action='accept_agreement' then
      if (p_data->>'agreement_id')::uuid is distinct from v_agreement.id or p_data->'accepted' is distinct from 'true'::jsonb then
        raise exception using errcode='55000',message='Review and accept the applicable agreement version.';
      end if;
      if v_accepted is null then
        insert into factory_agent_programme.agreement_acceptances(programme_id,agent_id,agreement_id,issuer,subject)
          values(v_programme,v_agent.id,v_agreement.id,p_issuer,p_subject) returning accepted_at into v_accepted;
        insert into public.audit_logs(action,module,description,metadata)
          values('factory_agents_agreement_accepted','factory_agents','Agent Agreement acceptance recorded',
            jsonb_build_object('programme_id',v_programme,'record_id',v_agent.id,'agreement_id',v_agreement.id,'version',v_agreement.version));
      end if;
    end if;
    return jsonb_build_object('id',v_agreement.id,'version',v_agreement.version,'title',v_agreement.title,'terms',v_agreement.terms,
      'effective_from',v_agreement.effective_from,'accepted_at',v_accepted);
  elsif p_action='profile' or p_action='update_profile' then
    if p_action='update_profile' then
      if v_agent.status='suspended' then raise exception using errcode='42501',message='Membership is suspended.'; end if;
      if (p_data->>'revision')::integer is distinct from v_agent.revision then
        raise exception using errcode='55000',message='The profile changed. Reload before updating it.';
      end if;
      v_profile := factory_agent_programme.normalize_profile(p_data->'profile',p_email);
      if v_profile is distinct from v_agent.profile then
        update factory_agent_programme.agents set profile=v_profile,revision=revision+1,updated_at=v_now
          where programme_id=v_programme and id=v_agent.id returning * into v_agent;
        insert into public.audit_logs(action,module,description,metadata)
          values('factory_agents_profile_updated','factory_agents','Agent profile updated',
            jsonb_build_object('programme_id',v_programme,'record_id',v_agent.id,'revision',v_agent.revision));
      end if;
    end if;
    return jsonb_build_object('agent_id',v_agent.id,'revision',v_agent.revision,'membership_status',v_agent.status,'profile',v_agent.profile);
  end if;

  if v_agent.status<>'active' or v_accepted is null then
    raise exception using errcode='42501',message='An active membership and current agreement acceptance are required.';
  end if;
  v_policy := factory_agent_programme.applicable_policy(v_programme,v_now);
  if v_policy.id is null then raise exception using errcode='P0002',message='No programme policy applies.'; end if;
  select t into v_tier from jsonb_array_elements(v_policy.settings->'tiers') t
    where (v_agent.tier_key is null and (t->>'minimum_packs')::numeric=0) or t->>'key'=v_agent.tier_key;
  if v_tier is null then raise exception using errcode='55000',message='The assigned tier is unavailable.'; end if;
  v_limit := case when v_agent.consignment_approval='approved' and v_policy.settings->>'consignment_eligibility'='approved_only'
    then least((v_tier->>'consignment_limit_packs')::integer,v_agent.consignment_limit_packs) else 0 end;
  if p_action='policy' then
    return jsonb_build_object('programme_code',p_slug,'programme_name',v_policy.name,
      'policy_version',v_policy.version,'effective_from',v_policy.effective_from,'minimum_wholesale_packs',v_policy.settings->'minimum_wholesale_packs',
      'settlement_cycle',v_policy.settings->'settlement_cycle','tier',jsonb_build_object('name',v_tier->'name','rebate_percent',v_tier->'rebate_percent'),
      'consignment_approval',v_agent.consignment_approval,'consignment_limit_packs',v_limit,
      'available_modes',case when v_limit>0 then '["wholesale","consignment","referral"]'::jsonb else '["wholesale","referral"]'::jsonb end);
  end if;
  if p_action not in ('catalogue','pricing') or v_page_size not between 1 and 100
    or (p_action='pricing' and v_sku is null) then
    raise exception using errcode='22023',message='Choose a valid product or page size.';
  end if;

  with items as (
    select i.sku_id,i.sku_snapshot from factory_agent_programme.policy_products i
    join public.factory_finished_goods s on s.id=i.sku_id and s.status='active'
    where i.policy_id=v_policy.id and (v_sku is null or i.sku_id=v_sku)
      and (v_after is null or i.sku_id>v_after)
      and (p_slug<>'idamans' or (i.sku_snapshot->>'sachets_per_pack'='6' and factory_agent_programme.is_idamans_retail_pack(s)))
    order by i.sku_id limit (v_page_size+1)
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(product order by sku_id) filter (where ordinal<=v_page_size),'[]'::jsonb),
    'next_cursor', max(sku_id::text) filter (where ordinal=v_page_size and item_count>v_page_size))
    into v_products from (
      select sku_id,row_number() over (order by sku_id) ordinal,count(*) over () item_count,
        jsonb_build_object('sku_id',sku_id,'code',sku_snapshot->'code','name',sku_snapshot->'name','packaging',
          sku_snapshot - array['id','code','name','uom']) ||
        case when p_action='pricing' then jsonb_build_object('prices',(
          select jsonb_object_agg(mode,to_char((snapshot->>'unit_amount')::numeric,'FM999999999999999990.00'))
          from unnest(array['wholesale','consignment','referral']) mode
          cross join lateral (
            select factory_agent_programme.resolve_price(v_programme,sku_id,mode,v_now,v_agent.tier_key) as snapshot
            where mode<>'consignment' or v_limit>0
          ) price
        )) else '{}'::jsonb end as product from items
    ) priced;
  if p_action='pricing' and jsonb_array_length(v_products->'items')=0 then
    raise exception using errcode='P0002',message='Product unavailable.';
  end if;
  return v_products || jsonb_build_object('currency','MYR','policy_version',v_policy.version,'priced_at',v_now);
end;
$$;

revoke all on all functions in schema factory_agent_programme from public,anon,authenticated,service_role;
revoke all on function public.factory_agents_admin_read(uuid,text,integer,text,text),
  public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb),
  public.factory_agent_programme_admin_prices(uuid,jsonb),
  public.factory_agent_portal_v1(text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agents_admin_read(uuid,text,integer,text,text),
  public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb),
  public.factory_agent_programme_admin_prices(uuid,jsonb) to authenticated;
grant execute on function public.factory_agent_portal_v1(text,text,text,text,text,jsonb) to service_role;
