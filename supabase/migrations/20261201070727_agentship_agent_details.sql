-- Load accepted terms and customer scope only for the selected member.
create function public.factory_agents_admin_member_details(p_programme uuid,p_agent uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_at timestamptz := statement_timestamp();
  v_member factory_agent_programme.agents;
  v_policy factory_agent_programme.policies;
  v_required factory_agent_programme.agreements;
  v_rank jsonb;
  v_customer jsonb;
  v_history jsonb;
  v_current_accepted boolean;
  v_operator text;
begin
  perform factory_agent_programme.require_agent_admin(false);
  select * into v_member from factory_agent_programme.agents where programme_id=p_programme and id=p_agent;
  if not found then raise exception using errcode='P0002',message='Agent unavailable.'; end if;

  v_policy := factory_agent_programme.applicable_policy(p_programme,v_at);
  select legal_company_name into v_operator from public.legal_entities where id=v_policy.legal_entity_id;
  select item into v_rank from jsonb_array_elements(v_policy.settings->'tiers') item
    where (v_member.tier_key is null and (item->>'minimum_packs')::numeric=0) or item->>'key'=v_member.tier_key;

  select jsonb_build_object('id',c.id,'name',c.customer_name,'code',c.customer_code,'type',c.customer_type,
    'status',c.status,'verified_legal_entity',e.legal_company_name,
    'scope_status',case when identity.legal_entity_id is null then 'unverified'
      when v_policy.legal_entity_id is null then 'verified'
      when identity.legal_entity_id=v_policy.legal_entity_id then 'verified' else 'different' end)
  into v_customer
  from public.factory_customers c
  left join factory_agent_programme.customer_identity_evidence identity on identity.customer_id=c.id
  left join public.legal_entities e on e.id=identity.legal_entity_id
  where c.id=v_member.customer_id;

  v_required := factory_agent_programme.required_agreement(p_programme,p_agent,v_at);
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'version',a.version,'title',a.title,'terms',a.terms,
    'individual',a.agent_id is not null,'effective_from',a.effective_from,'accepted_at',x.accepted_at)
      order by x.accepted_at desc,a.version desc),'[]'::jsonb),coalesce(bool_or(a.id=v_required.id),false)
  into v_history,v_current_accepted
  from factory_agent_programme.membership_acceptances x
  join factory_agent_programme.agreements a on a.programme_id=x.programme_id and a.id=x.agreement_id
  where x.programme_id=p_programme and x.agent_id=p_agent;

  return jsonb_build_object(
    'revision',v_member.revision,'status',v_member.status,'profile',v_member.profile,'rank',v_rank->>'name','operating_entity',v_operator,
    'customer',v_customer,'consignment_approval',v_member.consignment_approval,
    'consignment_limit_packs',factory_agent_programme.consignment_price_limit(v_member,v_policy.settings,v_rank),
    'agreement_history',v_history,'required_agreement_id',v_required.id,
    'trade_blocker',case when v_member.status<>'active' then 'Active membership is required.'
      when v_required.id is null then 'No effective agreement is available.'
      when not v_current_accepted then 'The current agreement must be accepted.'
      when v_policy.id is null then 'No effective programme policy is available.'
      when v_rank is null then 'The member rank is unavailable under the effective policy.' end
  );
end;
$$;

revoke all on function public.factory_agents_admin_member_details(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.factory_agents_admin_member_details(uuid,uuid) to authenticated;

-- The existing customer authority must perform the exact confirmed automatic action.
-- Null confirms creation. An ID confirms reuse of that independently verified match.
do $$
declare
  definition text := pg_get_functiondef('factory_agent_programme.provision_customer(uuid,uuid,jsonb,boolean,timestamptz,uuid,jsonb)'::regprocedure);
  existing text := $old$    if v_status='reuse' then v_customer := (v_options#>>'{candidates,0,id}')::uuid; end if;$old$;
  replacement text := $new$    if v_status='reuse' then v_customer := (v_options#>>'{candidates,0,id}')::uuid; end if;
    if p_data ? 'expected_customer_match' and p_data->>'expected_customer_match' is distinct from v_customer::text then
      raise exception using errcode='55000',message='The customer match changed. Check the current readiness and confirm again.';
    end if;$new$;
begin
  if position(existing in definition)=0 then raise exception 'Factory Customer resolution contract changed'; end if;
  execute replace(definition,existing,replacement);
end;
$$;

notify pgrst, 'reload schema';
