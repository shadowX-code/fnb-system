-- Factory Customers keeps the master record. Scope evidence is separate so linking a
-- legacy customer leaves its master data and dispatch history intact.
create table factory_agent_programme.customer_identity_evidence (
  customer_id uuid primary key references public.factory_customers(id),
  legal_entity_id uuid not null references public.legal_entities(id),
  verified_name text not null,
  verified_email text not null,
  business_registration text,
  verified_by uuid not null references public.employees(id),
  verified_at timestamptz not null default clock_timestamp()
);
alter table factory_agent_programme.customer_identity_evidence enable row level security;
revoke all on factory_agent_programme.customer_identity_evidence from public,anon,authenticated,service_role;
create trigger customer_identity_immutable before update or delete on factory_agent_programme.customer_identity_evidence
  for each row execute function factory_agent_programme.agreement_immutable();

create function factory_agent_programme.customer_identity_key(p_text text)
returns text language sql immutable strict set search_path=pg_catalog,pg_temp as $$
  select nullif(regexp_replace(lower(p_text),'[^[:alnum:]]','','g'),'');
$$;

create function factory_agent_programme.customer_scope_conflict(p_customer uuid,p_entity uuid,p_at timestamptz)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from factory_agent_programme.customer_identity_evidence e where e.customer_id=p_customer and e.legal_entity_id<>p_entity)
    or exists(select from factory_agent_programme.trade_orders o join factory_agent_programme.policies p on p.id=o.policy_id
      where o.customer_id=p_customer and p.legal_entity_id<>p_entity)
    or exists(select from factory_agent_programme.agents a
      cross join lateral factory_agent_programme.applicable_policy(a.programme_id,p_at) p
      where a.customer_id=p_customer and p.legal_entity_id<>p_entity);
$$;

create function factory_agent_programme.customer_resolution_options(
  p_programme uuid,p_profile jsonb,p_verified boolean,p_at timestamptz,p_search text default null
) returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  v_policy factory_agent_programme.policies := factory_agent_programme.applicable_policy(p_programme,p_at);
  v_entity public.legal_entities;
  v_name text := factory_agent_programme.customer_identity_key(coalesce(p_profile->>'business_name',p_profile->>'contact_name'));
  v_email text := nullif(lower(btrim(p_profile->>'email')),'');
  v_phone text := nullif(regexp_replace(p_profile->>'phone','[^0-9]','','g'),'');
  v_registration text := factory_agent_programme.customer_identity_key(p_profile->>'registration_number');
  v_candidates jsonb;
  v_count integer;
