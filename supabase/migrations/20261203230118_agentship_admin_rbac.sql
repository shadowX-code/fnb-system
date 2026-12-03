-- Keep the canonical Role Management catalogue and every existing role grant.
-- Owner/admin retain their canonical system-role authority. Custom roles get no new grants.
insert into public.permissions(code,module,description) values
  ('factory_agents.approve','Factory Agents','Decide applications, memberships, consignment eligibility and identity changes.'),
  ('factory_agents.review','Factory Agents','Review Agent payout bank-account changes and supporting evidence.'),
  ('factory_agents.access','Factory Agents','Reveal audited, full Agent payout bank-account numbers.'),
  ('factory_agentship_settlements.approve','Settlements','Issue Consignment statements and approve or adjust Agent rewards.'),
  ('factory_agentship_settlements.mark_paid','Settlements','Record an external transfer or close a zero-balance reward payout.'),
  ('factory_agent_programme.publish','Agent Programme','Publish commercial policies and Agent agreements.'),
  ('payment_integrations.view','Payments','View legal-entity payment provider configuration and online attempts.'),
  ('payment_integrations.manage','Payments','Configure legal-entity payment connections, methods and bank transfer instructions.'),
  ('payment_integrations.verify','Payments','Verify payment evidence and reconcile provider attempts.')
on conflict (code) do nothing;

update public.permissions set description='Manage routine Agentship trade and stock operations.'
where code='factory_agents.manage';
update public.permissions set description='Record and confirm routine consignment sales on behalf of an Agent.'
where code='factory_agents.record';
update public.permissions set description='Create programmes and edit policy drafts and operational settings.'
where code='factory_agent_programme.manage';

create function factory_agent_programme.require_staff_permission(p_code text)
returns uuid language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare actor uuid:=factory_agent_programme.require_agent_admin(false);
begin
  if not public.current_user_has_permission(p_code) then
    raise exception using errcode='42501',message='This Agentship action requires an additional permission.';
  end if;
  return actor;
end $$;
revoke all on function factory_agent_programme.require_staff_permission(text) from public,anon,authenticated,service_role;

-- Preserve internal, worker and portal projections. Only staff read models suppress evidence.
create function factory_agent_programme.admin_payment_projection(p_result jsonb)
returns jsonb language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when public.current_user_has_permission('payment_integrations.verify') then p_result
    else p_result
      || case when jsonb_typeof(p_result->'payment')='object' then
        jsonb_build_object('payment',(p_result->'payment') - array['evidence','notes','has_slip'])
        else '{}'::jsonb end
      || case when jsonb_typeof(p_result->'payment_history')='array' then
        jsonb_build_object('payment_history',coalesce((select jsonb_agg(value - array['evidence','notes','has_slip'] order by pos)
          from jsonb_array_elements(p_result->'payment_history') with ordinality as a(value,pos)),'[]'::jsonb))
        else '{}'::jsonb end end;
$$;
revoke all on function factory_agent_programme.admin_payment_projection(jsonb) from public,anon,authenticated,service_role;

create function pg_temp.agentship_permission_patch(p_function regprocedure,p_old text,p_new text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(p_function);
begin
  if (length(definition)-length(replace(definition,p_old,'')))/length(p_old)<>1 then
    raise exception 'Agentship permission migration anchor changed for %',p_function;
  end if;
  execute replace(definition,p_old,p_new);
end $$;

select pg_temp.agentship_permission_patch('public.factory_agents_admin_command(uuid,text,uuid,integer,jsonb)',
$old$v_actor uuid := factory_agent_programme.require_agent_admin(true);$old$,
$new$v_actor uuid := factory_agent_programme.require_staff_permission(case
    when p_action in ('publish_agreement','issue_agreement') then 'factory_agent_programme.publish'
    else 'factory_agents.approve' end);$new$);

select pg_temp.agentship_permission_patch('public.factory_agents_customer_resolution(uuid,text,uuid,text)',
$old$perform factory_agent_programme.require_agent_admin(true);$old$,
$new$perform factory_agent_programme.require_staff_permission('factory_agents.approve');$new$);

select pg_temp.agentship_permission_patch('public.factory_agents_admin_read(uuid,text,integer,text,text)',
$old$  if p_view='changes' then
    with matches$old$,
$new$  if p_view='changes' then
    if not (public.current_user_has_permission('factory_agents.approve')
      or public.current_user_has_permission('factory_agents.review')) then
      raise exception using errcode='42501',message='Agent change review permission is required.';
    end if;
    with matches$new$);

select pg_temp.agentship_permission_patch('public.factory_agents_admin_read(uuid,text,integer,text,text)',
$old$from factory_agent_programme.membership_change_requests r where r.programme_id=v_programme
    ), filtered$old$,
$new$from factory_agent_programme.membership_change_requests r where r.programme_id=v_programme
        and public.current_user_has_permission(case when r.kind='bank' then 'factory_agents.review' else 'factory_agents.approve' end)
    ), filtered$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_membership_admin(uuid,text,jsonb)',
