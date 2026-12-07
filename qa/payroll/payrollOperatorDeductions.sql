-- Isolated rollback-only fixture for manual deduction and payroll integrity.
do $qa$
declare
  actor uuid:=public.payroll_admin_actor();
  entity uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  site text:='QA operator deductions '||gen_random_uuid();
  position_name text;
  profile uuid;
  period uuid;
  run uuid;
  allowance uuid;
  advance uuid;
  purchase uuid;
  other uuid;
  overpayment uuid:=gen_random_uuid();
  replacement uuid:=gen_random_uuid();
  overpayment_result jsonb;
  phase_baseline jsonb;
  ordinary_id uuid:=gen_random_uuid();
  result jsonb;
  before_leave jsonb;
  version_id uuid;
begin
  select name into strict position_name from public.job_positions where status='active' limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(entity,'QA isolated operator deductions',entity::text,'QA',actor,actor);
  insert into public.outlets(name,code,state_code) values(site,gen_random_uuid()::text,'MY-08');
  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,
    joined_date,initial_employment_effective_from,nationality,birthday)
  values(worker,'QA manual deduction employee',position_name,site,'full_time','active',entity,
    '2026-03-01','2026-03-01','Malaysia','1995-02-01');
  insert into public.employee_employment_assignment_revisions(employee_id,effective_from,employment_type,employment_status,
    position,legal_entity_id,workplace,source_kind,reason,employment_jurisdiction)
  values(worker,'2026-03-02','full_time','active',position_name,entity,site,'admin_change','QA verified jurisdiction','peninsular_labuan');
  profile:=public.payroll_profile_create(worker,'2026-03-01','monthly',2400,'MYR','QA verified pay');
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_statutory_profile_versions(profile_id,effective_from,epf_applicable,socso_applicable,eis_applicable,
    pcb_applicable,reason,approved_by_employee_id)
  values(profile,'2026-04-01',true,false,false,false,'QA statutory applicability',actor);
  insert into public.payroll_statutory_input_versions(profile_id,effective_from,epf_category,source_note,reason,approved_by_employee_id)
  values(profile,'2026-04-01','malaysian_under_60','QA synthetic statutory evidence','QA category',actor);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(entity,'2026-04-01','2026-04-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(period,1,'draft',false,'QA isolated operator deductions',actor) returning id into run;

  insert into public.payroll_component_definitions(code,name,component_type,epf_treatment,socso_treatment,eis_treatment,pcb_treatment,mid_period_policy)
  values('qa_fixed_allowance_'||replace(worker::text,'-',''),'QA fixed allowance','allowance','excluded','excluded','excluded','excluded','next_full_period')
  returning id into allowance;
  select id into strict advance from public.payroll_component_definitions where code='salary_advance';
  select id into strict purchase from public.payroll_component_definitions where code='staff_purchase';
  perform public.payroll_recurring_adjust(profile,allowance,'2026-04-01',150,true,'QA fixed allowance');
  perform public.payroll_employee_recalculate(run,worker);
  before_leave:=public.payroll_statutory_project(run,worker);
  assert before_leave->>'status'='ready',before_leave->'issues';
  assert (before_leave->>'gross_earnings')::numeric=2550;

  assert public.payroll_draft_adjustment_save(ordinary_id,run,worker,'add',null,advance,25,'Recover confirmed interest-free advance. Unpaid leave mentioned only in this QA note.')=ordinary_id;
  assert public.payroll_draft_adjustment_save(ordinary_id,run,worker,'add',null,advance,25,'Recover confirmed interest-free advance. Unpaid leave mentioned only in this QA note.')=ordinary_id;
  assert exists(select 1 from public.payroll_run_component_adjustments where id=ordinary_id and actor_employee_id=actor
    and feedx_integrations.payroll_deduction_evidence(reason)->>'verification_source'='payroll_operator');
  perform public.payroll_employee_recalculate(run,worker);
  result:=public.payroll_statutory_project(run,worker);
  assert (result->>'net_pay')::numeric=(before_leave->>'net_pay')::numeric-25;
  assert result->'lines'=before_leave->'lines';
  assert public.payroll_draft_payslip_read(run,worker)->'deductions' @> '[{"label":"Salary Advance","amount":25}]';
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'remove',ordinary_id,null,null,'QA reset');
  version_id:=public.payroll_recurring_adjust(profile,advance,'2026-05-01',25,true,'Confirmed recurring interest-free advance');
  assert exists(select 1 from public.payroll_recurring_component_versions where id=version_id and approved_by_employee_id=actor
    and feedx_integrations.payroll_deduction_evidence(reason)->>'verification_source'='payroll_operator');
  begin
    perform public.payroll_recurring_adjust(profile,purchase,'2026-05-01',25,true,'Staff Purchase without permission');
    raise exception 'Unverified Staff Purchase was accepted';
  exception when invalid_parameter_value then null; end;

  select id into strict other from public.payroll_component_definitions where code='other_authorized_deduction';
  perform public.payroll_employee_recalculate(run,worker);
  phase_baseline:=public.payroll_statutory_project(run,worker);
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,other,751,'QA ordinary words and no lawful basis');
    raise exception 'Unclassified Other Deduction was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,other,751,'QA stale payment','2025-12-31'::date);
    raise exception 'Out-of-window wage overpayment was accepted';
  exception when invalid_parameter_value then null; end;
  assert public.payroll_draft_adjustment_save(overpayment,run,worker,'add',null,other,751,
    'QA prior employer overpayment. Unpaid leave is only documentation.',date '2026-03-20')=overpayment;
  assert public.payroll_draft_adjustment_save(overpayment,run,worker,'add',null,other,751,
    'QA prior employer overpayment. Unpaid leave is only documentation.',date '2026-03-20')=overpayment;
  assert exists(select 1 from public.payroll_run_component_adjustments where id=overpayment and actor_employee_id=actor
    and feedx_integrations.payroll_deduction_evidence(reason)->>'reference_source'='payroll_internal');
  begin
    perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'add',null,other,751,
      'Payroll deduction '||jsonb_build_object('legal_basis','employer_overpayment','confirmed',true,
       'employer',entity,'limit',751,'overpaid_on','2026-03-20','record','QA external reference','reason','QA duplicate')::text);
    raise exception 'Same dated payment was accepted with a different reference';
  exception when invalid_parameter_value then null; end;
  perform public.payroll_employee_recalculate(run,worker);
  overpayment_result:=public.payroll_statutory_project(run,worker);
  assert (overpayment_result->>'net_pay')::numeric=(phase_baseline->>'net_pay')::numeric-751;
  assert overpayment_result->'lines'=phase_baseline->'lines';
  assert overpayment_result->>'gross_earnings'=phase_baseline->>'gross_earnings';
  assert public.payroll_draft_payslip_read(run,worker)->'deductions' @> '[{"label":"Other Authorized Deduction","amount":751}]';
  assert jsonb_array_length(public.payroll_run_summary_read(run)->'changed_rows')=1;
  assert public.payroll_draft_adjustment_save(replacement,run,worker,'edit',overpayment,other,725,
    'QA corrected amount still owed',date '2026-03-20')=replacement;
  perform public.payroll_employee_recalculate(run,worker);
  assert (public.payroll_statutory_project(run,worker)->>'net_pay')::numeric=(phase_baseline->>'net_pay')::numeric-725;
  perform public.payroll_draft_adjustment_save(gen_random_uuid(),run,worker,'remove',replacement,null,null,'QA remove overpayment');
  perform public.payroll_employee_recalculate(run,worker);
  assert public.payroll_statutory_project(run,worker)->>'net_pay'=phase_baseline->>'net_pay';
  perform set_config('feedx.qa_other_deduction_result',jsonb_build_object('amount',751,'net_before',phase_baseline->>'net_pay',
    'net_after',overpayment_result->>'net_pay','gross',phase_baseline->>'gross_earnings','payslip',true,'edit_and_removal',true)::text,true);

  assert not exists(select 1 from public.crew_leave_requests where employee_id=worker);
  assert not exists(select 1 from public.crew_approved_leaves where employee_id=worker);
  assert to_regprocedure('public.payroll_record_unpaid_leave(uuid,uuid,uuid,date,text)') is null;
end
$qa$;
