-- Personal qualification, direct attribution and commercial approval are separate facts.
-- An invitation attaches only to a new application; an existing agent can never acquire a parent.
create table factory_agent_programme.agent_invitations (
  programme_id uuid not null, agent_id uuid not null,
  code text not null unique default ('a-'||replace(gen_random_uuid()::text,'-','')),
  primary key(programme_id, agent_id),
  foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id)
);
create table factory_agent_programme.agent_attributions (
  programme_id uuid not null, application_id uuid not null, referrer_id uuid not null,
  attributed_at timestamptz not null default clock_timestamp(),
  primary key(programme_id,application_id),
  foreign key(programme_id,application_id) references factory_agent_programme.applications(programme_id,id),
  foreign key(programme_id,referrer_id) references factory_agent_programme.agents(programme_id,id)
);
create index agent_attributions_by_referrer on factory_agent_programme.agent_attributions(programme_id,referrer_id);
-- Only a separately authorized owner release may install these three evidence references.
-- A draft save, publication or portal request cannot authorize Agent Referral.
create table factory_agent_programme.referral_clearances (
  policy_id uuid primary key references factory_agent_programme.policies(id),
  confirmed_at timestamptz not null default clock_timestamp(),
  qualification_evidence text not null check(length(btrim(qualification_evidence))>0),
  net_basis_evidence text not null check(length(btrim(net_basis_evidence))>0),
  compliance_evidence text not null check(length(btrim(compliance_evidence))>0)
);
alter table factory_agent_programme.agent_invitations enable row level security;
alter table factory_agent_programme.agent_attributions enable row level security;
alter table factory_agent_programme.referral_clearances enable row level security;
revoke all on factory_agent_programme.agent_invitations,factory_agent_programme.agent_attributions,
 factory_agent_programme.referral_clearances from public,anon,authenticated,service_role;

create function factory_agent_programme.guard_agent_attribution() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if tg_op<>'INSERT' then raise exception using errcode='55000',message='Direct referral attribution is permanent.'; end if;
 -- A parent must already exist, and the child cannot yet have a membership.
 -- Thus every edge points backwards in creation order, including concurrent applications.
 perform 1 from factory_agent_programme.programmes where id=new.programme_id for update;
 if exists(select from factory_agent_programme.agents where programme_id=new.programme_id and application_id=new.application_id)
 or exists(select from factory_agent_programme.applications a join factory_agent_programme.portal_members m
    using(programme_id,issuer,subject) where a.programme_id=new.programme_id and a.id=new.application_id) then
   raise exception using errcode='55000',message='Only a new applicant can accept an Agent invitation.';
 end if;
 return new;
end $$;
create trigger agent_attribution_boundary before insert or update or delete on factory_agent_programme.agent_attributions
for each row execute function factory_agent_programme.guard_agent_attribution();

