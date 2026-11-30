-- The simulator and catalogue share the same approved membership ceiling for revealing a trade price.
create function factory_agent_programme.consignment_price_limit(
  member factory_agent_programme.agents,settings jsonb,tier jsonb
) returns integer language sql immutable set search_path=pg_catalog,pg_temp as $$
  select case when member.status='active' and member.consignment_approval='approved'
      and settings->>'consignment_eligibility'='approved_only' and tier is not null
    then coalesce(least((tier->>'consignment_limit_packs')::integer,member.consignment_limit_packs),0) else 0 end;
$$;
revoke all on function factory_agent_programme.consignment_price_limit(factory_agent_programme.agents,jsonb,jsonb)
from public,anon,authenticated,service_role;

do $$ declare f text:=pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
  original text:=$body$v_limit := case when v_agent.consignment_approval='approved' and v_policy.settings->>'consignment_eligibility'='approved_only'
    then least((v_tier->>'consignment_limit_packs')::integer,v_agent.consignment_limit_packs) else 0 end;$body$;
begin
  if strpos(f,original)=0 then raise exception 'Unexpected catalogue eligibility projection'; end if;
  execute replace(f,original,'v_limit := factory_agent_programme.consignment_price_limit(v_agent,v_policy.settings,v_tier);');
end $$;

do $$ declare f text:=pg_get_functiondef('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)'::regprocedure);
  original text:=$body$if pol.settings->>'consignment_eligibility'='disabled' and (c>0 or (channel='consignment' and agents*avg_packs>0)) then
   raise exception using errcode='22023',message='Consignment is disabled by this policy.';
 elsif pol.settings->>'consignment_eligibility'<>'disabled' then$body$;
begin
  if strpos(f,original)=0 then raise exception 'Unexpected simulator price calculation'; end if;
  execute replace(f,original,$body$if c>0 or channel='consignment' then
   if factory_agent_programme.consignment_price_limit(member,pol.settings,
      (select t from jsonb_array_elements(pol.settings->'tiers') t where
      t->>'key'=member.tier_key or (member.tier_key is null and (t->>'minimum_packs')::integer=0)))<=0 then
     raise exception using errcode='22023',message='Consignment pricing is unavailable for this membership.';
   end if;$body$);
end $$;
