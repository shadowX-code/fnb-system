-- The existing rank and cap columns remain as migration evidence.
alter table factory_agent_programme.agents
  add column rank_automation_from date,
  add column legacy_consignment_cap_packs integer check(legacy_consignment_cap_packs>=0),
  drop constraint agents_consignment_approval_check,
  add constraint agents_consignment_approval_check check(consignment_approval in ('pending','approved','declined','suspended'));

-- Existing members retain the assigned rank through the rollout month. Only
-- genuine stored cap exceptions continue to constrain future rank limits.
update factory_agent_programme.agents a
set rank_automation_from=(factory_agent_programme.earnings_period(null,statement_timestamp())+interval '1 month')::date,
    legacy_consignment_cap_packs=case when a.consignment_limit_packs is distinct from (
      select (t->>'consignment_limit_packs')::int
      from jsonb_array_elements((factory_agent_programme.applicable_policy(a.programme_id,statement_timestamp())).settings->'tiers') t
      where t->>'key'=coalesce(a.tier_key,'') or a.tier_key is null and (t->>'minimum_packs')::numeric=0
      limit 1
    ) then a.consignment_limit_packs end
where a.status in ('active','suspended','terminated') or a.consignment_limit_packs is not null;

-- Use the same qualified sales, pricing snapshots and conversion as Earnings.
-- Close-date return cutoffs keep an already effective rank stable.
create function factory_agent_programme.closed_membership_rank_volume(p_programme uuid,p_agent uuid,p_month date)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
  with period as (
    select p_month::timestamp at time zone 'Asia/Kuala_Lumpur' starts_at,
      (p_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur' ends_at
  ), orders as materialized (
    select o.id,o.mode,o.policy_id,o.delivered_at,p.settings
    from factory_agent_programme.trade_orders o
    join factory_agent_programme.policies p on (p.programme_id,p.id)=(o.programme_id,o.policy_id)
    where (o.programme_id,o.agent_id)=(p_programme,p_agent)
      and factory_agent_programme.qualifies_for_rank(o.mode,p.settings)
  ), sources as (
    select i.price_snapshot,i.quantity-coalesce(r.quantity,0) units
    from orders o
    join factory_agent_programme.trade_order_items i on i.order_id=o.id
    join factory_agent_programme.trade_payments p on p.order_id=o.id and p.status='verified'
    cross join period m
    left join lateral (
      select sum(j.quantity) quantity
      from factory_agent_programme.trade_event_items j join factory_agent_programme.trade_events e on e.id=j.event_id
      where j.order_item_id=i.id and e.kind='return' and e.status='approved' and e.reviewed_at<m.ends_at
    ) r on true
    where o.mode in ('wholesale','dropshipping','referral') and o.delivered_at is not null and p.reviewed_at is not null
      and greatest(o.delivered_at,p.reviewed_at)>=m.starts_at and greatest(o.delivered_at,p.reviewed_at)<m.ends_at
    union all
    select i.price_snapshot,j.quantity-factory_agent_programme.consignment_sale_returned(e.id,j.lot_id,m.ends_at-interval '1 microsecond')
    from orders o
    join factory_agent_programme.trade_events e on e.order_id=o.id and e.kind='sale' and e.status='approved'
    join factory_agent_programme.trade_event_items j on j.event_id=e.id
    join factory_agent_programme.trade_order_items i on i.id=j.order_item_id
    join factory_agent_programme.trade_settlements s on s.id=e.settlement_id and s.status='settled'
    cross join period m
    where o.mode='consignment' and e.reviewed_at is not null and s.settled_at is not null
      and greatest(e.reviewed_at,s.settled_at)>=m.starts_at and greatest(e.reviewed_at,s.settled_at)<m.ends_at
  )
  select coalesce(sum(factory_agent_programme.qualifying_volume(units,price_snapshot)) filter(where units>0),0) from sources
$$;

create function factory_agent_programme.effective_membership_rank(
  p_agent factory_agent_programme.agents,p_policy factory_agent_programme.policies,p_at timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  month_start date:=factory_agent_programme.earnings_period(null,p_at);
  previous_month date:=(month_start-interval '1 month')::date;
  monthly_policy factory_agent_programme.policies;
  rank_key text;
  rank_data jsonb;
  closed_packs numeric;
  source text;
  starts_on date;
begin
  if p_policy.id is null or p_agent.id is null then return null; end if;
  if month_start<p_agent.rank_automation_from then
    rank_key:=p_agent.tier_key;
    starts_on:=p_policy.effective_from;
    source:='transition';
  else
    monthly_policy:=factory_agent_programme.applicable_policy(p_agent.programme_id,month_start::timestamp at time zone 'Asia/Kuala_Lumpur');
    closed_packs:=factory_agent_programme.closed_membership_rank_volume(p_agent.programme_id,p_agent.id,previous_month);
    rank_key:=factory_agent_programme.earnings_tier(coalesce(monthly_policy.settings,p_policy.settings),closed_packs)->>'key';
    starts_on:=greatest(month_start,p_policy.effective_from);
    source:='monthly';
  end if;
  select t into rank_data from jsonb_array_elements(p_policy.settings->'tiers') t where t->>'key'=rank_key;
  rank_data:=coalesce(rank_data,factory_agent_programme.earnings_tier(p_policy.settings,coalesce(closed_packs,0)));
  return rank_data||jsonb_build_object('rank_source',source,'rank_effective_from',starts_on,
    'qualification_month',case when source='monthly' then previous_month end,'qualification_packs',closed_packs);
end
$$;

create function factory_agent_programme.membership_rank_progress(
  p_agent factory_agent_programme.agents,p_policy factory_agent_programme.policies,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with period as (select factory_agent_programme.earnings_period(null,p_at) as month_start),
  volume as (
    select p.month_start,coalesce(sum(r.packs),0) packs from period p
    left join lateral factory_agent_programme.rank_volume_by_channel(p_agent.programme_id,p_agent.id,p.month_start) r on true
    group by p.month_start
  )
  select jsonb_build_object('month',v.month_start,'qualifying_packs',v.packs,
    'projected_rank',factory_agent_programme.earnings_tier(p_policy.settings,v.packs),
    'next_rank',n.tier,'packs_to_next_rank',greatest(0,(n.tier->>'minimum_packs')::numeric-v.packs),
    'next_effective_from',(v.month_start+interval '1 month')::date)
  from volume v cross join lateral (select factory_agent_programme.earnings_tier(p_policy.settings,v.packs,true) tier) n
$$;

create or replace function factory_agent_programme.consignment_price_limit(
  member factory_agent_programme.agents,settings jsonb,tier jsonb)
returns integer language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when member.status='active' and member.consignment_approval='approved'
      and settings->>'consignment_eligibility'='approved_only' and tier is not null
    then coalesce(least((tier->>'consignment_limit_packs')::integer,member.legacy_consignment_cap_packs),0) else 0 end
$$;

-- A closed or suspended member can resolve existing records with a still-enabled
-- subject. The active path retains current agreement checks for new commerce.
create function factory_agent_programme.trade_require_resolution_member(p_programme uuid,p_agent uuid,p_at timestamptz)
returns factory_agent_programme.agents language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare member factory_agent_programme.agents;
begin
  select a.* into member
  from factory_agent_programme.agents a where (a.programme_id,a.id)=(p_programme,p_agent)
    and a.status in ('suspended','terminated') and exists(
      select from factory_agent_programme.portal_members m where m.programme_id=p_programme and m.agent_id=p_agent and m.enabled);
  if found then return member; end if;
  return factory_agent_programme.trade_require_membership(p_programme,p_agent,p_at);
end
$$;

create function pg_temp.patch_effective_membership(target regprocedure,anchor text,revised text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,anchor)=0 then raise exception 'Effective membership patch anchor missing in %',target; end if;
  execute replace(definition,anchor,revised);
end
$$;

select pg_temp.patch_effective_membership('factory_agent_programme.trade_require_membership(uuid,uuid,timestamptz)',
  '  return v_agent;', $new$  v_agent.tier_key:=factory_agent_programme.effective_membership_rank(v_agent,
    factory_agent_programme.applicable_policy(p_programme,p_at),p_at)->>'key';
  return v_agent;$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.trade_check_consignment(factory_agent_programme.agents,factory_agent_programme.policies,integer,timestamptz)',
  $old$  select value into v_tier from jsonb_array_elements(p_policy.settings->'tiers') where
    (value->>'key'=p_agent.tier_key or (p_agent.tier_key is null and (value->>'minimum_packs')::int=0));
  v_limit := least((v_tier->>'consignment_limit_packs')::int,p_agent.consignment_limit_packs);$old$,
  $new$  v_tier:=factory_agent_programme.effective_membership_rank(p_agent,p_policy,p_at);
  v_limit:=factory_agent_programme.consignment_price_limit(p_agent,p_policy.settings,v_tier);$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.checkout_token(factory_agent_programme.policies,factory_agent_programme.agents,text,jsonb,text,timestamptz)',
  $old$then p_agent.consignment_limit_packs end$old$,
  $new$then factory_agent_programme.consignment_price_limit(p_agent,p_policy.settings,
    factory_agent_programme.effective_membership_rank(p_agent,p_policy,p_at)) end$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)',
  $old$      select coalesce(case when a.status='active' and a.consignment_approval='approved'
        and p.settings->>'consignment_eligibility'='approved_only'
        then least((t.value->>'consignment_limit_packs')::int,a.consignment_limit_packs) end,0)
      into v_cap from factory_agent_programme.agents a
      cross join lateral factory_agent_programme.applicable_policy(p_programme,v_now) p
      left join lateral jsonb_array_elements(p.settings->'tiers') t on (
        t.value->>'key'=a.tier_key or (a.tier_key is null and (t.value->>'minimum_packs')::int=0)
      ) and t.value is not null$old$,
  $new$      select factory_agent_programme.consignment_price_limit(a,p.settings,
        factory_agent_programme.effective_membership_rank(a,p,v_now))
      into v_cap from factory_agent_programme.agents a
      cross join lateral factory_agent_programme.applicable_policy(p_programme,v_now) p$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.admin_overview_monthly(uuid,text,timestamptz)',
  $old$  left join ranks r on r.key=a.tier_key or (a.tier_key is null and r.threshold=0)$old$,
  $new$  left join ranks r on r.key=(factory_agent_programme.effective_membership_rank(a,
    factory_agent_programme.applicable_policy(p_programme,p_at),p_at)->>'key')$new$);

select pg_temp.patch_effective_membership('public.factory_agents_admin_member_details(uuid,uuid)',
  $old$  select item into v_rank from jsonb_array_elements(v_policy.settings->'tiers') item
    where (v_member.tier_key is null and (item->>'minimum_packs')::numeric=0) or item->>'key'=v_member.tier_key;$old$,
  $new$  v_rank:=factory_agent_programme.effective_membership_rank(v_member,v_policy,v_at);$new$);

select pg_temp.patch_effective_membership('public.factory_agents_admin_member_details(uuid,uuid)',
  $old$'rank',v_rank->>'name','operating_entity'$old$,
  $new$'rank',v_rank->>'name','effective_rank',v_rank,'rank_progress',
    case when v_rank is not null then factory_agent_programme.membership_rank_progress(v_member,v_policy,v_at) end,
    'policy_consignment_limit_packs',v_rank->'consignment_limit_packs','legacy_consignment_cap_packs',v_member.legacy_consignment_cap_packs,
    'consignment_exposure_packs',coalesce((select quantity from factory_agent_programme.trade_exposure
      where programme_id=p_programme and agent_id=v_member.id),0),'operating_entity'$new$);

select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$  select t into v_tier from jsonb_array_elements(v_policy.settings->'tiers') t
    where (v_agent.tier_key is null and (t->>'minimum_packs')::numeric=0) or t->>'key'=v_agent.tier_key;$old$,
  $new$  v_tier:=factory_agent_programme.effective_membership_rank(v_agent,v_policy,v_now);
  v_agent.tier_key:=v_tier->>'key';$new$);

select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$'settlement_cycle',v_policy.settings->'settlement_cycle','tier',jsonb_build_object('name',v_tier->'name','rebate_percent',v_tier->'rebate_percent'),$old$,
  $new$'settlement_cycle',v_policy.settings->'settlement_cycle','tier',v_tier,
      'rank_progress',factory_agent_programme.membership_rank_progress(v_agent,v_policy,v_now),$new$);

