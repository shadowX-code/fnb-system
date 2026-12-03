-- Membership identity belongs to the Agent, while the Factory Customer and old
-- transaction-party evidence keep their existing owners and history.
alter table factory_agent_programme.agents add column membership_identity_baseline jsonb;
alter table factory_agent_programme.trade_orders add column membership_identity_snapshot jsonb;
alter table factory_agent_programme.earnings_statements add column payout_destination_snapshot jsonb;

create function factory_agent_programme.agent_identity_baseline(profile jsonb)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('kind',profile->>'kind',
    'legal_name',coalesce(nullif(profile->>'legal_name',''),case when profile->>'kind'='business' then profile->>'business_name' end,profile->>'contact_name'),
    'business_name',profile->>'business_name','registration_number',profile->>'registration_number')
$$;

update factory_agent_programme.agents
set membership_identity_baseline=factory_agent_programme.agent_identity_baseline(profile)
where status in ('active','suspended','terminated') and profile->>'kind' in ('individual','business');

create function factory_agent_programme.freeze_agent_identity()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' and old.membership_identity_baseline is not null then
    if new.membership_identity_baseline is distinct from old.membership_identity_baseline then
      raise exception using errcode='42501',message='Approved membership identity requires a change request.';
    end if;
  elsif new.status='active' then
    new.membership_identity_baseline:=factory_agent_programme.agent_identity_baseline(new.profile);
  end if;
  return new;
end
$$;

create trigger agents_freeze_identity before insert or update on factory_agent_programme.agents
for each row execute function factory_agent_programme.freeze_agent_identity();

create table factory_agent_programme.membership_change_requests (
  id uuid primary key,
  programme_id uuid not null references factory_agent_programme.programmes(id),
  agent_id uuid,
  application_id uuid references factory_agent_programme.applications(id),
  kind text not null check (kind in ('identity','bank')),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  proposed jsonb not null,
  previous_identity jsonb,
  evidence_mime text not null check (evidence_mime in ('application/pdf','image/jpeg','image/png')),
  evidence bytea not null check (octet_length(evidence) between 12 and 750000),
  bank_secret_id uuid references vault.secrets(id),
  identity_version uuid,
  requested_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.employees(id),
  decision_note text,
  effective_from date,
  foreign key (programme_id,agent_id) references factory_agent_programme.agents(programme_id,id),
  check (agent_id is not null or application_id is not null),
  check ((kind='identity')=(previous_identity is not null)),
  check (kind='bank' or bank_secret_id is null)
);

create index membership_changes_agent on factory_agent_programme.membership_change_requests(programme_id,agent_id,kind,requested_at desc);
create index membership_changes_application on factory_agent_programme.membership_change_requests(application_id) where application_id is not null;
create index membership_changes_pending on factory_agent_programme.membership_change_requests(programme_id,requested_at) where status='pending';
alter table factory_agent_programme.membership_change_requests enable row level security;
revoke all on factory_agent_programme.membership_change_requests from public,anon,authenticated,service_role;

-- Portal and Admin use this FeedX registry. Keep it aligned with src/constants/malaysiaBanks.js.
create function factory_agent_programme.malaysia_payout_banks()
returns text[] language sql immutable set search_path=pg_catalog,pg_temp as $$
  select array['Maybank','CIMB Bank','Public Bank','RHB Bank','Hong Leong Bank','AmBank',
    'Bank Islam','Bank Muamalat','Alliance Bank','Affin Bank','BSN','Bank Rakyat','UOB Malaysia',
    'OCBC Malaysia','HSBC Malaysia','Standard Chartered Malaysia','Citibank Malaysia']
$$;