$old$actor uuid:=factory_agent_programme.require_agent_admin(p_action <> 'history');$old$,
$new$actor uuid:=factory_agent_programme.require_agent_admin(false);$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_membership_admin(uuid,text,jsonb)',
$old$  if p_action in ('history','evidence','bank_number') then$old$,
$new$  if p_action='bank_number' then
    perform factory_agent_programme.require_staff_permission('factory_agents.access');
  elsif p_action is distinct from 'history' and not
    (public.current_user_has_permission('factory_agents.approve') or public.current_user_has_permission('factory_agents.review')) then
    raise exception using errcode='42501',message='Agent change review permission is required.';
  end if;
  if p_action in ('history','evidence','bank_number') then$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_membership_admin(uuid,text,jsonb)',
$old$from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme and
          (r.agent_id=subject_agent$old$,
$new$from factory_agent_programme.membership_change_requests r where r.programme_id=p_programme and
          (r.status='approved' or public.current_user_has_permission(
            case when r.kind='bank' then 'factory_agents.review' else 'factory_agents.approve' end)) and
          (r.agent_id=subject_agent$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_membership_admin(uuid,text,jsonb)',
$old$  if p_action in ('evidence','bank_number') then$old$,
$new$  if p_action='bank_number' and req.status<>'approved' then
    perform factory_agent_programme.require_staff_permission('factory_agents.review');
  elsif p_action is distinct from 'bank_number' then
    perform factory_agent_programme.require_staff_permission(case when req.kind='bank' then 'factory_agents.review' else 'factory_agents.approve' end);
  end if;
  if p_action in ('evidence','bank_number') then$new$);

select pg_temp.agentship_permission_patch('public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb)',
$old$v_actor uuid := factory_agent_programme.require_admin(true);$old$,
$new$v_actor uuid := factory_agent_programme.require_admin(p_action not in ('validate_publication','publish'));$new$);

select pg_temp.agentship_permission_patch('public.factory_agent_programme_admin_save(text,uuid,uuid,integer,jsonb)',
$old$  if p_action = 'start' and v_programme is null then$old$,
$new$  if p_action in ('validate_publication','publish') and not public.current_user_has_permission('factory_agent_programme.publish') then
    raise exception using errcode='42501',message='Policy publication permission is required.';
  end if;
  if p_action = 'start' and v_programme is null then$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$v_actor uuid := factory_agent_programme.require_agent_admin(p_action not in (
    'order_list','order_detail','consignment_list','consignment_detail','trade_overview','trade_payment_instructions',
    'consignment_settlement_list','consignment_settlement_detail','consignment_settlement_candidates','trade_dispatch_candidates','trade_fulfilment_options','trade_payment_slip','consignment_sale_record','consignment_returns_queue'));$old$,
$new$v_actor uuid := case
    when p_action in ('order_list','order_detail','consignment_list','consignment_detail','trade_overview','trade_payment_instructions',
      'consignment_settlement_list','consignment_settlement_detail','consignment_settlement_candidates','trade_fulfilment_options',
      'consignment_sale_record','consignment_returns_queue') then factory_agent_programme.require_agent_admin(false)
    when p_action in ('trade_payment_slip','order_verify_payment','consignment_settlement_verify_payment',
      'consignment_return_record_credit','order_return_review') then factory_agent_programme.require_staff_permission('payment_integrations.verify')
    when p_action='consignment_settlement_create' then factory_agent_programme.require_staff_permission('factory_agentship_settlements.approve')
    when p_action='trade_dispatch_candidates' then factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.view')
    when p_action in ('order_dispatch_link','consignment_dispatch_link') then factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.edit')
    else factory_agent_programme.require_agent_admin(true) end;$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$  if p_action='consignment_returns_queue' then$old$,
$new$  if p_action in ('order_dispatch_link','consignment_dispatch_link') then
    perform factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.view');
  end if;
  if p_action='consignment_return_receive' or
    (p_action='consignment_disposition_review' and coalesce((p_data->>'restock')::boolean,false)) then
    perform factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.complete');
  end if;
  if p_action='order_return_review' and coalesce((p_data->>'restock')::boolean,false) then
    perform factory_agent_programme.require_staff_permission('factory_finished_goods_dispatch.complete');
  end if;
  if p_action='consignment_returns_queue' then$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_trade_admin(uuid,text,jsonb)',
$old$  return factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data);$old$,
$new$  if p_action='trade_payment_slip' then
    return factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data);
  end if;
  return factory_agent_programme.admin_payment_projection(factory_agent_programme.trade_call(p_programme,null,v_actor,p_action,p_data));$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