begin
  select * into v_entity from public.legal_entities where id=v_policy.legal_entity_id and is_active;
  if v_entity.id is null then
    return jsonb_build_object('state','scope_unavailable');
  end if;
  if not coalesce(p_verified,false) or v_email is null or v_name is null
    or coalesce(p_profile->>'kind','') not in ('individual','business') then
    return jsonb_build_object('state','identity_unverified','legal_entity',v_entity.legal_company_name);
  end if;

  with matching as (
    select c.id,c.customer_name as name,c.customer_code as code,c.status,e.legal_entity_id as scoped_entity,
      (e.verified_name=v_name and e.verified_email=v_email) as verified_identity,
      coalesce(lower(btrim(c.email))=v_email,false) as email_match,
      coalesce(factory_agent_programme.customer_identity_key(c.customer_name)=v_name,false) as name_match,
      coalesce(nullif(regexp_replace(c.phone,'[^0-9]','','g'),'')=v_phone,false) as phone_match,
      coalesce(e.business_registration=v_registration,false) as registration_match,
      coalesce(e.business_registration<>v_registration,false) as registration_conflict,
      exists(select from factory_agent_programme.agents a where a.programme_id=p_programme and a.customer_id=c.id) as already_linked
    from public.factory_customers c
    left join factory_agent_programme.customer_identity_evidence e on e.customer_id=c.id
    where lower(btrim(c.email))=v_email or factory_agent_programme.customer_identity_key(c.customer_name)=v_name
      or nullif(regexp_replace(c.phone,'[^0-9]','','g'),'')=v_phone or e.business_registration=v_registration
      or (nullif(btrim(p_search),'') is not null and c.status='active'
        and position(lower(btrim(p_search)) in lower(concat_ws(' ',c.customer_name,c.customer_code)))>0)
    order by c.customer_name,c.id limit 51
  ), candidates as (
    select m.*,factory_agent_programme.customer_scope_conflict(m.id,v_entity.id,p_at) as scope_conflict
    from matching m
  )
  select count(*),coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'name',name,'code',code,'status',status,'scope',case when scope_conflict then 'conflict'
      when scoped_entity=v_entity.id then 'verified' else 'unverified' end,
    'already_linked',already_linked,'name_match',name_match,'email_match',email_match,
    'phone_match',phone_match,'registration_match',registration_match,'registration_conflict',registration_conflict,
    'verified_match', scoped_entity=v_entity.id and verified_identity and not scope_conflict and not already_linked and status='active'
      and name_match and email_match and (p_profile->>'kind'='individual' or registration_match),
    'can_link',status='active' and not scope_conflict and not already_linked and not registration_conflict
  ) order by name,id),'[]'::jsonb) into v_count,v_candidates from candidates;
  return jsonb_build_object('state',case when v_count=0 then 'create'
    when v_count=1 and v_candidates#>>'{0,verified_match}'='true' then 'reuse' else 'review' end,
    'legal_entity',v_entity.legal_company_name,'legal_entity_id',v_entity.id,'candidates',v_candidates,
    'can_create_distinct', not exists (
      select from public.factory_customers c
      left join factory_agent_programme.customer_identity_evidence e on e.customer_id=c.id
      where (lower(btrim(c.email))=v_email or e.business_registration=v_registration)
        and (e.legal_entity_id is null or e.legal_entity_id=v_entity.id)
    ));
end;
$$;

create function factory_agent_programme.provision_customer(
  p_programme uuid,p_record_id uuid,p_profile jsonb,p_verified boolean,p_when timestamptz,p_actor uuid,p_data jsonb
) returns uuid language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  v_options jsonb;
  v_customer uuid := (p_data->>'customer_id')::uuid;
  v_choice text := coalesce(p_data->>'customer_resolution','auto');
  v_evidence text := nullif(btrim(p_data->>'customer_evidence'),'');
  v_entity uuid;
  v_customer_name text := coalesce(p_profile->>'business_name',p_profile->>'contact_name');
  v_kind text := p_profile->>'kind';
  v_registration text := factory_agent_programme.customer_identity_key(p_profile->>'registration_number');
  v_status text;