-- Calls used by the simulator must render actual prices from the same rank as checkout.
select pg_temp.patch_effective_membership('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)',
  $old$member.tier_key$old$,
  $new$(factory_agent_programme.effective_membership_rank(member,pol,p_now)->>'key')$new$);

create function factory_agent_programme.is_membership_resolution_action(p_scope text,p_action text)
returns boolean language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case p_scope
    when 'trade' then p_action in (
      'order_list','order_detail','order_payment','order_cancel','order_return_request','order_delivery_link','dropshipping_online_payment',
      'consignment_list','consignment_detail','consignment_receive','consignment_cancel','consignment_disposition_request',
      'consignment_return_cancel','consignment_return_tracking','consignment_settlement_list','consignment_settlement_detail',
      'consignment_settlement_payment','trade_payment_instructions','trade_fulfilment_options','trade_payment_slip','payments_workspace')
    when 'workspace' then p_action='overview'
    when 'earnings' then p_action in ('earnings_dashboard','earnings_statement','notification_read')
    else false end
$$;

select pg_temp.patch_effective_membership('public.factory_agentship_portal(text,text,text,text,text,text,jsonb)',
  $old$  if v_session->>'state' is distinct from 'active' then$old$,
  $new$  if v_session->>'state' is distinct from 'active'
    and not (coalesce(v_session->>'state','') in ('suspended','terminated')
      and factory_agent_programme.is_membership_resolution_action(p_scope,p_action)) then$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
  $old$      perform factory_agent_programme.trade_require_membership(p_programme,p_agent,clock_timestamp());$old$,
  $new$      perform factory_agent_programme.trade_require_resolution_member(p_programme,p_agent,clock_timestamp());$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)',
  $old$  if p_agent is not null then perform factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now); end if;$old$,
  $new$  if p_agent is not null then
    if factory_agent_programme.is_membership_resolution_action('trade',p_action) then
      perform factory_agent_programme.trade_require_resolution_member(p_programme,p_agent,v_now);
    else
      perform factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
    end if;
  end if;$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.earnings_command_v1(uuid,uuid,text,jsonb)',
  $old$v_member factory_agent_programme.agents := factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);$old$,
  $new$v_member factory_agent_programme.agents;$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.earnings_command_v1(uuid,uuid,text,jsonb)',
  $old$begin
  if jsonb_typeof(p_data)$old$,
  $new$begin
  if factory_agent_programme.is_membership_resolution_action('earnings',p_action) then
    v_member:=factory_agent_programme.trade_require_resolution_member(p_programme,p_agent,v_now);
  else
    v_member:=factory_agent_programme.trade_require_membership(p_programme,p_agent,v_now);
  end if;
  if jsonb_typeof(p_data)$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.earnings_command_v1(uuid,uuid,text,jsonb)',
  $old$'membership_tier',v_member.tier_key,$old$,
  $new$'membership_tier',v_rank->>'key','effective_rank',v_rank,$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.earnings_command_v1(uuid,uuid,text,jsonb)',
  $old$  v_period date;$old$,
  $new$  v_period date;
  v_rank jsonb;$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.earnings_command_v1(uuid,uuid,text,jsonb)',
  $old$      v_period := factory_agent_programme.earnings_period(p_data->>'month',v_now);$old$,
  $new$      v_period := factory_agent_programme.earnings_period(p_data->>'month',v_now);
      v_rank:=factory_agent_programme.effective_membership_rank(v_member,
        factory_agent_programme.applicable_policy(p_programme,v_now),v_now);$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.earnings_command(uuid,uuid,text,jsonb)',
  $old$ perform factory_agent_programme.trade_require_membership(p_programme,p_agent,at_time);$old$,
  $new$ if p_action<>'earnings_dashboard' then
   perform factory_agent_programme.trade_require_membership(p_programme,p_agent,at_time);
 end if;$new$);