$old$actor uuid:=factory_agent_programme.require_agent_admin(p_action not in ('list','detail','reward_activity','reward_months','payout_destination'));$old$,
$new$actor uuid:=case
    when p_action in ('list','detail','reward_activity','reward_months') then factory_agent_programme.require_agent_admin(false)
    when p_action in ('payout_destination','record_reward_transfer') then factory_agent_programme.require_staff_permission('factory_agentship_settlements.mark_paid')
    when p_action in ('approve','issue') then factory_agent_programme.require_staff_permission('factory_agentship_settlements.approve')
    else factory_agent_programme.require_agent_admin(true) end;$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
$old$'evidence',p.evidence,'notes',p.notes,$old$,
$new$'evidence',case when public.current_user_has_permission('payment_integrations.verify') then p.evidence end,
        'notes',case when public.current_user_has_permission('payment_integrations.verify') then p.notes end,$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_settlement_admin(uuid,text,jsonb)',
$old$'has_slip',exists(select from factory_agent_programme.trade_payment_slips sp where sp.payment_id=p.id)$old$,
$new$'has_slip',public.current_user_has_permission('payment_integrations.verify') and exists(
          select from factory_agent_programme.trade_payment_slips sp where sp.payment_id=p.id)$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_earnings_admin(uuid,text,jsonb)',
$old$v_actor uuid := factory_agent_programme.require_agent_admin(not v_read);$old$,
$new$v_actor uuid := case
    when p_action='earnings_settle' then factory_agent_programme.require_staff_permission('factory_agentship_settlements.mark_paid')
    when p_action in ('earnings_adjust','earnings_approve') then factory_agent_programme.require_staff_permission('factory_agentship_settlements.approve')
    else factory_agent_programme.require_agent_admin(not v_read) end;$new$);

select pg_temp.agentship_permission_patch('factory_agent_programme.record_reward_transfer(uuid,uuid,jsonb)',
$old$  if total>0 then
    perform factory_agent_programme.require_payout_destination$old$,
$new$  if total>0 then
    perform factory_agent_programme.require_staff_permission('factory_agents.access');
    perform factory_agent_programme.require_payout_destination$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_earnings_admin(uuid,text,jsonb)',
$old$  if p_action='earnings_statement' then return factory_agent_programme.earnings_statement_json(v_id,true); end if;$old$,
$new$  if p_action='earnings_statement' then return factory_agent_programme.earnings_statement_json(v_id,true); end if;
  if p_action='earnings_settle' and (factory_agent_programme.earnings_statement_json(v_id)->>'amount')::numeric>0 then
    perform factory_agent_programme.require_staff_permission('factory_agents.access');
  end if;$new$);

