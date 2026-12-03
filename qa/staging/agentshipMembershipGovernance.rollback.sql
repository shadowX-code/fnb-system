-- FeedX Staging only. All evidence and membership/finance fixtures roll back.
begin;
do $$
declare
  admin_id uuid;
  admin_auth uuid;
  slug text:='qa-membership-'||left(gen_random_uuid()::text,8);
  programme uuid;
  subject_id uuid:=gen_random_uuid();
  issuer text:='https://qa-membership.example.test/auth/v1';
  mailbox text:=subject_id::text||'@example.test';
  customer uuid;
  agent uuid;
  other_agent uuid;
  application uuid;
  policy uuid;
  old_order uuid;
  new_order uuid;
  old_statement uuid;
  commission uuid;
  rebate uuid;
  bank_id uuid:=gen_random_uuid();
  bank_update uuid:=gen_random_uuid();
  identity_id uuid:=gen_random_uuid();
  order_suffix text:=left(subject_id::text,8);
  bank_request jsonb;
  review jsonb;
  payout jsonb;
  profile jsonb;
  written jsonb;
  approved jsonb;
  expected_version jsonb;
  business_day date:=factory_agent_programme.business_day(clock_timestamp());
  period date:=(date_trunc('month',business_day::timestamp)-interval '1 month')::date;
  document text:=encode(convert_to('%PDF-1.0 QA proof','UTF8'),'base64');
