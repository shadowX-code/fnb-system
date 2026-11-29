-- Extend the portal at the same service-only boundary as the onboarding API.
create function public.factory_agentship_portal(
  p_slug text, p_issuer text, p_subject text, p_email text,
  p_scope text, p_action text, p_data jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_programme uuid;
  v_session jsonb;
  v_agent uuid;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then
    raise exception using errcode='22023',message='Check the request fields.';
  end if;

  -- Write commands and membership/policy administration take the same programme lock.
  if p_scope in ('trade','earnings') and p_action not in (
    'order_list','order_detail','consignment_list','consignment_detail','consignment_settlement_list',
    'consignment_settlement_detail','trade_payment_instructions','earnings_dashboard','earnings_statement'
  ) then
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug for update;
  else
    select id into v_programme from factory_agent_programme.programmes where slug=p_slug;
  end if;
  if v_programme is null then raise exception using errcode='P0002',message='Programme unavailable.'; end if;

  v_session := public.factory_agent_portal_v1(p_slug,p_issuer,p_subject,p_email,'session');
  if v_session->>'state' is distinct from 'active' then
    raise exception using errcode='42501',message='An active membership and current agreement acceptance are required.';
  end if;
  v_agent := (v_session->>'agent_id')::uuid;

  if p_scope='workspace' and p_action='overview' and p_data='{}'::jsonb then
    return jsonb_build_object(
      'trade',factory_agent_programme.trade_command(v_programme,v_agent,'trade_overview','{}'),
      'earnings',factory_agent_programme.earnings_command(v_programme,v_agent,'earnings_dashboard','{}')
    );
  elsif p_scope='trade' and p_action in (
    'order_list','order_detail','order_submit','order_payment','order_cancel','order_return_request',
    'consignment_list','consignment_detail','consignment_request','consignment_cancel','consignment_receive','consignment_sale_declare',
    'consignment_disposition_request','consignment_settlement_list','consignment_settlement_detail',
    'consignment_settlement_payment','trade_payment_instructions'
  ) then
    return factory_agent_programme.trade_command(v_programme,v_agent,p_action,p_data);
  elsif p_scope='earnings' and p_action in ('earnings_dashboard','earnings_statement','referral_link','notification_read') then
    return factory_agent_programme.earnings_command(v_programme,v_agent,p_action,p_data);
  end if;
  raise exception using errcode='22023',message='Choose an available Agent Portal action.';
end;
$$;

revoke all on function public.factory_agentship_portal(text,text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.factory_agentship_portal(text,text,text,text,text,text,jsonb) to service_role;

notify pgrst, 'reload schema';
