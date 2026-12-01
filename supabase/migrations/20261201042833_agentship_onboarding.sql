-- Acceptance belongs to the verified subject before and after membership creation.
alter table factory_agent_programme.applications
  drop constraint applications_status_check,
  add check (status in ('submitted','information_requested','approved','rejected')),
  add column revision integer not null default 1,
  add column verified_at timestamptz,
  add unique(programme_id,id,issuer,subject);
alter table factory_agent_programme.portal_members add unique(programme_id,agent_id,issuer,subject);
alter table factory_agent_programme.agreement_acceptances
  drop constraint agreement_acceptances_pkey,
  drop constraint agreement_acceptances_programme_id_issuer_subject_fkey,
  alter column agent_id drop not null,
  add column application_id uuid,
  add primary key(programme_id,issuer,subject,agreement_id),
  add check (agent_id is not null or application_id is not null),
  add foreign key(programme_id,application_id,issuer,subject) references factory_agent_programme.applications(programme_id,id,issuer,subject),
  add foreign key(programme_id,agent_id,issuer,subject) references factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject);
create table factory_agent_programme.application_responses (
  application_id uuid not null references factory_agent_programme.applications(id),
  revision integer not null, previous_profile jsonb not null, request text not null,
  requested_at timestamptz not null, requested_by uuid not null references public.employees(id),
  responded_at timestamptz not null, primary key(application_id,revision)
);
alter table factory_agent_programme.application_responses enable row level security;
revoke all on factory_agent_programme.application_responses from public,anon,authenticated,service_role;
create trigger immutable_response before update or delete on factory_agent_programme.application_responses
 for each row execute function factory_agent_programme.agreement_immutable();
create view factory_agent_programme.membership_acceptances as
select ac.programme_id,coalesce(ac.agent_id,a.id) as agent_id,ac.agreement_id,ac.issuer,ac.subject,ac.accepted_at
from factory_agent_programme.agreement_acceptances ac left join factory_agent_programme.agents a
on a.programme_id=ac.programme_id and a.application_id=ac.application_id;
revoke all on factory_agent_programme.membership_acceptances from public,anon,authenticated,service_role;

-- Individually issued terms are additive. Another member never sees them.
alter table factory_agent_programme.agreements drop constraint agreements_programme_id_effective_from_key,
  add column agent_id uuid, add foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  add unique nulls not distinct(programme_id,agent_id,effective_from);
create or replace function factory_agent_programme.applicable_agreement(p_programme uuid,p_at timestamptz)
returns factory_agent_programme.agreements language sql stable set search_path=pg_catalog,pg_temp as $$
 select a from factory_agent_programme.agreements a where programme_id=p_programme and agent_id is null
 and published_at<=p_at and effective_from<=factory_agent_programme.business_day(p_at) order by effective_from desc limit 1;
$$;
create function factory_agent_programme.required_agreement(p_programme uuid,p_agent uuid,p_at timestamptz)
returns factory_agent_programme.agreements language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare standard factory_agent_programme.agreements; individual factory_agent_programme.agreements;
begin
 standard:=factory_agent_programme.applicable_agreement(p_programme,p_at);
 if standard.id is null or not exists(select from factory_agent_programme.membership_acceptances
   where programme_id=p_programme and agent_id=p_agent and agreement_id=standard.id) then return standard; end if;
 select * into individual from factory_agent_programme.agreements where programme_id=p_programme and agent_id=p_agent
   and published_at<=p_at and effective_from<=factory_agent_programme.business_day(p_at) order by effective_from desc limit 1;
 if found then return individual; end if;
 return standard;
end $$;

create function factory_agent_programme.record_acceptance(p_app factory_agent_programme.applications,p_agent uuid,
  p_agreement factory_agent_programme.agreements,p_data jsonb) returns timestamptz language plpgsql set search_path=pg_catalog,pg_temp as $$
