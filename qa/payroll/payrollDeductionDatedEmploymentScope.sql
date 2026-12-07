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
  other uuid;
  overpayment uuid:=gen_random_uuid();
  result jsonb;
  before_leave jsonb;
  cutover uuid;
  prior uuid;
  verified uuid;
begin
  select name into strict position_name from public.job_positions where status='active' limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(entity,'QA isolated operator deductions',entity::text,'QA',actor,actor);
  insert into public.outlets(name,code,state_code) values(site,gen_random_uuid()::text,'MY-08');
  -- Reproduce the effective shape using today's People correction commands:
  -- a retained unassigned baseline and an active dated correction for November.
  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,
    joined_date,initial_employment_effective_from,nationality,birthday)
  values(worker,'QA manual deduction employee',position_name,site,'full_time','active',
    '2026-07-01','2026-09-29','Malaysia','1995-02-01');
  cutover:=(employee_employment_assignment_at(worker,'2026-09-29')).id;
  perform public.employee_employment_assignment_save(worker,'2026-09-29',
    jsonb_build_object('employment_type','full_time','employment_status','active','position',position_name,
      'legal_entity_id',entity,'workplace',site),
    'QA verified employer correction',cutover,null);
  prior:=(employee_employment_assignment_at(worker,'2026-11-01')).id;
  profile:=public.payroll_profile_create(worker,'2026-07-01','monthly',2400,'MYR','QA verified pay');
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_statutory_profile_versions(profile_id,effective_from,epf_applicable,socso_applicable,eis_applicable,
    pcb_applicable,reason,approved_by_employee_id)
  values(profile,'2026-11-01',true,false,false,false,'QA statutory applicability',actor);
  insert into public.payroll_statutory_input_versions(profile_id,effective_from,epf_category,source_note,reason,approved_by_employee_id)
  values(profile,'2026-11-01','malaysian_under_60','QA synthetic statutory evidence','QA category',actor);
  insert into public.payroll_lindung_participation_versions(profile_id,effective_month,coverage_from,status,
    worker_category,participation_basis,employee_evidence,supporting_evidence,source_reference,reason,
    revision,request_id,payload_fingerprint,confirmed_by_employee_id)
  values(profile,'2026-11-01','2026-11-01 00:00:00+08','valid_opt_out','local','opt_out',
    jsonb_build_object('nationality','Malaysia'),'{}'::jsonb,'QA synthetic LINDUNG configuration','QA fixture only',1,gen_random_uuid(),'qa',actor);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(entity,'2026-11-01','2026-11-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(period,1,'draft',false,'QA isolated operator deductions',actor) returning id into run;

  insert into public.payroll_component_definitions(code,name,component_type,epf_treatment,socso_treatment,eis_treatment,pcb_treatment,mid_period_policy)
  values('qa_fixed_allowance_'||replace(worker::text,'-',''),'QA fixed allowance','allowance','excluded','excluded','excluded','excluded','next_full_period')
  returning id into allowance;
  perform public.payroll_recurring_adjust(profile,allowance,'2026-11-01',150,true,'QA fixed allowance');
  perform public.payroll_employee_recalculate(run,worker);
  before_leave:=public.payroll_statutory_project(run,worker);
  assert before_leave->>'status'='ready',before_leave->'issues';
  assert (before_leave->>'gross_earnings')::numeric=2550;
  assert (employee_employment_assignment_at(worker,'2026-11-01')).id=prior;
  select id into strict other from payroll_component_definitions where code='other_authorized_deduction';
  begin
    perform public.payroll_draft_adjustment_save(overpayment,run,worker,'add',null,other,751,
      'QA wage overpayment','2026-10-20'::date);
    raise exception 'Unknown jurisdiction was accepted';
  exception when invalid_parameter_value then
    assert sqlerrm like 'Confirm Employment Jurisdiction%',sqlerrm;
  end;

  -- Simulate HR confirmation for QA only, through the same append-only command.
  perform public.employee_employment_assignment_save(worker,'2026-09-29',
    jsonb_build_object('employment_type','full_time','employment_status','active','position',position_name,
      'legal_entity_id',entity,'workplace',site,'employment_jurisdiction','peninsular_labuan'),
    'QA confirmed the dated jurisdiction',prior,null);
  verified:=(employee_employment_assignment_at(worker,'2026-11-01')).id;
  assert verified<>prior;
  assert exists(select 1 from employee_employment_assignment_revisions where id=cutover
    and legal_entity_id is null and employment_jurisdiction is null);
  assert exists(select 1 from employee_employment_assignment_revisions where id=prior
    and legal_entity_id=entity and employment_jurisdiction is null);
  assert public.payroll_draft_adjustment_save(overpayment,run,worker,'add',null,other,751,
    'QA wage overpayment','2026-10-20'::date)=overpayment;
  assert public.payroll_draft_adjustment_save(overpayment,run,worker,'add',null,other,751,
    'QA wage overpayment','2026-10-20'::date)=overpayment;
  perform public.payroll_employee_recalculate(run,worker);
  result:=public.payroll_statutory_project(run,worker);
  assert result->>'status'='ready',result->'issues';
  assert (result->>'net_pay')::numeric=(before_leave->>'net_pay')::numeric-751;
  assert result->'lines'=before_leave->'lines';
  assert public.payroll_draft_payslip_read(run,worker)->'deductions' @> '[{"label":"Other Authorized Deduction","amount":751}]';
  assert exists(select 1 from payroll_run_component_adjustments where id=overpayment and actor_employee_id=actor);
  perform set_config('feedx.qa_deduction_scope_result',jsonb_build_object('net_before',before_leave->>'net_pay',
    'net_after',result->>'net_pay','preserved_cutover',true,'blocked_missing_jurisdiction',true)::text,true);
end
$qa$;
