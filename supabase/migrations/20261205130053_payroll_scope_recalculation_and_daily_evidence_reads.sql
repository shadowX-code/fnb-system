-- Keep the same membership and command guards, but resolve only the requested worker.
do $migration$
declare signature text; definition text;
  prior text := 'from public.payroll_run_employee_ids(p_run_id);';
begin
  foreach signature in array array[
    'feedx_integrations.hr_payroll_run_calculate_core(uuid,uuid,uuid)',
    'feedx_integrations.hr_payroll_run_statutory_calculate_core(uuid,uuid,uuid)'
  ] loop
    definition := pg_get_functiondef(signature::regprocedure);
    if strpos(definition,prior)=0 then raise exception 'Unexpected Payroll calculation membership: %',signature; end if;
    execute replace(definition,prior,
      'from public.payroll_run_membership_evidence(p_run_id,p_only_employee_id);');
  end loop;
end
$migration$;

-- The full membership query already resolved the same dated employment evidence.
do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.hr_payroll_run_preparation_read(uuid,uuid)'::regprocedure);
begin
  if strpos(definition,'select m.employee_id,p.id profile_id from public.payroll_run_employee_ids(p_run_id) m')=0
    or strpos(definition,'v_employment:=public.payroll_period_employment_resolve(v_member.employee_id,v_period.id);')=0 then
    raise exception 'Unexpected Payroll preparation membership';
  end if;
  definition := replace(definition,'select m.employee_id,p.id profile_id from public.payroll_run_employee_ids(p_run_id) m',
    'select m.employee_id,m.employment,p.id profile_id from public.payroll_run_membership_evidence(p_run_id,null) m');
  execute replace(definition,'v_employment:=public.payroll_period_employment_resolve(v_member.employee_id,v_period.id);',
    'v_employment:=v_member.employment;');
end
$migration$;

-- Days without roster, attendance or leave already return null. Do so before
-- resolving holiday policy. PH entitlement remains owned by its separate resolver.
do $migration$
declare definition text := pg_get_functiondef('public.payroll_time_evidence_base(uuid,date)'::regprocedure);
  no_source text := '  if v_roster.id is null and v_attendance.id is null and v_leave.id is null then return null; end if;';
  holiday text := '  v_paid_holiday:=public.payroll_paid_holiday_resolve';
begin
  if strpos(definition,no_source)=0 or strpos(definition,holiday)=0 then raise exception 'Unexpected Payroll daily evidence'; end if;
  definition := replace(definition,no_source||E'\n','');
  execute replace(definition,holiday,no_source||E'\n'||holiday);
end
$migration$;

-- Both comparisons use the same source read and the same accepted-evidence rule.
create function feedx_integrations.payroll_time_compare_source(p_time public.payroll_payable_time_versions, p_source jsonb)
returns jsonb language sql stable set search_path=public,pg_temp as $$
  select jsonb_build_object('updated',not public.payroll_time_evidence_matches(to_jsonb(p_time),p_source),
    'fingerprint',p_source->>'source_fingerprint','changes',coalesce((
      select jsonb_agg(jsonb_build_object('field',key,'before',p_time.evidence->key,'after',p_source->key) order by key)
      from jsonb_object_keys(p_time.evidence||coalesce(p_source,'{}')) as keys(key)
      where key<>'source_fingerprint' and p_time.evidence->key is distinct from p_source->key
    ),'[]'::jsonb))
$$;
revoke all on function feedx_integrations.payroll_time_compare_source(public.payroll_payable_time_versions,jsonb) from public,anon,authenticated;

create or replace function public.payroll_time_source_state(p_time_version_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare t payroll_payable_time_versions%rowtype;
begin
  select * into t from payroll_payable_time_versions where id=p_time_version_id;
  return feedx_integrations.payroll_time_compare_source(t,payroll_time_evidence(t.employee_id,t.work_date));
end $$;

do $migration$
declare definition text := pg_get_functiondef('public.payroll_time_read(uuid,date,date)'::regprocedure);
  old_requirement text := 'payroll_time_requirement(public.payroll_time_evidence(t.employee_id,t.work_date),to_jsonb(t))';
  old_compare text := 'public.payroll_time_source_state(t.id)';
  employee_join text := '  join public.employees e on e.id=t.employee_id';
begin
  if strpos(definition,old_requirement)=0 or strpos(definition,old_compare)=0 or strpos(definition,employee_join)=0 then
    raise exception 'Unexpected Payroll time detail projection';
  end if;
  definition := replace(definition,old_requirement,'payroll_time_requirement(live.source,to_jsonb(t))');
  definition := replace(definition,old_compare,'feedx_integrations.payroll_time_compare_source(t,live.source)');
  -- OFFSET 0 preserves the single evaluation used by the two consumers.
  execute replace(definition,employee_join,employee_join||E'\n'||
    '  cross join lateral (select public.payroll_time_evidence(t.employee_id,t.work_date) as source offset 0) live');
end
$migration$;
