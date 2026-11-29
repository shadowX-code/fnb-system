-- Monthly statements are projections of qualifying trade evidence. Approval freezes the
-- source calculations; subsequent returns are reconciled as separate offsets.
alter function factory_agent_programme.validate_settings(jsonb) rename to validate_settings_before_rebates;
create function factory_agent_programme.validate_settings(p_settings jsonb)
returns void language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  v_original jsonb := p_settings - 'rebate_tier_basis';
  v_tier jsonb;
begin
  if p_settings ? 'rebate_tier_basis' and coalesce(p_settings->>'rebate_tier_basis','') not in ('monthly_volume','transaction_tier') then
    raise exception using errcode='22023', message='Choose a valid rebate tier basis.';
  end if;
  if jsonb_typeof(p_settings->'tiers')='array' then
    for v_tier in select value from jsonb_array_elements(p_settings->'tiers') loop
      if jsonb_typeof(v_tier)='object' and v_tier ? 'benefits' then
        if jsonb_typeof(v_tier->'benefits') is distinct from 'array' then
          raise exception using errcode='22023', message='Enter the tier benefits as a list.';
        end if;
        if jsonb_array_length(v_tier->'benefits')>8 or exists(select 1 from jsonb_array_elements(v_tier->'benefits') b
          where jsonb_typeof(b)<>'string' or length(btrim(b#>>'{}')) not between 1 and 140) then
          raise exception using errcode='22023', message='Enter up to eight tier benefits of 140 characters or fewer.';
        end if;
      end if;
    end loop;
    v_original := jsonb_set(v_original,'{tiers}',(select coalesce(jsonb_agg(case when jsonb_typeof(value)='object'
      then value-'benefits' else value end order by ordinality),'[]') from jsonb_array_elements(p_settings->'tiers') with ordinality));
  end if;
  perform factory_agent_programme.validate_settings_before_rebates(v_original);
end;
$$;

create table factory_agent_programme.earnings_statements (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  agent_id uuid not null,
  period_start date not null check (extract(day from period_start)=1),
  kind text not null check (kind in ('rebate','commission')),
  status text not null default 'draft' check (status in ('draft','approved','settled')),
  lines jsonb not null check (jsonb_typeof(lines)='array'),
  subtotal numeric(18,2) not null,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references public.employees(id),
  approved_at timestamptz,
  approved_by uuid references public.employees(id),
  settled_at timestamptz,
  settled_by uuid references public.employees(id),
  settlement_reference text check (length(settlement_reference) between 1 and 160),
  foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  unique(programme_id,agent_id,kind,period_start),
  check ((status='draft' and approved_at is null and approved_by is null) or
         (status<>'draft' and approved_at is not null and approved_by is not null)),
  check ((status='settled' and settled_at is not null and settled_by is not null and settlement_reference is not null) or
         (status<>'settled' and settled_at is null and settled_by is null and settlement_reference is null))
);
create index earnings_statements_period on factory_agent_programme.earnings_statements(programme_id,period_start desc,kind);
create unique index earnings_statements_settlement_reference on factory_agent_programme.earnings_statements(programme_id,lower(settlement_reference)) where settlement_reference is not null;
create table factory_agent_programme.earnings_adjustments (
  statement_id uuid not null references factory_agent_programme.earnings_statements(id),
  request_id uuid not null,
  amount numeric(18,2) not null check (amount<>0),
  reason text not null check (length(reason) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references public.employees(id),
  primary key(statement_id,request_id)
);
create function factory_agent_programme.protect_earnings_statement()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='DELETE' then
    if old.status='draft' then return old; end if;
  elsif old.status='draft' or (old.status='approved' and new.status='settled'
    and to_jsonb(old)-array['status','settled_at','settled_by','settlement_reference']
      = to_jsonb(new)-array['status','settled_at','settled_by','settlement_reference']) then
    return new;
  end if;
  raise exception using errcode='55000', message='Approved statement evidence is immutable.';
end;
$$;
create trigger earnings_statement_evidence before update or delete on factory_agent_programme.earnings_statements
for each row execute function factory_agent_programme.protect_earnings_statement();

create function factory_agent_programme.protect_earnings_adjustment()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='INSERT' and exists(select 1 from factory_agent_programme.earnings_statements
    where id=new.statement_id and status='draft' for update) then return new; end if;
  raise exception using errcode='55000', message='Adjustment evidence can only be appended to a draft.';
end;
$$;
create trigger earnings_adjustment_evidence before insert or update or delete on factory_agent_programme.earnings_adjustments
for each row execute function factory_agent_programme.protect_earnings_adjustment();

create table factory_agent_programme.earnings_notices (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  agent_id uuid not null,
  statement_id uuid not null references factory_agent_programme.earnings_statements(id),
  title text not null,
  body text not null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  unique(statement_id,title)
);
create index earnings_notices_agent on factory_agent_programme.earnings_notices(programme_id,agent_id,created_at desc);
create table factory_agent_programme.referral_links (
  programme_id uuid not null,
  agent_id uuid not null,
  code text not null unique default replace(gen_random_uuid()::text,'-','') check (code ~ '^[a-f0-9]{32}$'),
  created_at timestamptz not null default clock_timestamp(),
  primary key(programme_id,agent_id),
  foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id)
);
create table factory_agent_programme.referral_settings (
  programme_id uuid primary key references factory_agent_programme.programmes(id),
  customer_id uuid not null references public.factory_customers(id),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references public.employees(id)
);
create table factory_agent_programme.marketing_materials (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references factory_agent_programme.programmes(id),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 1800),
  url text check (length(url) between 1 and 500),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references public.employees(id),
  archived_at timestamptz
);
create index marketing_materials_programme on factory_agent_programme.marketing_materials(programme_id,updated_at desc) where archived_at is null;

alter table factory_agent_programme.earnings_statements enable row level security;
alter table factory_agent_programme.earnings_adjustments enable row level security;
alter table factory_agent_programme.earnings_notices enable row level security;
alter table factory_agent_programme.referral_links enable row level security;
alter table factory_agent_programme.referral_settings enable row level security;
alter table factory_agent_programme.marketing_materials enable row level security;
revoke all on factory_agent_programme.earnings_statements,factory_agent_programme.earnings_adjustments,
  factory_agent_programme.earnings_notices,factory_agent_programme.referral_links,
  factory_agent_programme.referral_settings,factory_agent_programme.marketing_materials
  from public,anon,authenticated,service_role;

create function factory_agent_programme.earnings_period(p_month text, p_clock timestamptz)
returns date language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare v_period date;
begin
  if p_month is null then
    return date_trunc('month',p_clock at time zone 'Asia/Kuala_Lumpur')::date;
  end if;
  if p_month !~ '^[2][0-9]{3}-(0[1-9]|1[0-2])(-01)?$' then
    raise exception using errcode='22023', message='Choose a valid earnings month.';
  end if;
  v_period := (left(p_month,7)||'-01')::date;
  if v_period > date_trunc('month',p_clock at time zone 'Asia/Kuala_Lumpur')::date then
    raise exception using errcode='22023', message='Choose a current or previous month.';
  end if;
  return v_period;
end;
$$;

create function factory_agent_programme.earnings_tier(p_settings jsonb,p_packs numeric,p_next boolean default false)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  select t from jsonb_array_elements(p_settings->'tiers') t
  where case when p_next then (t->>'minimum_packs')::numeric>p_packs else (t->>'minimum_packs')::numeric<=p_packs end
  order by case when p_next then (t->>'minimum_packs')::numeric else -(t->>'minimum_packs')::numeric end limit 1;
$$;

create function factory_agent_programme.earnings_source_lines(p_programme uuid,p_agent uuid,p_period date,p_kind text)
returns table(mode text,source_id uuid,policy_id uuid,policy_version integer,quantity_packs numeric,net_product_amount numeric,rate numeric,rate_basis text,amount numeric)
language sql stable set search_path=pg_catalog,pg_temp as $$
  with facts as materialized (
    select f.*,p.settings,p.version
    from factory_agent_programme.trade_earnings f join factory_agent_programme.policies p
      on (p.programme_id,p.id)=(f.programme_id,f.policy_id)
    where f.programme_id=p_programme and f.agent_id=p_agent and f.eligible_at >= (p_period::timestamp at time zone 'Asia/Kuala_Lumpur')
      and f.eligible_at < ((p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur')
      and f.quantity_packs > 0 and f.net_product_amount >= 0
      and case when p_kind='commission' then f.mode='referral' else
        f.mode in ('wholesale','consignment') or (f.mode='referral' and coalesce((p.settings->>'referral_rebate')::boolean,false)) end
  ), rated as (
    select f.*,case when p_kind='commission' then 'per_pack'
      else coalesce(f.settings->>'rebate_tier_basis','monthly_volume') end as basis,
      case when p_kind='commission' then (f.price_snapshot->>'unit_amount')::numeric
           when f.settings->>'rebate_tier_basis'='transaction_tier' then (f.price_snapshot->>'rebate_percent')::numeric
           else (factory_agent_programme.earnings_tier(f.settings,sum(f.quantity_packs) over ()) ->>'rebate_percent')::numeric end as earned_rate
    from facts f
  )
  select r.mode,r.source_id,r.policy_id,r.version,r.quantity_packs,r.net_product_amount,r.earned_rate,r.basis,
    case when p_kind='commission' then round(r.quantity_packs*r.earned_rate,2)
         else round(r.net_product_amount*r.earned_rate/100,2) end
  from rated r;
$$;

create function factory_agent_programme.earnings_snapshot(p_programme uuid,p_agent uuid,p_period date,p_kind text)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with historic as materialized (
    select s.id,s.period_start,l.mode,l.source_id,l.policy_id,l.policy_version,l.quantity_packs,l.net_product_amount,l.rate,l.rate_basis,l.amount
    from factory_agent_programme.earnings_statements s
    cross join lateral jsonb_to_recordset(s.lines) as l(mode text,source_id uuid,policy_id uuid,policy_version integer,
      quantity_packs numeric,net_product_amount numeric,rate numeric,rate_basis text,amount numeric,source_statement_id uuid)
    where s.programme_id=p_programme and s.agent_id=p_agent and s.kind=p_kind and s.period_start<p_period
      and s.status in ('approved','settled') and l.source_statement_id is null
  ), corrections as (
    select l.source_statement_id,l.mode,l.source_id,sum(l.amount) as applied
    from factory_agent_programme.earnings_statements s
    cross join lateral jsonb_to_recordset(s.lines) as l(source_statement_id uuid,mode text,source_id uuid,amount numeric)
    where s.programme_id=p_programme and s.agent_id=p_agent and s.kind=p_kind and s.period_start<p_period
      and s.status in ('approved','settled') and l.source_statement_id is not null group by 1,2,3
  ), balances as (
    select h.*,coalesce(f.quantity_packs,0) as current_packs,coalesce(f.net_product_amount,0) as current_net,
      case when p_kind='commission' then round(coalesce(f.quantity_packs,0)*h.rate,2)
        else round(coalesce(f.net_product_amount,0)*h.rate/100,2) end - h.amount - coalesce(c.applied,0) as delta
    from historic h left join factory_agent_programme.trade_earnings f
      on (f.programme_id,f.agent_id,f.policy_id,f.mode,f.source_id)=(p_programme,p_agent,h.policy_id,h.mode,h.source_id)
      and f.eligible_at >= (h.period_start::timestamp at time zone 'Asia/Kuala_Lumpur')
      and f.eligible_at < ((h.period_start+interval '1 month') at time zone 'Asia/Kuala_Lumpur')
    left join corrections c on (c.source_statement_id,c.mode,c.source_id)=(h.id,h.mode,h.source_id)
  ), lines as (
    select l.mode,l.source_id,l.policy_id,l.policy_version,l.quantity_packs,l.net_product_amount,l.rate,l.rate_basis,l.amount,
       null::uuid as source_statement_id,null::date as source_period,'qualified_sale' as line_type
    from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,p_kind) l
    union all
    select mode,source_id,policy_id,policy_version,current_packs,current_net,rate,rate_basis,delta,
      id,period_start,'late_return' from balances where delta<>0
  )
  select coalesce(jsonb_agg(to_jsonb(l) order by l.source_period nulls first,l.mode,l.source_id),'[]'::jsonb) from lines l;
$$;

create function factory_agent_programme.earnings_statement_json(p_statement uuid,p_detail boolean default false)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('id',s.id,'agent_id',s.agent_id,'month',to_char(s.period_start,'YYYY-MM'),'kind',s.kind,'status',s.status,
    'currency','MYR','subtotal',s.subtotal,'amount',s.subtotal+coalesce(x.total,0),'adjustment_amount',coalesce(x.total,0),
    'created_at',s.created_at,'approved_at',s.approved_at,'settled_at',s.settled_at,'settlement_reference',s.settlement_reference)
    || case when p_detail then jsonb_build_object('lines',s.lines,'adjustments',coalesce(x.items,'[]'::jsonb)) else '{}'::jsonb end
  from factory_agent_programme.earnings_statements s
  left join lateral (select sum(a.amount) total,
    jsonb_agg(jsonb_build_object('amount',a.amount,'reason',a.reason,'created_at',a.created_at) order by a.created_at,a.request_id)
      filter(where p_detail) items
    from factory_agent_programme.earnings_adjustments a where a.statement_id=s.id) x on true
  where s.id=p_statement;
$$;

create function factory_agent_programme.earnings_progress(p_programme uuid,p_agent uuid,p_period date,p_clock timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with rebate as (select coalesce(sum(quantity_packs),0) packs,coalesce(sum(net_product_amount),0) product_amount,
    coalesce(sum(amount),0) estimated from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,'rebate')),
  commission as (select coalesce(sum(amount),0) estimated from factory_agent_programme.earnings_source_lines(p_programme,p_agent,p_period,'commission')),
  terms as (select (factory_agent_programme.applicable_policy(p_programme,
    least(p_clock,((p_period+interval '1 month') at time zone 'Asia/Kuala_Lumpur')-interval '1 microsecond'))).settings settings)
  select jsonb_build_object('packs',r.packs,'net_product_amount',r.product_amount,
    'earned_tier',factory_agent_programme.earnings_tier(t.settings,r.packs),
    'next_tier',factory_agent_programme.earnings_tier(t.settings,r.packs,true),
    'estimated_rebate',r.estimated,'estimated_commission',c.estimated)
  from rebate r cross join commission c cross join terms t;
$$;

create function factory_agent_programme.earnings_command(p_programme uuid,p_agent uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_now timestamptz := clock_timestamp();
  v_member factory_agent_programme.agents := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
  v_period date;
  v_id uuid;
  v_code text;
  v_read timestamptz;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode='22023', message='Enter valid earnings details.';
  end if;
  case p_action
    when 'earnings_dashboard' then
      v_period := factory_agent_programme.earnings_period(p_data->>'month',v_now);
      return jsonb_build_object('month',to_char(v_period,'YYYY-MM'),'membership_tier',v_member.tier_key,
        'progress',factory_agent_programme.earnings_progress(p_programme,p_agent,v_period,v_now),
        'statements',coalesce((select jsonb_agg(factory_agent_programme.earnings_statement_json(s.id) order by s.period_start desc,s.kind)
          from (select id,period_start,kind from factory_agent_programme.earnings_statements
            where programme_id=p_programme and agent_id=p_agent and status in ('approved','settled')
            order by period_start desc,kind limit 48) s),'[]'::jsonb),
        'referral',(select jsonb_build_object('code',code) from factory_agent_programme.referral_links where programme_id=p_programme and agent_id=p_agent),
        'materials',coalesce((select jsonb_agg(m.value order by m.updated_at desc) from (
          select jsonb_build_object('id',id,'title',title,'body',body,'url',url) value,updated_at
          from factory_agent_programme.marketing_materials where programme_id=p_programme and archived_at is null
          order by updated_at desc,id limit 50) m),'[]'::jsonb),
        'notifications',coalesce((select jsonb_agg(n.value order by n.created_at desc) from (
          select jsonb_build_object('id',id,'statement_id',statement_id,'title',title,'body',body,'created_at',created_at,'read_at',read_at) value,created_at
          from factory_agent_programme.earnings_notices where programme_id=p_programme and agent_id=p_agent
          order by created_at desc,id limit 50) n),'[]'::jsonb));
    when 'earnings_statement' then
      select id into v_id from factory_agent_programme.earnings_statements
      where programme_id=p_programme and agent_id=p_agent and id=(p_data->>'id')::uuid and status in ('approved','settled');
      if not found then raise exception using errcode='P0002', message='Earnings statement unavailable.'; end if;
      return factory_agent_programme.earnings_statement_json(v_id,true);
    when 'referral_link' then
      -- Concurrent requests reuse the first committed attribution code.
      insert into factory_agent_programme.referral_links(programme_id,agent_id) values (p_programme,p_agent)
      on conflict (programme_id,agent_id) do nothing;
      select code into strict v_code from factory_agent_programme.referral_links where programme_id=p_programme and agent_id=p_agent;
      return jsonb_build_object('code',v_code);
    when 'notification_read' then
      update factory_agent_programme.earnings_notices set read_at=coalesce(read_at,v_now)
      where programme_id=p_programme and agent_id=p_agent and id=(p_data->>'id')::uuid returning id,read_at into v_id,v_read;
      if not found then raise exception using errcode='P0002', message='Notification unavailable.'; end if;
      return jsonb_build_object('id',v_id,'read_at',v_read);
    else raise exception using errcode='22023', message='Choose a supported earnings action.';
  end case;
end;
$$;

create function public.factory_agentship_earnings_admin(p_programme uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_read boolean := coalesce(p_action in ('earnings_list','earnings_statement'),false);
  v_actor uuid := factory_agent_programme.require_agent_admin(not v_read);
  v_now timestamptz := clock_timestamp();
  v_period date;
  v_kind text;
  v_id uuid;
  v_agent uuid;
  v_customer uuid;
  v_amount numeric;
  v_text text;
  v_title text;
  v_url text;
  v_request uuid;
  v_lines jsonb;
  v_adjustment factory_agent_programme.earnings_adjustments;
  v_statement factory_agent_programme.earnings_statements;
  v_programme_exists uuid;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode='22023', message='Enter valid earnings details.';
  end if;
  if v_read then
    select id into v_programme_exists from factory_agent_programme.programmes where id=p_programme;
  else
    select id into v_programme_exists from factory_agent_programme.programmes where id=p_programme for update;
  end if;
  if v_programme_exists is null then raise exception using errcode='P0002', message='Programme unavailable.'; end if;

  if p_action='earnings_list' then
    v_period := factory_agent_programme.earnings_period(p_data->>'month',v_now);
    v_kind := p_data->>'kind';
    if v_kind is not null and v_kind not in ('rebate','commission') then
      raise exception using errcode='22023', message='Choose a valid earnings kind.';
    end if;
    return jsonb_build_object('month',to_char(v_period,'YYYY-MM'),
      'statements',coalesce((select jsonb_agg(s.value order by s.created_at desc) from (
        select factory_agent_programme.earnings_statement_json(e.id)||jsonb_build_object('agent_name',
          coalesce(a.profile->>'business_name',a.profile->>'contact_name',c.customer_name)) value,e.created_at
        from factory_agent_programme.earnings_statements e join factory_agent_programme.agents a
          on (a.programme_id,a.id)=(e.programme_id,e.agent_id)
        left join public.factory_customers c on c.id=a.customer_id
        where e.programme_id=p_programme and (not (p_data ? 'month') or e.period_start=v_period)
          and (v_kind is null or e.kind=v_kind) order by e.created_at desc,e.id limit 250) s),'[]'::jsonb),
      'candidates',coalesce((select jsonb_agg(c.value order by c.label,c.id) from (
        select jsonb_build_object('agent_id',a.id,'agent_name',coalesce(a.profile->>'business_name',a.profile->>'contact_name',c.customer_name),
          'status',a.status) value,a.id,coalesce(a.profile->>'business_name',a.profile->>'contact_name',c.customer_name) label
        from factory_agent_programme.agents a left join public.factory_customers c on c.id=a.customer_id
        where a.programme_id=p_programme and a.status<>'pending_activation'
        order by label,a.id limit 500) c),'[]'::jsonb),
      'referral_customer_id',(select customer_id from factory_agent_programme.referral_settings where programme_id=p_programme),
      'payment_instructions',(select payment_instructions from factory_agent_programme.trade_terms where programme_id=p_programme),
      'materials',coalesce((select jsonb_agg(m.value order by m.updated_at desc) from (
        select jsonb_build_object('id',id,'title',title,'body',body,'url',url,'archived_at',archived_at) value,updated_at
        from factory_agent_programme.marketing_materials where programme_id=p_programme order by updated_at desc,id limit 100) m),'[]'::jsonb));
  end if;

  if p_action='referral_settings' then
    v_customer := (p_data->>'customer_id')::uuid;
    v_text := coalesce(nullif(btrim(p_data->>'payment_instructions'),''),
      (select payment_instructions from factory_agent_programme.trade_terms where programme_id=p_programme));
    if coalesce(length(v_text),0) not between 1 and 2000 or not exists(select 1 from public.factory_customers where id=v_customer and status='active') then
      raise exception using errcode='22023', message='Choose an active Factory Customer and enter payment instructions.';
    end if;
    insert into factory_agent_programme.referral_settings(programme_id,customer_id,updated_by)
      values(p_programme,v_customer,v_actor)
    on conflict(programme_id) do update set customer_id=excluded.customer_id,updated_at=v_now,updated_by=v_actor;
    if v_text is distinct from (select payment_instructions from factory_agent_programme.trade_terms where programme_id=p_programme) then
      perform factory_agent_programme.trade_write(p_programme,null,v_actor,'trade_payment_instructions_update',
        jsonb_build_object('instructions',v_text),null,v_now);
    end if;
    insert into public.audit_logs(user_id,action,module,description,metadata)
    values(auth.uid(),'factory_referral_settings_saved','factory_agents','Referral settings saved',
      jsonb_build_object('programme_id',p_programme,'actor_employee_id',v_actor));
    return jsonb_build_object('customer_id',v_customer,'payment_instructions',v_text);
  end if;

  if p_action in ('material_save','material_archive') then
    v_id := (p_data->>'id')::uuid;
    if p_action='material_archive' then
      update factory_agent_programme.marketing_materials set archived_at=coalesce(archived_at,v_now),updated_at=v_now,updated_by=v_actor
      where programme_id=p_programme and id=v_id;
      if not found then raise exception using errcode='P0002', message='Marketing material unavailable.'; end if;
      insert into public.audit_logs(user_id,action,module,description,metadata)
      values(auth.uid(),'factory_referral_material_archived','factory_agents','Referral material archived',
        jsonb_build_object('programme_id',p_programme,'record_id',v_id,'actor_employee_id',v_actor));
      return jsonb_build_object('id',v_id,'status','archived');
    end if;
    v_title := btrim(p_data->>'title');
    v_text := btrim(p_data->>'body');
    v_url := nullif(btrim(p_data->>'url'),'');
    if coalesce(length(v_title),0) not between 1 and 120 or coalesce(length(v_text),0) not between 1 and 1800
      or (v_url is not null and (length(v_url)>500 or v_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:]\\]*)?$')) then
      raise exception using errcode='22023', message='Enter the material title, content and optional HTTPS link.';
    end if;
    if v_id is null then
      insert into factory_agent_programme.marketing_materials(programme_id,title,body,url,updated_by)
      values(p_programme,v_title,v_text,v_url,v_actor) returning id into v_id;
    else
      update factory_agent_programme.marketing_materials set title=v_title,body=v_text,url=v_url,updated_at=v_now,updated_by=v_actor
      where programme_id=p_programme and id=v_id and archived_at is null;
      if not found then raise exception using errcode='P0002', message='Marketing material unavailable.'; end if;
    end if;
    insert into public.audit_logs(user_id,action,module,description,metadata)
    values(auth.uid(),'factory_referral_material_saved','factory_agents','Referral material saved',
      jsonb_build_object('programme_id',p_programme,'record_id',v_id,'actor_employee_id',v_actor));
    return jsonb_build_object('id',v_id,'title',v_title,'body',v_text,'url',v_url);
  end if;

  if p_action='earnings_generate' then
    v_agent := (p_data->>'agent_id')::uuid;
    v_kind := p_data->>'kind';
    v_period := factory_agent_programme.earnings_period(p_data->>'month',v_now);
    if coalesce(v_kind,'') not in ('rebate','commission') or v_period>=factory_agent_programme.earnings_period(null,v_now)
      or not exists (select 1 from factory_agent_programme.agents
        where programme_id=p_programme and id=v_agent and status<>'pending_activation') then
      raise exception using errcode='22023', message='Choose a registered agent, earnings kind and closed month.';
    end if;
    select * into v_statement from factory_agent_programme.earnings_statements
    where programme_id=p_programme and agent_id=v_agent and kind=v_kind and period_start=v_period;
    if v_statement.id is not null and v_statement.status<>'draft' then
      return factory_agent_programme.earnings_statement_json(v_statement.id,true);
    end if;
    if exists(select 1 from factory_agent_programme.earnings_statements
      where programme_id=p_programme and agent_id=v_agent and kind=v_kind and period_start<>v_period
        and (status='draft' or period_start>v_period)) then
      raise exception using errcode='PT409', message='Close the open draft and generate statements in chronological order.';
    end if;
    v_lines := factory_agent_programme.earnings_snapshot(p_programme,v_agent,v_period,v_kind);
    if v_statement.id is not null and v_statement.lines=v_lines then
      return factory_agent_programme.earnings_statement_json(v_statement.id,true);
    end if;
    select coalesce(sum((l->>'amount')::numeric),0) into v_amount from jsonb_array_elements(v_lines) l;
    insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,lines,subtotal,created_by)
    values(p_programme,v_agent,v_period,v_kind,v_lines,v_amount,v_actor)
    on conflict(programme_id,agent_id,kind,period_start) do update set lines=excluded.lines,subtotal=excluded.subtotal
    returning id into v_id;
    insert into public.audit_logs(user_id,action,module,description,metadata)
    values(auth.uid(),'earnings_generate','factory_agents','Agent earnings draft calculated',
      jsonb_build_object('programme_id',p_programme,'record_id',v_id,'actor_employee_id',v_actor));
    return factory_agent_programme.earnings_statement_json(v_id,true);
  end if;

  if p_action is null or p_action not in ('earnings_statement','earnings_adjust','earnings_approve','earnings_settle') then
    raise exception using errcode='22023', message='Choose a supported earnings action.';
  end if;
  select * into v_statement from factory_agent_programme.earnings_statements where programme_id=p_programme and id=(p_data->>'id')::uuid;
  if not found then raise exception using errcode='P0002', message='Earnings statement unavailable.'; end if;
  v_id := v_statement.id;
  if p_action='earnings_statement' then return factory_agent_programme.earnings_statement_json(v_id,true); end if;
  if p_action='earnings_adjust' then
    v_request := (p_data->>'request_id')::uuid;
    v_text := btrim(p_data->>'reason');
    if v_request is null or not factory_agent_programme.valid_number(p_data->'amount',-9999999999.99,9999999999.99,2)
      or (p_data->>'amount')::numeric=0 or coalesce(length(v_text),0) not between 1 and 500 then
      raise exception using errcode='22023', message='Provide a non-zero adjustment, a reason and a request ID.';
    end if;
    v_amount := (p_data->>'amount')::numeric;
    select * into v_adjustment from factory_agent_programme.earnings_adjustments where statement_id=v_id and request_id=v_request;
    if found then
      if (v_adjustment.amount,v_adjustment.reason) is distinct from (v_amount,v_text) then
        raise exception using errcode='PT409', message='The adjustment request was already used with different details.';
      end if;
      return factory_agent_programme.earnings_statement_json(v_id,true);
    end if;
    if v_statement.status<>'draft' then raise exception using errcode='PT409', message='Only draft statements can be adjusted.'; end if;
    insert into factory_agent_programme.earnings_adjustments(statement_id,request_id,amount,reason,created_by)
    values(v_id,v_request,v_amount,v_text,v_actor);
  elsif p_action='earnings_approve' then
    if v_statement.status<>'draft' then return factory_agent_programme.earnings_statement_json(v_id,true); end if;
    if v_statement.lines is distinct from factory_agent_programme.earnings_snapshot(p_programme,v_statement.agent_id,v_statement.period_start,v_statement.kind) then
      raise exception using errcode='PT409', message='Source transactions changed. Generate the draft again before approval.';
    end if;
    update factory_agent_programme.earnings_statements set status='approved',approved_by=v_actor,approved_at=v_now where id=v_id;
    insert into factory_agent_programme.earnings_notices(programme_id,agent_id,statement_id,title,body)
    values(p_programme,v_statement.agent_id,v_id,'Earnings statement approved',
      format('Your %s statement for %s is ready.',v_statement.kind,to_char(v_statement.period_start,'FMMonth YYYY')));
  else
    v_text := btrim(p_data->>'reference');
    if coalesce(length(v_text),0) not between 1 and 160 then
      raise exception using errcode='22023', message='Enter settlement reference evidence.';
    end if;
    if v_statement.status='settled' and v_statement.settlement_reference=v_text then
      return factory_agent_programme.earnings_statement_json(v_id,true);
    end if;
    if v_statement.status<>'approved' or exists(select 1 from factory_agent_programme.earnings_statements
      where programme_id=p_programme and lower(settlement_reference)=lower(v_text)) then
      raise exception using errcode='PT409', message='Only an approved statement can be settled with a unique reference.';
    end if;
    update factory_agent_programme.earnings_statements set status='settled',settled_by=v_actor,settled_at=v_now,settlement_reference=v_text where id=v_id;
    insert into factory_agent_programme.earnings_notices(programme_id,agent_id,statement_id,title,body)
    values(p_programme,v_statement.agent_id,v_id,'Earnings statement settled',
      format('Settlement evidence is available for your %s statement for %s.',v_statement.kind,to_char(v_statement.period_start,'FMMonth YYYY')));
  end if;
  insert into public.audit_logs(user_id,action,module,description,metadata)
  values(auth.uid(),p_action,'factory_agents','Agent earnings statement action',
    jsonb_build_object('programme_id',p_programme,'record_id',v_id,'actor_employee_id',v_actor));
  return factory_agent_programme.earnings_statement_json(v_id,true);
end;
$$;

revoke all on function public.factory_agentship_earnings_admin(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_earnings_admin(uuid,text,jsonb) to authenticated;
revoke all on function factory_agent_programme.protect_earnings_statement(),factory_agent_programme.protect_earnings_adjustment(),
  factory_agent_programme.validate_settings(jsonb),factory_agent_programme.earnings_period(text,timestamptz),
  factory_agent_programme.earnings_tier(jsonb,numeric,boolean),
  factory_agent_programme.earnings_source_lines(uuid,uuid,date,text),factory_agent_programme.earnings_snapshot(uuid,uuid,date,text),
  factory_agent_programme.earnings_statement_json(uuid,boolean),factory_agent_programme.earnings_progress(uuid,uuid,date,timestamptz),
  factory_agent_programme.earnings_command(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