create function factory_agent_programme.agent_membership_identity(p_programme uuid,p_agent uuid,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select coalesce(
    (select r.proposed||jsonb_build_object('version_id',r.id,'effective_from',r.effective_from)
       from factory_agent_programme.membership_change_requests r
       where r.programme_id=a.programme_id and r.agent_id=a.id and r.kind='identity' and r.status='approved'
         and r.effective_from<=factory_agent_programme.business_day(p_at) and r.reviewed_at<=p_at
       order by r.effective_from desc,r.reviewed_at desc,r.id desc limit 1),
    a.membership_identity_baseline||jsonb_build_object('version_id',a.id))
  from factory_agent_programme.agents a where a.programme_id=p_programme and a.id=p_agent
$$;

create function factory_agent_programme.capture_trade_membership_identity()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='INSERT' then
    new.membership_identity_snapshot:=factory_agent_programme.agent_membership_identity(new.programme_id,new.agent_id,new.created_at);
  elsif new.membership_identity_snapshot is distinct from old.membership_identity_snapshot then
    raise exception using errcode='42501',message='Order membership snapshots are immutable.';
  end if;
  return new;
end
$$;

create trigger agentship_trade_identity before insert or update of membership_identity_snapshot
on factory_agent_programme.trade_orders for each row execute function factory_agent_programme.capture_trade_membership_identity();

create function factory_agent_programme.payout_destination(p_programme uuid,p_agent uuid,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select r.proposed||jsonb_build_object('version_id',r.id,'approved_at',r.reviewed_at,'identity_version',r.identity_version)
  from factory_agent_programme.membership_change_requests r
  where r.programme_id=p_programme and r.agent_id=p_agent and r.kind='bank' and r.status='approved'
    and r.reviewed_at<=p_at and r.bank_secret_id is not null
    and r.identity_version=(factory_agent_programme.agent_membership_identity(p_programme,p_agent,p_at)->>'version_id')::uuid
  order by r.reviewed_at desc,r.id desc limit 1
$$;

create function factory_agent_programme.require_payout_destination(p_programme uuid,p_agent uuid,p_version text,p_at timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare destination jsonb:=factory_agent_programme.payout_destination(p_programme,p_agent,p_at);
begin
  if destination is null then
    raise exception using errcode='PT409',message='An approved payout bank account for the current membership identity is required.';
  end if;
  if p_version is distinct from destination->>'version_id' then
    raise exception using errcode='PT409',message='Review the current approved payout destination before recording the transfer.';
  end if;
  return destination;
end
$$;

create function factory_agent_programme.membership_change_summary(r factory_agent_programme.membership_change_requests)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object('id',r.id,'agent_id',coalesce(r.agent_id,m.agent_id),'application_id',r.application_id,
    'name',coalesce(a.profile->>'business_name',a.profile->>'contact_name',app.profile->>'business_name',app.profile->>'contact_name'),
    'kind',r.kind,'status',r.status,'proposed',r.proposed,'previous_identity',r.previous_identity,
    'requested_at',r.requested_at,'reviewed_at',r.reviewed_at,'effective_from',r.effective_from,'decision_note',r.decision_note)
  from (select 1) singleton
  left join factory_agent_programme.applications app on app.id=r.application_id and app.programme_id=r.programme_id
  left join factory_agent_programme.portal_members m on m.programme_id=r.programme_id and m.issuer=app.issuer and m.subject=app.subject
  left join factory_agent_programme.agents a on a.programme_id=r.programme_id and a.id=coalesce(r.agent_id,m.agent_id)
$$;

create function factory_agent_programme.agent_account(p_programme uuid,p_agent uuid,p_application uuid,p_action text,p_data jsonb,p_at timestamptz)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  current_identity jsonb:=factory_agent_programme.agent_membership_identity(p_programme,p_agent,p_at);
  req factory_agent_programme.membership_change_requests;
  proposal jsonb:=p_data->'proposed';
  change_kind text:=p_data->>'kind';
  file_type text:=p_data->>'evidence_mime';
  file_data bytea;
  account_number text;
  request_id uuid:=(p_data->>'id')::uuid;
begin
  if p_action='account' then
    return jsonb_build_object('identity',current_identity,'bank',factory_agent_programme.payout_destination(p_programme,p_agent,p_at),
      'banks',to_jsonb(factory_agent_programme.malaysia_payout_banks()),
      'history',coalesce((select jsonb_agg(factory_agent_programme.membership_change_summary(r) order by r.requested_at desc,r.id desc)
        from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme
          and (r.agent_id=p_agent or r.application_id=p_application)),'[]'::jsonb));
  end if;
  if request_id is null or coalesce(change_kind,'') not in ('identity','bank')
    or jsonb_typeof(proposal) is distinct from 'object' then
    raise exception using errcode='22023',message='Choose a valid account change and provide its supporting document.';
  end if;
  select * into req from factory_agent_programme.membership_change_requests r where r.id=request_id;
  if found then
    if req.programme_id=p_programme and req.kind=change_kind and
      (coalesce(req.agent_id=p_agent,false) or coalesce(req.application_id=p_application,false)) then
      return factory_agent_programme.membership_change_summary(req);
    end if;
    raise exception using errcode='PT409',message='Start a new account change request.';
  end if;
  if exists(select from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme
    and (r.agent_id=p_agent or r.application_id=p_application) and r.kind=change_kind and r.status='pending') then
    raise exception using errcode='PT409',message='A request of this type is already under review.';
  end if;

  if coalesce(length(p_data->>'evidence'),0) not between 16 and 1000000
    or coalesce(file_type,'') not in ('application/pdf','image/jpeg','image/png')
    or p_data->>'evidence' !~ '^[A-Za-z0-9+/]+={0,2}$' or length(p_data->>'evidence')%4<>0 then
    raise exception using errcode='22023',message='Attach one PDF, JPEG or PNG up to 750 KB.';
  end if;
  file_data:=decode(p_data->>'evidence','base64');
  if (file_type='application/pdf' and substring(file_data for 5)<>decode('255044462d','hex'))
    or (file_type='image/jpeg' and substring(file_data for 3)<>decode('ffd8ff','hex'))
    or (file_type='image/png' and substring(file_data for 8)<>decode('89504e470d0a1a0a','hex')) then
    raise exception using errcode='22023',message='The supporting document does not match its file format.';
  end if;

  if change_kind='identity' then
    if current_identity is null then
      raise exception using errcode='42501',message='A membership identity is required to request a change.';
    end if;
    if proposal-'legal_name'-'business_name'-'registration_number'<>'{}'::jsonb
      or coalesce(length(btrim(proposal->>'legal_name')),0) not between 1 and 160
      or (current_identity->>'kind'='business' and coalesce(length(btrim(proposal->>'business_name')),0) not between 1 and 160)
      or (current_identity->>'kind'='individual' and (nullif(btrim(proposal->>'business_name'),'') is not null
        or nullif(btrim(proposal->>'registration_number'),'') is not null))
      or coalesce(length(btrim(proposal->>'registration_number')),0)>80 then
      raise exception using errcode='22023',message='Check the legal name and business registration details.';
    end if;
    proposal:=jsonb_build_object('kind',current_identity->>'kind','legal_name',btrim(proposal->>'legal_name'),
      'business_name',nullif(btrim(proposal->>'business_name'),''),'registration_number',nullif(btrim(proposal->>'registration_number'),''));
    if proposal=current_identity-'version_id'-'effective_from' then
      raise exception using errcode='22023',message='Enter a proposed change to your approved identity.';
    end if;
  else
    account_number:=regexp_replace(coalesce(proposal->>'account_number',''),'[ -]','','g');
    if proposal-'bank_name'-'account_holder'-'account_number'<>'{}'::jsonb
      or not coalesce((proposal->>'bank_name')=any(factory_agent_programme.malaysia_payout_banks()),false)
      or coalesce(length(btrim(proposal->>'account_holder')),0) not between 1 and 160
      or account_number !~ '^[0-9]{6,20}$' then
      raise exception using errcode='22023',message='Choose a bank and enter the account holder and account number.';
    end if;
    proposal:=jsonb_build_object('bank_name',proposal->>'bank_name','account_holder',btrim(proposal->>'account_holder'),
      'account_last4',right(account_number,4));
  end if;

  insert into factory_agent_programme.membership_change_requests
    (id,programme_id,agent_id,application_id,kind,proposed,previous_identity,evidence_mime,evidence,bank_secret_id)
    values(request_id,p_programme,p_agent,p_application,change_kind,proposal,
      case when change_kind='identity' then current_identity end,file_type,file_data,
      case when change_kind='bank' then vault.create_secret(account_number) end)
    returning * into req;
  insert into public.audit_logs(action,module,description,metadata)
    values('agentship_account_change_requested','factory_agents','Agent account change requested',
    jsonb_build_object('programme_id',p_programme,'record_id',req.id,'agent_id',p_agent,'kind',change_kind));
  return factory_agent_programme.membership_change_summary(req);
end
$$;

create function public.factory_agentship_membership_admin(p_programme uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid:=factory_agent_programme.require_agent_admin(p_action <> 'history');
  req factory_agent_programme.membership_change_requests;
  member factory_agent_programme.agents;
  subject_agent uuid:=(p_data->>'agent_id')::uuid;
  current_identity jsonb;
  effective date;
  reason text:=nullif(btrim(p_data->>'reason'),'');
  version uuid:=(p_data->>'id')::uuid;
  at_time timestamptz;
  proposed_registration text;
  account_number text;
begin
  if p_action in ('history','evidence','bank_number') then
    perform from factory_agent_programme.programmes where id=p_programme;
  else
    perform from factory_agent_programme.programmes where id=p_programme for update;
  end if;
  if not found then raise exception using errcode='P0002',message='Programme unavailable.'; end if;
  at_time:=clock_timestamp();
  if p_action='history' then
    if not exists(select from factory_agent_programme.agents a where a.programme_id=p_programme and a.id=subject_agent) then
      raise exception using errcode='P0002',message='Agent unavailable.';
    end if;
    return jsonb_build_object('identity',factory_agent_programme.agent_membership_identity(p_programme,subject_agent,at_time),
      'bank',factory_agent_programme.payout_destination(p_programme,subject_agent,at_time),
      'history',coalesce((select jsonb_agg(factory_agent_programme.membership_change_summary(r) order by r.requested_at desc,r.id desc)
        from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme and
          (r.agent_id=subject_agent or exists(select from factory_agent_programme.applications a
            join factory_agent_programme.portal_members m using (programme_id,issuer,subject)
            where a.id=r.application_id and m.programme_id=p_programme and m.agent_id=subject_agent))), '[]'));
  end if;

  select * into req from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme and r.id=version;
  if not found then raise exception using errcode='P0002',message='Account change request unavailable.'; end if;
  if p_action in ('evidence','bank_number') then
    if p_action='bank_number' then
      if req.kind<>'bank' or req.bank_secret_id is null then
        raise exception using errcode='P0002',message='Bank account number unavailable.';
      end if;
      select decrypted_secret into strict account_number from vault.decrypted_secrets where id=req.bank_secret_id;
    end if;
    insert into public.audit_logs(user_id,action,module,description,metadata)
      values(auth.uid(),'agentship_account_sensitive_access','factory_agents','Restricted Agent account evidence accessed',
        jsonb_build_object('programme_id',p_programme,'record_id',req.id,'agent_id',req.agent_id,'actor_employee_id',actor,'field',p_action));
    if p_action='evidence' then
      return jsonb_build_object('mime',req.evidence_mime,'data',replace(encode(req.evidence,'base64'),chr(10),''));
    end if;
    return jsonb_build_object('account_number',account_number);
  end if;

  if coalesce(p_action,'') not in ('approve','reject') then
    raise exception using errcode='22023',message='Choose an available account review action.';
  end if;
  if req.status=(case when p_action='approve' then 'approved' else 'rejected' end) then
    return factory_agent_programme.membership_change_summary(req);
  end if;
  if req.status<>'pending' then raise exception using errcode='PT409',message='This request has already been reviewed.'; end if;
  if coalesce(length(reason),0)>500 or (p_action='reject' and reason is null) then
    raise exception using errcode='22023',message='Enter a rejection reason of up to 500 characters.';
  end if;
  subject_agent:=null;
  if p_action='approve' then
    if p_data->'evidence_verified' is distinct from 'true'::jsonb then
      raise exception using errcode='22023',message='Review and verify the supporting evidence first.';
    end if;
    subject_agent:=(factory_agent_programme.membership_change_summary(req)->>'agent_id')::uuid;
    select * into member from factory_agent_programme.agents a where a.programme_id=p_programme and a.id=subject_agent;
    if not found or member.status not in ('active','suspended') then
      raise exception using errcode='PT409',message='Activate the membership before approving an account change.';
    end if;
    current_identity:=factory_agent_programme.agent_membership_identity(p_programme,subject_agent,at_time);
    if current_identity is null then raise exception using errcode='PT409',message='The approved membership identity is unavailable.'; end if;
    if req.kind='identity' then
      if p_data->'same_party' is distinct from 'true'::jsonb or current_identity is distinct from req.previous_identity then
        raise exception using errcode='PT409',message='Verify this is the same legal party and that its current identity still matches the request.';
      end if;
      effective:=(p_data->>'effective_from')::date;
      if effective is null or effective<factory_agent_programme.business_day(at_time) or exists(
        select from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme
          and r.agent_id=subject_agent and r.kind='identity' and r.status='approved'
          and r.effective_from>factory_agent_programme.business_day(at_time)) then
        raise exception using errcode='PT409',message='Use today or a future date and wait for any scheduled identity version to take effect.';
      end if;
      proposed_registration:=factory_agent_programme.customer_identity_key(req.proposed->>'registration_number');
      if member.customer_id is not null and exists(select from factory_agent_programme.customer_identity_evidence e
          where e.customer_id=member.customer_id and e.business_registration is not null
             and e.business_registration is distinct from proposed_registration) then
        raise exception using errcode='PT409',message='The proposed registration conflicts with the verified Factory Customer. Resolve the legal-party evidence separately.';
      end if;
      if exists(select from factory_agent_programme.agents a where a.programme_id=p_programme and a.id<>subject_agent
          and a.status<>'terminated' and proposed_registration is not null and (
            factory_agent_programme.customer_identity_key(factory_agent_programme.agent_membership_identity(p_programme,a.id,at_time)->>'registration_number')=proposed_registration
            or exists(select from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme
              and r.agent_id=a.id and r.kind='identity' and r.status='approved'
              and r.effective_from>factory_agent_programme.business_day(at_time)
              and factory_agent_programme.customer_identity_key(r.proposed->>'registration_number')=proposed_registration))) then
        raise exception using errcode='PT409',message='The proposed registration already belongs to another membership.';
      end if;
    end if;
  end if;

  update factory_agent_programme.membership_change_requests set
    status=case when p_action='approve' then 'approved' else 'rejected' end,
    agent_id=coalesce(subject_agent,req.agent_id),
    reviewed_at=at_time,reviewed_by=actor,decision_note=reason,effective_from=effective,
    identity_version=case when req.kind='bank' then (current_identity->>'version_id')::uuid end
    where id=req.id returning * into req;
  insert into public.audit_logs(user_id,action,module,description,metadata)
    values(auth.uid(),'agentship_account_change_'||req.status,'factory_agents','Agent account change reviewed',
      jsonb_build_object('programme_id',p_programme,'record_id',req.id,'agent_id',req.agent_id,
        'kind',req.kind,'actor_employee_id',actor,'effective_from',effective));
  return factory_agent_programme.membership_change_summary(req);
end
$$;

-- Replace only the relevant sections of canonical versioned RPCs.
create function pg_temp.patch_membership(target regprocedure, anchor text, revised text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,anchor)=0 then raise exception 'Membership patch anchor missing in %',target; end if;
  execute replace(definition,anchor,revised);
end
$$;

select pg_temp.patch_membership('public.factory_agents_admin_read(uuid,text,integer,text,text)',
  $old$('applications','agents','agreements')$old$, $new$('applications','agents','agreements','changes')$new$);

select pg_temp.patch_membership('public.factory_agents_admin_read(uuid,text,integer,text,text)',
  $old$  v_policy := factory_agent_programme.applicable_policy(v_programme,statement_timestamp());$old$,
  $new$  if p_view='changes' then
    with matches as materialized (
      select r.id,r.status,r.requested_at,factory_agent_programme.membership_change_summary(r) as item
      from factory_agent_programme.membership_change_requests r where r.programme_id=v_programme
    ), filtered as (
      select * from matches where strpos(lower(concat_ws(' ',item->>'name',item->>'kind',item->>'status')),
        lower(coalesce(left(p_search,120),'')))>0
    )
    select (select count(*) from filtered),coalesce((select jsonb_agg(item order by status='pending' desc,requested_at desc,id)
      from (select * from filtered order by status='pending' desc,requested_at desc,id limit 20 offset (p_page-1)*20) page),'[]')
      into v_total,v_rows;
    return jsonb_build_object('programmes',v_programmes,'programme_id',v_programme,'rows',v_rows,
      'total',v_total,'today',factory_agent_programme.business_day(statement_timestamp()));
  end if;
  v_policy := factory_agent_programme.applicable_policy(v_programme,statement_timestamp());$new$);

select pg_temp.patch_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$in ('register','accept_agreement','update_profile')$old$,
  $new$in ('register','accept_agreement','update_profile','account_change')$new$);

select pg_temp.patch_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$  v_agreement:=factory_agent_programme.required_agreement(v_programme,v_agent.id,v_now);$old$,
  $new$  if p_action in ('account','account_change') then
    if v_agent.id is null and (v_app.id is null or v_app.status not in ('submitted','information_requested','approved')) then
      raise exception using errcode='42501',message='Submit your Agent application before adding account information.';
    end if;
    return factory_agent_programme.agent_account(v_programme,v_agent.id,v_app.id,p_action,p_data,v_now);
  end if;
  v_agreement:=factory_agent_programme.required_agreement(v_programme,v_agent.id,v_now);$new$);

select pg_temp.patch_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$      v_profile := factory_agent_programme.normalize_profile(p_data->'profile',p_email);$old$,
  $new$      v_profile := p_data->'profile';
      if jsonb_typeof(v_profile) is distinct from 'object'
        or v_profile-array['kind','contact_name','business_name','registration_number','phone','sales_channels']<>'{}'
        or exists(select from unnest(array['kind','business_name','registration_number']) key
          where v_profile ? key and nullif(btrim(v_profile->>key),'') is distinct from nullif(btrim(v_agent.profile->>key),'')) then
        raise exception using errcode='42501',message='Use an identity change request for approved membership details.';
      end if;
      v_profile := factory_agent_programme.normalize_profile(
        (v_agent.profile-'email')||(v_profile-array['kind','business_name','registration_number']),p_email);$new$);

select pg_temp.patch_membership('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)',
  $old$'membership_status',v_agent.status,'profile',v_agent.profile);$old$,
  $new$'membership_status',v_agent.status,'profile',v_agent.profile||jsonb_build_object('email',p_email));$new$);

