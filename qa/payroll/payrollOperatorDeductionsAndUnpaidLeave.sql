-- Isolated rollback-only fixture: 30-day month, RM2,400 basic, RM150 allowance.
do $qa$
declare
  actor uuid:=public.payroll_admin_actor();
  entity uuid:=gen_random_uuid();
  worker uuid:=gen_random_uuid();
  site text:='QA unpaid leave '||gen_random_uuid();
  position_name text;
  profile uuid;
  period uuid;
  run uuid;
  test_outlet uuid;
  allowance uuid;
  advance uuid;
  purchase uuid;
  ordinary_id uuid:=gen_random_uuid();
  leave_id uuid:=gen_random_uuid();
  result jsonb;
  before_leave jsonb;
  after_leave jsonb;
  calculation jsonb;
  document jsonb;
  version_id uuid;
begin
  select name into strict position_name from public.job_positions where status='active' limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(entity,'QA isolated unpaid leave and operator deductions',entity::text,'QA',actor,actor);
  insert into public.outlets(name,code,state_code) values(site,gen_random_uuid()::text,'MY-08') returning id into test_outlet;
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
  values(period,1,'draft',false,'QA isolated unpaid leave and operator deductions',actor) returning id into run;

  insert into public.crew_leave_policies(outlet_id,leave_type,annual_days,balance_enforced,entitlement_method,proration_rule)
    values(test_outlet,'unpaid',0,false,'unlimited','none') on conflict do nothing;
  insert into public.crew_leave_policy_versions(policy_id,effective_from,eligible_employment_types,entitlement_method,
    proration_rule,annual_days,balance_enforced,carry_forward_enabled,max_carry_forward_days,source_kind,reason,recorded_by)
  select id,'2026-03-01',array['full_time'],'unlimited','none',0,false,false,0,'admin_change','QA terms',auth.uid()
  from public.crew_leave_policies p where p.outlet_id=test_outlet and p.leave_type='unpaid';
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

  assert public.payroll_draft_adjustment_save(ordinary_id,run,worker,'add',null,advance,25,'Recover confirmed interest-free advance')=ordinary_id;
  assert public.payroll_draft_adjustment_save(ordinary_id,run,worker,'add',null,advance,25,'Recover confirmed interest-free advance')=ordinary_id;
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

  result:=public.payroll_record_unpaid_leave(leave_id,run,worker,'2026-04-03','QA confirmed one day unpaid leave');
  assert result->>'status'='approved',result;
  result:=public.payroll_record_unpaid_leave(leave_id,run,worker,'2026-04-03','QA confirmed one day unpaid leave');
  assert result->>'status'='approved',result;
  begin
    perform public.payroll_record_unpaid_leave(gen_random_uuid(),run,worker,'2026-04-03','Duplicate QA leave');
    raise exception 'Duplicate unpaid leave was accepted';
  exception when exclusion_violation then null; end;

  perform public.payroll_employee_recalculate(run,worker);
  calculation:=public.payroll_calculation_project(run,worker);
  after_leave:=public.payroll_statutory_project(run,worker);
  assert after_leave->>'status'='ready',after_leave->'issues';
  assert (after_leave->>'gross_earnings')::numeric=2470,after_leave;
  assert coalesce((calculation->>'non_statutory_deductions')::numeric,0)=0,calculation->'lines';
  assert (select count(*) from public.crew_approved_leaves where employee_id=worker)=1;
  assert after_leave->'lines' is distinct from before_leave->'lines';
  document:=public.payroll_draft_payslip_read(run,worker);
  assert document->'earnings' @> '[{"label":"Unpaid Leave","amount":-80}]',document->'earnings';
  perform set_config('feedx.qa_operator_leave_result',jsonb_build_object('before_gross',before_leave->>'gross_earnings',
    'after_gross',after_leave->>'gross_earnings','before_net',before_leave->>'net_pay','after_net',after_leave->>'net_pay',
    'approved_dates',1,'duplicate_blocked',true)::text,true);
end
$qa$;
