alter table factory_agent_programme.membership_change_requests
  alter column evidence drop not null,
  alter column evidence_mime drop not null,
  add constraint membership_evidence_pair check ((evidence is null) = (evidence_mime is null)),
  add column evidence_requested_at timestamptz,
  add column evidence_request_note text,
  add column saved_directly boolean not null default false,
  add column ownership_verified_at timestamptz,
  add column recipient_reconciled_at timestamptz,
  add column recipient_reconciled_by uuid references public.employees(id);

-- The previous bank review required verified ownership evidence.
update factory_agent_programme.membership_change_requests set ownership_verified_at=reviewed_at
where kind='bank' and status='approved' and evidence is not null and reviewed_by is not null;

create function pg_temp.patch_account(target regprocedure, anchor text, revised text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if strpos(definition,anchor)=0 then raise exception 'Account migration anchor missing in %',target; end if;
  execute replace(definition,anchor,revised);
end
$$;

select pg_temp.patch_account('factory_agent_programme.membership_change_summary(factory_agent_programme.membership_change_requests)',
  $old$'kind',r.kind,'status',r.status,$old$,
  $new$'kind',r.kind,'status',r.status,'has_evidence',r.evidence is not null,
    'evidence_request_note',r.evidence_request_note,'saved_directly',r.saved_directly,
    'ownership_verified_at',r.ownership_verified_at,'recipient_reconciled_at',r.recipient_reconciled_at,$new$);

create or replace function factory_agent_programme.payout_destination(p_programme uuid,p_agent uuid,p_at timestamptz)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select r.proposed||jsonb_build_object('version_id',r.id,'approved_at',r.reviewed_at,
    'identity_version',coalesce(r.identity_version,a.id),'saved_directly',r.saved_directly,
    'ownership_verified_at',r.ownership_verified_at,'recipient_reconciled_at',r.recipient_reconciled_at)
  from factory_agent_programme.agents a
  join factory_agent_programme.membership_change_requests r on r.programme_id=a.programme_id and
    (r.agent_id=a.id or (r.agent_id is null and r.saved_directly and r.application_id=a.application_id))
  where a.programme_id=p_programme and a.id=p_agent and r.kind='bank' and r.status='approved'
    and r.reviewed_at<=p_at and r.bank_secret_id is not null
    and coalesce(r.identity_version,a.id)=(factory_agent_programme.agent_membership_identity(p_programme,p_agent,p_at)->>'version_id')::uuid
  order by r.reviewed_at desc,r.id desc limit 1
$$;

create function factory_agent_programme.payout_bank_change_pending(p_programme uuid,p_agent uuid)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from factory_agent_programme.agents a
    join factory_agent_programme.membership_change_requests r on r.programme_id=a.programme_id
      and (r.agent_id=a.id or (r.agent_id is null and r.application_id=a.application_id))
    where a.programme_id=p_programme and a.id=p_agent and r.kind='bank' and r.status='pending')
$$;
revoke all on function factory_agent_programme.payout_bank_change_pending(uuid,uuid)
from public,anon,authenticated,service_role;

select pg_temp.patch_account('factory_agent_programme.require_payout_destination(uuid,uuid,text,timestamptz)',
  $old$  if destination is null then$old$,
  $new$  if factory_agent_programme.payout_bank_change_pending(p_programme,p_agent) then
    raise exception using errcode='PT409',message='Wait for the pending bank account change to be reviewed before recording a payout.';
  end if;
  if destination is null then$new$);

create function factory_agent_programme.reconcile_payout_recipient(p_programme uuid,p_agent uuid,p_version text,
  p_confirmed boolean,p_actor uuid,p_at timestamptz)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare destination jsonb:=factory_agent_programme.require_payout_destination(p_programme,p_agent,p_version,p_at);
begin
  if destination->>'recipient_reconciled_at' is null then
    if p_confirmed is distinct from true then
      raise exception using errcode='22023',message='Reconcile the bank recipient before recording the first payout to this destination.';
    end if;
    update factory_agent_programme.membership_change_requests
      set recipient_reconciled_at=p_at,recipient_reconciled_by=p_actor
      where programme_id=p_programme and id=(destination->>'version_id')::uuid;
    insert into public.audit_logs(user_id,action,module,description,metadata)
      values(auth.uid(),'agentship_payout_recipient_reconciled','factory_agents','Payout recipient reconciled',
        jsonb_build_object('programme_id',p_programme,'agent_id',p_agent,'record_id',p_version,'actor_employee_id',p_actor));
    destination:=destination||jsonb_build_object('recipient_reconciled_at',p_at);
  end if;
  return destination;
end
$$;
revoke all on function factory_agent_programme.reconcile_payout_recipient(uuid,uuid,text,boolean,uuid,timestamptz)
from public,anon,authenticated,service_role;

