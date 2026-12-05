create function public.employee_transfer_pay_preview(p_employee_id uuid, p_transfer_date date)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  profile uuid;
  prior_assignment public.employee_employment_assignment_revisions%rowtype;
  pay public.payroll_compensation_versions%rowtype;
begin
  if auth.uid() is null or not public.current_user_has_permission('employees.edit')
    or not public.payroll_can_access_employee(p_employee_id, 'payroll.setup') then
    raise exception using errcode='42501', message='Employee and Payroll setup authority required.';
  end if;
  select p.id into profile from public.payroll_profiles p where p.employee_id=p_employee_id;
  if profile is null then return jsonb_build_object('profile_exists', false); end if;
  prior_assignment := public.employee_employment_assignment_at(p_employee_id, p_transfer_date);
  select * into pay from public.payroll_compensation_versions
  where profile_id=profile and effective_from<=p_transfer_date
  order by effective_from desc, revision desc limit 1;
  if pay.id is null or pay.legal_entity_id is distinct from prior_assignment.legal_entity_id then
    return jsonb_build_object('profile_exists', true);
  end if;
  return jsonb_build_object('profile_exists', true, 'previous_pay', jsonb_build_object(
    'id',pay.id,'basis',pay.pay_basis,'rate',coalesce(pay.basic_salary,pay.hourly_rate),'currency',pay.currency));
end $$;

-- The two owning commands run in the same transaction. A failed pay
-- confirmation rolls back the People revision, including its projection and audit.
create function public.employee_transfer_confirm_pay(
  p_employee_id uuid, p_effective_from date, p_assignment jsonb, p_reason text,
  p_expected_revision_id uuid, p_evidence_reference text, p_pay jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  profile uuid;
  previous jsonb;
  saved jsonb;
  prior_assignment public.employee_employment_assignment_revisions%rowtype;
  employer uuid := nullif(p_assignment->>'legal_entity_id','')::uuid;
  pay_date date := nullif(p_pay->>'effective_from','')::date;
  pay_mode text := p_pay->>'mode';
  basis text;
  rate numeric;
  currency text;
  pay_revision uuid;
begin
  perform public.employee_transfer_pay_preview(p_employee_id, p_effective_from);
  -- Match the profile → employee lock order of the canonical compensation writer.
  select p.id into profile from public.payroll_profiles p where p.employee_id=p_employee_id for update;
  if profile is null then
    raise exception using errcode='22023', message='Set up the Payroll Profile separately for this employee.';
  end if;
  perform 1 from public.employees e where e.id=p_employee_id for update;
  prior_assignment := public.employee_employment_assignment_at(p_employee_id, p_effective_from);
  if employer is null or prior_assignment.legal_entity_id is null or employer=prior_assignment.legal_entity_id
    or p_assignment->>'employment_status' is distinct from 'active'
    or pay_date is null or pay_date < p_effective_from then
    raise exception using errcode='22023', message='Confirm pay from the date of an active employer transfer or a later date.';
  end if;
  if pay_mode='keep' then
    previous := public.employee_transfer_pay_preview(p_employee_id,p_effective_from)->'previous_pay';
    if previous is null or previous->>'id' is distinct from p_pay->>'previous_pay_id' then
      raise exception using errcode='40001', message='Previous pay changed. Review the latest pay terms before confirming.';
    end if;
    basis := previous->>'basis';
    rate := (previous->>'rate')::numeric;
    currency := previous->>'currency';
  elsif pay_mode='change' then
    basis := p_pay->>'basis';
    rate := nullif(p_pay->>'rate','')::numeric;
    currency := 'MYR';
  else
    raise exception using errcode='22023', message='Choose Keep existing pay or Change pay.';
  end if;

  saved := public.employee_employment_assignment_save(p_employee_id,p_effective_from,p_assignment,
    p_reason,p_expected_revision_id,p_evidence_reference);
  pay_revision := public.payroll_compensation_confirm_employer(profile,employer,pay_date,basis,rate,currency,p_reason);
  return saved || jsonb_build_object('compensation_revision_id',pay_revision);
end $$;

revoke all on function public.employee_transfer_pay_preview(uuid,date),
  public.employee_transfer_confirm_pay(uuid,date,jsonb,text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.employee_transfer_pay_preview(uuid,date),
  public.employee_transfer_confirm_pay(uuid,date,jsonb,text,uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
