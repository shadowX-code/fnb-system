-- The caller holds the programme lock and reads the latest published version under it.
create function factory_agent_programme.validate_publication_date(
  p_programme uuid, p_date date, p_latest factory_agent_programme.policies, p_today date
) returns void language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  boundary timestamptz := p_date::timestamp at time zone 'Asia/Kuala_Lumpur';
  blocker text;
begin
  if p_date is null then
    blocker := 'Choose an effective date before publishing.';
  elsif p_latest.id is not null then
    if p_date < greatest(p_today, p_latest.effective_from + 1) then
      blocker := format('Choose %s or later. Version %s starts on %s, and subsequent policies cannot be backdated.',
        greatest(p_today, p_latest.effective_from + 1), p_latest.version, p_latest.effective_from);
    end if;
  elsif p_date < p_today then
    if exists (select from factory_agent_programme.trade_orders where programme_id = p_programme
        and greatest(created_at, updated_at, delivered_at, received_at) >= boundary) then
      blocker := 'The proposed date overlaps an existing order or consignment.';
    elsif exists (select from factory_agent_programme.trade_events e join factory_agent_programme.trade_orders o on o.id = e.order_id
        where o.programme_id = p_programme and greatest(e.created_at, e.reviewed_at) >= boundary)
      or exists (select from factory_agent_programme.retail_receipts r where r.programme_id = p_programme
        and (r.sold_on >= p_date or greatest(r.submitted_at, r.reviewed_at) >= boundary))
      or exists (select from factory_agent_programme.retail_refunds f join factory_agent_programme.retail_receipts r on r.id = f.receipt_id
        where r.programme_id = p_programme and f.recorded_at >= boundary) then
      blocker := 'The proposed date overlaps recorded trade activity.';
    elsif exists (select from factory_agent_programme.trade_payments where programme_id = p_programme
        and (paid_on >= p_date or greatest(submitted_at, reviewed_at) >= boundary)) then
      blocker := 'The proposed date overlaps an existing payment.';
    elsif exists (select from factory_agent_programme.trade_settlements where programme_id = p_programme
        and greatest(created_at, settled_at) >= boundary) then
      blocker := 'The proposed date overlaps an existing consignment settlement.';
    elsif exists (select from factory_agent_programme.earnings_statements s where s.programme_id = p_programme
        and ((s.period_start <= p_today and s.period_start + interval '1 month' > p_date)
          or greatest(s.created_at, s.approved_at, s.settled_at) >= boundary
          or exists (select from factory_agent_programme.earnings_adjustments a where a.statement_id = s.id and a.created_at >= boundary))) then
      blocker := 'The proposed date overlaps an existing earnings statement or adjustment.';
    end if;
  end if;
  if blocker is not null then
    raise exception using errcode = '22023', detail = 'effective_from', message = blocker;
  end if;
end;
$$;
revoke all on function factory_agent_programme.validate_publication_date(uuid,date,factory_agent_programme.policies,date)
  from public, anon, authenticated, service_role;

-- Use the same Idamans operator checks in confirmation and in the existing integrity trigger.
create function factory_agent_programme.validate_publication_operator(p factory_agent_programme.policies)
returns void language plpgsql stable set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from factory_agent_programme.programmes where id = p.programme_id and slug = 'idamans') then
    if not exists (select from public.legal_entities where id = p.legal_entity_id and is_active
        and regexp_replace(lower(legal_company_name),'[^a-z0-9]','','g') = 'idamansfoodindustrysdnbhd') then
      raise exception using errcode = '55000', message = 'Select the active Idamans Food Industry Sdn Bhd Legal Entity before publishing.';
    end if;
    if p.settings ? 'agent_referral' and p.settings#>>'{agent_referral,wholesale_sell_through}' is distinct from 'true' then
      raise exception using errcode = '55000', message = 'The Idamans policy requires verified wholesale sell-through evidence before publication.';
    end if;
  end if;
end;
$$;
revoke all on function factory_agent_programme.validate_publication_operator(factory_agent_programme.policies)
  from public, anon, authenticated, service_role;

