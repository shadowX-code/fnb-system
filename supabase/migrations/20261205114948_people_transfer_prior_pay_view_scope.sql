-- Keep setup and visibility separate when an operator confirms new terms.
do $migration$
declare
  definition text := pg_get_functiondef('public.employee_transfer_pay_preview(uuid,date)'::regprocedure);
  anchor text := 'prior_assignment := public.employee_employment_assignment_at(p_employee_id, p_transfer_date);';
begin
  if strpos(definition,anchor)=0 then
    raise exception 'Unexpected employer transfer pay preview contract';
  end if;
  execute replace(definition,anchor,$guard$
  if not public.payroll_can_access_employee(p_employee_id, 'payroll.view') then
    return jsonb_build_object('profile_exists', true);
  end if;
  prior_assignment := public.employee_employment_assignment_at(p_employee_id, p_transfer_date);
$guard$);
end
$migration$;