begin
  if v_choice not in ('auto','link','create') or (v_choice='auto' and v_customer is not null)
    or (v_choice='link' and v_customer is null) or (v_choice='create' and v_customer is not null)
    or (v_choice<>'auto' and coalesce(length(v_evidence),0) not between 12 and 500) then
    raise exception using errcode='22023',message='Choose a customer resolution and record the verification evidence.';
  end if;
  -- Serialize comparison and insertion with other programmes and the Factory customer editor.
  lock table public.factory_customers in share row exclusive mode;
  v_options := factory_agent_programme.customer_resolution_options(p_programme,p_profile,p_verified,p_when);
  v_status := v_options->>'state';
  v_entity := (v_options->>'legal_entity_id')::uuid;
  if v_status='scope_unavailable' then
    raise exception using errcode='55000',message='An effective programme policy with an active Legal Entity is required.';
  end if;
  if v_status='identity_unverified' then
    raise exception using errcode='55000',message='Verify the Agent email and complete the identity profile before resolving the customer.';
  end if;
  if (v_choice<>'auto' or p_data ? 'customer_legal_entity_id')
    and (p_data->>'customer_legal_entity_id')::uuid is distinct from v_entity then
    raise exception using errcode='55000',message='The operating Legal Entity changed. Refresh customer resolution and verify the scope.';
  end if;
  perform 1 from public.legal_entities where id=v_entity and is_active for share;
  if not found then
    raise exception using errcode='55000',message='The programme Legal Entity is inactive. Refresh the resolution.';
  end if;

  if v_choice='auto' then
    if v_status='review' then
      raise exception using errcode='55000',message='Possible Factory Customer matches require operator verification.';
    end if;
    if v_status='reuse' then v_customer := (v_options#>>'{candidates,0,id}')::uuid; end if;
  elsif v_choice='create' and v_options->>'can_create_distinct' is distinct from 'true' then
    raise exception using errcode='55000',message='A Factory Customer already uses this verified email or registration in this scope. Verify the existing record.';
  end if;

  if v_customer is not null then
    if not exists(select from public.factory_customers where id=v_customer and status='active')
      or factory_agent_programme.customer_scope_conflict(v_customer,v_entity,p_when)
      or exists(select from factory_agent_programme.customer_identity_evidence
        where customer_id=v_customer and business_registration<>v_registration)
      or exists(select from factory_agent_programme.agents where programme_id=p_programme and customer_id=v_customer) then
      raise exception using errcode='55000',message='Select an active Factory Customer with the verified Legal Entity scope and no existing link in this programme.';
    end if;
  else
    insert into public.factory_customers(customer_name,customer_type,contact_person,email,phone,created_by)
    values(v_customer_name,'Other',p_profile->>'contact_name',lower(btrim(p_profile->>'email')),p_profile->>'phone',p_actor)
    returning id into v_customer;
    insert into public.audit_logs(action,module,user_id,description,metadata)
    values('factory_customer_created','factory_customers',auth.uid(),'Factory Customer created through Agentship',
      jsonb_build_object('customer_id',v_customer,'legal_entity_id',v_entity,'programme_id',p_programme,'actor_employee_id',p_actor));
    v_choice := 'create';
  end if;

  insert into factory_agent_programme.customer_identity_evidence(customer_id,legal_entity_id,verified_name,verified_email,business_registration,verified_by)
  values(v_customer,v_entity,factory_agent_programme.customer_identity_key(v_customer_name),
    lower(btrim(p_profile->>'email')),v_registration,p_actor) on conflict (customer_id) do nothing;
  insert into public.audit_logs(action,module,user_id,description,metadata)
  values('factory_agents_customer_resolved','factory_agents',auth.uid(),'Agentship Factory Customer resolved',
    jsonb_build_object('customer_id',v_customer,'legal_entity_id',v_entity,'programme_id',p_programme,'record_id',p_record_id,'actor_employee_id',p_actor,
      'method',case when v_choice='auto' then 'verified_match' else v_choice end,'verification_reference',v_evidence));
  return v_customer;
end;
$$;

-- A legacy agent can use the persisted verified application or the current verified Auth email.
create function factory_agent_programme.verified_member_customer_email(p_member factory_agent_programme.agents)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from factory_agent_programme.applications a where a.id=p_member.application_id
    and a.programme_id=p_member.programme_id and a.verified_at is not null
    and lower(a.profile->>'email')=lower(p_member.profile->>'email'))
  or exists(select from factory_agent_programme.portal_members m
    join factory_agent_programme.programmes g on g.id=m.programme_id
    join auth.users u on u.id::text=m.subject
    where m.programme_id=p_member.programme_id and m.agent_id=p_member.id and m.enabled
    and u.email_confirmed_at is not null and u.role='feedx_portal_agent' and lower(u.email)=lower(p_member.profile->>'email')
    and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' and u.raw_app_meta_data->>'feedx_agent_programme'=g.slug);
$$;

create function public.factory_agents_customer_resolution(p_programme uuid,p_kind text,p_id uuid,p_search text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_now timestamptz := statement_timestamp();
  v_app factory_agent_programme.applications;
  v_member factory_agent_programme.agents;
  v_options jsonb;
begin
  perform factory_agent_programme.require_agent_admin(true);
  if coalesce(length(p_search),0)>120 then raise exception using errcode='22023',message='Search with up to 120 characters.'; end if;
  if p_kind='application' then
    select * into v_app from factory_agent_programme.applications where programme_id=p_programme and id=p_id and status='submitted';
    if not found then raise exception using errcode='P0002',message='This application is unavailable for customer resolution.'; end if;
    v_options := factory_agent_programme.customer_resolution_options(p_programme,v_app.profile,
      factory_agent_programme.review_readiness(v_app,v_now)->>'verified_at' is not null,v_now);
  elsif p_kind='member' then
    select * into v_member from factory_agent_programme.agents where programme_id=p_programme and id=p_id and status in ('active','pending_activation');
    if not found then raise exception using errcode='P0002',message='This agent is unavailable for customer resolution.'; end if;
    if v_member.customer_id is not null then return jsonb_build_object('state','linked'); end if;
    v_options := factory_agent_programme.customer_resolution_options(p_programme,v_member.profile,
      factory_agent_programme.verified_member_customer_email(v_member),v_now);
  else
    raise exception using errcode='22023',message='Choose an application or registered agent.';
  end if;
  if v_options->>'state' in ('create','review','reuse') and nullif(btrim(p_search),'') is not null then
    -- Search supplements the choices. It must not change the natural-match decision.
    v_options := v_options || jsonb_build_object('candidates',factory_agent_programme.customer_resolution_options(p_programme,
      coalesce(v_app.profile,v_member.profile),true,v_now,p_search)->'candidates');
  end if;
  return v_options;
end;
$$;

revoke all on function factory_agent_programme.customer_identity_key(text),
  factory_agent_programme.customer_scope_conflict(uuid,uuid,timestamptz),
  factory_agent_programme.customer_resolution_options(uuid,jsonb,boolean,timestamptz,text),
  factory_agent_programme.provision_customer(uuid,uuid,jsonb,boolean,timestamptz,uuid,jsonb),
  factory_agent_programme.verified_member_customer_email(factory_agent_programme.agents),
  public.factory_agents_customer_resolution(uuid,text,uuid,text)
from public,anon,authenticated,service_role;
grant execute on function public.factory_agents_customer_resolution(uuid,text,uuid,text) to authenticated;

create or replace function factory_agent_programme.activate_ready_member(p_programme uuid,p_agent uuid)
returns factory_agent_programme.agents language plpgsql set search_path=pg_catalog,pg_temp as $$
declare member factory_agent_programme.agents; app factory_agent_programme.applications; ready jsonb; terms factory_agent_programme.agreements;
begin
 perform 1 from factory_agent_programme.programmes where id=p_programme for update;
 select * into strict member from factory_agent_programme.agents where programme_id=p_programme and id=p_agent for update;
 if member.status <> 'pending_activation' or not exists (
   select from public.factory_customers where id=member.customer_id and status='active' for share
 ) then return member; end if;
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
  elsif p_action='resolve_customer' then
    select * into v_agent from factory_agent_programme.agents where programme_id=p_programme and id=p_id for update;
    if not found or v_agent.status not in ('active','pending_activation') then
      raise exception using errcode='P0002',message='This agent is unavailable for customer resolution.';
    end if;
    if v_agent.customer_id is not null then
      if v_customer is not null and v_customer<>v_agent.customer_id then
        raise exception using errcode='55000',message='A different Factory Customer was already linked. Reopen Agent Details.';
      end if;
      return jsonb_build_object('id',p_id,'status',v_agent.status,'customer_id',v_agent.customer_id);
    end if;
    if p_revision is distinct from v_agent.revision then
      raise exception using errcode='55000',message='This agent changed. Reopen Agent Details before continuing.';
    end if;
    v_customer := factory_agent_programme.provision_customer(p_programme,v_agent.id,v_agent.profile,
      factory_agent_programme.verified_member_customer_email(v_agent),v_when,v_actor,p_data);
    update factory_agent_programme.agents set customer_id=v_customer,revision=revision+1,updated_at=v_when
      where programme_id=p_programme and id=p_id;
    v_agent:=factory_agent_programme.activate_ready_member(p_programme,p_id);
    return jsonb_build_object('id',p_id,'status',v_agent.status,'customer_id',v_agent.customer_id);
  elsif p_action in ('approve','reject','request_information') then
    select * into v_app from factory_agent_programme.applications where programme_id=p_programme and id=p_id for update;
    if not found then raise exception using errcode='P0002', message='Application unavailable.'; end if;
    if p_action='approve' and v_app.status='approved' then
      select * into strict v_agent from factory_agent_programme.agents where programme_id=p_programme and application_id=p_id;
      if v_customer is not null and v_customer is distinct from v_agent.customer_id then
        raise exception using errcode='55000',message='The approved membership has a different Factory Customer.'; end if;
      return jsonb_build_object('id',v_agent.id,'status','approved','membership_status',v_agent.status,'customer_id',v_agent.customer_id);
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
      v_policy:=factory_agent_programme.applicable_policy(p_programme,v_when);
      if v_policy.legal_entity_id is not null and exists(select from public.legal_entities where id=v_policy.legal_entity_id and is_active) then
        v_customer:=factory_agent_programme.provision_customer(p_programme,v_app.id,v_app.profile,true,v_when,v_actor,p_data);
      elsif v_customer is not null or p_data->>'customer_legal_entity_id' is not null
        or coalesce(p_data->>'customer_resolution','auto')<>'auto' then
        raise exception using errcode='55000',message='An effective programme policy with an active Legal Entity is required.';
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
      if v_agent.status<>'active' then raise exception using errcode='55000',message='Verified email, agreement acceptance, an effective entry rank and an active Factory Customer are required.'; end if;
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
      if p_data ? 'customer_id' and v_customer is distinct from v_agent.customer_id then
        raise exception using errcode='55000',message='Use Resolve Customer in Agent Details to verify a customer link.';
      end if;
      update factory_agent_programme.agents set tier_key=p_data->>'tier_key',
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
  return jsonb_build_object('id',v_result,'status',v_to,'membership_status',v_agent.status,'customer_id',v_agent.customer_id);
end;
$function$;

-- Present the live Customer status independently of membership status.
do $$
declare
  definition text := pg_get_functiondef('public.factory_agents_admin_read(uuid,text,integer,text,text)'::regprocedure);
  existing text := $old$'customer_name',c.customer_name,$old$;
  replacement text := $new$'customer_name',c.customer_name,'customer_status',c.status,$new$;
begin
  if position(existing in definition)=0 then raise exception 'Agents directory contract changed'; end if;
  execute replace(definition,existing,replacement);
end;
$$;

do $$
declare
  definition text := pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
  old_expression text := $old$'activation_blocker',coalesce(ready->>'review_blocker',ready->>'activation_blocker'),$old$;
  new_expression text := $new$'activation_blocker',coalesce(ready->>'review_blocker',ready->>'activation_blocker',
        case when v_agent.status='pending_activation' and not exists (
          select from public.factory_customers where id=v_agent.customer_id and status='active'
        ) then 'The programme operator needs to verify your Factory Customer link.' end),$new$;
begin
  if position(old_expression in definition)=0 then raise exception 'Agent activation status contract changed'; end if;
  execute replace(definition,old_expression,new_expression);
end;
$$;

notify pgrst, 'reload schema';