create function factory_agent_programme.membership_customer_profile(a factory_agent_programme.agents,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select a.profile||coalesce((
    select jsonb_build_object('kind',i->>'kind',
        'business_name',case when i->>'kind'='business' then i->>'legal_name' end,
        'registration_number',i->>'registration_number',
        'contact_name',case when i->>'kind'='individual' then i->>'legal_name' else a.profile->>'contact_name' end)
    from factory_agent_programme.agent_membership_identity(a.programme_id,a.id,p_at) i
    where i is not null),'{}'::jsonb)
$$;

select pg_temp.patch_membership('public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb)',
  $old$factory_agent_programme.provision_customer(p_programme,v_agent.id,v_agent.profile,$old$,
  $new$factory_agent_programme.provision_customer(p_programme,v_agent.id,factory_agent_programme.membership_customer_profile(v_agent,v_when),$new$);

select pg_temp.patch_membership('public.factory_agents_customer_resolution(uuid,text,uuid,text)',
  $old$v_member.profile$old$, $new$factory_agent_programme.membership_customer_profile(v_member,v_now)$new$);

select pg_temp.patch_membership('factory_agent_programme.protect_earnings_statement()',
  $old$'settlement_reference','payout_anchor_id'$old$,
  $new$'settlement_reference','payout_anchor_id','payout_destination_snapshot'$new$);

select pg_temp.patch_membership('public.factory_agentship_earnings_admin(uuid,text,jsonb)',
  $old$    update factory_agent_programme.earnings_statements set status='settled',settled_by=v_actor,settled_at=v_now,settlement_reference=v_text where id=v_id;$old$,
  $new$    update factory_agent_programme.earnings_statements set status='settled',settled_by=v_actor,settled_at=v_now,settlement_reference=v_text,
      payout_destination_snapshot=case
        when (factory_agent_programme.earnings_statement_json(v_id)->>'amount')::numeric>0 or p_data ? 'bank_version_id' then
          factory_agent_programme.require_payout_destination(p_programme,v_statement.agent_id,p_data->>'bank_version_id',v_now)
        end where id=v_id;$new$);

select pg_temp.patch_membership('factory_agent_programme.record_reward_transfer(uuid,uuid,jsonb)',
  $old$    min(s.id::text)::uuid$old$,
  $new$    (array_agg(s.id order by (e.snapshot->>'amount')::numeric,s.id))[1]$new$);

select pg_temp.patch_membership('factory_agent_programme.record_reward_transfer(uuid,uuid,jsonb)',
  $old$  perform public.factory_agentship_earnings_admin(p_programme,'earnings_settle',
    jsonb_build_object('id',anchor_id,'reference',reference));$old$,
  $new$  if total>0 then
    perform factory_agent_programme.require_payout_destination(p_programme,agent,p_data->>'bank_version_id',clock_timestamp());
  end if;
  perform public.factory_agentship_earnings_admin(p_programme,'earnings_settle',
    jsonb_build_object('id',anchor_id,'reference',reference)||
      case when total>0 then jsonb_build_object('bank_version_id',p_data->>'bank_version_id') else '{}'::jsonb end);$new$);

select pg_temp.patch_membership('factory_agent_programme.record_reward_transfer(uuid,uuid,jsonb)',
  $old$payout_anchor_id=anchor_id$old$,
  $new$payout_anchor_id=anchor_id,payout_destination_snapshot=receipt.payout_destination_snapshot$new$);

select pg_temp.patch_membership('factory_agent_programme.earnings_statement_json(uuid,boolean)',
  $old$'lines',s.lines,'adjustments'$old$,
  $new$'lines',s.lines,'payout_destination',s.payout_destination_snapshot,'adjustments'$new$);

select pg_temp.patch_membership('factory_agent_programme.reward_payout_months(uuid,jsonb)',
  $old$    from (select * from page order by period desc,agent_id desc limit 25) r)$old$,
  $new$    from (select page.*, case when status='approved' and awaiting_payout>0 then
      factory_agent_programme.payout_destination(p_programme,agent_id,statement_timestamp()) is not null end payout_destination_ready
      from page order by period desc,agent_id desc limit 25) r)$new$);

select pg_temp.patch_membership('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$('list','detail','reward_activity','reward_months')$old$,
  $new$('list','detail','reward_activity','reward_months','payout_destination')$new$);

select pg_temp.patch_membership('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$  if p_action='reward_activity' and family='rewards' then$old$,
  $new$  if p_action='payout_destination' and family='rewards' and agent_id is not null then
    return jsonb_build_object('destination',factory_agent_programme.payout_destination(p_programme,agent_id,at_time));
  elsif p_action='reward_activity' and family='rewards' then$new$);

revoke all on function
  factory_agent_programme.agent_identity_baseline(jsonb), factory_agent_programme.freeze_agent_identity(),
  factory_agent_programme.capture_trade_membership_identity(),
  factory_agent_programme.membership_customer_profile(factory_agent_programme.agents,timestamptz), factory_agent_programme.malaysia_payout_banks(),
  factory_agent_programme.agent_membership_identity(uuid,uuid,timestamptz),
  factory_agent_programme.payout_destination(uuid,uuid,timestamptz),
  factory_agent_programme.require_payout_destination(uuid,uuid,text,timestamptz),
  factory_agent_programme.membership_change_summary(factory_agent_programme.membership_change_requests),
  factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz),
  public.factory_agentship_membership_admin(uuid,text,jsonb)
