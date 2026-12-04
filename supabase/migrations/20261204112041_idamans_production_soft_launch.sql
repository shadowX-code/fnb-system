-- Replace the time-limited UAT admission with the existing merchant enable
-- switch. Keep the UAT table and its audit history, but do not consult it.
create function feedx_integrations.idamans_live_checkout_ready(p_integration uuid)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select feedx_integrations.payment_environment()='production' and exists(
    select from feedx_integrations.payment_integrations i
    join public.legal_entities e on e.id=i.legal_entity_id
    join factory_agent_programme.programmes programme on programme.slug='idamans'
    cross join lateral factory_agent_programme.applicable_policy(programme.id,statement_timestamp()) p
    where i.id=p_integration and i.environment='production'
      and i.provider='billplz' and i.merchant_reference='kncwbv2w' and i.verified_at is not null
      and e.is_active and e.legal_company_name='Idamans Food Industry Sdn Bhd' and p.legal_entity_id=e.id
      and i.methods_discovered_at>statement_timestamp()-interval '24 hours'
      and i.method_catalog->'gateways_verified'='true'::jsonb
      and exists(select from jsonb_array_elements(i.method_catalog->'methods') m
        where m->'active'='true'::jsonb and m->>'code'='fpx')
      and not exists(select from jsonb_array_elements(i.method_catalog->'methods') m
        where m->'active'='true'::jsonb and coalesce(m->>'code','') not in ('fpx','fpxb2b1'))
      and not exists(select from jsonb_array_elements(i.method_catalog->'checkout') offered
        where offered->>'code'=any(i.checkout_gateway_codes) and offered->>'group' is distinct from 'fpx')
  )
$$;

create function feedx_integrations.idamans_live_checkout_open(p_integration uuid)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select from feedx_integrations.payment_integrations i
    where i.id=p_integration and i.enabled and feedx_integrations.idamans_live_checkout_ready(i.id))
$$;

create function feedx_integrations.idamans_live_order_allowed(p_order factory_agent_programme.trade_orders)
returns boolean language sql stable set search_path=pg_catalog,pg_temp as $$
  select feedx_integrations.idamans_live_checkout_open(p_order.online_payment_integration_id) and exists (
    select from factory_agent_programme.programmes programme
    join feedx_integrations.payment_integrations i on i.id=p_order.online_payment_integration_id
    join factory_agent_programme.policies p on p.id=p_order.policy_id and p.legal_entity_id=i.legal_entity_id
    where programme.id=p_order.programme_id and p.programme_id=programme.id and programme.slug='idamans'
      and (
        (p_order.mode in ('direct','referral') and exists (
          select from factory_agent_programme.referral_checkouts c
          where c.order_id=p_order.id and c.retail_terms_id is not null
        ))
        or (p_order.mode='dropshipping' and exists (
          select from factory_agent_programme.agents a
          join factory_agent_programme.applications app on app.id=a.application_id and app.programme_id=a.programme_id
          join auth.users identity on identity.id::text=app.subject
          where a.id=p_order.agent_id and a.programme_id=p_order.programme_id and a.status='active'
            and app.issuer=transactional_mail.project_origin()||'/auth/v1'
            and identity.deleted_at is null and identity.email_confirmed_at is not null
            and coalesce(identity.banned_until,'-infinity')<=now() and identity.role='feedx_portal_agent'
            and identity.raw_app_meta_data->>'feedx_identity'='agent_portal_v1'
            and identity.raw_app_meta_data->>'feedx_agent_programme'='idamans'
            and lower(btrim(a.profile->>'email'))=lower(btrim(identity.email))
        ))
      )
  )
$$;

revoke all on function feedx_integrations.idamans_live_checkout_ready(uuid),
  feedx_integrations.idamans_live_checkout_open(uuid),
  feedx_integrations.idamans_live_order_allowed(factory_agent_programme.trade_orders)
from public,anon,authenticated,service_role;

create function pg_temp.patch_idamans_launch(target regprocedure, previous text, replacement text)
returns void language plpgsql set search_path=pg_catalog,pg_temp as $$
declare definition text := pg_get_functiondef(target);
begin
  if strpos(definition,previous)=0 then raise exception 'Missing soft-launch anchor in %',target; end if;
  execute replace(definition,previous,replacement);
end
$$;

select pg_temp.patch_idamans_launch(target, 'feedx_integrations.live_uat_open(i.id)',
  'feedx_integrations.idamans_live_checkout_open(i.id)')
from unnest(array['feedx_integrations.payment_options(uuid)'::regprocedure,
                  'feedx_integrations.checkout_methods(uuid)'::regprocedure]) target;
select pg_temp.patch_idamans_launch('feedx_integrations.checkout_methods(uuid)',
  $old$and option.value->>'code'=any(i.checkout_gateway_codes)$old$,
  $new$and option.value->>'code'=any(i.checkout_gateway_codes)
      and (i.environment='staging' or option.value->>'group'='fpx')$new$);

-- The worker continues to require authenticated lookup, ownership, a verified
-- merchant and payment state. Existing callback and reconciliation branches
-- remain independent of admission for a new payment attempt.
select pg_temp.patch_idamans_launch('public.feedx_payment_worker(text,jsonb)',
  $old$    if feedx_integrations.payment_environment() is distinct from 'staging' and not coalesce(feedx_integrations.live_uat_open(),false) then
      return jsonb_build_object('state','unavailable');
    end if;$old$, '');
select pg_temp.patch_idamans_launch('public.feedx_payment_worker(text,jsonb)',
  'feedx_integrations.live_uat_order_allowed(trade_order)', 'feedx_integrations.idamans_live_order_allowed(trade_order)');

select pg_temp.patch_idamans_launch('public.feedx_payment_admin(text,jsonb)',
  $old$  if p_action='enable' and feedx_integrations.payment_environment() is distinct from 'staging' then
    raise exception using errcode='55000',message='Production checkout requires a separate activation release.';
  end if;$old$,'');
select pg_temp.patch_idamans_launch('public.feedx_payment_admin(text,jsonb)',
  $old$  elsif p_action='enable' and entry.verified_at is not null and exists(select from public.legal_entities where id=entity and is_active) then$old$,
  $new$  elsif p_action='enable' and entry.verified_at is not null
    and exists(select from public.legal_entities where id=entity and is_active) then
    if feedx_integrations.payment_environment()='production' and not feedx_integrations.idamans_live_checkout_ready(entry.id) then
      raise exception using errcode='55000',message='Verify the Idamans Live collection and FPX-only payment methods before enabling online checkout.';
    end if;$new$);
select pg_temp.patch_idamans_launch('public.feedx_payment_admin(text,jsonb)',
  $old$e.is_active and i.enabled and i.verified_at is not null and feedx_integrations.payment_environment()='staging'$old$,
  $new$e.is_active and i.enabled and i.verified_at is not null
    and (i.environment='staging' or feedx_integrations.idamans_live_checkout_open(i.id))$new$);