create or replace function factory_agent_programme.check_idamans_operator() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  perform factory_agent_programme.validate_publication_operator(new);
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.factory_agent_programme_admin_save(p_action text, p_programme_id uuid DEFAULT NULL::uuid, p_policy_id uuid DEFAULT NULL::uuid, p_revision integer DEFAULT NULL::integer, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_actor uuid := factory_agent_programme.require_admin(true);
  v_programme uuid := p_programme_id;
  v_policy factory_agent_programme.policies;
  v_latest factory_agent_programme.policies;
  v_now timestamptz;
  v_today date;
  v_operator jsonb;
  v_name text;
  v_slug text;
  v_entity uuid;
  v_date date;
  v_settings jsonb;
begin
  if p_action is null or p_action not in ('start','save','validate_publication','publish') then
    raise exception using errcode = '22023', message = 'Choose a valid programme action.';
  end if;
  if p_action = 'start' and v_programme is null then
    v_slug := lower(btrim(p_payload->>'slug'));
    v_name := btrim(p_payload->>'name');
    if coalesce(v_slug,'') !~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' or length(v_slug) > 60
      or coalesce(length(v_name),0) not between 1 and 120 then
      raise exception using errcode = '22023', message = 'Enter a programme name and a code using letters, numbers and single hyphens.';
    end if;
    insert into factory_agent_programme.programmes(slug) values (v_slug)
      on conflict (slug) do nothing returning id into v_programme;
    if v_programme is null then
      raise exception using errcode = '23505', message = 'This programme code is already in use.';
    end if;
  end if;

  -- Serialize draft creation, edits and publication for the same programme.
  perform 1 from factory_agent_programme.programmes where id = v_programme for update;
  if not found then raise exception using errcode = '22023', message = 'Programme unavailable.'; end if;
  select * into v_latest from factory_agent_programme.policies
    where programme_id = v_programme and published_at is not null order by version desc limit 1;

  if p_action = 'start' then
    select * into v_policy from factory_agent_programme.policies where programme_id = v_programme and published_at is null;
    if found then return v_policy.id; end if;
    insert into factory_agent_programme.policies(programme_id, version, name, legal_entity_id, effective_from, settings)
    values (v_programme, coalesce(v_latest.version,0) + 1, coalesce(v_latest.name,v_name),
      v_latest.legal_entity_id, case when v_latest.id is null then factory_agent_programme.business_day(clock_timestamp()) end,
      coalesce(v_latest.settings,factory_agent_programme.defaults()))
    returning * into v_policy;
  else
    select * into v_policy from factory_agent_programme.policies where programme_id = v_programme and id = p_policy_id;
    if not found or p_revision is null then
      raise exception using errcode = '22023', detail = 'policy_conflict', message = 'This policy version is no longer available.';
    end if;
    if p_action = 'publish' and v_policy.published_at is not null and v_policy.revision = p_revision then
      return v_policy.id;
    end if;
    if v_policy.published_at is not null or v_policy.revision <> p_revision then
      raise exception using errcode = '55000', detail = 'policy_conflict', message = 'Another change was saved to this policy. Review the latest version before continuing.';
    end if;

    if p_action = 'save' then
      v_name := btrim(p_payload->>'name');
      v_entity := (p_payload->>'legal_entity_id')::uuid;
      begin
        v_date := (p_payload->>'effective_from')::date;
        if not isfinite(v_date) then raise invalid_datetime_format; end if;
      exception when invalid_datetime_format or datetime_field_overflow then
        raise exception using errcode = '22023', detail = 'effective_from', message = 'Enter a valid effective date.';
      end;
      v_settings := p_payload->'settings';
      if coalesce(length(v_name),0) not between 1 and 120 then
        raise exception using errcode = '22023', message = 'Enter a programme name of up to 120 characters.';
      end if;
      if v_entity is not null and not exists (select from public.legal_entities where id = v_entity) then
        raise exception using errcode = '22023', message = 'Select an operating Legal Entity.';
      end if;
      perform factory_agent_programme.validate_settings(v_settings);
      if exists (select from jsonb_array_elements(v_settings->'products') product
        where not exists (select from jsonb_array_elements(v_policy.settings->'products') previous where previous->>'sku_id'=product->>'sku_id')
          and not exists (select from public.factory_finished_goods sku where sku.id=(product->>'sku_id')::uuid and sku.status='active')) then
        raise exception using errcode='22023',message='Enrol an active Finished Goods SKU.';
      end if;
      if exists (select from jsonb_array_elements(v_settings->'products') product
        where not product ? 'qualifying_packs_per_unit' and not exists (
          select from jsonb_array_elements(v_policy.settings->'products') previous
          where previous->>'sku_id'=product->>'sku_id' and not previous ? 'qualifying_packs_per_unit')) then
        raise exception using errcode='22023',message='Specify qualifying packs per sale unit for each new product.';
      end if;
      if (v_policy.name, v_policy.legal_entity_id, v_policy.effective_from, v_policy.settings)
        is not distinct from (v_name, v_entity, v_date, v_settings) then return v_policy.id; end if;
      update factory_agent_programme.policies set name = v_name, legal_entity_id = v_entity, effective_from = v_date,
        settings = v_settings, revision = revision + 1 where id = v_policy.id returning * into v_policy;
    else
      v_now := clock_timestamp();
      v_today := factory_agent_programme.business_day(v_now);
      perform factory_agent_programme.validate_publication_date(v_programme, v_policy.effective_from, v_latest, v_today);
      perform factory_agent_programme.validate_publication_operator(v_policy);
      select jsonb_build_object('id', id, 'name', coalesce(display_name, legal_company_name),
        'legal_company_name', legal_company_name, 'registration_no', company_registration_no)
      into v_operator from public.legal_entities where id = v_policy.legal_entity_id and is_active for share;
      if v_operator is null then
        raise exception using errcode = '22023', message = 'Select an active operating Legal Entity before publishing.';
      end if;
      if jsonb_array_length(v_policy.settings->'products') = 0 then
        raise exception using errcode = '22023', message = 'Select at least one eligible product before publishing.';
      end if;
      -- Lock the canonical SKU rows while validating and snapshotting the catalogue.
      perform 1 from public.factory_finished_goods
      where id in (select (i->>'sku_id')::uuid from jsonb_array_elements(v_policy.settings->'products') i)
      order by id for share;
      if exists (
        select from jsonb_array_elements(v_policy.settings->'products') i
        left join public.factory_finished_goods s on s.id = (i->>'sku_id')::uuid
        where s.status is distinct from 'active'
      ) then
        raise exception using errcode = '22023', message = 'Remove inactive products before publishing.';
      end if;
      if exists (
        select from jsonb_array_elements(v_policy.settings->'products') i
        cross join unnest(array['wholesale','consignment','referral']) as m(mode)
        where i->>'reference_price' is null
          and exists(select from jsonb_array_elements(v_policy.settings->'tiers') rank
            where factory_agent_programme.rank_price_terms(v_policy.settings,rank,i->'overrides',null,m.mode)->>'status'='reference_price_required')
          and (m.mode <> 'consignment' or v_policy.settings->>'consignment_eligibility' <> 'disabled')
      ) then
        raise exception using errcode = '22023', message = 'Add a reference price to each product using a percentage rule.';
      end if;
      if exists (
        select from factory_agent_programme.agents a where a.programme_id = v_programme and a.status <> 'terminated'
          and a.tier_key is not null and not exists (
            select from jsonb_array_elements(v_policy.settings->'tiers') t where t->>'key' = a.tier_key
          )
      ) then
        raise exception using errcode = '22023', message = 'A tier assigned to an active agent cannot be removed.';
      end if;
      if p_action = 'validate_publication' then return v_policy.id; end if;
      insert into factory_agent_programme.policy_products(policy_id, sku_id, sku_snapshot, reference_price, overrides)
      select v_policy.id, s.id, jsonb_build_object('id', s.id, 'name', s.product_name, 'code', s.product_code, 'uom', s.uom),
        (i->>'reference_price')::numeric, i->'overrides'
      from jsonb_array_elements(v_policy.settings->'products') i
      join public.factory_finished_goods s on s.id = (i->>'sku_id')::uuid;
      update factory_agent_programme.policies set published_at = v_now, published_by = v_actor, operator_snapshot = v_operator
        where id = v_policy.id returning * into v_policy;
    end if;
  end if;

  insert into public.audit_logs(action, module, user_id, description, metadata)
  values ('factory_agent_programme_' || p_action, 'factory_agent_programme', auth.uid(), v_policy.name,
    jsonb_build_object('programme_id', v_programme, 'policy_id', v_policy.id, 'version', v_policy.version,
      'revision', v_policy.revision, 'effective_from', v_policy.effective_from, 'actor_employee_id', v_actor));
  return v_policy.id;
end;
$function$;