select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$(not v_member.enabled or v_agent.status='terminated')$old$, $new$(not v_member.enabled)$new$);
select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$if p_action='update_profile' then
      if v_agent.status='suspended' then raise exception using errcode='42501',message='Membership is suspended.'; end if;$old$,
  $new$if p_action='update_profile' then$new$);
select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$'state',case when v_agent.status='suspended' then 'suspended' when v_agreement.id is null$old$,
  $new$'state',case when v_agent.status in ('suspended','terminated') then v_agent.status when v_agreement.id is null$new$);
select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$  if p_action='accept_agreement' then
$old$,
  $new$  if p_action='accept_agreement' then
      if v_agent.status='terminated' then raise exception using errcode='42501',message='This membership has ended.'; end if;
$new$);
select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$  if v_agent.status<>'active' or v_accepted is null then$old$,
  $new$  if (v_agent.status<>'active' or v_accepted is null)
     and not (p_action='policy' and v_agent.status in ('suspended','terminated')) then$new$);
select pg_temp.patch_effective_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$'available_modes',(case when v_limit>0 then '["wholesale","consignment","referral"]'::jsonb else '["wholesale","referral"]'::jsonb end)
        || case when v_policy.settings#>>'{dropshipping,eligibility}'='all_active' then '["dropshipping"]'::jsonb else '[]'::jsonb end);$old$,
  $new$'available_modes',case when v_agent.status<>'active' then '[]'::jsonb else
        (case when v_limit>0 then '["wholesale","consignment","referral"]'::jsonb else '["wholesale","referral"]'::jsonb end)
        || case when v_policy.settings#>>'{dropshipping,eligibility}'='all_active' then '["dropshipping"]'::jsonb else '[]'::jsonb end end);$new$);

