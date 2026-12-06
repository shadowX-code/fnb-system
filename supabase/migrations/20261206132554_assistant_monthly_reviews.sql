-- Opt-in, private, deterministic monthly monitoring. No provider call, business
-- write, stored session or caller-supplied identity is part of scheduled work.
create table feedx_integrations.assistant_review_watch (
  actor uuid not null references auth.users(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  enabled boolean not null,
  purchase_limit integer not null check (purchase_limit between 1 and 500),
  revenue_drop integer not null check (revenue_drop between 1 and 100),
  revision integer not null default 1,
  changed_at timestamptz not null default now(),
  due_at timestamptz not null default now(),
  last_checked timestamptz,
  last_outcome text check (last_outcome in ('checked','unavailable','failed')),
  primary key(actor,outlet_id)
);
create index assistant_review_due on feedx_integrations.assistant_review_watch(due_at) where enabled;

create table feedx_integrations.assistant_monthly_reviews (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null,
  outlet_id uuid not null,
  period date not null,
  version integer not null,
  created_at timestamptz not null default now(),
  snapshot jsonb not null,
  acknowledged_at timestamptz,
  follow_up_at timestamptz,
  closed_at timestamptz,
  foreign key(actor,outlet_id) references feedx_integrations.assistant_review_watch(actor,outlet_id) on delete cascade,
  unique(actor,outlet_id,period,version)
);
alter table feedx_integrations.assistant_review_watch enable row level security;
alter table feedx_integrations.assistant_monthly_reviews enable row level security;
revoke all on feedx_integrations.assistant_monthly_reviews, feedx_integrations.assistant_review_watch from public,anon,authenticated,service_role;

create function feedx_integrations.review_access() returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select auth.uid() is not null and public.current_user_role_id() is not null
    and public.current_user_has_permission('reports.view')
    and exists(select from auth.users where id=auth.uid() and deleted_at is null and (banned_until is null or banned_until<=now()))
    and exists(select from feedx_integrations.native_assistant_config where singleton and enabled
      and capability_connections->'read_operational_financials'='true'::jsonb)
$$;

-- Pure comparisons of authorized Reporting values. Nulls never trigger a
-- numeric alarm and do not mean the outlet is healthy.
create function feedx_integrations.review_findings(cur jsonb, prev jsonb, purchase_limit integer, revenue_drop integer)
returns jsonb language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare
  revenue numeric:=case when cur#>>'{financials,revenue,presence}'='present' then (cur#>>'{financials,revenue,amount}')::numeric end;
  purchases numeric:=case when cur#>>'{financials,purchase_based_cogs,presence}'='present' then (cur#>>'{financials,purchase_based_cogs,amount}')::numeric end;
  prior_revenue numeric:=case when prev#>>'{financials,revenue,presence}'='present' then (prev#>>'{financials,revenue,amount}')::numeric end;
  earnings numeric:=case when cur#>>'{financials,net_profit,presence}'='present'
    and cur->>'financial_completeness'='complete'
    and cur#>>'{financials,revenue,presence}'='present'
    and cur#>>'{financials,purchase_based_cogs,presence}'='present'
    and cur#>>'{financials,opex,presence}'='present' then (cur#>>'{financials,net_profit,amount}')::numeric end;
  prior_earnings numeric:=case when prev#>>'{financials,net_profit,presence}'='present'
    and prev->>'financial_completeness'='complete'
    and prev#>>'{financials,revenue,presence}'='present'
    and prev#>>'{financials,purchase_based_cogs,presence}'='present'
    and prev#>>'{financials,opex,presence}'='present' then (prev#>>'{financials,net_profit,amount}')::numeric end;
  ratio numeric; growth numeric; signals text[]:='{}'; priority text:='info';
begin
  if revenue>0 then ratio:=100*purchases/revenue; end if;
  if prior_revenue>0 then growth:=100*(revenue-prior_revenue)/prior_revenue; end if;
  if growth>0 and earnings<prior_earnings then signals:=array_append(signals,'margin_pressure'); end if;
  if earnings<0 then signals:=array_append(signals,'operating_loss'); end if;
  if ratio>=purchase_limit then signals:=array_append(signals,'purchase_ratio'); end if;
  if growth<=-revenue_drop then signals:=array_append(signals,'revenue_drop'); end if;
  if cardinality(signals)>0 then priority:='high'; end if;
  if earnings is null then signals:=array_append(signals,'incomplete'); end if;
  if cur->>'closing_stock_evidence' is null then signals:=array_append(signals,'stock_unpublished');
  elsif cur#>>'{closing_stock_evidence,valuation_status}' is distinct from 'complete' then signals:=array_append(signals,'stock_partial'); end if;
  if cardinality(signals)>0 and priority='info' then priority:='medium'; end if;
  return jsonb_build_object('current',cur,'prior',prev,'signals',signals,'priority',priority,
    'purchase_limit',purchase_limit,'revenue_drop',revenue_drop,'purchase_ratio',ratio,'revenue_change',growth);
end $$;

-- Caller holds the watch row lock. Re-running against the same evidence does
-- not create a new report, notification or receipt.
create function feedx_integrations.refresh_monthly_review(w feedx_integrations.assistant_review_watch)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  target date:=(date_trunc('month', now() at time zone 'Asia/Kuala_Lumpur')-interval '1 month')::date;
  prior date:=(target-interval '1 month')::date;
  result jsonb; previous feedx_integrations.assistant_monthly_reviews;
begin
  if w.actor is distinct from auth.uid() or not w.enabled or feedx_integrations.review_access() is not true
    or public.current_user_can_access_outlet(w.outlet_id) is not true then
    raise exception using errcode='42501',message='review_unavailable';
  end if;
  result:=feedx_integrations.review_findings(
    public.reporting_monthly_scope_financials(w.outlet_id,extract(year from target)::int,extract(month from target)::int),
    public.reporting_monthly_scope_financials(w.outlet_id,extract(year from prior)::int,extract(month from prior)::int),
    w.purchase_limit,w.revenue_drop);
  select * into previous from feedx_integrations.assistant_monthly_reviews r
    where r.actor=w.actor and r.outlet_id=w.outlet_id and r.period=target order by r.version desc limit 1;
  if previous.snapshot is distinct from result then
    insert into feedx_integrations.assistant_monthly_reviews(actor,outlet_id,period,version,snapshot)
      values(w.actor,w.outlet_id,target,coalesce(previous.version,0)+1,result);
  end if;
  update feedx_integrations.assistant_review_watch set last_checked=now(),last_outcome='checked',
    due_at=(date_trunc('day',now() at time zone 'Asia/Kuala_Lumpur')+interval '1 day 6 hours') at time zone 'Asia/Kuala_Lumpur'
    where actor=w.actor and outlet_id=w.outlet_id;
end $$;

-- No public dispatcher can invoke this worker or supply an actor. Replay the
-- subscription owner's current identity only inside this transaction.
create function feedx_integrations.monthly_review_tick() returns integer
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  w feedx_integrations.assistant_review_watch; mail text; n integer:=0;
  old_claims text:=current_setting('request.jwt.claims',true);
  old_sub text:=current_setting('request.jwt.claim.sub',true);
begin
  for w in select * from feedx_integrations.assistant_review_watch where enabled and due_at<=now()
    order by due_at,actor,outlet_id limit 20 for update skip locked
  loop
    begin
      select email into mail from auth.users where id=w.actor;
      perform set_config('request.jwt.claim.sub',w.actor::text,true);
      perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',w.actor,'email',mail)::text,true);
      perform feedx_integrations.refresh_monthly_review(w);
      n:=n+1;
    exception when others then
      update feedx_integrations.assistant_review_watch set last_checked=now(),
        last_outcome=case when sqlstate='42501' then 'unavailable' else 'failed' end,
        due_at=now()+interval '6 hours' where actor=w.actor and outlet_id=w.outlet_id;
    end;
    perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
    perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  end loop;
  return n;
end $$;
revoke all on function feedx_integrations.monthly_review_tick(),
  feedx_integrations.review_access(),feedx_integrations.review_findings(jsonb,jsonb,integer,integer),
  feedx_integrations.refresh_monthly_review(feedx_integrations.assistant_review_watch)
  from public,anon,authenticated,service_role;

create function public.assistant_monthly_review(p_action text,p_outlet uuid default null,p_options jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  uid uuid:=auth.uid(); w feedx_integrations.assistant_review_watch; rows_out jsonb;
  desired boolean; lim integer; drop_pct integer;
begin
  if feedx_integrations.review_access() is not true then
    raise exception using errcode='42501',message='review_unavailable';
  end if;
  if p_action is null or jsonb_typeof(p_options) is distinct from 'object' or octet_length(p_options::text)>512 then
    raise exception using errcode='22023',message='invalid_review_request';
  end if;
  if p_action='inbox' then
    select coalesce(jsonb_agg(x order by x.period desc,x.created_at desc),'[]'::jsonb) into rows_out from (
      select r.id,w1.outlet_id,r.period,r.created_at,r.snapshot->>'priority' as priority
      from feedx_integrations.assistant_review_watch w1
      cross join lateral (select * from feedx_integrations.assistant_monthly_reviews t
        where t.actor=uid and t.outlet_id=w1.outlet_id order by period desc,version desc limit 1) r
      where w1.actor=uid and w1.enabled and r.acknowledged_at is null
        and public.current_user_can_access_outlet(w1.outlet_id)
      order by r.period desc,r.created_at desc limit 24
    ) x;
    return rows_out;
  end if;
  if p_outlet is null or public.current_user_can_access_outlet(p_outlet) is not true then
    raise exception using errcode='42501',message='review_unavailable';
  end if;
  if p_action='save' then
    perform pg_advisory_xact_lock(hashtextextended('review:'||uid::text,0));
    select * into w from feedx_integrations.assistant_review_watch where actor=uid and outlet_id=p_outlet for update;
    if jsonb_typeof(p_options->'enabled') is distinct from 'boolean'
      or coalesce(p_options->>'purchase_limit','') !~ '^[0-9]{1,3}$'
      or coalesce(p_options->>'revenue_drop','') !~ '^[0-9]{1,3}$'
      or (p_options->>'revision')::integer is distinct from coalesce(w.revision,0) then
      raise exception using errcode='40001',message='review_configuration_changed';
    end if;
    desired:=(p_options->>'enabled')::boolean;
    lim:=(p_options->>'purchase_limit')::integer;
    drop_pct:=(p_options->>'revenue_drop')::integer;
    if lim not between 1 and 500 or drop_pct not between 1 and 100 or (w.actor is null and not desired) then
      raise exception using errcode='22023',message='invalid_review_request';
    end if;
    if desired and not coalesce(w.enabled,false) and
      (select count(*) from feedx_integrations.assistant_review_watch where actor=uid and enabled)>=24 then
      raise exception 'review_watch_limit';
    end if;
    if (w.enabled,w.purchase_limit,w.revenue_drop) is distinct from (desired,lim,drop_pct) then
      insert into feedx_integrations.assistant_review_watch(actor,outlet_id,enabled,purchase_limit,revenue_drop)
        values(uid,p_outlet,desired,lim,drop_pct)
        on conflict(actor,outlet_id) do update set enabled=desired,purchase_limit=lim,revenue_drop=drop_pct,
          revision=w.revision+1,changed_at=now(),due_at=now() returning * into w;
      if desired then perform feedx_integrations.refresh_monthly_review(w); end if;
    end if;
  elsif p_action in ('acknowledge','follow_up','close') then
    update feedx_integrations.assistant_monthly_reviews
      set acknowledged_at=coalesce(acknowledged_at,now()),
        follow_up_at=case when p_action='follow_up' then coalesce(follow_up_at,now()) else follow_up_at end,
        closed_at=case when p_action='close' then coalesce(closed_at,now()) else closed_at end
      where actor=uid and outlet_id=p_outlet and id=(p_options->>'id')::uuid
        and (p_action<>'follow_up' or closed_at is null) and (p_action<>'close' or follow_up_at is not null);
    if not found then raise exception using errcode='42501',message='review_unavailable'; end if;
  elsif p_action<>'list' then raise exception using errcode='22023',message='invalid_review_request';
  end if;
  select * into w from feedx_integrations.assistant_review_watch where actor=uid and outlet_id=p_outlet;
  select coalesce(jsonb_agg(x order by x.period desc,x.version desc),'[]'::jsonb) into rows_out from (
    select id,period,version,created_at,snapshot,acknowledged_at,follow_up_at,closed_at
    from feedx_integrations.assistant_monthly_reviews where actor=uid and outlet_id=p_outlet
    order by period desc,version desc limit 24
  ) x;
  return jsonb_build_object('watch',case when w.actor is not null then to_jsonb(w)-'actor' end,'reviews',rows_out);
end $$;
revoke all on function public.assistant_monthly_review(text,uuid,jsonb) from public,anon,service_role;
grant execute on function public.assistant_monthly_review(text,uuid,jsonb) to authenticated;

-- A small due-only batch every fifteen minutes. No subscriptions are installed.
select cron.schedule('feedx-assistant-monthly-reviews','7,22,37,52 * * * *','select feedx_integrations.monthly_review_tick()');
notify pgrst,'reload schema';
