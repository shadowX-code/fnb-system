-- Scope dated preparation to one employee when opening detail.
do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.hr_payroll_run_preparation_read(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$feedx_integrations.hr_payroll_run_preparation_read(p_machine uuid, p_run_id uuid)$sql$, $sql$feedx_integrations.payroll_run_preparation(p_machine uuid, p_run_id uuid, p_employee_id uuid)$sql$],
    array[$sql$public.payroll_run_membership_evidence(p_run_id,null) m$sql$, $sql$public.payroll_run_membership_evidence(p_run_id,p_employee_id) m$sql$],
    array[$sql$v_rows jsonb:='[]'::jsonb$sql$, $sql$v_rows jsonb[]:='{}'::jsonb[]$sql$],
    array[$sql$v_rows:=v_rows||jsonb_build_array(jsonb_build_object($sql$, $sql$v_rows:=array_append(v_rows,jsonb_build_object($sql$],
    array[$sql$  if v_run.status not in ('finalized','paid') then
    select count(*)$sql$, $sql$  if p_employee_id is not null and cardinality(v_rows)=0 then
    raise exception using errcode='42501',message='Payroll Run employee view authority denied.';
  end if;
  if p_employee_id is null and v_run.status not in ('finalized','paid') then
    select count(*)$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: feedx_integrations.hr_payroll_run_preparation_read(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

-- Omit histories and source diffs from the Summary read.
do $migration$
declare definition text := pg_get_functiondef('public.payroll_time_read(uuid,date,date)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_time_read(p_legal_entity_id uuid, p_from date, p_to date)$sql$, $sql$feedx_integrations.payroll_time_projection(p_legal_entity_id uuid, p_from date, p_to date, p_employee_id uuid, p_compact boolean)$sql$],
    array[$sql$jsonb_agg(jsonb_build_object(
    'id',t.id$sql$, $sql$jsonb_agg(case when p_compact then jsonb_build_object(
    'employee_id',t.employee_id,'approved_minutes',t.approved_minutes,'review_state',
    public.payroll_time_requirement(live.source,to_jsonb(t)),
    'evidence',jsonb_build_object('attendance_id',t.evidence->'attendance_id'))
    else jsonb_build_object(
    'id',t.id$sql$],
    array[$sql$where h.profile_id=t.profile_id and h.work_date=t.work_date),'[]'::jsonb))$sql$, $sql$where h.profile_id=t.profile_id and h.work_date=t.work_date),'[]'::jsonb)) end$sql$],
    array[$sql$  where t.evidence->>'legal_entity_id'=p_legal_entity_id::text$sql$, $sql$  where (p_employee_id is null or t.employee_id=p_employee_id)
    and t.evidence->>'legal_entity_id'=p_legal_entity_id::text$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_time_read(uuid,date,date)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

-- Retain confirmed PCB totals without embedding audit history.
do $migration$
declare definition text := pg_get_functiondef('public.payroll_run_pcb_read_pre_employee_scope(uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_run_pcb_read_pre_employee_scope(p_run_id uuid)$sql$, $sql$feedx_integrations.payroll_run_pcb_projection(p_run_id uuid, p_employee_id uuid, p_compact boolean)$sql$],
    array[$sql$case when pcb.id is null then null else to_jsonb(pcb) end,$sql$, $sql$case when pcb.id is null then null when p_compact then jsonb_build_object('amount',pcb.amount) else to_jsonb(pcb) end,$sql$],
    array[$sql$    'history',coalesce($sql$, $sql$    'history',case when not p_compact then coalesce($sql$],
    array[$sql$where history.run_id=p_run_id and history.employee_id=member.employee_id),'[]'::jsonb))$sql$, $sql$where history.run_id=p_run_id and history.employee_id=member.employee_id),'[]'::jsonb) end)$sql$],
    array[$sql$  from public.payroll_run_employee_ids(p_run_id) member$sql$, $sql$  from public.payroll_run_membership_evidence(p_run_id,p_employee_id) member$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_run_pcb_read_pre_employee_scope(uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

-- Reuse server calculation and readiness for every projection.
do $migration$
declare definition text := pg_get_functiondef('feedx_integrations.hr_payroll_run_evidence_read(uuid,uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$feedx_integrations.hr_payroll_run_evidence_read(p_machine uuid, p_run_id uuid)$sql$, $sql$feedx_integrations.payroll_run_projection(p_machine uuid, p_run_id uuid, p_employee_id uuid, p_include_time boolean, p_compact boolean)$sql$],
    array[$sql$prep:=feedx_integrations.hr_payroll_run_preparation_read(p_machine,p_run_id);$sql$, $sql$prep:=feedx_integrations.payroll_run_preparation(p_machine,p_run_id,p_employee_id);
 if p_machine is null and exists(select 1 from jsonb_array_elements(prep->'results') v
  where not public.payroll_can_access_employee((v->>'employee_id')::uuid,'payroll.view')) then
   raise exception using errcode='42501',message='Payroll Run employee view authority denied.';
 end if;$sql$],
    array[$sql$row_data:=row_data||jsonb_build_object('earning_groups',public.payroll_earning_groups(row_data));$sql$, $sql$if not p_compact then row_data:=row_data||jsonb_build_object('earning_groups',public.payroll_earning_groups(row_data)); end if;$sql$],
    array[$sql$calculations jsonb:='[]'; statutory jsonb:='[]';$sql$, $sql$calculations jsonb[]:='{}'; statutory jsonb[]:='{}';$sql$],
    array[$sql$calculations:=calculations||jsonb_build_array(row_data);$sql$, $sql$calculations:=array_append(calculations,case when p_compact then row_data-'lines'-'inputs'-'time_review'-'earning_groups' else row_data end);$sql$],
    array[$sql$statutory:=statutory||jsonb_build_array(row_data);$sql$, $sql$statutory:=array_append(statutory,case when p_compact then row_data-'inputs' else row_data end);$sql$],
    array[$sql$select coalesce(jsonb_agg(value order by value->>'employee_name'),'[]') into calculations from jsonb_array_elements(calculations);$sql$,
      $sql$calculations:=array(select value from unnest(calculations) value order by value->>'employee_name');$sql$],
    array[$sql$select coalesce(jsonb_agg(value order by value->>'employee_name'),'[]') into statutory from jsonb_array_elements(statutory);$sql$,
      $sql$statutory:=array(select value from unnest(statutory) value order by value->>'employee_name');$sql$],
    array[$sql$ where a.run_id=p_run_id and a.reverses_id is null$sql$, $sql$ where a.run_id=p_run_id and (p_employee_id is null or a.employee_id=p_employee_id) and a.reverses_id is null$sql$],
    array[$sql$'time',case when p_machine is null then public.payroll_time_read(p.legal_entity_id,p.period_start,p.period_end) else null end$sql$, $sql$'time',case when p_machine is null and p_include_time then feedx_integrations.payroll_time_projection(p.legal_entity_id,p.period_start,p.period_end,p_employee_id,p_compact) end$sql$],
    array[$sql$'pcb',case when p_machine is null then public.payroll_run_pcb_read(p_run_id) else null end$sql$, $sql$'pcb',case when p_machine is null then feedx_integrations.payroll_run_pcb_projection(p_run_id,p_employee_id,p_compact) end$sql$],
    array[$sql$'time',feedx_integrations.hr_payroll_run_time_readiness(p_machine,p_run_id),$sql$, $sql$'time',case when p_employee_id is null then feedx_integrations.hr_payroll_run_time_readiness(p_machine,p_run_id) end,$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: feedx_integrations.hr_payroll_run_evidence_read(uuid,uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

-- Apply the same unsynchronized, roster and transfer rules to employee evidence.
do $migration$
declare definition text := pg_get_functiondef('public.payroll_run_evidence_read(uuid)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    array[$sql$public.payroll_run_evidence_read(p_run_id uuid)$sql$, $sql$feedx_integrations.payroll_run_human_projection(p_run_id uuid, p_employee_id uuid, p_include_time boolean, p_compact boolean)$sql$],
    array[$sql$feedx_integrations.hr_payroll_run_evidence_read(null,p_run_id)$sql$, $sql$feedx_integrations.payroll_run_projection(null,p_run_id,p_employee_id,p_include_time,p_compact)$sql$],
    array[$sql$  if coalesce((result#>>'{readiness,time,unreconciled}')::integer,0)>0 then$sql$, $sql$  if not p_include_time then return result; end if;
  if not p_compact and (p_employee_id is not null or coalesce((result#>>'{readiness,time,unreconciled}')::integer,0)>0) then$sql$],
    array[$sql$  -- Compare within the original outlet/week$sql$, $sql$  if p_compact then
    time_rows := result->'time';
  else
  -- Compare within the original outlet/week$sql$],
    array[$sql$  select time_rows || coalesce(jsonb_agg$sql$, $sql$  end if;

  select time_rows || coalesce(jsonb_agg$sql$]
  ] loop
    if strpos(definition,change[1])=0 then raise exception 'Unexpected Payroll authority: public.payroll_run_evidence_read(uuid)'; end if;
    definition := replace(definition,change[1],change[2]);
  end loop;
  execute definition;
end
$migration$;

-- Existing callers and full-evidence contracts use the same projection.
create or replace function feedx_integrations.hr_payroll_run_preparation_read(p_machine uuid, p_run_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_preparation(p_machine,p_run_id,null)
$$;
create or replace function public.payroll_time_read(p_legal_entity_id uuid, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_time_projection(p_legal_entity_id,p_from,p_to,null,false)
$$;
create or replace function public.payroll_run_pcb_read_pre_employee_scope(p_run_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_pcb_projection(p_run_id,null,false)
$$;
create or replace function feedx_integrations.hr_payroll_run_evidence_read(p_machine uuid, p_run_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_projection(p_machine,p_run_id,null,true,false)
$$;
create or replace function public.payroll_run_evidence_read(p_run_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select feedx_integrations.payroll_run_human_projection(p_run_id,null,true,false)
$$;

revoke all on function feedx_integrations.payroll_run_preparation(uuid,uuid,uuid),
  feedx_integrations.payroll_time_projection(uuid,date,date,uuid,boolean),
  feedx_integrations.payroll_run_pcb_projection(uuid,uuid,boolean),
  feedx_integrations.payroll_run_projection(uuid,uuid,uuid,boolean,boolean),
  feedx_integrations.payroll_run_human_projection(uuid,uuid,boolean,boolean)
from public,anon,authenticated;

create function public.payroll_run_employee_evidence_read(p_run_id uuid, p_employee_id uuid, p_include_time boolean)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if p_employee_id is null then raise exception using errcode='22023',message='Employee is required.'; end if;
  return feedx_integrations.payroll_run_human_projection(p_run_id,p_employee_id,p_include_time is true,false);
end
$$;
revoke all on function public.payroll_run_employee_evidence_read(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.payroll_run_employee_evidence_read(uuid,uuid,boolean) to authenticated;

create function public.payroll_run_summary_read(p_run_id uuid, p_known_rows jsonb default '{}'::jsonb)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  with evidence as materialized (
    select feedx_integrations.payroll_run_human_projection(p_run_id,null,true,true) as doc
  ), time_totals as (
    select t->>'employee_id' as employee_id,
      coalesce(sum((t->>'approved_minutes')::integer) filter (where t#>>'{review_state,state}' is distinct from 'ph_review'),0) as minutes,
      count(*) filter (where t->>'status'='attendance_only') as recorded
    from evidence cross join lateral jsonb_array_elements(doc->'time') as t
    group by 1
  ), adjustments as (
    select a->>'employee_id' as employee_id,
      jsonb_agg(jsonb_build_object('component_type',a->'component_type','amount',a->'amount')) as amounts
    from evidence cross join lateral jsonb_array_elements(doc#>'{calculation,adjustments}') as a
    group by 1
  ), calculations as (
    select c->>'employee_id' as employee_id,c
    from evidence cross join lateral jsonb_array_elements(doc#>'{calculation,results}') as c
  ), statutory as (
    select s->>'employee_id' as employee_id,s
    from evidence cross join lateral jsonb_array_elements(doc#>'{statutory,results}') as s
  ), pcb as (
    select p->>'employee_id' as employee_id,p-'history' as value
    from evidence cross join lateral jsonb_array_elements(doc#>'{pcb,results}') as p
  ), members as (
    select m->>'employee_id' as employee_id,m,ord
    from evidence cross join lateral jsonb_array_elements(doc#>'{preparation,results}') with ordinality as prep(m,ord)
  ), compact as (
    select m.employee_id,m.ord,
      jsonb_build_object(
        'employee_id',m.employee_id,
        'preparation',jsonb_build_object(
          'employee_id',m.employee_id,
          'employment',jsonb_build_object('identity',m.m#>'{employment,identity}',
            'state',m.m#>'{employment,state}','issue',m.m#>'{employment,issue}'),
          'projection',jsonb_build_object('status',m.m#>'{projection,status}',
            'issues',case when m.m#>'{projection,issues}' ? 'legal_employer_change_requires_review'
              then '["legal_employer_change_requires_review"]'::jsonb else '[]'::jsonb end,
            'inputs',jsonb_build_object('compensation_start',
              (select jsonb_object_agg(key,value) from jsonb_each(pay) where key in
                ('id','pay_basis','hourly_rate','basic_salary','effective_from')))),
          'statutory_setup',jsonb_build_object('complete',m.m#>'{statutory_setup,complete}','schemes',
            (select jsonb_object_agg(key,jsonb_build_object('state',value->'state',
              'applicable',value->'applicable','status',value->'status','issue',value->'issue'))
              from jsonb_each(nullif(m.m#>'{statutory_setup,schemes}','null'::jsonb)))),
          'time_exception_count',m.m->'time_exception_count','time_relevant',m.m->'time_relevant',
          'approved_minutes',coalesce(t.minutes,0),'recorded_attendance',coalesce(t.recorded,0)),
        'calculation',c.c,
        'statutory',case when s.s is not null then s.s||jsonb_build_object('lines',
          (select coalesce(jsonb_agg(jsonb_build_object('scheme',line->'scheme',
            'employee_amount',line->'employee_amount','employer_amount',line->'employer_amount')),'[]'::jsonb)
            from jsonb_array_elements(s.s->'lines') as line)) end,
        'pcb',p.value,'adjustments',coalesce(a.amounts,'[]'::jsonb)) as row,
      case when c.c->>'status'='ready' and c.c->'is_stale'='false'::jsonb then (c.c->>'gross_earnings')::numeric end as gross,
      c.c->>'status'='ready' and c.c->'is_stale'='false'::jsonb
        and s.s->>'status'='ready' and s.s->'is_stale'='false'::jsonb as statutory_current,
      s.s
    from members m
    cross join lateral (select nullif(case when m.m#>>'{projection,inputs,compensation_start,id}' is not null
      then m.m#>'{projection,inputs,compensation_start}' else m.m#>'{projection,inputs,compensation_end}' end,'null'::jsonb) as pay) resolved
    left join time_totals t using(employee_id)
    left join adjustments a using(employee_id)
    left join calculations c using(employee_id)
    left join statutory s using(employee_id)
    left join pcb p using(employee_id)
  ), amounts as (
    select gross,
      case when statutory_current then coalesce((s->>'non_statutory_deductions')::numeric,0)
        +(select coalesce(sum((line->>'employee_amount')::numeric),0) from jsonb_array_elements(s->'lines') as line) end as deductions,
      case when statutory_current then (s->>'net_pay')::numeric end as net,
      case when statutory_current then (s->>'employer_statutory_cost')::numeric end as contributions,
      case when statutory_current then (s->>'total_employer_cost')::numeric end as cost
    from compact
  ), digests as (
    select employee_id,ord,row,md5(row::text) as fingerprint from compact
  ), totals as (
    select jsonb_build_object('gross',case when count(gross)=count(*) then sum(gross) end,
      'deductions',case when count(deductions)=count(*) then sum(deductions) end,
      'net',case when count(net)=count(*) then sum(net) end,
      'employerContributions',case when count(contributions)=count(*) then sum(contributions) end,
      'employerCost',case when count(cost)=count(*) then sum(cost) end) as value from amounts
  )
  select jsonb_build_object('run_id',p_run_id,'readiness',doc->'readiness','totals',totals.value,
    'preparation',(doc->'preparation')-'results',
    'has_elapsed_time_to_sync',doc#>>'{readiness,time,unreconciled}' is distinct from '0' and exists(
      select 1 from members cross join lateral jsonb_array_elements(m->'time_review') as day
      where day->>'state'='unreconciled' and day->>'required'='true'
        and (day->>'work_date')::date<=timezone('Asia/Kuala_Lumpur',now())::date),
    'employee_ids',(select coalesce(jsonb_agg(employee_id order by ord),'[]'::jsonb) from digests),
    'changed_rows',(select coalesce(jsonb_agg(row||jsonb_build_object('fingerprint',fingerprint) order by ord),'[]'::jsonb)
      from digests where (p_known_rows->>employee_id) is distinct from fingerprint))
  from evidence cross join totals
$$;
revoke all on function public.payroll_run_summary_read(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.payroll_run_summary_read(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