select pg_temp.patch_effective_membership('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$  if change_kind='identity' then
    if current_identity is null then$old$,
  $new$  if change_kind='identity' then
    if current_identity is null or exists(select from factory_agent_programme.agents a
      where a.programme_id=p_programme and a.id=p_agent and a.status='terminated') then$new$);
select pg_temp.patch_effective_membership('public.factory_agentship_membership_admin(uuid,text,jsonb)',
  $old$if not found or member.status not in ('active','suspended') then$old$,
  $new$if not found or (member.status not in ('active','suspended') and not (req.kind='bank' and member.status='terminated')) then$new$);
select pg_temp.patch_effective_membership('public.factory_agent_email_change_allowed(text,text,uuid,text)',
  $old$and m.enabled and a.status='active'$old$,
  $new$and m.enabled and a.status in ('active','suspended','terminated')$new$);

select pg_temp.patch_effective_membership('public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb)',
  $old$  elsif p_action in ('activate','suspend','reactivate','terminate','update') then$old$,
  $new$  elsif p_action='update' then
    raise exception using errcode='22023',message='Rank and consignment limits follow published policy. Use a consignment decision for eligibility.';
  elsif p_action in ('activate','suspend','reactivate','terminate','consignment_approve','consignment_decline','consignment_suspend') then$new$);

