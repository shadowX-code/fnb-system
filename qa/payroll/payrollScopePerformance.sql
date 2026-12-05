-- Run in a rollback-only Staging transaction. Set feedx.qa_payroll_sizes to a
-- comma-separated set of sizes. Run pg_temp.measure_payroll before and after applying
-- the migration in that same transaction so the inputs are identical.
-- Opt in to profiled employees at all sizes with feedx.qa_payroll_inputs=all.
-- Use pg_temp.measure_payroll_summary for matching Phase 3 Summary samples.
create temp table payroll_perf_runs(size int, run_id uuid, period_id uuid, member uuid);
create temp table payroll_perf_results(phase text, size int, operation text, elapsed_ms numeric, payload_bytes int, fingerprint text);

do $fixture$
declare
  actor public.employees%rowtype;
  company uuid;
  period uuid;
  run uuid;
  employee uuid;
  title text;
  outlet uuid;
  samples integer[];
  members integer;
  seq integer;
begin
  select * into strict actor from public.employees where full_name='Isaac Yap' and auth_user_id is not null;
  perform set_config('request.jwt.claim.sub',actor.auth_user_id::text,true);
  select name into strict title from public.job_positions where status='active' order by id limit 1;
  select id into strict outlet from public.outlets where is_active order by id limit 1;
  samples := string_to_array(current_setting('feedx.qa_payroll_sizes'),',')::int[];
  foreach members in array samples loop
    company:=gen_random_uuid();
    insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
    values(company,'QA Payroll Performance '||members,company::text,'QA',actor.id,actor.id);
    perform set_config('feedx.payroll_command','yes',true);
    insert into public.payroll_periods(legal_entity_id,period_start,period_end)
    values(company,'2026-11-01','2026-11-30') returning id into period;
    insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
    values(period,1,'draft',false,'Rollback-only performance fixture',actor.id) returning id into run;
    for seq in 1..members loop
      insert into public.employees(full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
      values('QA Payroll Performance '||members||'-'||seq,title,'Management','part_time','active',company,'2026-05-01','2026-05-01') returning id into employee;
      if current_setting('feedx.qa_payroll_inputs',true)='all'
        or (cardinality(samples)=1 and members<=100) then
        perform public.payroll_profile_create(employee,'2026-05-01','hourly',8,'MYR','Rollback-only performance fixture');
        insert into public.crew_attendance_records(employee_id,outlet_id,clock_in_at,clock_out_at,status)
        values(employee,outlet,'2026-11-02 18:00+08','2026-11-02 22:00+08','completed'),
          (employee,outlet,'2026-11-12 18:00+08','2026-11-12 22:00+08','completed');
      end if;
    end loop;
    insert into payroll_perf_runs values(members,run,period,employee);
  end loop;
end $fixture$;

create function pg_temp.measure_payroll_summary(phase text, sample_count integer)
returns void language plpgsql as $bench$
declare
  fixture record;
  observed jsonb;
  started timestamptz;
begin
  for fixture in select * from payroll_perf_runs order by size loop
    for sample in 1..sample_count loop
      started:=clock_timestamp();
      observed:=public.payroll_run_summary_read(fixture.run_id);
      assert jsonb_array_length(observed->'employee_ids')=fixture.size;
      insert into payroll_perf_results values(phase,fixture.size,'Summary',
        extract(epoch from clock_timestamp()-started)*1000,octet_length(observed::text),md5(observed::text));
    end loop;
  end loop;
end $bench$;

create function pg_temp.measure_payroll(phase text, sample_count integer, full_read boolean)
returns void language plpgsql as $bench$
declare
  fixture record;
  sample integer;
  observed jsonb;
  normalized jsonb;
  started timestamptz;
  elapsed numeric;
begin
  for fixture in select * from payroll_perf_runs order by size loop
    for sample in 1..sample_count loop
      started:=clock_timestamp();
      select jsonb_agg(employee_id order by employee_id) into observed from public.payroll_run_employee_ids(fixture.run_id);
      elapsed:=extract(epoch from clock_timestamp()-started)*1000;
      assert jsonb_array_length(observed)=fixture.size;
      insert into payroll_perf_results values(phase,fixture.size,'membership',elapsed,octet_length(observed::text),md5(observed::text));

      started:=clock_timestamp();
      observed:=to_jsonb(public.payroll_can_access_run_employee(fixture.run_id,fixture.member,'payroll.view'));
      elapsed:=extract(epoch from clock_timestamp()-started)*1000;
      assert observed='true'::jsonb;
      insert into payroll_perf_results values(phase,fixture.size,'one authorized employee',elapsed,octet_length(observed::text),md5(observed::text));

      if full_read then
        started:=clock_timestamp();
        observed:=public.payroll_run_evidence_read(fixture.run_id);
        elapsed:=extract(epoch from clock_timestamp()-started)*1000;
        normalized:=jsonb_build_object('readiness',observed->'readiness',
          'calculation',observed->'calculation','statutory',observed->'statutory',
          'preparation', (select jsonb_agg(member order by member->>'employee_id') from jsonb_array_elements(observed#>'{preparation,results}') member),
          'time', (select jsonb_agg(item order by item->>'id') from jsonb_array_elements(observed->'time') item));
        insert into payroll_perf_results values(phase,fixture.size,'full evidence',elapsed,octet_length(observed::text),md5(normalized::text));
      end if;
    end loop;
  end loop;
end $bench$;