declare stamp timestamptz;
begin
 if (p_app.id is null and p_agent is null) or p_app.status='rejected' or p_agreement.id is null or p_agreement.programme_id<>p_app.programme_id
   or p_data->'accepted' is distinct from 'true'::jsonb or (p_data->>'agreement_id')::uuid is distinct from p_agreement.id then
   raise exception using errcode='55000',message='Review and accept the current agreement version.'; end if;
 insert into factory_agent_programme.agreement_acceptances(programme_id,application_id,agent_id,agreement_id,issuer,subject)
   values(p_app.programme_id,p_app.id,p_agent,p_agreement.id,p_app.issuer,p_app.subject)
   on conflict(programme_id,issuer,subject,agreement_id) do nothing returning accepted_at into stamp;
 if found then
   insert into public.audit_logs(action,module,description,metadata)
     values('factory_agents_agreement_accepted','factory_agents','Agent Agreement acceptance recorded',
       jsonb_build_object('programme_id',p_app.programme_id,'record_id',coalesce(p_agent,p_app.id),'application_id',p_app.id,'agreement_id',p_agreement.id,'version',p_agreement.version));
 else
   select accepted_at into strict stamp from factory_agent_programme.agreement_acceptances
    where programme_id=p_app.programme_id and issuer=p_app.issuer and subject=p_app.subject and agreement_id=p_agreement.id;
 end if;
 return stamp;
end $$;