do $$
declare
  f regprocedure:='public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb)';
  definition text:=pg_get_functiondef(f);
  start_at integer:=strpos(definition,'    v_from := v_agent.status;');
  end_at integer:=strpos(definition,'  else'||chr(10)||'    raise exception using errcode=''22023'', message=''Choose a valid Agents action.'';');
  activation_start integer:=strpos(definition,'    if p_action in (''activate'',''reactivate'') then');
  activation_end integer:=strpos(definition,'    if p_action=''update'' then');
begin
  if start_at=0 or end_at<=start_at or activation_start=0 or activation_end<=activation_start then
    raise exception 'Agents decisions changed';
  end if;
  execute left(definition,start_at-1)||$new$
    if p_action like 'consignment_%' then
      v_from:=v_agent.consignment_approval;
      v_to:=case
        when p_action='consignment_approve' and v_agent.status='active' and v_from<>'approved' then 'approved'
        when p_action='consignment_decline' and v_agent.status in ('active','pending_activation') and v_from='pending' then 'declined'
        when p_action='consignment_suspend' and v_agent.status in ('active','suspended') and v_from='approved' then 'suspended'
      end;
      if v_to is null then raise exception using errcode='55000',message='This consignment decision is unavailable for the current state.'; end if;
      if v_to<>'approved' and v_reason is null then
        raise exception using errcode='22023',message='Enter a reason for this consignment decision.';
      end if;
      update factory_agent_programme.agents set consignment_approval=v_to,revision=revision+1,updated_at=v_when
        where programme_id=p_programme and id=p_id returning * into v_agent;
    else
      v_from:=v_agent.status;
      v_to:=case
        when p_action='activate' and v_from='pending_activation' then 'active'
        when p_action='suspend' and v_from='active' then 'suspended'
        when p_action='reactivate' and v_from='suspended' then 'active'
        when p_action='terminate' and v_from<>'terminated' then 'terminated'
      end;
      if v_to is null then raise exception using errcode='55000',message='This action is unavailable for the membership state.'; end if;
      if p_action in ('suspend','terminate') and v_reason is null then
        raise exception using errcode='22023',message='Enter a reason for this membership change.';
      end if;
      if p_action='terminate' and p_data->'confirmed' is distinct from 'true'::jsonb then
        raise exception using errcode='22023',message='Confirm formal termination of this membership.';
      end if;