from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_membership_admin(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';

-- Agent email changes use GoTrue's native two-address verification. Prevent
-- cross-realm destination collisions through the same staff-identity authority.
create function public.factory_agent_email_change_allowed(p_slug text,p_issuer text,p_subject uuid,p_email text)
returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select exists (
    select from factory_agent_programme.programmes p
    join factory_agent_programme.portal_members m on m.programme_id=p.id
    join factory_agent_programme.agents a on a.programme_id=p.id and a.id=m.agent_id
    where p.slug=p_slug and m.issuer=p_issuer
      and m.subject=p_subject::text and m.enabled and a.status='active'
  ) and not factory_agent_programme.is_employee_identity(null,p_email)
    and not exists(select from auth.users u where lower(btrim(u.email))=p_email and u.deleted_at is null and u.id<>p_subject)
$$;

revoke all on function public.factory_agent_email_change_allowed(text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_email_change_allowed(text,text,uuid,text) to service_role;

create function factory_agent_programme.sync_verified_agent_email()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare updated_agent record;
begin
  if new.email is not distinct from old.email or new.email_confirmed_at is null or new.email is null
     or new.role is distinct from 'feedx_portal_agent'
     or new.raw_app_meta_data->>'feedx_identity' is distinct from 'agent_portal_v1' then
    return new;
  end if;
  if factory_agent_programme.is_employee_identity(null,new.email) then
    raise exception using errcode='42501',message='This email address cannot be used for an Agent account.';
  end if;
  for updated_agent in
    update factory_agent_programme.agents a set
      profile=jsonb_set(a.profile,'{email}',to_jsonb(lower(btrim(new.email)))),
      revision=a.revision+1,updated_at=clock_timestamp()
    from factory_agent_programme.portal_members m
    join factory_agent_programme.programmes p on p.id=m.programme_id
    where p.slug=new.raw_app_meta_data->>'feedx_agent_programme'
      and m.subject=new.id::text and m.enabled and a.programme_id=m.programme_id and a.id=m.agent_id
    returning a.programme_id,a.id
  loop
    insert into public.audit_logs(action,module,description,metadata)
      values('agentship_verified_email_changed','factory_agents','Agent verified email changed',
        jsonb_build_object('programme_id',updated_agent.programme_id,'record_id',updated_agent.id));
  end loop;
  return new;
end
$$;

revoke all on function factory_agent_programme.sync_verified_agent_email() from public,anon,authenticated,service_role;
create trigger agentship_verified_email_sync after update of email on auth.users
for each row execute function factory_agent_programme.sync_verified_agent_email();

create function public.factory_agent_pending_email_change(p_slug text,p_subject uuid,p_current_email text,p_new_email text)
returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select exists(select from auth.users u where u.id=p_subject and u.role='feedx_portal_agent'
    and u.raw_app_meta_data->>'feedx_identity'='agent_portal_v1' and u.raw_app_meta_data->>'feedx_agent_programme'=p_slug
    and lower(u.email)=lower(p_current_email) and lower(u.email_change)=p_new_email
    and u.email_change_sent_at>=statement_timestamp()-interval '5 minutes')
$$;
revoke all on function public.factory_agent_pending_email_change(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.factory_agent_pending_email_change(text,uuid,text,text) to service_role;
notify pgrst,'reload schema';