create function factory_agent_programme.review_readiness(app factory_agent_programme.applications, at_time timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare terms factory_agent_programme.agreements; policy factory_agent_programme.policies; entry jsonb; stamp timestamptz; verified timestamptz;
begin
 terms:=factory_agent_programme.applicable_agreement(app.programme_id,at_time);
 policy:=factory_agent_programme.applicable_policy(app.programme_id,at_time);
 entry:=factory_agent_programme.earnings_tier(policy.settings,0);
 select accepted_at into stamp from factory_agent_programme.agreement_acceptances where programme_id=app.programme_id
   and issuer=app.issuer and subject=app.subject and agreement_id=terms.id;
 verified:=app.verified_at;
 if verified is null then
   select u.email_confirmed_at into verified from auth.users u join factory_agent_programme.programmes g on g.id=app.programme_id
     where u.id::text=app.subject and lower(u.email)=lower(app.profile->>'email') and u.role='feedx_portal_agent'
       and u.raw_app_meta_data->>'feedx_agent_programme'=g.slug and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1';
 end if;
 return jsonb_build_object('verified_at',verified,'agreement_version',terms.version,'accepted_at',stamp,'initial_rank',entry,
   'review_blocker',case when app.status='information_requested' then 'Waiting for the applicant to respond.'
     when verified is null then 'Email verification is required.' when terms.id is null then 'No published agreement is effective.'
     when stamp is null then 'The applicant must accept the current agreement.' end,
   'activation_blocker',case when entry->>'key' is null then 'No effective programme policy with an entry rank.' end);
end $$;

-- The programme lock serializes approval, resubmission, agreement changes and retry.
create function factory_agent_programme.activate_ready_member(p_programme uuid,p_agent uuid)
returns factory_agent_programme.agents language plpgsql set search_path=pg_catalog,pg_temp as $$
declare member factory_agent_programme.agents; app factory_agent_programme.applications; ready jsonb; terms factory_agent_programme.agreements;
begin
 perform 1 from factory_agent_programme.programmes where id=p_programme for update;
 select * into strict member from factory_agent_programme.agents where programme_id=p_programme and id=p_agent for update;
 if member.status <> 'pending_activation' then return member; end if;
 select * into app from factory_agent_programme.applications where programme_id=p_programme and id=member.application_id and status='approved';
 if not found then return member; end if;
 ready:=factory_agent_programme.review_readiness(app,clock_timestamp());
 terms:=factory_agent_programme.required_agreement(p_programme,p_agent,clock_timestamp());
 if ready->>'review_blocker' is not null or ready->>'activation_blocker' is not null or not exists (
    select from factory_agent_programme.membership_acceptances ac join factory_agent_programme.portal_members pm using(programme_id,agent_id,issuer,subject)
    where ac.programme_id=p_programme and ac.agent_id=p_agent and ac.agreement_id=terms.id and pm.enabled) then return member; end if;
 update factory_agent_programme.agents set status='active',tier_key=coalesce(tier_key,ready#>>'{initial_rank,key}'),revision=revision+1,updated_at=clock_timestamp()
   where programme_id=p_programme and id=p_agent returning * into member;
 insert into public.audit_logs(action,module,user_id,description,metadata) values('factory_agents_activate','factory_agents',auth.uid(),
   'Approved Agent membership activated',jsonb_build_object('programme_id',p_programme,'record_id',p_agent,'from','pending_activation','to','active','rank',member.tier_key));
 return member;
end $$;
revoke all on function factory_agent_programme.required_agreement(uuid,uuid,timestamptz),
 factory_agent_programme.record_acceptance(factory_agent_programme.applications,uuid,factory_agent_programme.agreements,jsonb),
 factory_agent_programme.review_readiness(factory_agent_programme.applications,timestamptz),
 factory_agent_programme.activate_ready_member(uuid,uuid) from public,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION factory_agent_programme.trade_require_membership(p_programme uuid, p_agent uuid, p_at timestamp with time zone)
 RETURNS factory_agent_programme.agents
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_agent factory_agent_programme.agents;
  v_agreement factory_agent_programme.agreements;
begin
  select * into v_agent from factory_agent_programme.agents where programme_id=p_programme and id=p_agent and status='active';
  v_agreement := factory_agent_programme.required_agreement(p_programme,p_agent,p_at);
  if v_agent.id is null or v_agreement.id is null or not exists (
    select from factory_agent_programme.membership_acceptances aa
    join factory_agent_programme.portal_members pm using (programme_id,issuer,subject)
    where aa.programme_id=p_programme and aa.agent_id=p_agent and aa.agreement_id=v_agreement.id
      and pm.agent_id=p_agent and pm.enabled
  ) then
    raise exception using errcode='42501',message='An active membership and current agreement acceptance are required.';
  end if;
  return v_agent;
end;
$function$;

CREATE OR REPLACE FUNCTION public.factory_agents_admin_command(p_programme uuid, p_action text, p_id uuid DEFAULT NULL::uuid, p_revision integer DEFAULT NULL::integer, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  ready jsonb;
  v_from text;
  v_to text;
begin
  perform 1 from factory_agent_programme.programmes where id=p_programme for update;
  if not found then raise exception using errcode='P0002', message='Programme unavailable.'; end if;
  v_when := clock_timestamp();
  if length(v_reason)>1000 then raise exception using errcode='22023', message='Reason must be at most 1,000 characters.'; end if;

  if p_action='approve_activate' then p_action:='approve'; end if;
  if p_action in ('publish_agreement','issue_agreement') then
    if p_action='issue_agreement' and not exists(select from factory_agent_programme.agents where programme_id=p_programme and id=p_id and status<>'terminated') then
      raise exception using errcode='22023',message='Select a registered member of this programme.';
    end if;
    v_date := (p_data->>'effective_from')::date;
    if v_date is null or not isfinite(v_date) or v_date<factory_agent_programme.business_day(v_when)
      or v_date<=(select max(effective_from) from factory_agent_programme.agreements where programme_id=p_programme and agent_id is not distinct from (case when p_action='issue_agreement' then p_id end))
      or coalesce(length(btrim(p_data->>'title')),0) not between 1 and 120
      or coalesce(length(btrim(p_data->>'terms')),0) not between 1 and 16000 then
      raise exception using errcode='22023', message='Enter a title, terms and an effective date after the latest version.';
    end if;
    insert into factory_agent_programme.agreements(programme_id,version,title,terms,effective_from,published_by,agent_id)
      values(p_programme,(select coalesce(max(version),0)+1 from factory_agent_programme.agreements where programme_id=p_programme),
      btrim(p_data->>'title'),btrim(p_data->>'terms'),v_date,v_actor,case when p_action='issue_agreement' then p_id end) returning id into v_result;
  elsif p_action in ('approve','reject','request_information') then
    select * into v_app from factory_agent_programme.applications where programme_id=p_programme and id=p_id for update;
    if not found then raise exception using errcode='P0002', message='Application unavailable.'; end if;
    if p_action='approve' and v_app.status='approved' then
      select * into strict v_agent from factory_agent_programme.agents where programme_id=p_programme and application_id=p_id;
      if p_data ? 'customer_id' and v_customer is distinct from v_agent.customer_id then
        raise exception using errcode='55000',message='The approved membership has a different Factory Customer.'; end if;
      return jsonb_build_object('id',v_agent.id,'status','approved','membership_status',v_agent.status);
    end if;
    if p_revision is not null and p_revision<>v_app.revision then
      raise exception using errcode='55000',message='The application changed. Reopen it before reviewing.';
    end if;
    if v_app.status<>'submitted' and not (p_action='reject' and v_app.status='information_requested') then
      raise exception using errcode='55000', message='This application has already been reviewed.';
    end if;
    if p_action in ('request_information','reject') and v_reason is null then
      raise exception using errcode='22023', message='Enter a reason for this decision.';
    end if;
    v_from := v_app.status;
    v_to := case when p_action='approve' then 'approved' when p_action='request_information' then 'information_requested' else 'rejected' end;
    if p_action='approve' then
      ready:=factory_agent_programme.review_readiness(v_app,v_when);
      if ready->>'review_blocker' is not null then raise exception using errcode='55000',message=ready->>'review_blocker'; end if;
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
    update factory_agent_programme.applications set status=v_to, revision=revision+1, reviewed_at=v_when, reviewed_by=v_actor, review_reason=v_reason
      where id=p_id;
    if p_action='approve' then v_agent:=factory_agent_programme.activate_ready_member(p_programme,v_result); end if;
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
      v_agreement := factory_agent_programme.required_agreement(p_programme,p_id,v_when);
      if v_agreement.id is null or not exists (select from factory_agent_programme.membership_acceptances
        where programme_id=p_programme and agent_id=p_id and agreement_id=v_agreement.id) then
        raise exception using errcode='55000', message='The agent must accept the applicable agreement before becoming active.';
      end if;
    end if;
    if p_action='activate' and v_agent.application_id is not null then
      v_agent:=factory_agent_programme.activate_ready_member(p_programme,p_id);
      if v_agent.status<>'active' then raise exception using errcode='55000',message='Verified email, agreement acceptance and an effective entry rank are required.'; end if;
      return jsonb_build_object('id',p_id,'status',v_agent.status);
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
  return jsonb_build_object('id',v_result,'status',v_to,'membership_status',v_agent.status);
end;
$function$;

CREATE OR REPLACE FUNCTION public.factory_agents_admin_read(p_programme uuid DEFAULT NULL::uuid, p_view text DEFAULT 'applications'::text, p_page integer DEFAULT 1, p_search text DEFAULT ''::text, p_customer_search text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
      jsonb_build_object('id',a.id,'revision',a.revision,'readiness',factory_agent_programme.review_readiness(a,statement_timestamp()),'profile',a.profile,'status',a.status,'submitted_at',a.submitted_at,
        'reviewed_at',a.reviewed_at,'review_reason',a.review_reason) as item
    from factory_agent_programme.applications a
    where p_view='applications' and a.programme_id=v_programme and
      position(lower(coalesce(left(p_search,120),'')) in lower(concat_ws(' ',a.profile->>'contact_name',a.profile->>'business_name',a.profile->>'email'))) > 0
    union all
    select a.id,a.updated_at,jsonb_build_object('id',a.id,'profile',coalesce(a.profile,jsonb_build_object(
      'contact_name',coalesce(c.contact_person,c.customer_name),'business_name',c.customer_name,'email',c.email,'phone',c.phone)),
      'status',a.status,'revision',a.revision,'tier_key',a.tier_key,'customer_id',a.customer_id,'customer_name',c.customer_name,
      'consignment_approval',a.consignment_approval,'consignment_limit_packs',a.consignment_limit_packs,
      'agreement_history',(select coalesce(jsonb_agg(jsonb_build_object('version',g.version,'title',g.title,'accepted_at',x.accepted_at,'individual',g.agent_id is not null) order by x.accepted_at desc),'[]'::jsonb) from factory_agent_programme.membership_acceptances x join factory_agent_programme.agreements g on g.id=x.agreement_id where x.programme_id=a.programme_id and x.agent_id=a.id),
      'required_version',(factory_agent_programme.required_agreement(a.programme_id,a.id,statement_timestamp())).version,
      'readiness',(select factory_agent_programme.review_readiness(app,statement_timestamp()) from factory_agent_programme.applications app where app.id=a.application_id),
      'accepted_agreement_version',accepted.version,'accepted_at',accepted.accepted_at)
    from factory_agent_programme.agents a
    left join public.factory_customers c on c.id=a.customer_id
    left join lateral (
      select g.version,x.accepted_at from factory_agent_programme.membership_acceptances x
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
    from factory_agent_programme.agreements where programme_id=v_programme and agent_id is null order by version desc limit 50) g;
  return jsonb_build_object('programmes',v_programmes,'programme_id',v_programme,'rows',v_rows,'total',v_total,
    'agreements',v_agreements,'tiers',coalesce(v_policy.settings->'tiers','[]'::jsonb),
    'today',factory_agent_programme.business_day(statement_timestamp()),
    'current_agreement_version',(factory_agent_programme.applicable_agreement(v_programme,statement_timestamp())).version);
end;
$function$;

CREATE OR REPLACE FUNCTION public.factory_agent_portal_v1(p_slug text, p_issuer text, p_subject text, p_email text, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_programme uuid;
  v_app factory_agent_programme.applications;
  v_agent factory_agent_programme.agents;
  v_member factory_agent_programme.portal_members;
  v_agreement factory_agent_programme.agreements;
  v_policy factory_agent_programme.policies;
  ready jsonb;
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

    v_profile := factory_agent_programme.normalize_profile(p_data-array['invitation_code','accepted','agreement_id','application_revision'],p_email);
    if v_app.id is not null and p_data ? 'invitation_code' and not exists (
      select from factory_agent_programme.agent_attributions a join factory_agent_programme.agent_invitations i
      on(i.programme_id,i.agent_id)=(a.programme_id,a.referrer_id)
      where a.programme_id=v_programme and a.application_id=v_app.id and i.code=p_data->>'invitation_code') then
      raise exception using errcode='55000',message='The application attribution cannot be changed.';
    end if;
    if v_app.id is not null then
      if v_app.status='information_requested' then
        if (p_data->>'application_revision')::int is distinct from v_app.revision then
          raise exception using errcode='55000',message='Refresh your application before responding.'; end if;
        insert into factory_agent_programme.application_responses(application_id,revision,previous_profile,request,requested_at,requested_by,responded_at)
          values(v_app.id,v_app.revision,v_app.profile,v_app.review_reason,v_app.reviewed_at,v_app.reviewed_by,v_now);
        update factory_agent_programme.applications set profile=v_profile,status='submitted',reviewed_by=null,reviewed_at=null,
          review_reason=null,revision=revision+1,verified_at=v_now where id=v_app.id returning * into v_app;
        insert into public.audit_logs(action,module,description,metadata) values('factory_agents_resubmitted','factory_agents','Applicant responded to information request',
          jsonb_build_object('programme_id',v_programme,'record_id',v_app.id,'revision',v_app.revision));
      elsif v_app.profile<>v_profile then
        raise exception using errcode='55000',message='An application already exists for this identity.';
      end if;
    else
      insert into factory_agent_programme.applications(programme_id,issuer,subject,profile,verified_at)

        values(v_programme,p_issuer,p_subject,v_profile,v_now) returning * into v_app;
      if p_data ? 'invitation_code' then
        v_policy:=factory_agent_programme.applicable_policy(v_programme,v_now);
        insert into factory_agent_programme.agent_attributions(programme_id,application_id,referrer_id)
        select i.programme_id,v_app.id,i.agent_id from factory_agent_programme.agent_invitations i
          join factory_agent_programme.agents a on(a.programme_id,a.id)=(i.programme_id,i.agent_id)
        where i.programme_id=v_programme and i.code=p_data->>'invitation_code' and a.status='active'
          and factory_agent_programme.referral_enabled(v_policy.id,v_now);
        if not found then raise exception using errcode='22023',message='This Agent invitation is unavailable.'; end if;
      end if;
      insert into public.audit_logs(action,module,description,metadata)
        values('factory_agents_registered','factory_agents','Agent application submitted',
          jsonb_build_object('programme_id',v_programme,'record_id',v_app.id));
    end if;
    if v_app.status='submitted' then
      perform factory_agent_programme.record_acceptance(v_app,null,factory_agent_programme.applicable_agreement(v_programme,v_now),p_data);
    end if;
    return jsonb_build_object('application_id',v_app.id,'status',v_app.status,'submitted_at',v_app.submitted_at);
  end if;
  select * into v_member from factory_agent_programme.portal_members
    where programme_id=v_programme and issuer=p_issuer and subject=p_subject;
  select * into v_agent from factory_agent_programme.agents where programme_id=v_programme and id=v_member.agent_id;
  if p_action='application' then
    if v_app.id is null then raise exception using errcode='P0002',message='Application unavailable.'; end if;
    return jsonb_build_object('application_id',v_app.id,'status',v_app.status,'submitted_at',v_app.submitted_at,
      'profile',v_app.profile,'revision',v_app.revision,'information_request',case when v_app.status='information_requested' then v_app.review_reason end,
      'reviewed_at',v_app.reviewed_at,'membership_status',v_agent.status);
  end if;
  if v_member.agent_id is not null and (not v_member.enabled or v_agent.status='terminated') then
    raise exception using errcode='42501',message='Agent membership is unavailable.';
  end if;
  v_agreement:=factory_agent_programme.required_agreement(v_programme,v_agent.id,v_now);
  select accepted_at into v_accepted from factory_agent_programme.agreement_acceptances where programme_id=v_programme
    and issuer=p_issuer and subject=p_subject and agreement_id=v_agreement.id;
  if p_action in ('agreement','accept_agreement') then
    if v_app.status='rejected' or (p_action='accept_agreement' and v_member.agent_id is null and v_app.status is distinct from 'submitted') then
      raise exception using errcode='42501',message='Agreement acceptance is unavailable for this application.'; end if;
    if v_agreement.id is null then raise exception using errcode='P0002',message='No applicable agent agreement.'; end if;
    if p_action='accept_agreement' then
      -- A legacy portal member can predate applications. Its member binding remains the evidence owner.
      if v_app.id is null then v_app.programme_id:=v_programme; v_app.issuer:=p_issuer; v_app.subject:=p_subject; end if;
      v_accepted:=factory_agent_programme.record_acceptance(v_app,v_agent.id,v_agreement,p_data);
      if v_app.id is not null and v_app.verified_at is null then
        update factory_agent_programme.applications set verified_at=v_now where id=v_app.id;
      end if;
      if v_agent.status='pending_activation' then perform factory_agent_programme.activate_ready_member(v_programme,v_agent.id); end if;
    end if;
    return jsonb_build_object('id',v_agreement.id,'version',v_agreement.version,'title',v_agreement.title,'terms',v_agreement.terms,
      'effective_from',v_agreement.effective_from,'accepted_at',v_accepted,'history',(select coalesce(jsonb_agg(jsonb_build_object(
      'version',g.version,'title',g.title,'accepted_at',ac.accepted_at) order by ac.accepted_at desc),'[]') from factory_agent_programme.agreement_acceptances ac
      join factory_agent_programme.agreements g on g.id=ac.agreement_id where ac.programme_id=v_programme and ac.issuer=p_issuer and ac.subject=p_subject));
  end if;
  if p_action='session' then
    if v_agent.id is null then
      return jsonb_build_object('programme_code',p_slug,'email',p_email,'state',case
        when v_app.id is null then 'registration_required'
        when v_app.status='submitted' and v_agreement.id is null then 'agreement_unavailable'
        when v_app.status='submitted' and v_accepted is null then 'agreement_required' else v_app.status end);
    end if;
    if v_agent.status='pending_activation' and v_accepted is not null then
      v_agent:=factory_agent_programme.activate_ready_member(v_programme,v_agent.id);
      ready:=factory_agent_programme.review_readiness(v_app,v_now);
    end if;
    return jsonb_build_object('programme_code',p_slug,'agent_id',v_agent.id,'membership_status',v_agent.status,
      'activation_blocker',coalesce(ready->>'review_blocker',ready->>'activation_blocker'),
      'state',case when v_agent.status='suspended' then 'suspended' when v_agreement.id is null then 'agreement_unavailable'
      when v_accepted is null then 'agreement_required' when v_agent.status='active' then 'active' else 'pending_activation' end);
  end if;
  if v_member.enabled is distinct from true or v_agent.id is null then
    raise exception using errcode='42501',message='Agent membership is unavailable.'; end if;
  if p_action='profile' or p_action='update_profile' then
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
  v_limit := factory_agent_programme.consignment_price_limit(v_agent,v_policy.settings,v_tier);
  if p_action='policy' then
    return jsonb_build_object('programme_code',p_slug,'programme_name',v_policy.name,
      'policy_version',v_policy.version,'effective_from',v_policy.effective_from,'minimum_wholesale_packs',v_policy.settings->'minimum_wholesale_packs',

      'ranks',v_policy.settings->'tiers','pricing_defaults',v_policy.settings->'defaults',
      'wholesale_sell_through',coalesce((v_policy.settings#>>'{agent_referral,wholesale_sell_through}')::boolean,false),'agent_referral_minimum',v_policy.settings#>'{agent_referral,minimum_personal_packs}',
      'agent_referral_active',factory_agent_programme.referral_enabled(v_policy.id,v_now),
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
      and factory_agent_programme.sale_unit_available(p_slug,i.sku_snapshot,s)
    order by i.sku_id limit (v_page_size+1)
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(product order by sku_id) filter (where ordinal<=v_page_size),'[]'::jsonb),
    'next_cursor', max(sku_id::text) filter (where ordinal=v_page_size and item_count>v_page_size))
    into v_products from (
      select sku_id,row_number() over (order by sku_id) ordinal,count(*) over () item_count,
        jsonb_build_object('sku_id',sku_id,'code',sku_snapshot->'code','name',sku_snapshot->'name','packaging',
          sku_snapshot - array['id','code','name','uom']) ||
        case when p_action in('catalogue','pricing') then jsonb_build_object('prices',(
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
$function$;



do $$ declare f text:=pg_get_functiondef('public.factory_agent_portal_password_challenge(text,text,text,text,uuid,text)'::regprocedure);
begin
 if position('active_expires_at=v_now+interval ''15 minutes''' in f)=0 then raise exception 'Unexpected password challenge authority'; end if;
 execute replace(f,'active_expires_at=v_now+interval ''15 minutes''','active_expires_at=v_delivery_at+interval ''5 minutes''');
end $$;
