-- The release runner must SET LOCAL feedx.payment_project_ref in this transaction.
-- Never infer a Live merchant from existing rows or from a browser-supplied value.
create table feedx_integrations.payment_deployment (
  singleton boolean primary key default true check (singleton),
  project_ref text not null check (project_ref in ('ujkzdaaadnvcfayuldmh', 'oyfobxdoyfuzsodogpgs')),
  environment text generated always as (
    case project_ref when 'ujkzdaaadnvcfayuldmh' then 'staging' else 'production' end
  ) stored unique
);
alter table feedx_integrations.payment_deployment enable row level security;
revoke all on feedx_integrations.payment_deployment from public, anon, authenticated, service_role;

do $$
declare
  project_ref text := current_setting('feedx.payment_project_ref', true);
begin
  if project_ref is null or project_ref not in ('ujkzdaaadnvcfayuldmh', 'oyfobxdoyfuzsodogpgs') then
    raise exception 'The release runner must bind the verified Supabase project before applying this migration.';
  end if;
  insert into feedx_integrations.payment_deployment (project_ref) values (project_ref);
end;
$$;

alter table feedx_integrations.payment_integrations
  drop constraint payment_integrations_environment_check,
  add constraint payment_integrations_bound_environment_fkey
    foreign key (environment) references feedx_integrations.payment_deployment(environment);

create function feedx_integrations.payment_environment()
returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select environment from feedx_integrations.payment_deployment where singleton
$$;
revoke all on function feedx_integrations.payment_environment() from public, anon, authenticated, service_role;

-- Keep the existing command bodies, grants, security modes and financial authorities.
-- Abort on a changed baseline rather than silently applying a partial rewrite.
create function pg_temp.bind_payment_definition(target regprocedure, replacements text[][])
returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  definition text := pg_get_functiondef(target);
  replacement text[];
begin
  foreach replacement slice 1 in array replacements loop
    if strpos(definition, replacement[1]) = 0 then
      raise exception 'Payment migration anchor missing in %: %', target, replacement[1];
    end if;
    definition := replace(definition, replacement[1], replacement[2]);
  end loop;
  execute definition;
end;
$$;

select pg_temp.bind_payment_definition('public.feedx_payment_admin(text,jsonb)', array[
  array[$old$'staging'$old$, 'feedx_integrations.payment_environment()'],
  array[$old$  if p_action='summary' then$old$, $new$  if p_action='enable' and feedx_integrations.payment_environment() is distinct from 'staging' then
    raise exception using errcode='55000',message='Production checkout requires a separate activation release.';
  end if;
  if p_action='summary' then$new$],
  array[$old$e.is_active and i.enabled and i.verified_at is not null$old$, $new$e.is_active and i.enabled and i.verified_at is not null and feedx_integrations.payment_environment()='staging'$new$],
  array['Enter a sandbox collection ID', 'Enter a Billplz collection ID'],
  array['Test the sandbox connection', 'Test the Billplz connection']
]);

select pg_temp.bind_payment_definition('feedx_integrations.payment_options(uuid)', array[
  array[$old$i.environment='staging'$old$, $new$i.environment=feedx_integrations.payment_environment() and i.environment='staging'$new$]
]);
select pg_temp.bind_payment_definition('feedx_integrations.checkout_methods(uuid)', array[
  array[$old$i.environment='staging'$old$, $new$i.environment=feedx_integrations.payment_environment() and i.environment='staging'$new$]
]);
select pg_temp.bind_payment_definition('feedx_integrations.due_payment_capabilities()', array[
  array[$old$i.environment='staging'$old$, 'i.environment=feedx_integrations.payment_environment()']
]);
select pg_temp.bind_payment_definition('factory_agent_programme.agentship_payment_records(uuid)', array[
  array[$old$i.environment='staging'$old$, 'i.environment=feedx_integrations.payment_environment()']
]);
select pg_temp.bind_payment_definition('public.feedx_payment_worker(text,jsonb)', array[
  array[$old$'staging'$old$, 'feedx_integrations.payment_environment()'],
  array[$old$  if p_action='start' then$old$, $new$  if p_action='start' then
    if feedx_integrations.payment_environment() is distinct from 'staging' then
      return jsonb_build_object('state','unavailable');
    end if;$new$]
]);
select pg_temp.bind_payment_definition('feedx_integrations.queue_payment_reconciliation()', array[
  array[$old$'https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/payment-integrations/tick'$old$, $new$
    (select 'https://' || project_ref || '.supabase.co/functions/v1/payment-integrations/tick'
     from feedx_integrations.payment_deployment where singleton)$new$]
]);
