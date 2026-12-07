-- Synthetic fixture for an Owner-authorized, rollback-only Staging rehearsal.
do $qa$
declare
  actor uuid:=public.payroll_admin_actor();
  entity uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  site text:='QA deduction site '||gen_random_uuid();
  position_name text;
  profile uuid;
  period uuid;
  run uuid;
  advance_id uuid;
  loan_id uuid;
  hostel_id uuid;
  other_id uuid;
  purchase_id uuid;
  overpayment_reason text;
  adjustment uuid;
  replacement uuid;
  request_id uuid:=gen_random_uuid();
  baseline jsonb;
  baseline_lindung jsonb;
  owner_auth text:=auth.uid()::text;
  earnings jsonb;
  statutory jsonb;
  document jsonb;
  summary jsonb;
  next_period uuid;
  next_run uuid;
  dated_source uuid;
  reused uuid;
  recurring_source uuid;
  readback jsonb;
  edit_request uuid:=gen_random_uuid();
  auth_base jsonb;
  advance_reason text;
  loan_reason text;
  edit_reason text;
begin
  select name into strict position_name from public.job_positions where status='active' limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(entity,'QA manual deductions',entity::text,'QA',actor,actor);
  insert into public.outlets(name,code,state_code) values(site,gen_random_uuid()::text,'MY-08');
  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,
    joined_date,initial_employment_effective_from,nationality,birthday)
  values(worker,'QA manual deduction employee',position_name,site,'full_time','active',entity,
    '2026-03-01','2026-03-01','Malaysia','1995-02-01');
  insert into public.employee_employment_assignment_revisions(employee_id,effective_from,employment_type,employment_status,
    position,legal_entity_id,workplace,source_kind,reason,employment_jurisdiction)
  values(worker,'2026-03-02','full_time','active',position_name,entity,site,'admin_change','QA verified jurisdiction','peninsular_labuan');
  profile:=public.payroll_profile_create(worker,'2026-03-01','monthly',3000,'MYR','QA verified pay');
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_statutory_profile_versions(profile_id,effective_from,epf_applicable,socso_applicable,eis_applicable,
    pcb_applicable,reason,approved_by_employee_id)
  values(profile,'2026-04-01',true,false,false,false,'QA statutory applicability',actor);
  insert into public.payroll_statutory_input_versions(profile_id,effective_from,epf_category,source_note,reason,approved_by_employee_id)
  values(profile,'2026-04-01','malaysian_under_60','QA synthetic statutory evidence','QA category',actor);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(entity,'2026-04-01','2026-04-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(period,1,'draft',false,'QA manual deductions',actor) returning id into run;
  select id into strict advance_id from public.payroll_component_definitions where code='salary_advance';
  select id into strict loan_id from public.payroll_component_definitions where code='staff_loan_repayment';
  select id into strict hostel_id from public.payroll_component_definitions where code='hostel_deduction';
  select id into strict other_id from public.payroll_component_definitions where code='other_authorized_deduction';
  select id into strict purchase_id from public.payroll_component_definitions where code='staff_purchase';
  auth_base:=jsonb_build_object('employer',entity,'confirmed',true,'reason','QA recover documented obligation',
    'request','QA employee request','permission','QA written permission','certificate','QA accommodation certificate');
  advance_reason:='Payroll deduction '||((auth_base-array['request','permission','certificate'])||jsonb_build_object('legal_basis','interest_free_advance','record','QA advance 1','limit',1300))::text;
  loan_reason:='Payroll deduction '||(auth_base||jsonb_build_object('record','QA loan 1','limit',200))::text;

  perform public.payroll_employee_recalculate(run,worker);
  baseline:=public.payroll_statutory_project(run,worker);
  baseline_lindung:=public.payroll_lindung_wages(public.payroll_calculation_project(run,worker)->'lines');
  assert baseline->>'status'='ready',baseline->'issues';
  assert (baseline->>'gross_earnings')::numeric=3000,baseline->'issues';

  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,purchase_id,50,'Missing authorization');
    raise exception 'Missing deduction references accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.payroll_run_component_add(gen_random_uuid(),run,worker,hostel_id,151,advance_reason);
    raise exception 'Hostel limit accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.payroll_recurring_adjust(profile,loan_id,'2026-04-01',201,true,loan_reason);
    raise exception 'Amount above authorized rate accepted';
  exception when invalid_parameter_value then null; end;

  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,purchase_id,30,
      'Payroll deduction '||((auth_base-'permission')||jsonb_build_object('record','QA unapproved purchase','limit',30,
      'legal_basis','written_request_and_permission'))::text);
    raise exception 'Staff Purchase without prior permission accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.payroll_recurring_adjust(profile,purchase_id,'2026-04-01',30,true,
      'Payroll deduction '||((auth_base-'permission')||jsonb_build_object('record','QA unapproved recurring purchase','limit',30,
      'legal_basis','written_request_and_permission'))::text);
    raise exception 'Recurring Staff Purchase without prior permission accepted';
  exception when invalid_parameter_value then null; end;

  overpayment_reason:='Payroll deduction '||((auth_base-array['request','permission','certificate'])||
    jsonb_build_object('record','QA March payroll correction','limit',25,'legal_basis','employer_overpayment','overpaid_on','2026-03-31'))::text;
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,other_id,25,
      replace(overpayment_reason,'2026-03-31','2025-12-31'));
    raise exception 'An overpayment outside the previous three months was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.payroll_recurring_adjust(profile,other_id,'2026-04-01',25,true,overpayment_reason);
    raise exception 'An indefinite overpayment recovery was accepted';
  exception when invalid_parameter_value then null; end;
  reused:=public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,other_id,25,overpayment_reason);
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,other_id,25,overpayment_reason);
    raise exception 'Same overpayment was accepted twice';
  exception when invalid_parameter_value then null; end;
  perform public.payroll_employee_recalculate(run,worker);
  statutory:=public.payroll_statutory_project(run,worker);
  assert statutory->'lines'=baseline->'lines';
  assert (statutory->>'net_pay')::numeric=(baseline->>'net_pay')::numeric-25,statutory->'issues';
  document:=public.payroll_draft_payslip_read(run,worker);
  assert document->'deductions' @> '[{"label":"Other Authorized Deduction","amount":25}]';
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'remove',reused,null,null,'QA restore before legacy controls');

  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,advance_id,75,advance_reason);
    raise exception 'Unauthenticated deduction accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_auth,true);
  perform public.payroll_recurring_adjust(profile,loan_id,'2026-04-01',100,true,
    'Payroll deduction '||((auth_base-array['permission','certificate'])||jsonb_build_object('record','QA loan 1','limit',200,
      'legal_basis','registered_cooperative_loan'))::text);
  adjustment:=public.payroll_draft_adjustment_save(request_id,run,worker,'add',null,advance_id,75,advance_reason);
  assert public.payroll_draft_adjustment_save(request_id,run,worker,'add',null,advance_id,75,advance_reason)=adjustment;
  perform public.payroll_employee_recalculate(run,worker);
  earnings:=public.payroll_calculation_project(run,worker);
  statutory:=public.payroll_statutory_project(run,worker);
  assert (earnings->>'gross_earnings')::numeric=3000 and (earnings->>'non_statutory_deductions')::numeric=175,earnings->'issues';
  assert statutory->'lines'=baseline->'lines';
  assert public.payroll_lindung_wages(earnings->'lines')->'wage_base'=baseline_lindung->'wage_base';
  assert public.payroll_lindung_wages(earnings->'lines')->'issues'=baseline_lindung->'issues';
  assert (statutory->>'net_pay')::numeric=(baseline->>'net_pay')::numeric-175,statutory->'issues';
  document:=public.payroll_draft_payslip_read(run,worker);
  assert document->'deductions' @> '[{"label":"Salary Advance","amount":75},{"label":"Staff Loan Repayment","amount":100}]';
  assert (document->>'total_deductions')::numeric=(baseline->>'gross_earnings')::numeric-(baseline->>'net_pay')::numeric+175;
  assert jsonb_array_length(public.payroll_run_summary_read(run)->'changed_rows')=1;

  edit_reason:='Payroll deduction '||(auth_base||jsonb_build_object('record','QA advance 1','limit',1300,'reason','QA approved change'))::text;
  replacement:=public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'edit',adjustment,advance_id,150,edit_reason);
  assert replacement<>adjustment and exists(select 1 from public.payroll_run_component_adjustments where reverses_id=adjustment);
  perform public.payroll_employee_recalculate(run,worker);
  assert (public.payroll_statutory_project(run,worker)->>'net_pay')::numeric=(baseline->>'net_pay')::numeric-250;

  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'remove',replacement,null,null,'');
    raise exception 'Blank removal reason accepted';
  exception when invalid_parameter_value then null; end;

  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'edit',replacement,advance_id,1300,edit_reason);
  perform public.payroll_employee_recalculate(run,worker);
  statutory:=public.payroll_statutory_project(run,worker);
  assert (statutory->'issues') ? 'manual_deduction_monthly_limit' and statutory->>'net_pay' is null;
  select a.id into strict replacement from public.payroll_run_component_adjustments a where a.run_id=run and a.amount=1300;
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'remove',replacement,null,null,'QA reviewed cancellation');
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,loan_id,30,loan_reason);
  perform public.payroll_employee_recalculate(run,worker);
  statutory:=public.payroll_statutory_project(run,worker);
  assert (statutory->'issues') ? 'manual_deduction_duplicate' and statutory->>'net_pay' is null;
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,hostel_id,60,
    'Payroll deduction '||(auth_base||jsonb_build_object('record','QA hostel 1','limit',100))::text);
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,hostel_id,60,
    'Payroll deduction '||(auth_base||jsonb_build_object('record','QA hostel 2','limit',100))::text);
  perform public.payroll_employee_recalculate(run,worker);
  statutory:=public.payroll_statutory_project(run,worker);
  assert (statutory->'issues') ? 'manual_deduction_hostel_limit' and statutory->>'net_pay' is null;

  -- Edit the same recurring obligation without re-entering legacy evidence.
  select id into strict recurring_source from public.payroll_recurring_component_versions
  where profile_id=profile and component_id=loan_id and effective_from=date '2026-04-01';
  readback:=public.payroll_deduction_authorizations(loan_id,null,null,null,profile,date '2026-05-01');
  assert readback @> jsonb_build_array(jsonb_build_object('id',recurring_source,'limit',200));
  reused:=public.payroll_recurring_adjust(profile,loan_id,date '2026-05-01',120,true,'QA installment change',recurring_source);
  assert (select feedx_integrations.payroll_deduction_evidence(reason)->>'record' from public.payroll_recurring_component_versions where id=reused)='QA loan 1';

  -- Only an explicit repeat authorization can be used on a separate wage period.
  dated_source:=public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,advance_id,100,
    'Payroll deduction '||(auth_base||jsonb_build_object('record','QA installment','limit',250,'authorization_through','2026-06-30'))::text);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(entity,'2026-05-01','2026-05-31') returning id into next_period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(next_period,1,'draft',false,'QA repeat deduction',actor) returning id into next_run;
  readback:=public.payroll_deduction_authorizations(advance_id,next_run,worker,null,null,null);
  assert readback=jsonb_build_array(jsonb_build_object('id',dated_source,'reference','QA installment','limit',250));

  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),next_run,worker,'add',null,advance_id,251,'QA excessive amount',dated_source);
    raise exception 'Reused authorization limit was bypassed';
  exception when invalid_parameter_value then null; end;
  reused:=public.payroll_draft_adjustment_save(edit_request,next_run,worker,'add',null,advance_id,125,'QA May installment',dated_source);
  assert reused=edit_request;
  assert public.payroll_draft_adjustment_save(edit_request,next_run,worker,'add',null,advance_id,125,'QA May installment',dated_source)=reused;
  assert (select feedx_integrations.payroll_deduction_evidence(reason)->>'record' from public.payroll_run_component_adjustments where id=reused)='QA installment';

  -- The original draft record remains usable for an edit, with exactly one successor on retry.
  edit_request:=gen_random_uuid();
  assert public.payroll_draft_adjustment_save(edit_request,next_run,worker,'edit',reused,advance_id,150,'QA updated May installment',reused)=edit_request;
  assert public.payroll_draft_adjustment_save(edit_request,next_run,worker,'edit',reused,advance_id,150,'QA updated May installment',reused)=edit_request;
  assert (select count(*) from public.payroll_run_component_adjustments where reverses_id=reused)=1;

  assert public.payroll_deduction_authorizations(advance_id,null,null,null,profile,'2026-06-15')='[]'::jsonb;
  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.payroll_deduction_authorizations(advance_id,next_run,worker,null,null,null);
    raise exception 'Unauthenticated saved authorization was disclosed';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner_auth,true);
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'remove',dated_source,null,null,'QA source withdrawn');
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),next_run,worker,'add',null,advance_id,100,'QA outdated proof',dated_source);
    raise exception 'Withdrawn saved authorization accepted';
  exception when invalid_parameter_value then null; end;

end
$qa$;