$new$||substring(definition from activation_start for activation_end-activation_start)||$new$
      -- A formal termination denies new commerce through the membership state.
      -- Existing enabled subjects can still resolve their own records.
      update factory_agent_programme.agents set status=v_to, revision=revision+1, updated_at=v_when
        where programme_id=p_programme and id=p_id returning * into v_agent;
    end if;
$new$||substring(definition from end_at);
end
$$;

select pg_temp.patch_effective_membership('public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb)',
  $old$'consignment_approval',case when p_action='update' then p_data->'consignment_approval' end,
        'consignment_limit_packs',case when p_action='update' then p_data->'consignment_limit_packs' end$old$,
  $new$'consignment_approval',case when p_action like 'consignment_%' then v_to end$new$);

create function factory_agent_programme.registered_agent_workspace(
  p_programme uuid,p_page int,p_search text,p_filters jsonb)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  with clock as (
    select statement_timestamp() at_time
  ), directory as (
    select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'slug',g.slug,'name',coalesce(p.name,g.slug))
      order by g.slug),'[]') options
    from factory_agent_programme.programmes g
    left join lateral (select name from factory_agent_programme.policies where programme_id=g.id order by version desc limit 1) p on true
  ), scope as (
    select d.options,coalesce(p_programme,(d.options->0->>'id')::uuid) programme, clock.at_time
    from directory d cross join clock
  ), policy as (
    select s.*,p as terms from scope s left join lateral factory_agent_programme.applicable_policy(s.programme,s.at_time) p on true
  ), membership as materialized (
    select a.*,c.customer_name,c.status customer_status,
      factory_agent_programme.agent_membership_identity(a.programme_id,a.id,p.at_time) identity,
      factory_agent_programme.effective_membership_rank(a,p.terms,p.at_time) effective_rank,
      (p.terms).settings settings,p.at_time
    from policy p join factory_agent_programme.agents a on a.programme_id=p.programme
    left join public.factory_customers c on c.id=a.customer_id
  ), matched as (
    select m.* from membership m
    where (nullif(p_filters->>'membership','') is null or m.status=p_filters->>'membership')
      and (nullif(p_filters->>'rank','') is null or coalesce(m.effective_rank->>'key','unassigned')=p_filters->>'rank')
      and (nullif(p_filters->>'consignment','') is null or m.consignment_approval=p_filters->>'consignment')
      and position(lower(coalesce(left(p_search,120),'')) in lower(concat_ws(' ',m.id,m.identity->>'legal_name',
        m.identity->>'business_name',m.profile->>'contact_name',m.profile->>'email',m.customer_name)))>0
  ), page as (
    select * from matched order by updated_at desc,id limit 20 offset ((p_page-1)*20)
  ), rows as (
    select p.id,p.updated_at,jsonb_build_object('id',p.id,'status',p.status,'revision',p.revision,'profile',p.profile,'identity',p.identity,
      'tier_key',p.effective_rank->>'key','effective_rank',p.effective_rank,'customer_id',p.customer_id,
      'customer_name',p.customer_name,'customer_status',p.customer_status,'consignment_approval',p.consignment_approval,
      'consignment_limit_packs',factory_agent_programme.consignment_price_limit(a,p.settings,p.effective_rank),
      'policy_consignment_limit_packs',p.effective_rank->'consignment_limit_packs',
      'legacy_consignment_cap_packs',p.legacy_consignment_cap_packs,
      'required_version',(factory_agent_programme.required_agreement(p.programme_id,p.id,p.at_time)).version,
      'agreement_history',(select coalesce(jsonb_agg(jsonb_build_object('version',g.version,'title',g.title,'accepted_at',x.accepted_at,
        'individual',g.agent_id is not null) order by x.accepted_at desc),'[]') from factory_agent_programme.membership_acceptances x
        join factory_agent_programme.agreements g on g.id=x.agreement_id where x.programme_id=p.programme_id and x.agent_id=p.id),
      'readiness',(select factory_agent_programme.review_readiness(app,p.at_time) from factory_agent_programme.applications app where app.id=p.application_id),
      'accepted_agreement_version',accepted.version,'accepted_at',accepted.accepted_at) item
    from page p join factory_agent_programme.agents a using(programme_id,id)
    left join lateral (
      select g.version,x.accepted_at from factory_agent_programme.membership_acceptances x
      join factory_agent_programme.agreements g on g.programme_id=x.programme_id and g.id=x.agreement_id
      where x.programme_id=p.programme_id and x.agent_id=p.id order by g.version desc limit 1
    ) accepted on true
  )
  select jsonb_build_object('programmes',p.options,'programme_id',p.programme,'today',factory_agent_programme.business_day(p.at_time),
    'tiers',coalesce((p.terms).settings->'tiers','[]'),
    'current_agreement_version',(factory_agent_programme.applicable_agreement(p.programme,p.at_time)).version,
    'agreements',coalesce((select jsonb_agg(to_jsonb(g) order by version desc) from (
      select id,version,title,effective_from,published_at,null::text terms from factory_agent_programme.agreements
      where programme_id=p.programme and agent_id is null order by version desc limit 50) g),'[]'),
    'total',(select count(*) from matched),
    'rows',coalesce((select jsonb_agg(r.item order by r.updated_at desc,r.id) from rows r),'[]'),
    'summary',(select jsonb_build_object('active',count(*) filter(where status='active'),
      'consignment_approved',count(*) filter(where status='active' and consignment_approval='approved'),
      'suspended',count(*) filter(where status='suspended'),'terminated',count(*) filter(where status='terminated')) from membership))
  from policy p
