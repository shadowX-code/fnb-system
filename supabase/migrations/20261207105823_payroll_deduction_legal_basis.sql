-- Extend the existing evidence contract. Legacy proofs retain their original interpretation.
create or replace function feedx_integrations.payroll_deduction_authorized(p_reason text,p_code text,p_entity uuid,p_amount numeric)
returns boolean language plpgsql immutable set search_path=pg_catalog as $$
declare e jsonb:=feedx_integrations.payroll_deduction_evidence(p_reason);
  basis text:=e->>'legal_basis';
  has_request boolean:=nullif(btrim(e->>'request'),'') is not null;
  has_permission boolean:=nullif(btrim(e->>'permission'),'') is not null;
begin
  if jsonb_typeof(e) is distinct from 'object' or p_entity is null or p_code is null
    or e->>'employer' is distinct from p_entity::text
    or nullif(btrim(e->>'reason'),'') is null
    or nullif(btrim(e->>'record'),'') is null
    or (e->'confirmed') is distinct from 'true'::jsonb
    or coalesce(e->>'limit','') !~ '^[0-9]{1,11}([.][0-9]{1,2})?$'
    or p_amount is null or p_amount<=0
    or p_code ~ '(^|_)(attendance|absence|unpaid|leave|lateness|late|early|fine|penalty|epf|socso|eis|pcb|lindung|statutory)(_|$)'
  then return false; end if;
  if p_code='hostel_deduction' and nullif(btrim(e->>'certificate'),'') is null then return false; end if;
  if p_amount>(e->>'limit')::numeric then return false; end if;

  case coalesce(basis,'legacy')
    when 'legacy' then return p_code='salary_advance' or (has_permission and has_request);
    when 'interest_free_advance' then return p_code='salary_advance';
    when 'employer_overpayment' then return p_code='other_authorized_deduction'
      and coalesce(e->>'overpaid_on','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_input_is_valid(e->>'overpaid_on','date');
    when 'registered_cooperative_loan' then return p_code='staff_loan_repayment' and has_request;
    when 'director_general_permit' then return p_code in ('other_authorized_deduction','staff_loan_repayment')
      and has_permission
      and (e->'permit_requires_request'='false'::jsonb
        or (e->'permit_requires_request'='true'::jsonb and has_request)) is true;
    when 'written_request_and_permission' then return p_code<>'salary_advance' and has_request and has_permission;
    else return false;
  end case;
end $$;

-- Section 24(2)(a) is restricted to one-off recovery for this source.
-- The wage-period check belongs at insertion, so all existing callers use it.
do $migration$
declare definition text:=pg_get_functiondef('feedx_integrations.payroll_deduction_insert_guard()'::regprocedure);
  anchor text:='  if c.code=''hostel_deduction''';
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll deduction insert guard'; end if;
  execute replace(definition,anchor,$guard$
  if feedx_integrations.payroll_deduction_evidence(new.reason)->>'legal_basis'='employer_overpayment' then
    if TG_TABLE_NAME<>'payroll_run_component_adjustments' then
      raise exception using errcode='22023',message='Record recovery of a wage overpayment as a one-off deduction.';
    end if;
    declare
      evidence jsonb:=feedx_integrations.payroll_deduction_evidence(new.reason);
      paid_on date:=(evidence->>'overpaid_on')::date;
      wage_month date;
      record_key text:=lower(btrim(evidence->>'record'));
    begin
      select p.period_start into strict wage_month from payroll_runs r
      join payroll_periods p on p.id=r.period_id where r.id=new.run_id;
      if paid_on>=wage_month or paid_on<(wage_month-interval '3 months')::date then
        raise exception using errcode='22023',message='The overpayment must have been paid in the three months before this wage month.';
      end if;
      perform pg_advisory_xact_lock(hashtextextended(employee::text||':'||entity::text||':overpayment:'||record_key,0));
      if exists (
        select 1 from payroll_run_component_adjustments a
        join payroll_runs r on r.id=a.run_id join payroll_periods p on p.id=r.period_id
        cross join lateral (select feedx_integrations.payroll_deduction_evidence(a.reason) proof) evidence_row
        where a.employee_id=employee and p.legal_entity_id=entity and a.reverses_id is null
          and proof->>'legal_basis'='employer_overpayment' and lower(btrim(proof->>'record'))=record_key
          and (r.status in ('draft','review_required','ready') or p.current_finalized_run_id=r.id)
          and not exists(select 1 from payroll_run_component_adjustments x where x.reverses_id=a.id)
      ) then
        raise exception using errcode='22023',message='This overpayment is already recorded. Review the existing deduction before making another recovery.';
      end if;
    end;
  end if;
$guard$||anchor);
end
$migration$;