select pg_temp.agentship_permission_patch('feedx_integrations.payment_admin_allowed(boolean)',
$old$  and case when p_edit then public.current_user_has_permission('roles.edit') and
      (public.current_user_has_permission('roles.view') or public.current_user_has_permission('roles_permissions.view'))
    else public.current_user_has_permission('roles.view') or public.current_user_has_permission('roles_permissions.view') end$old$,
$new$  and public.current_user_has_permission('payment_integrations.view')
  and (not p_edit or public.current_user_has_permission('payment_integrations.manage'))$new$);

select pg_temp.agentship_permission_patch('public.feedx_payment_admin(text,jsonb)',
$old$  if not feedx_integrations.payment_admin_allowed(p_action not in ('list','summary')) then$old$,
$new$  if p_action in ('authorize_reconciliation','confirm_no_bill') then
    if not feedx_integrations.payment_admin_allowed(false) or not public.current_user_has_permission('payment_integrations.verify') then
      raise exception using errcode='42501',message='Payment verification permission is required.';
    end if;
  elsif not feedx_integrations.payment_admin_allowed(p_action not in ('list','summary')) then$new$);

select pg_temp.agentship_permission_patch('public.feedx_payment_admin(text,jsonb)',
$old$  if p_action in ('list','authorize') then$old$,
$new$  if p_action in ('list','authorize','authorize_reconciliation') then$new$);

select pg_temp.agentship_permission_patch('public.factory_agentship_payment_monitor(text,jsonb)',
$old$    select to_jsonb(r) || jsonb_build_object('reviewed_at',p.reviewed_at,'paid_on',p.paid_on,
      'evidence',p.evidence,'notes',p.notes,'rejection_reason',p.rejection_reason,'refund_reference',e.reason,'reference_code',coalesce(p.reference_code,e.reference_code))$old$,
$new$    select to_jsonb(r) || jsonb_build_object('reviewed_at',p.reviewed_at,'paid_on',p.paid_on,
      'rejection_reason',p.rejection_reason,'refund_reference',e.reason,'reference_code',coalesce(p.reference_code,e.reference_code))
      || case when agentship_access and public.current_user_has_permission('payment_integrations.verify')
        then jsonb_build_object('evidence',p.evidence,'notes',p.notes) else '{"has_slip":false}'::jsonb end$new$);

-- A cancellation must not become an alternative way to reject or refund a payment.
select pg_temp.agentship_permission_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamp with time zone)',
$old$    if v_payment.status='verified' then
      if not v_admin then$old$,
$new$    if v_admin and v_payment.status in ('verified','submitted') then
      perform factory_agent_programme.require_staff_permission('payment_integrations.verify');
    end if;
    if v_payment.status='verified' then
      if not v_admin then$new$);

-- Changes to the receiving bank or transfer instructions belong to the payment configuration role.
select pg_temp.agentship_permission_patch('public.factory_agentship_payment_settings(uuid,jsonb)',
$old$actor uuid := factory_agent_programme.require_admin(p_changes is not null);$old$,
$new$actor uuid := factory_agent_programme.require_admin(false);$new$);
select pg_temp.agentship_permission_patch('public.factory_agentship_payment_settings(uuid,jsonb)',
$old$  if p_changes is not null then
    perform from factory_agent_programme.programmes$old$,
$new$  if p_changes is not null then
    if not feedx_integrations.payment_admin_allowed(true) then
      raise exception using errcode='42501',message='Payment configuration permission is required.';
    end if;
    perform from factory_agent_programme.programmes$new$);

select pg_temp.agentship_permission_patch('factory_agent_programme.trade_write(uuid,uuid,uuid,text,jsonb,uuid,timestamp with time zone)',
$old$    perform factory_agent_programme.require_admin(true);
    if exists(select from factory_agent_programme.trade_terms$old$,
$new$    perform factory_agent_programme.require_admin(false);
    if not feedx_integrations.payment_admin_allowed(true) then
      raise exception using errcode='42501',message='Payment configuration permission is required.';
    end if;
    if exists(select from factory_agent_programme.trade_terms$new$);
