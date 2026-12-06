-- Staging transaction probe. Run as the database operator, never an app role.
-- To rehearse before delivery, put the migration inside this transaction before DO.
begin;
do $test$
declare
  owner_id uuid; denied uuid; outlet uuid; received jsonb; review_id uuid; checks integer;
  prior_sub text:=current_setting('request.jwt.claim.sub',true);
  prior_claims text:=current_setting('request.jwt.claims',true);
  first_report jsonb; second_report jsonb; signals jsonb;
begin
  select user_id into strict owner_id from feedx_integrations.native_assistant_requests where request_id='aa0d987e-8876-4e8a-92ad-9d6179ac6d61';
  select e.auth_user_id into strict denied from public.employees e join public.roles r on r.id=e.role_id
    where lower(r.name)='factory_read_only_test' and e.auth_user_id is not null;
  select id into strict outlet from public.outlets where code='JYMT' or name='JYMT';
  if has_function_privilege('anon','public.assistant_monthly_review(text,uuid,jsonb)','execute')
    or not has_function_privilege('authenticated','public.assistant_monthly_review(text,uuid,jsonb)','execute')
    or has_function_privilege('authenticated','feedx_integrations.monthly_review_tick()','execute')
    or has_table_privilege('authenticated','feedx_integrations.assistant_monthly_reviews','SELECT')
    or has_table_privilege('authenticated','feedx_integrations.assistant_review_watch','INSERT') then raise exception 'privilege_leak'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','email',(select email from auth.users where id=owner_id))::text,true);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if exists(select from feedx_integrations.assistant_review_watch where actor=owner_id and outlet_id=outlet) then raise exception 'use_an_unused_fixture'; end if;
  received:=public.assistant_monthly_review('save',outlet,'{"enabled":true,"purchase_limit":40,"revenue_drop":10,"revision":0}');
  review_id:=(received#>>'{reviews,0,id}')::uuid;
  if review_id is null or received#>>'{watch,last_outcome}' is distinct from 'checked' or jsonb_array_length(public.assistant_monthly_review('inbox'))<>1 then raise exception 'watch_creation'; end if;
  first_report:=public.reporting_monthly_scope_financials(outlet,2026,1);
  second_report:=public.reporting_monthly_scope_financials(outlet,2026,6);
  signals:=feedx_integrations.review_findings(first_report,second_report,40,10);
  if (signals->>'purchase_ratio')::numeric is distinct from 50 or not (signals->'signals' ? 'purchase_ratio') or signals->>'revenue_change' is not null then raise exception 'canonical_ratio_or_missing_period'; end if;
  signals:=feedx_integrations.review_findings(jsonb_set(first_report,'{financials,revenue,presence}','"partial"'),first_report,40,10);
  if signals->>'purchase_ratio' is not null or signals->>'revenue_change' is not null or signals->'signals' ?| array['operating_loss','margin_pressure','purchase_ratio'] then raise exception 'partial_evidence'; end if;
  signals:=feedx_integrations.review_findings(second_report,first_report,40,10);
  if signals->>'purchase_ratio' is not null or signals->>'revenue_change' is not null or not (signals->'signals' ? 'incomplete') then raise exception 'missing_as_zero'; end if;
  update feedx_integrations.assistant_review_watch set due_at=now() where actor=owner_id and outlet_id=outlet;
  checks:=feedx_integrations.monthly_review_tick();
  if checks<1 or auth.uid() is distinct from owner_id or jsonb_array_length(public.assistant_monthly_review('list',outlet)->'reviews')<>1 then raise exception 'idempotence_or_identity'; end if;
  begin
    perform public.assistant_monthly_review('save',outlet,'{"enabled":true,"purchase_limit":45,"revenue_drop":10,"revision":0}');
    raise exception 'stale_revision_accepted';
  exception when serialization_failure then null; end;
  perform public.assistant_monthly_review('acknowledge',outlet,jsonb_build_object('id',review_id));
  perform public.assistant_monthly_review('follow_up',outlet,jsonb_build_object('id',review_id));
  received:=public.assistant_monthly_review('close',outlet,jsonb_build_object('id',review_id));
  if received#>>'{reviews,0,closed_at}' is null or jsonb_array_length(public.assistant_monthly_review('inbox'))<>0 then raise exception 'follow_up'; end if;
  received:=public.assistant_monthly_review('save',outlet,'{"enabled":true,"purchase_limit":45,"revenue_drop":10,"revision":1}');
  if jsonb_array_length(received->'reviews')<>2 or received#>>'{reviews,1,closed_at}' is null then raise exception 'versioning'; end if;
  received:=public.assistant_monthly_review('save',outlet,'{"enabled":false,"purchase_limit":45,"revenue_drop":10,"revision":2}');
  if jsonb_array_length(public.assistant_monthly_review('inbox'))<>0 then raise exception 'pause'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',denied,'role','authenticated','email',(select email from auth.users where id=denied))::text,true);
  perform set_config('request.jwt.claim.sub',denied::text,true);
  begin
    perform public.assistant_monthly_review('list',outlet);
    raise exception 'restricted_access';
  exception when insufficient_privilege then null; end;
  begin
    perform public.assistant_monthly_review('acknowledge',outlet,jsonb_build_object('id',review_id));
    raise exception 'restricted_acknowledgement';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',coalesce(prior_sub,''),true);
  perform set_config('request.jwt.claims',coalesce(prior_claims,''),true);
end $test$;
select 'PASS' as monthly_review_checks;
rollback;
