-- Run in a rollback-only transaction against the canonical Staging schema.
do $qa$
declare
  today date:=timezone('Asia/Kuala_Lumpur',transaction_timestamp())::date;
  first_day date:=(date_trunc('month',today)-interval '1 month')::date;
  joined date:=first_day+8;
  later date:=first_day+19;
  employer uuid;
  actor public.employees%rowtype;
  historical_period uuid;
  current_period uuid;
  employee_backdated uuid:=gen_random_uuid();
  employee_same_day uuid:=gen_random_uuid();
  employee_later uuid:=gen_random_uuid();
  employee_legacy uuid:=gen_random_uuid();
  initial_revision public.employee_employment_assignment_revisions%rowtype;
  title text;
  earlier_title text;
  result jsonb;
begin
  select * into strict actor from public.employees where full_name='Crew Admin Qa' and auth_user_id is not null;
  perform set_config('request.jwt.claim.sub',actor.auth_user_id::text,true);
  select id into strict employer from public.legal_entities where is_active order by id limit 1;
  select min(name),max(name) into title,earlier_title from public.job_positions where status='active';
  assert title<>earlier_title;
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(employer,first_day,(first_day+interval '1 month - 1 day')::date),
        (employer,date_trunc('month',today)::date,(date_trunc('month',today)+interval '1 month - 1 day')::date)
  on conflict do nothing;
  select id into strict historical_period from public.payroll_periods where legal_entity_id=employer and period_start=first_day;
  select id into strict current_period from public.payroll_periods where legal_entity_id=employer and period_start=date_trunc('month',today)::date;
  perform set_config('feedx.payroll_command','',true);

  insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
  values(employee_backdated,'QA Initial Employment Backdated',title,'Management','contract','active',employer,joined,joined),
        (employee_same_day,'QA Initial Employment Same Day',title,'Management','contract','active',employer,today,today),
        (employee_later,'QA Initial Employment Later',title,'Management','contract','active',employer,joined,later),
        (employee_legacy,'QA Initial Employment No Confirmation',title,'Management','contract','active',employer,joined,null);

  assert (public.employee_employment_assignment_at(employee_backdated,joined-1)).id is null;
  initial_revision:=public.employee_employment_assignment_at(employee_backdated,joined);
  assert initial_revision.effective_from=joined and initial_revision.recorded_at>=transaction_timestamp();
  assert initial_revision.recorded_by_employee_id=actor.id;
  assert public.payroll_period_employment_resolve(employee_backdated,historical_period)->>'state'='resolved';
  assert public.payroll_period_employment_resolve(employee_same_day,current_period)->>'state'='resolved';
  assert not exists(select 1 from public.payroll_period_population_gaps(historical_period) g where g.employee_id=employee_backdated);
  assert exists(select 1 from public.payroll_period_population_gaps(historical_period) g where g.employee_id=employee_later and g.date_from=joined and g.date_to=later-1);
  assert (public.employee_employment_assignment_at(employee_legacy,joined)).id is null;
  assert (public.employee_employment_assignment_at(employee_legacy,today)).effective_from=today;

  -- Earlier HR evidence is modeled explicitly, with a genuinely different title.
  insert into public.employee_employment_assignment_revisions(employee_id,effective_from,employment_type,employment_status,position,legal_entity_id,workplace,source_kind,reason,corrects_revision_id)
  values(employee_later,joined,'contract','active',earlier_title,employer,'Management','admin_change','QA verified earlier assignment',
    (public.employee_employment_assignment_at(employee_later,later)).id);
  result:=public.payroll_period_employment_resolve(employee_later,historical_period);
  assert result->>'issue'='mid_period_employment_change' and jsonb_array_length(result->'spans')=2;
  assert not exists(select 1 from public.payroll_period_population_gaps(historical_period) g where g.employee_id=employee_later);

  begin
    insert into public.employees(full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
    values('QA Invalid Effective Date',title,'Management','contract','active',employer,joined,joined-1);
    raise exception 'Invalid pre-join date was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    update public.employees set initial_employment_effective_from=joined+1 where id=employee_backdated;
    raise exception 'Creation intent was modified';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$qa$;
select 'PASS: backdated and same-day eligibility, later gap, legacy gap, actual assignment change and immutable creation intent' as result;