$$;

create function public.factory_agents_registered(p_programme uuid,p_page integer,p_search text,p_filters jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
  perform factory_agent_programme.require_agent_admin(false);
  if p_programme is not null and not exists(select from factory_agent_programme.programmes where id=p_programme) then
    raise exception using errcode='P0002',message='Programme unavailable.';
  end if;
  if coalesce(p_page,0) not between 1 and 100000 or jsonb_typeof(p_filters) is distinct from 'object'
    or octet_length(p_filters::text)>500 or p_filters-array['membership','rank','consignment']<>'{}'::jsonb
    or coalesce(p_filters->>'membership','') not in ('','active','pending_activation','suspended','terminated')
    or coalesce(p_filters->>'consignment','') not in ('','pending','approved','declined','suspended') then
    raise exception using errcode='22023',message='Choose valid Registered Agents filters.';
  end if;
  return factory_agent_programme.registered_agent_workspace(p_programme,p_page,p_search,p_filters);
end
$$;

-- Existing callers keep their RPC signature and use the same directory projection.
select pg_temp.patch_effective_membership('public.factory_agents_admin_read(uuid,text,integer,text,text)',
  $old$  if p_view='changes' then$old$,
  $new$  if p_view='agents' then
    return factory_agent_programme.registered_agent_workspace(p_programme,p_page,p_search,'{}');
  end if;
  if p_view='changes' then$new$);

do $$
declare
  definition text:=pg_get_functiondef('public.factory_agents_admin_read(uuid,text,integer,text,text)'::regprocedure);
  old_query integer:=strpos(definition,'    union all'||chr(10)||'    select a.id,a.updated_at');
  query_end integer:=strpos(definition,chr(10)||'  )'||chr(10)||'  select (select count(*) from records)');
begin
  if old_query=0 or query_end<=old_query then raise exception 'Agents directory query changed'; end if;
  execute rtrim(left(definition,old_query-1),chr(10)||' ')||substring(definition from query_end);
end
$$;

revoke all on function factory_agent_programme.closed_membership_rank_volume(uuid,uuid,date),
  factory_agent_programme.effective_membership_rank(factory_agent_programme.agents,factory_agent_programme.policies,timestamptz),
  factory_agent_programme.membership_rank_progress(factory_agent_programme.agents,factory_agent_programme.policies,timestamptz),
  factory_agent_programme.trade_require_resolution_member(uuid,uuid,timestamptz),
  factory_agent_programme.is_membership_resolution_action(text,text),
  factory_agent_programme.registered_agent_workspace(uuid,int,text,jsonb),
  public.factory_agents_registered(uuid,int,text,jsonb)
from public,anon,authenticated,service_role;
grant execute on function public.factory_agents_registered(uuid,int,text,jsonb) to authenticated;
notify pgrst,'reload schema';
