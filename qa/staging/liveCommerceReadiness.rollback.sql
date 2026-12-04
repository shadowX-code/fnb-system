-- Disposable database only. Apply the reviewed Billplz deployment binding first, in this outer transaction.
-- Tests do not create Billplz resources, send mail, or invoke a scheduler with valid credentials.
do $fixture$
declare
  employee uuid;
  actor uuid := gen_random_uuid();
  entity uuid;
begin
  if feedx_integrations.payment_environment() <> 'production' then return; end if;
  insert into auth.users(id,email,aud,role)
  values(actor,'readiness-staff@example.invalid','authenticated','authenticated');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.employees(auth_user_id,full_name,email,enable_system_login,access_state,is_active,workplace)
  values(actor,'Disposable readiness staff','readiness-staff@example.invalid',false,'active',true,'Management') returning id into employee;
  insert into public.legal_entities(legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values('Idamans Food Industry Sdn Bhd','QA-READINESS','Fixture only',employee,employee) returning id into entity;
  insert into feedx_integrations.payment_integrations(legal_entity_id,environment,provider,merchant_reference,api_secret_id,signature_secret_id,verified_at)
  values(entity,'production','billplz','kncwbv2w',vault.create_secret('fixture-only-billplz-api'),vault.create_secret('fixture-only-billplz-signature'),now());
end
$fixture$;

-- The release runner inserts the exact local migration here before the assertions below.
