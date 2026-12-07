-- Run with an authorized Staging Owner inside a rollback-only transaction.
do $qa$
declare
  actor uuid:=public.payroll_admin_actor();
  employer uuid:=gen_random_uuid();
  worker uuid; site uuid; site_name text:='QA Zero PH allowance '||gen_random_uuid();
  position_name text; profile uuid; publication uuid; shift uuid; period uuid; run uuid;
  day date:=date '2026-11-06';
  calendar uuid; holiday uuid; holiday_state text; policy uuid; basis text; terms numeric;
  live jsonb; intent jsonb; quote jsonb; saved jsonb; projection jsonb; payslip jsonb;
begin
  select name into strict position_name from public.job_positions where status='active' order by id limit 1;
  insert into public.legal_entities(id,legal_company_name,company_registration_no,registered_address,created_by_employee_id,updated_by_employee_id)
  values(employer,'QA Payroll zero PH allowance',employer::text,'QA',actor,actor);
  insert into public.outlets(name,code,state_code) values(site_name,gen_random_uuid()::text,'MY-08') returning id into site;
  perform set_config('feedx.payroll_command','yes',true);
  insert into public.payroll_periods(legal_entity_id,period_start,period_end)
  values(employer,'2026-11-01','2026-11-30') returning id into period;
  insert into public.payroll_runs(period_id,revision,status,foundation_only,reason,created_by_employee_id)
  values(period,1,'draft',false,'QA zero PH allowance',actor) returning id into run;
  insert into public.duty_roster_publications(outlet_id,week_start_date,week_end_date,revision,published_by)
  values(site,'2026-11-02','2026-11-08',1,auth.uid()) returning id into publication;
  select c.id,(entry->>'holiday_id')::uuid,entry#>>'{holiday,state_code}' into strict calendar,holiday,holiday_state
  from payroll_holiday_calendar_versions c cross join lateral jsonb_array_elements(c.entries) entry
  where c.year=2026 and c.status='published' and entry->'holiday'->>'holiday_date'=day::text
  order by c.revision desc limit 1;
  insert into payroll_outlet_state_versions(outlet_id,state_code,effective_from,actor_employee_id)
  values(site,coalesce(holiday_state,'MY-08'),'2026-11-01',actor);
  insert into payroll_paid_holiday_policy_versions(policy_id,name,year,revision,calendar_version_id,status,
    selected_holiday_ids,legal_entity_ids,request_id,request_fingerprint,actor_employee_id)
  values(gen_random_uuid(),'QA zero PH allowance',2026,1,calendar,'published',array[holiday],array[employer],gen_random_uuid(),'qa',actor)
    returning id into policy;
  insert into payroll_paid_holiday_assignments(legal_entity_id,year,policy_version_id) values(employer,2026,policy);

  foreach basis in array array['hourly','monthly'] loop
    worker:=gen_random_uuid();
    terms:=case basis when 'hourly' then 8 else 2600 end;
    insert into public.employees(id,full_name,position,workplace,employment_type,employment_status,legal_entity_id,joined_date,initial_employment_effective_from)
    values(worker,'QA PH '||basis,position_name,site_name,'full_time','active',employer,'2026-11-01','2026-11-01');
    profile:=public.payroll_profile_create(worker,'2026-11-01',basis,terms,'MYR','QA pay terms');
    perform set_config('feedx.payroll_command','yes',true);
    insert into duty_roster_published_entries(publication_id,outlet_id,employee_id,roster_date,start_time,end_time,break_minutes,entry_type,outlet_name_snapshot,published_at)
    values(publication,site,worker,day,'08:00','17:00',0,'working',site_name,now()) returning id into shift;
    insert into crew_attendance_records(employee_id,outlet_id,scheduled_roster_entry_id,clock_in_at,clock_out_at,status)
    values(worker,site,shift,(day+time '08:00') at time zone 'Asia/Kuala_Lumpur',(day+time '17:00') at time zone 'Asia/Kuala_Lumpur','completed');
    live:=public.payroll_time_evidence(worker,day);
    assert live#>>'{paid_holiday_policy,status}'='paid_holiday',live::text;
    insert into payroll_payable_time_versions(profile_id,employee_id,work_date,revision,source_fingerprint,evidence,
      issue_codes,classification,scheduled_minutes,actual_minutes,proposed_minutes,status,actor_employee_id)
    values(profile,worker,day,1,live->>'source_fingerprint',live,array(select jsonb_array_elements_text(live->'issue_codes')),
      live->>'classification',540,540,540,'review_required',actor);

    intent:=jsonb_build_object('run_id',run,'employee_id',worker,'date',day,'treatment_model','unified_v1',
      'decision','adjust','approved_minutes',540,'extra_minutes',0,'treatment','none',
      'reason','QA only zero additional PH allowance','request_id',gen_random_uuid());
    quote:=public.payroll_ph_treatment_preview(intent);
    assert quote#>>'{pay_preview,determinate}'='true',quote::text;
    assert (quote#>>'{pay_preview,regular_pay}')::numeric=case basis when 'hourly' then 72 else 0 end;
    assert (quote#>>'{pay_preview,public_holiday_allowance}')::numeric=0;
    assert (quote#>>'{pay_preview,total_day_additions}')::numeric=case basis when 'hourly' then 72 else 0 end;
    assert quote->'warnings' ? 'ph_no_additional_pay_entitlement_may_be_due';
    intent:=intent||jsonb_build_object('context_fingerprint',quote->>'context_fingerprint','quote_fingerprint',quote->>'quote_fingerprint');
    saved:=public.payroll_ph_statutory_confirm(intent);
    assert saved->>'review_id' is not null,saved::text;
    assert public.payroll_ph_statutory_confirm(intent)->>'retry'='true';
    projection:=public.payroll_calculation_project(run,worker);
    assert projection->>'status'='ready',projection->'issues';
    assert (projection->>'gross_earnings')::numeric=case basis when 'hourly' then 72 else 2600 end;
    payslip:=public.payroll_draft_payslip_read(run,worker);
    assert (payslip->>'gross_earnings')::numeric=(projection->>'gross_earnings')::numeric,payslip::text;
    if basis='hourly' then
      assert (select count(*) from jsonb_array_elements(projection->'lines') e
        where e->>'code'='regular' and e#>>'{source,work_date}'=day::text)=1;
      assert projection->>'basic_or_hours'='9.00 regular hours';
      assert payslip->'earnings' @> '[{"label":"Regular Pay","amount":72}]',payslip::text;
    else
      assert (select count(*) from jsonb_array_elements(projection->'lines') e where e->>'code'='monthly_basic')=1;
      assert not exists(select 1 from jsonb_array_elements(projection->'lines') e where e->>'code'='regular');
    end if;
    quote:=public.payroll_ph_treatment_preview(intent||jsonb_build_object('decision','paid_not_worked'));
    assert quote#>>'{pay_preview,determinate}'='true';
    assert (quote#>>'{pay_preview,regular_pay}')::numeric=0;
    assert (quote#>>'{pay_preview,total_day_additions}')::numeric=0;
  end loop;
  perform set_config('feedx.qa_ph_base_wage_result',
    'Hourly RM72 regular/RM0 allowance/RM72 total in preview, confirmed calculation and payslip; no duplicate regular line; monthly basic single; paid-not-worked zero; warning retained; retry idempotent',true);
end
$qa$;