select pg_temp.patch_account('public.factory_agentship_earnings_admin(uuid,text,jsonb)',
  $old$factory_agent_programme.require_payout_destination(p_programme,v_statement.agent_id,p_data->>'bank_version_id',v_now)$old$,
  $new$factory_agent_programme.reconcile_payout_recipient(p_programme,v_statement.agent_id,p_data->>'bank_version_id',
          p_data->'recipient_reconciled'='true'::jsonb,v_actor,v_now)$new$);
select pg_temp.patch_account('factory_agent_programme.record_reward_transfer(uuid,uuid,jsonb)',
  $old$jsonb_build_object('bank_version_id',p_data->>'bank_version_id')$old$,
  $new$jsonb_build_object('bank_version_id',p_data->>'bank_version_id','recipient_reconciled',p_data->'recipient_reconciled')$new$);
select pg_temp.patch_account('factory_agent_programme.reward_payout_months(uuid,jsonb)',
  $old$factory_agent_programme.payout_destination(p_programme,agent_id,statement_timestamp()) is not null end payout_destination_ready$old$,
  $new$not factory_agent_programme.payout_bank_change_pending(p_programme,agent_id)
        and factory_agent_programme.payout_destination(p_programme,agent_id,statement_timestamp()) is not null end payout_destination_ready,
      factory_agent_programme.payout_bank_change_pending(p_programme,agent_id) payout_bank_change_pending$new$);
select pg_temp.patch_account('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
  $old$return jsonb_build_object('destination',factory_agent_programme.payout_destination(p_programme,agent_id,at_time));$old$,
  $new$return jsonb_build_object('destination',case when not factory_agent_programme.payout_bank_change_pending(p_programme,agent_id)
      then factory_agent_programme.payout_destination(p_programme,agent_id,at_time) end,
      'bank_change_pending',factory_agent_programme.payout_bank_change_pending(p_programme,agent_id));$new$);

select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$  account_number text;$old$,
  $new$  account_number text;
  save_first_bank boolean:=false;
  evidence_response boolean:=p_data->'provide_evidence'='true'::jsonb;$new$);
select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$'bank',factory_agent_programme.payout_destination(p_programme,p_agent,p_at),$old$,
  $new$'bank',coalesce(factory_agent_programme.payout_destination(p_programme,p_agent,p_at),
      (select r.proposed||jsonb_build_object('version_id',r.id,'saved_directly',true)
        from factory_agent_programme.membership_change_requests r where p_agent is null
          and r.programme_id=p_programme and r.application_id=p_application and r.kind='bank'
          and r.status='approved' and r.saved_directly order by r.requested_at desc,r.id desc limit 1)),$new$);
select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$or jsonb_typeof(proposal) is distinct from 'object' then
    raise exception using errcode='22023',message='Choose a valid account change and provide its supporting document.';$old$,
  $new$or (not coalesce(evidence_response,false) and jsonb_typeof(proposal) is distinct from 'object') then
    raise exception using errcode='22023',message='Choose a valid account change.';$new$);
select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$      return factory_agent_programme.membership_change_summary(req);
    end if;
    raise exception using errcode='PT409',message='Start a new account change request.';
  end if;
  if exists$old$,
  $new$      if not coalesce(evidence_response,false) then return factory_agent_programme.membership_change_summary(req); end if;
      if req.status<>'pending' or req.evidence_requested_at is null or req.evidence is not null then
        raise exception using errcode='PT409',message='This request is not waiting for evidence.';
      end if;
    else
      raise exception using errcode='PT409',message='Start a new account change request.';
    end if;
  elsif evidence_response then
    raise exception using errcode='P0002',message='Account change request unavailable.';
  end if;
  if not coalesce(evidence_response,false) and exists$new$);
select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$  if coalesce(length(p_data->>'evidence'),0) not between 16 and 1000000
    or coalesce(file_type,'') not in ('application/pdf','image/jpeg','image/png')
    or p_data->>'evidence' !~ '^[A-Za-z0-9+/]+={0,2}$' or length(p_data->>'evidence')%4<>0 then
    raise exception using errcode='22023',message='Attach one PDF, JPEG or PNG up to 750 KB.';
  end if;
  file_data:=decode(p_data->>'evidence','base64');
  if (file_type='application/pdf' and substring(file_data for 5)<>decode('255044462d','hex'))
    or (file_type='image/jpeg' and substring(file_data for 3)<>decode('ffd8ff','hex'))
    or (file_type='image/png' and substring(file_data for 8)<>decode('89504e470d0a1a0a','hex')) then
    raise exception using errcode='22023',message='The supporting document does not match its file format.';
  end if;$old$,
  $new$  if coalesce(evidence_response,false) or p_data ? 'evidence' or p_data ? 'evidence_mime' then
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
  end if;
  if evidence_response then
    update factory_agent_programme.membership_change_requests set evidence=file_data,evidence_mime=file_type
      where id=req.id returning * into req;
    insert into public.audit_logs(action,module,description,metadata)
      values('agentship_account_evidence_received','factory_agents','Requested Agent evidence provided',
        jsonb_build_object('programme_id',p_programme,'record_id',req.id,'agent_id',req.agent_id));
    return factory_agent_programme.membership_change_summary(req);
  end if;$new$);
