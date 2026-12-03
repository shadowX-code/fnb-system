-- A release is inserted only after approval. This migration publishes no terms.
create table factory_agent_programme.retail_terms_versions (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references factory_agent_programme.programmes(id),
  legal_entity_id uuid not null references public.legal_entities(id),
  version text not null check (length(btrim(version)) between 1 and 80),
  effective_from date not null check (isfinite(effective_from)),
  documents jsonb not null,
  unique (programme_id, legal_entity_id, effective_from),
  unique (programme_id, legal_entity_id, version),
  unique (programme_id, id),
  check (
    jsonb_typeof(documents) = 'object' and
    documents - array['ms','en'] = '{}'::jsonb and
    jsonb_typeof(documents->'ms') is not distinct from 'object' and
    jsonb_typeof(documents->'en') is not distinct from 'object' and
    (documents->'ms') - array['terms','privacy','shipping','returns'] = '{}'::jsonb and
    (documents->'en') - array['terms','privacy','shipping','returns'] = '{}'::jsonb and
    coalesce(length(btrim(documents#>>'{ms,terms}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{ms,privacy}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{ms,shipping}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{ms,returns}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{en,terms}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{en,privacy}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{en,shipping}')),0) between 1 and 24000 and
    coalesce(length(btrim(documents#>>'{en,returns}')),0) between 1 and 24000 and
    jsonb_path_query_array(documents, '$.*.* ? (@.type() != "string")') = '[]'::jsonb
  )
);
alter table factory_agent_programme.retail_terms_versions enable row level security;
revoke all on table factory_agent_programme.retail_terms_versions from public, anon, authenticated, service_role;

alter table factory_agent_programme.referral_checkouts
  add column retail_terms_id uuid,
  add column retail_terms_locale text,
  add column retail_terms_accepted_at timestamptz,
  add constraint referral_checkout_retail_terms_fk
    foreign key (programme_id,retail_terms_id) references factory_agent_programme.retail_terms_versions(programme_id,id),
  add constraint referral_checkout_retail_terms_complete check (
    (retail_terms_id is null and retail_terms_locale is null and retail_terms_accepted_at is null) or
    (retail_terms_id is not null and retail_terms_locale is not null and retail_terms_locale in ('ms','en') and retail_terms_accepted_at is not null)
  );

create function factory_agent_programme.guard_retail_terms_version()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op <> 'INSERT' then
    raise exception using errcode='55000', message='Published retail terms are immutable.';
  end if;
  perform 1 from factory_agent_programme.programmes where id=new.programme_id for update;
  if new.effective_from < factory_agent_programme.business_day(clock_timestamp())
    or exists(select from factory_agent_programme.retail_terms_versions t where t.programme_id=new.programme_id
      and t.legal_entity_id=new.legal_entity_id and t.effective_from >= new.effective_from) then
    raise exception using errcode='22023', message='Retail terms must be effective today or later and after the previous version.';
  end if;
  return new;
end;
$$;

create function factory_agent_programme.guard_retail_terms_evidence()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if (old.retail_terms_id,old.retail_terms_locale,old.retail_terms_accepted_at) is distinct from
     (new.retail_terms_id,new.retail_terms_locale,new.retail_terms_accepted_at) then
    raise exception using errcode='55000', message='Checkout terms acceptance is immutable.';
  end if;
  return new;
end;
$$;

create trigger retail_terms_version_guard before insert or update or delete
  on factory_agent_programme.retail_terms_versions for each row execute function factory_agent_programme.guard_retail_terms_version();
create trigger retail_terms_evidence_guard before update
  on factory_agent_programme.referral_checkouts for each row execute function factory_agent_programme.guard_retail_terms_evidence();

revoke all on function factory_agent_programme.guard_retail_terms_version(),factory_agent_programme.guard_retail_terms_evidence()
from public, anon, authenticated, service_role;

-- Use the existing storefront lock, checkout row and payload fingerprint. Replays are resolved before checking current terms.
create function pg_temp.patch_retail_terms(target regprocedure, anchor text, replacement text)
returns void language plpgsql as $$
declare definition text := pg_get_functiondef(target);
begin
  if strpos(definition,anchor)=0 then
    raise exception 'Missing retail terms integration anchor in %',target;
  end if;
  execute replace(definition,anchor,replacement);
end;
$$;

select pg_temp.patch_retail_terms('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_policy factory_agent_programme.policies;$old$,
$new$  v_policy factory_agent_programme.policies;
  v_retail_terms factory_agent_programme.retail_terms_versions;
  v_terms_locale text;
  v_terms_acceptance jsonb := p_data->'terms_acceptance';$new$);

select pg_temp.patch_retail_terms('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$    v_input_hash := extensions.digest((p_data - array['lookup_token','code','request_id'])::text,'sha256');$old$,
$new$    v_now := clock_timestamp();
    v_input_hash := extensions.digest((p_data - array['lookup_token','code','request_id'])::text,'sha256');$new$);

select pg_temp.patch_retail_terms('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  v_policy := factory_agent_programme.applicable_policy(v_programme,v_now);$old$,
$new$  v_policy := factory_agent_programme.applicable_policy(v_programme,v_now);
  -- The signed-in Factory staff command is the sole caller for assisted orders without a web fulfilment payload.
  if auth.uid() is null or online_only or p_data ? 'fulfilment' then
    select * into v_retail_terms from factory_agent_programme.retail_terms_versions
      where programme_id=v_programme and legal_entity_id=v_policy.legal_entity_id
        and effective_from <= factory_agent_programme.business_day(v_now)
      order by effective_from desc limit 1;
  end if;
  if p_action='submit' and (v_retail_terms.id is not null or v_terms_acceptance is not null) then
    if v_retail_terms.id is null or jsonb_typeof(v_terms_acceptance) is distinct from 'object'
      or v_terms_acceptance - array['version_id','locale'] <> '{}'::jsonb
      or v_terms_acceptance->>'version_id' is distinct from v_retail_terms.id::text
      or coalesce(v_terms_acceptance->>'locale','') not in ('ms','en') then
      raise exception using errcode='PT409',message='Review and accept the current shop terms.',hint='checkout_quote_changed';
    end if;
    v_terms_locale := v_terms_acceptance->>'locale';
  end if;$new$);

select pg_temp.patch_retail_terms('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$v_payment_terms,p_data,v_now);$old$,
$new$v_payment_terms,p_data,v_now)
      || case when v_retail_terms.id is not null then
        jsonb_build_object('legal_terms',jsonb_build_object('id',v_retail_terms.id,'version',v_retail_terms.version,
          'effective_from',v_retail_terms.effective_from,'documents',v_retail_terms.documents)) else '{}'::jsonb end;$new$);

select pg_temp.patch_retail_terms('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  if p_action='catalogue' then
    return jsonb_build_object('programme_name',v_policy.name,$old$,
$new$  if p_action='catalogue' then
    return (case when v_retail_terms.id is not null then
        jsonb_build_object('legal_terms',jsonb_build_object('id',v_retail_terms.id,'version',v_retail_terms.version,
          'effective_from',v_retail_terms.effective_from,'documents',v_retail_terms.documents)) else '{}'::jsonb end)
      || jsonb_build_object('programme_name',v_policy.name,$new$);

select pg_temp.patch_retail_terms('public.factory_agent_referral_storefront(text,text,text,jsonb)',
$old$  insert into factory_agent_programme.referral_checkouts(order_id,programme_id,agent_id,request_id,lookup_hash,request_fingerprint)
    values(v_order,v_programme,v_link.agent_id,v_request,v_token_hash,v_input_hash);$old$,
$new$  insert into factory_agent_programme.referral_checkouts(order_id,programme_id,agent_id,request_id,lookup_hash,request_fingerprint,
      retail_terms_id,retail_terms_locale,retail_terms_accepted_at)
    values(v_order,v_programme,v_link.agent_id,v_request,v_token_hash,v_input_hash,
      v_retail_terms.id,v_terms_locale,case when v_retail_terms.id is not null then v_now end);$new$);

select pg_temp.patch_retail_terms('factory_agent_programme.customer_referral_receipt(uuid)',
$old$    || jsonb_build_object('product_subtotal',o.amount,$old$,
$new$    || coalesce((select jsonb_build_object('accepted_terms',jsonb_build_object('version',t.version,
        'locale',c.retail_terms_locale,'accepted_at',c.retail_terms_accepted_at,
        'terms',t.documents->c.retail_terms_locale->'terms'))
      from factory_agent_programme.referral_checkouts c
      join factory_agent_programme.retail_terms_versions t on (t.programme_id,t.id)=(c.programme_id,c.retail_terms_id)
      where c.order_id=o.id),'{}'::jsonb)
    || jsonb_build_object('product_subtotal',o.amount,$new$);

notify pgrst,'reload schema';