begin
  select e.id,e.auth_user_id into strict admin_id,admin_auth
  from public.employees e join public.roles r on r.id=e.role_id
  where e.enable_system_login and e.access_state='active' and coalesce(e.is_active,true)
    and e.auth_user_id is not null and lower(coalesce(e.employment_status,''))='active' and lower(r.name) in ('owner','admin')
  order by case lower(r.name) when 'owner' then 0 else 1 end,e.id limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_auth,'role','authenticated')::text,true);

  assert not has_function_privilege('anon','public.factory_agentship_membership_admin(uuid,text,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.factory_agent_portal_v1(text,text,text,text,text,jsonb)','execute');
  assert not has_table_privilege('authenticated','factory_agent_programme.membership_change_requests','select');
  assert not has_table_privilege('authenticated','vault.decrypted_secrets','select');

  insert into factory_agent_programme.programmes(slug) values(slug) returning id into programme;
  insert into factory_agent_programme.policies(programme_id,version,name,settings)
    values(programme,1,'QA Identity Governance','{}') returning id into policy;
  insert into factory_agent_programme.applications(programme_id,issuer,subject,profile,verified_at)
    values(programme,issuer,subject_id::text,jsonb_build_object('kind','individual','contact_name','QA Legal Name',
      'phone','0123456789','email',mailbox,'sales_channels','[]'::jsonb),clock_timestamp()) returning id,applications.profile into application,profile;

  bank_request:=jsonb_build_object('id',bank_id,'kind','bank',
    'proposed',jsonb_build_object('bank_name','Maybank','account_holder','QA Legal Name','account_number','888888000123'));
  written:=public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account_change',bank_request);
  assert written->>'status'='approved' and (written->>'saved_directly')::boolean and written#>>'{proposed,account_last4}'='0123';
  assert written->>'ownership_verified_at' is null;
  assert not (written::text like '%888888000123%' or written ? 'evidence'), 'Sensitive evidence leaked into the Agent read model';
  assert public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account_change',bank_request)=written,
    'Retry created a new bank request';
  assert public.factory_agents_admin_read(programme,'changes',1,'bank')->>'total'='1';
  assert public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account')#>>'{bank,version_id}'=bank_id::text;

  insert into public.factory_customers(customer_name,email,status)
    values('QA Legal Name',mailbox,'active') returning id into customer;
  insert into factory_agent_programme.agents(programme_id,customer_id,status,profile,application_id)
    values(programme,customer,'active',profile,application) returning id into agent;
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
    values(programme,agent,issuer,subject_id::text,true);
  insert into factory_agent_programme.agents(programme_id,status,profile)
    values(programme,'active',profile||'{"contact_name":"Other QA Agent"}') returning id into other_agent;
  insert into factory_agent_programme.portal_members(programme_id,agent_id,issuer,subject,enabled)
    values(programme,other_agent,issuer,'isolated-other-subject',true);
  assert jsonb_array_length(public.factory_agent_portal_v1(slug,issuer,'isolated-other-subject','other@example.test','account')->'history')=0;
  assert factory_agent_programme.payout_destination(programme,agent,clock_timestamp())->>'version_id'=bank_id::text;
  assert factory_agent_programme.payout_destination(programme,other_agent,clock_timestamp()) is null;
  assert (select status from factory_agent_programme.agents where id=agent)='active';

  begin
    perform public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'update_profile',
      '{"revision":1,"profile":{"kind":"business","business_name":"Different owner"}}');
    raise exception 'Portal changed protected identity via PATCH';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'update_profile',
      '{"revision":1,"profile":{"email":"spoof@example.test"}}');
    raise exception 'Portal accepted an unverified email';
  exception when insufficient_privilege then null;
  end;
  written:=public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'update_profile',
    '{"revision":1,"profile":{"contact_name":"QA alternate contact","phone":"0123990000"}}');
  assert written#>>'{profile,contact_name}'='QA alternate contact';
  assert factory_agent_programme.agent_membership_identity(programme,agent,clock_timestamp())->>'legal_name'='QA Legal Name';
  assert factory_agent_programme.membership_customer_profile(
    (select a from factory_agent_programme.agents a where a.id=agent),clock_timestamp())->>'contact_name'='QA Legal Name';

  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,mode,number,policy_id,quantity,amount,
    submission_request,submission_input,created_at,updated_at)
    values(programme,agent,customer,'wholesale','QA-before-'||order_suffix,policy,1,15,gen_random_uuid(),'{}',clock_timestamp(),clock_timestamp())
    returning id into old_order;

  insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,status,lines,subtotal,created_by,approved_at,approved_by)
    values(programme,agent,period,'commission','approved','[]',12,admin_id,clock_timestamp(),admin_id) returning id into commission;
  insert into factory_agent_programme.earnings_statements(programme_id,agent_id,period_start,kind,status,lines,subtotal,created_by,approved_at,approved_by)
    values(programme,agent,period,'rebate','approved','[]',5,admin_id,clock_timestamp(),admin_id) returning id into rebate;
  payout:=jsonb_build_object('family','rewards','agent_id',agent,'month',to_char(period,'YYYY-MM'),'reference','QA '||order_suffix,
    'amount',17,'ids',jsonb_build_array(commission,rebate));
  begin
    perform public.factory_agentship_settlement_admin(programme,'record_reward_transfer',payout||jsonb_build_object('bank_version_id',bank_id));
    raise exception 'Grouped payout bypassed recipient reconciliation';
  exception when invalid_parameter_value then assert sqlerrm like '%Reconcile the bank recipient%';
  end;
  begin
    perform public.factory_agentship_earnings_admin(programme,'earnings_settle',jsonb_build_object('id',commission,'reference','QA','bank_version_id',bank_id));
    raise exception 'Direct payout bypassed recipient reconciliation';
  exception when invalid_parameter_value then assert sqlerrm like '%Reconcile the bank recipient%';
  end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  execute 'set local role authenticated';
  begin
    perform public.factory_agentship_membership_admin(programme,'bank_number',jsonb_build_object('id',bank_id));
    raise exception 'Unprivileged user revealed full bank account';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.factory_agentship_membership_admin(programme,'evidence',jsonb_build_object('id',bank_id));
    raise exception 'Unprivileged user revealed private evidence';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_auth,'role','authenticated')::text,true);
  assert public.factory_agentship_membership_admin(programme,'bank_number',jsonb_build_object('id',bank_id))->>'account_number'='888888000123';
  expected_version:=factory_agent_programme.payout_destination(programme,agent,clock_timestamp());
  assert expected_version->>'version_id'=bank_id::text;
  begin
    perform public.factory_agentship_settlement_admin(programme,'record_reward_transfer',payout||jsonb_build_object('bank_version_id',gen_random_uuid()));
    raise exception 'Payout accepted stale bank approval';
  exception when sqlstate 'PT409' then assert sqlerrm like '%current approved payout destination%';
  end;
  bank_request:=jsonb_set(bank_request,'{id}',to_jsonb(bank_update));
  approved:=public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account_change',bank_request);
  assert approved->>'status'='pending';
  assert factory_agent_programme.payout_bank_change_pending(programme,agent);
  begin
    perform public.factory_agentship_settlement_admin(programme,'record_reward_transfer',
      payout||jsonb_build_object('bank_version_id',bank_id,'recipient_reconciled',true));
    raise exception 'Pending bank change did not block the payout';
  exception when sqlstate 'PT409' then assert sqlerrm like '%pending bank account change%';
  end;
  approved:=public.factory_agentship_membership_admin(programme,'reject',jsonb_build_object('id',bank_update,'reason','QA replacement rejected'));
  assert approved->>'status'='rejected' and not factory_agent_programme.payout_bank_change_pending(programme,agent);
  payout:=payout||jsonb_build_object('bank_version_id',bank_id,'recipient_reconciled',true);
  written:=public.factory_agentship_settlement_admin(programme,'record_reward_transfer',payout);
  assert written->>'status'='settled' and (written->>'amount')::numeric=17;
  assert (select count(*)=2 and count(settlement_reference)=1 and
    bool_and(payout_destination_snapshot->>'version_id'=bank_id::text)
    from factory_agent_programme.earnings_statements where id in (commission,rebate));

  begin
    perform public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account_change',
      jsonb_build_object('id',gen_random_uuid(),'kind','identity','proposed','{"kind":"business","legal_name":"QA Separate Party"}'::jsonb));
    raise exception 'A different legal party replaced this membership';
  exception when sqlstate 'PT409' then assert sqlerrm like '%separate Agent application%';
  end;
  perform public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account_change',
    jsonb_build_object('id',identity_id,'kind','identity',
      'proposed',jsonb_build_object('legal_name','QA Corrected Legal Name')));
  perform public.factory_agentship_membership_admin(programme,'request_evidence',jsonb_build_object('id',identity_id,'reason','Confirm spelling'));
  begin
    perform public.factory_agentship_membership_admin(programme,'approve',jsonb_build_object('id',identity_id,'same_party',true,'effective_from',business_day));
    raise exception 'Requested evidence was bypassed';
  exception when invalid_parameter_value then null;
  end;
  approved:=public.factory_agent_portal_v1(slug,issuer,subject_id::text,mailbox,'account_change',
    jsonb_build_object('id',identity_id,'kind','identity','provide_evidence',true,'evidence',document,'evidence_mime','application/pdf'));
  assert approved->>'has_evidence'='true';
  assert public.factory_agentship_membership_admin(programme,'evidence',jsonb_build_object('id',identity_id))->>'data'=document;
  review:=jsonb_build_object('id',identity_id,'evidence_verified',true,'effective_from',business_day);
  begin
    perform public.factory_agentship_membership_admin(programme,'approve',review);
    raise exception 'Identity approved without same-party decision';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.factory_agentship_membership_admin(programme,'approve',review||jsonb_build_object('same_party',true,'effective_from',business_day-1));
    raise exception 'Identity approval backdated';
  exception when sqlstate 'PT409' then null;
  end;
  approved:=public.factory_agentship_membership_admin(programme,'approve',review||'{"same_party":true}');
  assert approved->>'status'='approved';
  assert (select customer_id from factory_agent_programme.agents where id=agent)=customer;
  assert (select customer_name from public.factory_customers where id=customer)='QA Legal Name';
  assert factory_agent_programme.agent_membership_identity(programme,agent,clock_timestamp())->>'legal_name'='QA Corrected Legal Name';
  assert factory_agent_programme.payout_destination(programme,agent,clock_timestamp()) is null;
  assert public.factory_agentship_settlement_admin(programme,'record_reward_transfer',payout)=written,
    'Historical payout replay was changed by identity approval';

  insert into factory_agent_programme.trade_orders(programme_id,agent_id,customer_id,mode,number,policy_id,quantity,amount,
    submission_request,submission_input,created_at,updated_at)
    values(programme,agent,customer,'wholesale','QA-after-'||order_suffix,policy,1,15,gen_random_uuid(),'{}',clock_timestamp(),clock_timestamp())
    returning id into new_order;
  assert (select membership_identity_snapshot->>'legal_name' from factory_agent_programme.trade_orders where id=old_order)='QA Legal Name';
  assert (select membership_identity_snapshot->>'legal_name' from factory_agent_programme.trade_orders where id=new_order)='QA Corrected Legal Name';
  begin
    update factory_agent_programme.trade_orders set membership_identity_snapshot='{}' where id=old_order;
    raise exception 'Historical order snapshot was mutable';
  exception when insufficient_privilege then null;
  end;
end
$$;
select 'PASS: identity, bank, privacy, customer linkage, historical snapshots, replay and payout eligibility' as membership_governance;
rollback;