select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$    if proposal-'legal_name'-'business_name'-'registration_number'<>'{}'::jsonb$old$,
  $new$    if (proposal ? 'kind' and proposal->>'kind' is distinct from current_identity->>'kind')
      or (current_identity->>'kind'='business'
        and factory_agent_programme.customer_identity_key(current_identity->>'registration_number') is not null
        and factory_agent_programme.customer_identity_key(proposal->>'registration_number')
          is distinct from factory_agent_programme.customer_identity_key(current_identity->>'registration_number')) then
      raise exception using errcode='PT409',message='A change of legal party requires a separate Agent application.';
    end if;
    if proposal-'legal_name'-'business_name'-'registration_number'-'kind'<>'{}'::jsonb$new$);
select pg_temp.patch_account('factory_agent_programme.agent_account(uuid,uuid,uuid,text,jsonb,timestamptz)',
  $old$  insert into factory_agent_programme.membership_change_requests
    (id,programme_id,agent_id,application_id,kind,proposed,previous_identity,evidence_mime,evidence,bank_secret_id)
    values(request_id,p_programme,p_agent,p_application,change_kind,proposal,
      case when change_kind='identity' then current_identity end,file_type,file_data,
      case when change_kind='bank' then vault.create_secret(account_number) end)$old$,
  $new$  save_first_bank:=change_kind='bank' and not exists (
    select from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme
      and (r.agent_id=p_agent or r.application_id=p_application) and r.kind='bank' and r.status='approved');
  insert into factory_agent_programme.membership_change_requests
    (id,programme_id,agent_id,application_id,kind,proposed,previous_identity,evidence_mime,evidence,bank_secret_id,
      status,saved_directly,reviewed_at,identity_version)
    values(request_id,p_programme,p_agent,p_application,change_kind,proposal,
      case when change_kind='identity' then current_identity end,file_type,file_data,
      case when change_kind='bank' then vault.create_secret(account_number) end,
      case when save_first_bank then 'approved' else 'pending' end,save_first_bank,
      case when save_first_bank then clock_timestamp() end,
      case when save_first_bank then (current_identity->>'version_id')::uuid end)$new$);

select pg_temp.patch_account('public.factory_agentship_membership_admin(uuid,text,jsonb)',
  $old$  if coalesce(p_action,'') not in ('approve','reject') then$old$,
  $new$  if p_action='request_evidence' then
    if req.status<>'pending' or req.evidence is not null then
      raise exception using errcode='PT409',message='Evidence can only be requested for a pending change without a document.';
    end if;
    if reason is null or length(reason)>500 then
      raise exception using errcode='22023',message='Describe the evidence needed in up to 500 characters.';
    end if;
    update factory_agent_programme.membership_change_requests
      set evidence_requested_at=at_time,evidence_request_note=reason where id=req.id returning * into req;
    insert into public.audit_logs(user_id,action,module,description,metadata)
      values(auth.uid(),'agentship_account_evidence_requested','factory_agents','Agent account evidence requested',
        jsonb_build_object('programme_id',p_programme,'record_id',req.id,'agent_id',req.agent_id,'actor_employee_id',actor));
    return factory_agent_programme.membership_change_summary(req);
  end if;
  if coalesce(p_action,'') not in ('approve','reject') then$new$);
select pg_temp.patch_account('public.factory_agentship_membership_admin(uuid,text,jsonb)',
  $old$    if p_data->'evidence_verified' is distinct from 'true'::jsonb then$old$,
  $new$    if (req.evidence_requested_at is not null or req.evidence is not null)
      and (req.evidence is null or p_data->'evidence_verified' is distinct from 'true'::jsonb) then$new$);
select pg_temp.patch_account('public.factory_agentship_membership_admin(uuid,text,jsonb)',
  $old$      proposed_registration:=factory_agent_programme.customer_identity_key(req.proposed->>'registration_number');$old$,
  $new$      proposed_registration:=factory_agent_programme.customer_identity_key(req.proposed->>'registration_number');
      if req.proposed->>'kind' is distinct from current_identity->>'kind' or
        (current_identity->>'kind'='business' and factory_agent_programme.customer_identity_key(current_identity->>'registration_number') is not null
          and proposed_registration is distinct from factory_agent_programme.customer_identity_key(current_identity->>'registration_number')) then
        raise exception using errcode='PT409',message='A change of legal party requires a separate Agent application.';
      end if;$new$);
select pg_temp.patch_account('public.factory_agentship_membership_admin(uuid,text,jsonb)',
  $old$    identity_version=case when req.kind='bank' then (current_identity->>'version_id')::uuid end$old$,
  $new$    identity_version=case when req.kind='bank' then (current_identity->>'version_id')::uuid end,
    ownership_verified_at=case when req.kind='bank' and p_action='approve' and req.evidence is not null
      and p_data->'evidence_verified'='true'::jsonb then at_time end$new$);

notify pgrst,'reload schema';
