-- A direct Human confirmation is a single save of an existing Other Deduction.
-- The date establishes section 24(2)(a) eligibility. Reason remains audit text.
create function public.payroll_draft_adjustment_save(
  p_request_id uuid,p_run_id uuid,p_employee_id uuid,p_action text,
  p_adjustment_id uuid,p_component_id uuid,p_amount numeric,p_remark text,p_overpaid_on date
) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare employer uuid; proof text;
begin
  perform public.payroll_admin_actor();
  if p_action is null or p_action not in ('add','edit') or p_overpaid_on is null
    or nullif(btrim(p_remark),'') is null or p_amount is null or p_amount<=0
    or not exists (select 1 from payroll_component_definitions c where c.id=p_component_id
      and c.is_active and c.code='other_authorized_deduction' and c.component_type='deduction') then
    raise exception using errcode='22023',message='Choose Other Deduction for a wage overpayment and enter the payment date, amount and reason.';
  end if;
  select p.legal_entity_id into employer
    from payroll_runs r join payroll_periods p on p.id=r.period_id where r.id=p_run_id;
  if employer is null or not coalesce(public.payroll_can_manage_entity(employer,'payroll.adjust'),false)
    or not coalesce(public.payroll_can_access_run_employee(p_run_id,p_employee_id,'payroll.adjust'),false) then
    raise exception using errcode='42501',message='Payroll adjustment scope denied.';
  end if;
  proof:='Payroll deduction '||jsonb_build_object('legal_basis','employer_overpayment',
    'confirmed',true,'reason',btrim(p_remark),'employer',employer,'limit',p_amount,
    'overpaid_on',p_overpaid_on,'verification_source','payroll_operator')::text;
  return public.payroll_draft_adjustment_save(p_request_id,p_run_id,p_employee_id,p_action,
    p_adjustment_id,p_component_id,p_amount,proof);
end $$;

revoke all on function public.payroll_draft_adjustment_save(uuid,uuid,uuid,text,uuid,uuid,numeric,text,date)
  from public,anon,authenticated;
grant execute on function public.payroll_draft_adjustment_save(uuid,uuid,uuid,text,uuid,uuid,numeric,text,date)
  to authenticated;

-- A dated internal reference must not allow an already recorded payment
-- to be collected again under a different optional external reference.
do $migration$
declare d text:=pg_get_functiondef('feedx_integrations.payroll_deduction_insert_guard()'::regprocedure);
  anchor text:='and proof->>''legal_basis''=''employer_overpayment'' and lower(btrim(proof->>''record''))=record_key';
begin
  if strpos(d,anchor)=0 then raise exception 'Unexpected overpayment duplicate guard'; end if;
  execute replace(d,anchor,$guard$and proof->>'legal_basis'='employer_overpayment'
          and (lower(btrim(proof->>'record'))=record_key
            or (proof->>'overpaid_on'=evidence->>'overpaid_on'
              and (proof->>'reference_source'='payroll_internal' or evidence->>'reference_source'='payroll_internal')))$guard$);
end
$migration$;
notify pgrst,'reload schema';