alter function factory_agent_programme.validate_settings(jsonb) rename to validate_settings_v1;
create function factory_agent_programme.validate_settings(p_settings jsonb) returns void
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare original jsonb:=p_settings-'agent_referral'; tier jsonb; mode text;
begin
 if p_settings ? 'agent_referral' then
   if jsonb_typeof(p_settings->'agent_referral') is distinct from 'object'
     or (p_settings->'agent_referral')-'minimum_personal_packs'<>'{}'::jsonb
     or not factory_agent_programme.valid_number(p_settings#>'{agent_referral,minimum_personal_packs}',1,2147483647,0)
     then raise exception using errcode='22023',message='Set the monthly personal sales qualification in retail packs.'; end if;
   for tier in select value from jsonb_array_elements(p_settings->'tiers') loop
     if tier ? 'pricing_percent' then
       if jsonb_typeof(tier->'pricing_percent') is distinct from 'object' or
         (tier->'pricing_percent')-array['wholesale','consignment','referral']<>'{}'::jsonb then
         raise exception using errcode='22023',message='Check the rank pricing modes.'; end if;
       for mode in select jsonb_object_keys(tier->'pricing_percent') loop
         if not factory_agent_programme.valid_number(tier->'pricing_percent'->mode,0,100,4) then
           raise exception using errcode='22023',message='Rank percentages must be between zero and 100.'; end if;
       end loop;
     end if;
     if not factory_agent_programme.valid_number(tier->'agent_referral_percent',0,100,4) then
       raise exception using errcode='22023',message='Set the Agent Referral percentage for each rank.';
     end if;
   end loop;
   original:=jsonb_set(original,'{tiers}',(select jsonb_agg(value-array['agent_referral_percent','pricing_percent'] order by ordinality)
     from jsonb_array_elements(p_settings->'tiers') with ordinality));
 end if;
 perform factory_agent_programme.validate_settings_v1(original);
end $$;

-- Preserve catalogue, overrides, operator, effective date and all other settings on the existing draft.
update factory_agent_programme.policies p set revision=revision+1,
 settings=settings||jsonb_build_object(
 'defaults','{"wholesale":{"kind":"percentage","value":20},"consignment":{"kind":"percentage","value":15},"referral":{"kind":"percentage","value":15}}'::jsonb,
 'agent_referral','{"minimum_personal_packs":10}'::jsonb,'rebate_tier_basis','monthly_volume',
 'tiers',(select jsonb_agg(coalesce(t,'{}')||jsonb_build_object('key',k,'name',initcap(k),'minimum_packs',n,
 'rebate_percent',r,'agent_referral_percent',a,'consignment_limit_packs',c) order by n)
 from (values('starter',0,0,1,20),('silver',100,2,1,50),('gold',500,4,2,150),('platinum',1000,5,3,300)) v(k,n,r,a,c)
 left join lateral(select value t from jsonb_array_elements(p.settings->'tiers') where value->>'key'=k) old on true))
 where p.programme_id=(select id from factory_agent_programme.programmes where slug='idamans') and p.published_at is null;

create function factory_agent_programme.verified_personal_packs(p_programme uuid,p_agent uuid,p_month date)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
 select coalesce(sum(quantity_packs),0) from factory_agent_programme.trade_earnings
 where programme_id=p_programme and agent_id=p_agent and mode in ('consignment','referral')
 and eligible_at >= (p_month::timestamp at time zone 'Asia/Kuala_Lumpur')
 and eligible_at < ((p_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur');
$$;

create function factory_agent_programme.agent_referral_rate(settings jsonb,packs numeric)
returns numeric language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case when packs >= (settings#>>'{agent_referral,minimum_personal_packs}')::numeric
 then coalesce((factory_agent_programme.earnings_tier(settings,packs)->>'agent_referral_percent')::numeric,0) else 0 end;
$$;

create function factory_agent_programme.direct_reward_lines(p_programme uuid,p_agent uuid,p_month date)
returns table(mode text,source_id uuid,policy_id uuid,policy_version integer,quantity_packs numeric,
 net_product_amount numeric,rate numeric,rate_basis text,amount numeric)
language sql stable set search_path=pg_catalog,pg_temp as $$
 with personal as materialized (select factory_agent_programme.verified_personal_packs(p_programme,p_agent,p_month) packs)
 select f.mode,f.source_id,p.id,p.version,f.quantity_packs,f.net_product_amount,
 r.rate,'verified_personal_volume'::text,round(f.net_product_amount*r.rate/100,2)
 from factory_agent_programme.agent_attributions a join factory_agent_programme.agents child
 on (child.programme_id,child.application_id)=(a.programme_id,a.application_id)
 join factory_agent_programme.trade_earnings f on (f.programme_id,f.agent_id)=(child.programme_id,child.id)
 join factory_agent_programme.policies p on (p.programme_id,p.id)=(f.programme_id,f.policy_id)
 join factory_agent_programme.referral_clearances c on c.policy_id=p.id cross join personal
 cross join lateral(select factory_agent_programme.agent_referral_rate(p.settings,personal.packs) rate) r
 where a.programme_id=p_programme and a.referrer_id=p_agent and f.eligible_at>=greatest(a.attributed_at,c.confirmed_at)
 and f.eligible_at >= (p_month::timestamp at time zone 'Asia/Kuala_Lumpur')
 and f.eligible_at < ((p_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur') and r.rate>0;
$$;
alter table factory_agent_programme.earnings_statements drop constraint earnings_statements_kind_check,
 add constraint earnings_statements_kind_check check(kind in ('commission','rebate','agent_referral'));

alter function factory_agent_programme.earnings_snapshot(uuid,uuid,date,text) rename to earnings_snapshot_v1;
create function factory_agent_programme.earnings_snapshot(p_programme uuid,p_agent uuid,p_period date,p_kind text)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
begin
 if p_kind<>'agent_referral' then return factory_agent_programme.earnings_snapshot_v1(p_programme,p_agent,p_period,p_kind); end if;
 -- Re-rate previously approved evidence after a return, including loss of the referrer's
 -- qualifying packs. Prior adjustments are subtracted so every difference settles once.
 return (with previous as materialized (
   select s.id,s.period_start,l.* from factory_agent_programme.earnings_statements s
   cross join lateral jsonb_to_recordset(s.lines) l(source_id uuid,mode text,policy_id uuid,policy_version int,
     rate numeric,amount numeric,source_statement_id uuid)
   where s.programme_id=p_programme and s.agent_id=p_agent and s.kind=p_kind
   and s.period_start<p_period and s.status in ('approved','settled')
 ), current_lines as (
   select to_jsonb(l)||jsonb_build_object('line_type','qualified_sale') line
   from factory_agent_programme.direct_reward_lines(p_programme,p_agent,p_period) l
 ), recalculated as materialized (
   select m.period_start,l.* from (select distinct period_start from previous where source_statement_id is null) m
   cross join lateral factory_agent_programme.direct_reward_lines(p_programme,p_agent,m.period_start) l
 ), offsets as (
   select h.*,coalesce(r.amount,0)-h.amount-coalesce((select sum(x.amount) from previous x
    where x.source_statement_id=h.id and x.source_id=h.source_id and x.mode=h.mode),0) delta
   from previous h left join recalculated r on(r.period_start,r.source_id,r.mode)=(h.period_start,h.source_id,h.mode)
   where h.source_statement_id is null
 ), combined as (select line from current_lines union all
 select jsonb_build_object('mode',mode,'source_id',source_id,'source_statement_id',id,'source_period',period_start,
   'policy_id',policy_id,'policy_version',policy_version,'line_type','late_return','amount',delta)
 from offsets where delta<>0)
 select coalesce(jsonb_agg(line order by line->>'source_period',line->>'mode',line->>'source_id'),'[]') from combined);
end $$;

-- Extend the existing permission, statement lock, approval and settlement implementation.
do $$ declare f text:=pg_get_functiondef('public.factory_agentship_earnings_admin(uuid,text,jsonb)'::regprocedure);
begin
 if strpos(f,'v_kind not in (''rebate'',''commission'')')=0 then raise exception 'Unexpected earnings authority'; end if;
 f:=replace(f,'not in (''rebate'',''commission'')','not in (''rebate'',''commission'',''agent_referral'')');
 f:=replace(f,'  if p_action=''earnings_generate'' then', $patch$
  if p_action='earnings_generate' and p_data->>'kind'='agent_referral' and not exists (
   select from factory_agent_programme.referral_clearances c join factory_agent_programme.policies p on p.id=c.policy_id
   where p.programme_id=p_programme and p.published_at is not null and c.confirmed_at<=v_now) then
    raise exception using errcode='55000',message='Agent Referral awaits owner clearance.';
  end if;
  if p_action='earnings_generate' then$patch$);
 f:=replace(f,'  if p_action=''earnings_adjust'' then',$patch$
  if p_action='earnings_adjust' and v_statement.kind='agent_referral' then
    raise exception using errcode='55000',message='Agent Referral statements require eligible transaction evidence.';
  end if;
  if p_action='earnings_adjust' then$patch$);
 execute f;
end $$;

create function factory_agent_programme.referral_enabled(p_policy uuid,p_now timestamptz) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
 select exists(select from factory_agent_programme.referral_clearances where policy_id=p_policy and confirmed_at<=p_now);
$$;

-- Product overrides take priority over optional rank pricing, followed by programme defaults.
do $$ declare f text:=pg_get_functiondef('factory_agent_programme.resolve_price(uuid,uuid,text,timestamptz,text)'::regprocedure);
begin
 if strpos(f,'v_terms := factory_agent_programme.price_terms(v_policy.settings,v_product.overrides,v_product.reference_price,p_mode);')=0 then raise exception 'Unexpected price resolver'; end if;
 f:=replace(f,'v_terms := factory_agent_programme.price_terms(v_policy.settings,v_product.overrides,v_product.reference_price,p_mode);',$p$
   if v_tier->'pricing_percent' ? p_mode and not (v_product.overrides ? p_mode) then
     v_terms:=factory_agent_programme.price_terms(v_policy.settings,jsonb_build_object(p_mode,jsonb_build_object(
       'kind','percentage','value',v_tier->'pricing_percent'->p_mode)),v_product.reference_price,p_mode)
       ||jsonb_build_object('rule_source','rank_override');
   else
     v_terms:=factory_agent_programme.price_terms(v_policy.settings,v_product.overrides,v_product.reference_price,p_mode);
   end if;$p$);
 execute f;
end $$;

-- Attach to the original registration transaction, before inserting the member/application.
do $$ declare f text:=pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
begin
 if strpos(f,'v_profile := factory_agent_programme.normalize_profile(p_data,p_email);')=0
 or strpos(f,'values(v_programme,p_issuer,p_subject,v_profile) returning * into v_app;')=0 then raise exception 'Unexpected registration authority'; end if;
 f:=replace(f,'v_profile := factory_agent_programme.normalize_profile(p_data,p_email);',$p$
    v_profile := factory_agent_programme.normalize_profile(p_data-'invitation_code',p_email);
    if v_app.id is not null and p_data ? 'invitation_code' and not exists (
      select from factory_agent_programme.agent_attributions a join factory_agent_programme.agent_invitations i
      on(i.programme_id,i.agent_id)=(a.programme_id,a.referrer_id)
      where a.programme_id=v_programme and a.application_id=v_app.id and i.code=p_data->>'invitation_code') then
      raise exception using errcode='55000',message='The application attribution cannot be changed.';
    end if;$p$);
 f:=replace(f,'values(v_programme,p_issuer,p_subject,v_profile) returning * into v_app;',$p$
        values(v_programme,p_issuer,p_subject,v_profile) returning * into v_app;
      if p_data ? 'invitation_code' then
        v_policy:=factory_agent_programme.applicable_policy(v_programme,v_now);
        insert into factory_agent_programme.agent_attributions(programme_id,application_id,referrer_id)
        select i.programme_id,v_app.id,i.agent_id from factory_agent_programme.agent_invitations i
          join factory_agent_programme.agents a on(a.programme_id,a.id)=(i.programme_id,i.agent_id)
        where i.programme_id=v_programme and i.code=p_data->>'invitation_code' and a.status='active'
          and factory_agent_programme.referral_enabled(v_policy.id,v_now);
        if not found then raise exception using errcode='22023',message='This Agent invitation is unavailable.'; end if;
      end if;$p$);
 if strpos(f,'case when p_action=''pricing'' then jsonb_build_object(''prices''')=0 then raise exception 'Unexpected catalogue projection'; end if;
 f:=replace(f,'case when p_action=''pricing'' then jsonb_build_object(''prices''',
   'case when p_action in(''catalogue'',''pricing'') then jsonb_build_object(''prices''');
 f:=replace(f,'''settlement_cycle'',v_policy.settings->''settlement_cycle'',''tier''',$p$
      'ranks',v_policy.settings->'tiers','pricing_defaults',v_policy.settings->'defaults',
      'agent_referral_minimum',v_policy.settings#>'{agent_referral,minimum_personal_packs}',
      'agent_referral_active',factory_agent_programme.referral_enabled(v_policy.id,v_now),
      'settlement_cycle',v_policy.settings->'settlement_cycle','tier'$p$);
 f:=replace(f,'''effective_from'',v_agreement.effective_from,''accepted_at'',v_accepted)', $p$
      'effective_from',v_agreement.effective_from,'accepted_at',v_accepted,'history',(
        select coalesce(jsonb_agg(jsonb_build_object('version',ag.version,'title',ag.title,'accepted_at',ac.accepted_at)
          order by ac.accepted_at desc),'[]') from factory_agent_programme.agreement_acceptances ac
        join factory_agent_programme.agreements ag on ag.id=ac.agreement_id
        where ac.programme_id=v_programme and ac.agent_id=v_agent.id))$p$);
 execute f;
end $$;

create function factory_agent_programme.simulate(p_programme uuid,p_agent uuid,p_data jsonb,p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
 pol factory_agent_programme.policies:=factory_agent_programme.applicable_policy(p_programme,p_now);
 member factory_agent_programme.agents; sku uuid:=(p_data->>'sku_id')::uuid; key text;
 w numeric; c numeric; r numeric; agents numeric; avg_packs numeric; rank_packs numeric;
 rank jsonb; rebate_rank jsonb; reference numeric; supplier numeric; settle numeric; commission numeric;
 margin numeric; rebate numeric; direct numeric; direct_unit numeric; customer numeric; rate numeric;
 channel text:=p_data->>'direct_mode';
begin
 if pol.id is null then raise exception using errcode='P0002',message='No programme policy applies.'; end if;
 if p_data - array['sku_id','wholesale','consignment','customer_referral','active_agents','average_packs','direct_mode']<>'{}'::jsonb
 or coalesce(channel,'') not in('wholesale','consignment','referral') then raise exception using errcode='22023',message='Select a valid transaction basis.'; end if;
 foreach key in array array['wholesale','consignment','customer_referral','active_agents','average_packs'] loop
   if not factory_agent_programme.valid_number(p_data->key,0,1000000,0) then raise exception using errcode='22023',message='Use whole non-negative quantities.'; end if;
 end loop;
 select * into strict member from factory_agent_programme.agents where programme_id=p_programme and id=p_agent;
 select i.reference_price into reference from factory_agent_programme.policy_products i join public.factory_finished_goods s on s.id=i.sku_id
 join factory_agent_programme.programmes g on g.id=p_programme
 where i.policy_id=pol.id and i.sku_id=sku and s.status='active'
 and (g.slug<>'idamans' or (i.sku_snapshot->>'sachets_per_pack'='6' and factory_agent_programme.is_idamans_retail_pack(s)));
 if reference is null then raise exception using errcode='P0002',message='An eligible product and retail reference price are required.'; end if;
 w:=(p_data->>'wholesale')::numeric; c:=(p_data->>'consignment')::numeric; r:=(p_data->>'customer_referral')::numeric;
 agents:=(p_data->>'active_agents')::numeric; avg_packs:=(p_data->>'average_packs')::numeric;
 rank_packs:=w+c+case when (pol.settings->>'referral_rebate')::boolean then r else 0 end;
 rank:=factory_agent_programme.earnings_tier(pol.settings,rank_packs);
 rebate_rank:=case when pol.settings->>'rebate_tier_basis'='transaction_tier' then
   (select t from jsonb_array_elements(pol.settings->'tiers') t where t->>'key'=coalesce(member.tier_key,
     factory_agent_programme.earnings_tier(pol.settings,0)->>'key')) else rank end;
 supplier:=(factory_agent_programme.resolve_price(p_programme,sku,'wholesale',p_now,member.tier_key)->>'unit_amount')::numeric;
 commission:=(factory_agent_programme.resolve_price(p_programme,sku,'referral',p_now,member.tier_key)->>'unit_amount')::numeric;
 if pol.settings->>'consignment_eligibility'='disabled' and (c>0 or (channel='consignment' and agents*avg_packs>0)) then
   raise exception using errcode='22023',message='Consignment is disabled by this policy.';
 elsif pol.settings->>'consignment_eligibility'<>'disabled' then
   settle:=(factory_agent_programme.resolve_price(p_programme,sku,'consignment',p_now,member.tier_key)->>'unit_amount')::numeric;
 end if;
 margin:=round(w*(reference-supplier)+c*(reference-coalesce(settle,0)),2);
 customer:=round(r*commission,2);
 rebate:=round(w*supplier*(rebate_rank->>'rebate_percent')::numeric/100,2)
    +round(c*coalesce(settle,0)*(rebate_rank->>'rebate_percent')::numeric/100,2)
    +case when (pol.settings->>'referral_rebate')::boolean then round(r*reference*(rebate_rank->>'rebate_percent')::numeric/100,2) else 0 end;
 rate:=factory_agent_programme.agent_referral_rate(pol.settings,c+r);
 direct_unit:=case channel when 'wholesale' then supplier when 'consignment' then settle else reference end;
 direct:=case when factory_agent_programme.referral_enabled(pol.id,p_now) then agents*round(avg_packs*coalesce(direct_unit,0)*rate/100,2) else 0 end;
 return jsonb_build_object('policy_version',pol.version,'currency','MYR','rank',rank->>'name','rank_packs',rank_packs,'verified_packs',c+r,
   'qualified',coalesce(c+r>=(pol.settings#>>'{agent_referral,minimum_personal_packs}')::numeric,false),
   'referral_active',factory_agent_programme.referral_enabled(pol.id,p_now),'rate',rate,'rebate_rate',rebate_rank->'rebate_percent',
   'reference_price',reference,'resale_margin',margin,'customer_commission',customer,'rebate',rebate,
   'agent_commission',direct,'total',margin+customer+rebate+direct);
end $$;

alter function factory_agent_programme.earnings_command(uuid,uuid,text,jsonb) rename to earnings_command_v1;
create function factory_agent_programme.earnings_command(p_programme uuid,p_agent uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
 at_time timestamptz:=clock_timestamp(); pol factory_agent_programme.policies;
 result jsonb; period date; verified numeric; enabled boolean; code text;
begin
 if p_action not in('earnings_dashboard','agent_invitation','simulate') then
   return factory_agent_programme.earnings_command_v1(p_programme,p_agent,p_action,p_data);
 end if;
 perform factory_agent_programme.trade_require_membership(p_programme,p_agent,at_time);
 if p_action='simulate' then return factory_agent_programme.simulate(p_programme,p_agent,p_data,at_time); end if;
 period:=factory_agent_programme.earnings_period(p_data->>'month',at_time);
 pol:=factory_agent_programme.applicable_policy(p_programme,least(at_time,((period+interval '1 month') at time zone 'Asia/Kuala_Lumpur')-interval '1 microsecond'));
 enabled:=factory_agent_programme.referral_enabled(pol.id,least(at_time,((period+interval '1 month') at time zone 'Asia/Kuala_Lumpur')-interval '1 microsecond'));
 if p_action='agent_invitation' then
   if p_data<>'{}'::jsonb or not enabled then raise exception using errcode='55000',message='Agent invitations are unavailable.'; end if;
   insert into factory_agent_programme.agent_invitations(programme_id,agent_id) values(p_programme,p_agent) on conflict do nothing;
   select i.code into strict code from factory_agent_programme.agent_invitations i where i.programme_id=p_programme and i.agent_id=p_agent;
   return jsonb_build_object('code',code);
 end if;
 result:=factory_agent_programme.earnings_command_v1(p_programme,p_agent,p_action,p_data);
 verified:=factory_agent_programme.verified_personal_packs(p_programme,p_agent,period);
 return result||jsonb_build_object('policy_available',pol.id is not null,'agent_referral',jsonb_build_object(
  'active',enabled,'minimum_packs',pol.settings#>'{agent_referral,minimum_personal_packs}','verified_packs',verified,
  'rate',factory_agent_programme.agent_referral_rate(pol.settings,verified),
  'estimated',(select coalesce(sum(amount),0) from factory_agent_programme.direct_reward_lines(p_programme,p_agent,period)),
  'code',(select i.code from factory_agent_programme.agent_invitations i where enabled and i.programme_id=p_programme and i.agent_id=p_agent),
  'activity',(select coalesce(jsonb_agg(to_jsonb(d) order by d.attributed_at desc),'[]') from (
   select a.attributed_at,coalesce(child.status,app.status) status from factory_agent_programme.agent_attributions a
   join factory_agent_programme.applications app on app.id=a.application_id
   left join factory_agent_programme.agents child on child.application_id=a.application_id
   where a.programme_id=p_programme and a.referrer_id=p_agent order by a.attributed_at desc limit 50) d)),
  'trend',(select jsonb_agg(jsonb_build_object('month',to_char(m,'YYYY-MM'),'packs',coalesce(t.packs,0)) order by m)
    from generate_series(period-interval '5 month',period,interval '1 month') m
    left join (select date_trunc('month',eligible_at at time zone 'Asia/Kuala_Lumpur') mon,sum(quantity_packs) packs
    from factory_agent_programme.trade_earnings where programme_id=p_programme and agent_id=p_agent
    and eligible_at>=((period-interval '5 month') at time zone 'Asia/Kuala_Lumpur')
    and eligible_at<((period+interval '1 month') at time zone 'Asia/Kuala_Lumpur') group by 1)t on t.mon=m));
end $$;

do $$ declare f text:=pg_get_functiondef('public.factory_agentship_portal(text,text,text,text,text,text,jsonb)'::regprocedure);
begin
 if strpos(f,'''referral_link'',''notification_read''')=0 then raise exception 'Unexpected portal routing'; end if;
 f:=replace(f,'''referral_link'',''notification_read''','''referral_link'',''notification_read'',''agent_invitation'',''simulate''');
 f:=replace(f,'''earnings_dashboard'',''earnings_statement'''||chr(10),'''earnings_dashboard'',''earnings_statement'',''simulate'''||chr(10));
 execute f;
end $$;
revoke all on function
 factory_agent_programme.guard_agent_attribution(), factory_agent_programme.validate_settings(jsonb),
 factory_agent_programme.verified_personal_packs(uuid,uuid,date), factory_agent_programme.agent_referral_rate(jsonb,numeric),
 factory_agent_programme.direct_reward_lines(uuid,uuid,date), factory_agent_programme.earnings_snapshot(uuid,uuid,date,text),
 factory_agent_programme.referral_enabled(uuid,timestamptz), factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz),
 factory_agent_programme.earnings_command(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';

create view factory_agent_programme.exposure_components as
select o.programme_id,o.agent_id,'committed'::text component,o.quantity::numeric quantity
  from factory_agent_programme.trade_orders o
  where o.mode='consignment' and o.status in ('submitted','approved','dispatched')
  union all
  select o.programme_id,o.agent_id,'custody',l.custody_quantity
  from factory_agent_programme.trade_orders o join factory_agent_programme.trade_lots l on l.order_id=o.id
  where o.mode='consignment' and o.status='received'
  union all
  select o.programme_id,o.agent_id,'sold_unpaid',i.quantity
  from factory_agent_programme.trade_orders o join factory_agent_programme.trade_events e on e.order_id=o.id
  join factory_agent_programme.trade_event_items i on i.event_id=e.id
  left join factory_agent_programme.trade_settlements s on s.id=e.settlement_id
  where o.mode='consignment' and e.kind='sale' and e.status='approved' and s.settled_at is null;
revoke all on factory_agent_programme.exposure_components from public,anon,authenticated,service_role;
create or replace view factory_agent_programme.trade_exposure as
select programme_id,agent_id,sum(quantity) quantity from factory_agent_programme.exposure_components group by 1,2;

do $$ declare f text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
begin
 if strpos(f,'''exposure_packs'',v_exposure')=0 then raise exception 'Unexpected consignment projection'; end if;
 f:=replace(f,'''exposure_packs'',v_exposure',$p$'exposure_packs',v_exposure,
 'exposure_breakdown',(select coalesce(jsonb_object_agg(x.component,x.packs),'{}') from (
 select component,sum(quantity) packs from factory_agent_programme.exposure_components where programme_id=p_programme
 and (v_scope is null or agent_id=v_scope) group by component) x)$p$);
 execute f;
end $$;

-- Validate rank percentage pricing at publication even if the programme default is fixed.
create function factory_agent_programme.check_rank_references() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if exists(select from jsonb_array_elements(new.settings->'tiers') t
   cross join lateral jsonb_object_keys(t->'pricing_percent') mode
   cross join lateral jsonb_array_elements(new.settings->'products') item
   where not coalesce(item->'overrides' ? mode,false) and coalesce((item->>'reference_price')::numeric,0)<=0
   and (mode<>'consignment' or new.settings->>'consignment_eligibility'<>'disabled')) then
   raise exception using errcode='22023',message='Rank percentage pricing requires an approved product reference price.';
 end if;
 return new;
end $$;
create trigger validate_rank_references before update of published_at on factory_agent_programme.policies
for each row when(old.published_at is null and new.published_at is not null) execute function factory_agent_programme.check_rank_references();
revoke all on function factory_agent_programme.check_rank_references() from public,anon,authenticated,service_role;

do $$ declare f text:=pg_get_functiondef('factory_agent_programme.trade_read(uuid,uuid,text,jsonb)'::regprocedure);
begin
 if strpos(f,'and (mode=''consignment'')=(p_action=''consignment_list'')')=0 then raise exception 'Unexpected orders list'; end if;
 f:=replace(f,'and (mode=''consignment'')=(p_action=''consignment_list'')',
   'and (p_action<>''order_list'' or p_data->>''status'' is null or status=p_data->>''status'') and (mode=''consignment'')=(p_action=''consignment_list'')');
 if strpos(f,'elsif p_action=''consignment_settlement_candidates''')=0 then raise exception 'Unexpected settlement projection'; end if;
 f:=replace(f,$old$return jsonb_build_object('items',v_items,'next_cursor',v_next);
  elsif p_action='consignment_settlement_candidates'$old$,$new$return jsonb_build_object('items',v_items,'next_cursor',v_next) || (
      select jsonb_build_object('payable_balance',coalesce(sum(amount) filter(where status='outstanding'),0),
        'awaiting_statement',(select coalesce(sum(e.amount),0) from factory_agent_programme.trade_events e
          join factory_agent_programme.trade_orders o on o.id=e.order_id where o.programme_id=p_programme
          and (v_scope is null or o.agent_id=v_scope) and e.kind='sale' and e.status='approved' and e.settlement_id is null),
        'nearest_due',min(due_date) filter(where status='outstanding' and amount>0),
        'settled_total',coalesce(sum(amount) filter(where status='settled'),0))
      from factory_agent_programme.trade_settlements
      where programme_id=p_programme and (v_scope is null or agent_id=v_scope));
  elsif p_action='consignment_settlement_candidates'$new$);
 execute f;
end $$;
