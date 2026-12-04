-- Assertions for liveCommerceReadiness.rollback.sql after the migration.
do $qa$
declare
  target text := feedx_integrations.payment_environment();
  merchant uuid;
  buyer_hash text := encode(sha256(convert_to('readiness-buyer@example.invalid','UTF8')),'hex');
begin
  assert not has_table_privilege('authenticated','feedx_integrations.live_payment_uat','INSERT');
  assert not has_table_privilege('service_role','feedx_integrations.live_payment_uat','INSERT');
  assert not exists(select from feedx_integrations.live_payment_uat);
  assert not coalesce(feedx_integrations.live_uat_open(),false);
  assert not exists(select from transactional_mail.channels where capture_enabled);
  assert not exists(select from cron.job where jobname='feedx_staging_operational_email' and active);
  assert transactional_mail.worker_secret_name()='feedx_'||target||'_transactional_email_worker';
  assert transactional_mail.request_operational_worker('worker-health') is null;
  if target='production' then
    select id into strict merchant from feedx_integrations.payment_integrations where merchant_reference='kncwbv2w';
    assert transactional_mail.project_origin()='https://oyfobxdoyfuzsodogpgs.supabase.co';
    assert exists(select from transactional_mail.channels where brand='idamans' and not capture_enabled
      and auth_issuer=transactional_mail.project_origin()||'/auth/v1' and legal_entity_id is not null);
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    assert public.feedx_payment_worker('start','{}')='{"state":"unavailable"}'::jsonb;
    insert into feedx_integrations.live_payment_uat(integration_id,opens_at,closes_at,buyer_email_sha256,max_amount_minor)
    values(merchant,now()-interval '10 minutes',now()+interval '30 minutes',array[buyer_hash],2000);
    assert feedx_integrations.live_uat_open(merchant);
    assert not exists(select from feedx_integrations.payment_integrations where enabled);
    assert not exists(select from feedx_integrations.payment_attempts);
    update feedx_integrations.live_payment_uat set opens_at=now()-interval '1 hour', closes_at=now()-interval '1 minute';
    assert not feedx_integrations.live_uat_open(merchant);
    assert public.feedx_payment_worker('start','{}')='{"state":"unavailable"}'::jsonb;
  else
    assert transactional_mail.project_origin()='https://ujkzdaaadnvcfayuldmh.supabase.co';
  end if;
  raise notice 'Dormant commerce readiness passed for %',target;
end
$qa$;
