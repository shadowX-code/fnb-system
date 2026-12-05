-- Add observational attendance to the authorized Human Run read. Payable-time
-- synchronization, pricing, readiness and frozen evidence retain their own gates.
do $migration$
declare
  definition text := pg_get_functiondef('public.payroll_run_evidence_read(uuid)'::regprocedure);
  anchor text := 'return jsonb_set(result,''{time}'',time_rows);';
begin
  if strpos(definition, anchor) = 0 then
    raise exception 'Unexpected Payroll Run evidence read contract';
  end if;
  execute replace(definition, anchor, $projection$
  select time_rows || coalesce(jsonb_agg(jsonb_build_object(
    'id', 'recorded-attendance:' || a.id,
    'employee_id', a.employee_id,
    'work_date', work.day,
    'status', 'attendance_only',
    'review_state', jsonb_build_object('state', 'pay_setup_required', 'required', false),
    'actual_minutes', case when a.clock_out_at >= a.clock_in_at
      then floor(extract(epoch from (a.clock_out_at - a.clock_in_at)) / 60)::integer end,
    'evidence', jsonb_build_object(
      'attendance_id', a.id, 'outlet_id', a.outlet_id, 'outlet_name', o.name,
      'clock_in_at', a.clock_in_at, 'clock_out_at', a.clock_out_at)
  ) order by work.day, a.clock_in_at, a.id), '[]'::jsonb)
  into time_rows
  from public.payroll_runs run
  join public.payroll_periods period on period.id = run.period_id
  cross join lateral jsonb_array_elements(result#>'{preparation,results}') member
  join public.crew_attendance_records a on a.employee_id = (member->>'employee_id')::uuid
  left join public.duty_roster_published_entries roster on roster.id = a.scheduled_roster_entry_id
    and roster.employee_id = a.employee_id
  left join public.outlets o on o.id = a.outlet_id
  cross join lateral (select coalesce(roster.roster_date,
    timezone('Asia/Kuala_Lumpur', a.clock_in_at)::date) as day) work
  cross join lateral public.employee_employment_assignment_at(a.employee_id, work.day) assignment
  left join lateral (
    select c.legal_entity_id
    from public.payroll_profiles profile
    join public.payroll_compensation_versions c on c.profile_id = profile.id
    where profile.employee_id = a.employee_id and c.effective_from <= work.day
    order by c.effective_from desc, c.revision desc
    limit 1
  ) compensation on true
  where run.id = p_run_id
    and work.day between period.period_start and period.period_end
    and assignment.legal_entity_id = period.legal_entity_id
    and assignment.employment_status = 'active'
    and (assignment.employment_end_date is null or work.day <= assignment.employment_end_date)
    and compensation.legal_entity_id is distinct from period.legal_entity_id
    and not exists (
      select 1 from jsonb_array_elements(time_rows) saved
      where saved#>>'{evidence,attendance_id}' = a.id::text
    );

  return jsonb_set(result,'{time}',time_rows);
$projection$);
end
$migration$;

-- Reuse the append-only compensation writer with an explicit employer check.
create function public.payroll_compensation_confirm_employer(
  p_profile_id uuid, p_legal_entity_id uuid, p_effective_from date,
  p_pay_basis text, p_rate numeric, p_currency text, p_reason text
) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  employee uuid;
  current_employer uuid;
  assignment public.employee_employment_assignment_revisions%rowtype;
  prior_employer uuid;
begin
  perform public.payroll_admin_actor();
  select p.employee_id into employee from public.payroll_profiles p where p.id = p_profile_id for update;
  if employee is null or not public.payroll_can_access_employee(employee, 'payroll.setup') then
    raise exception using errcode='42501', message='Payroll profile scope denied.';
  end if;
  select e.legal_entity_id into current_employer from public.employees e where e.id = employee for share;
  if p_legal_entity_id is distinct from current_employer
    and not public.payroll_can_manage_entity(p_legal_entity_id, 'payroll.setup') then
    raise exception using errcode='42501', message='Legal Employer Payroll setup scope denied.';
  end if;
  assignment := public.employee_employment_assignment_at(employee, p_effective_from);
  if p_legal_entity_id is null or assignment.legal_entity_id is distinct from p_legal_entity_id
    or assignment.employment_status is distinct from 'active'
    or assignment.employment_end_date < p_effective_from then
    raise exception using errcode='22023', message='Select a date when the employee was active under this Legal Employer.';
  end if;
  select c.legal_entity_id into prior_employer
  from public.payroll_compensation_versions c where c.profile_id = p_profile_id and c.effective_from <= p_effective_from
  order by c.effective_from desc, c.revision desc limit 1;
  if prior_employer = p_legal_entity_id then
    raise exception using errcode='55000', message='Pay for this Legal Employer is already confirmed for the selected date.';
  end if;
  return public.payroll_compensation_adjust(p_profile_id, p_effective_from, p_pay_basis,
    p_rate, p_currency, p_reason, null, null);
end
$$;
revoke all on function public.payroll_compensation_confirm_employer(uuid,uuid,date,text,numeric,text,text) from public,anon,authenticated;
grant execute on function public.payroll_compensation_confirm_employer(uuid,uuid,date,text,numeric,text,text) to authenticated;
notify pgrst,'reload schema';
