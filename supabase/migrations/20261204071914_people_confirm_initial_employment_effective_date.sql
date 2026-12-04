-- Creation intent only. Effective employment continues to resolve from the immutable timeline.
alter table public.employees add column initial_employment_effective_from date;
comment on column public.employees.initial_employment_effective_from is
  'Effective date explicitly confirmed at employee creation. Null means the creator supplied no dated evidence. Never used to resolve employment after creation.';

create function public.employee_initial_employment_date_guard()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.initial_employment_effective_from is distinct from old.initial_employment_effective_from then
    raise exception using errcode='55000',message='Use Change Employment to correct an assignment.';
  end if;
  return new;
end $$;
revoke all on function public.employee_initial_employment_date_guard() from public,anon,authenticated;
create trigger employee_initial_employment_date_guard before update of initial_employment_effective_from
  on public.employees for each row execute function public.employee_initial_employment_date_guard();

create or replace function public.employee_employment_new_employee_baseline()
returns trigger language plpgsql security definer set search_path=public as $$
declare
  actor uuid;
  today date:=timezone('Asia/Kuala_Lumpur',transaction_timestamp())::date;
  confirmed date:=new.initial_employment_effective_from;
  ended boolean:=coalesce(new.employment_status in ('resigned','terminated'),false);
  note text;
begin
  if confirmed is not null then
    if confirmed<new.joined_date or confirmed>greatest(today,new.joined_date) then
      raise exception using errcode='22023',message='Employment Effective Date must be on or after Joined Date and no later than today or a future Joined Date.';
    end if;
    if ended and confirmed is distinct from new.resigned_date then
      raise exception using errcode='22023',message='For ended employment, confirm the date the employment ended.';
    end if;
  end if;

  select e.id into actor from public.employees e where e.auth_user_id=auth.uid() limit 1;
  note:=case
    when confirmed is null then 'Initial current Employee assignment; earlier history is unverified.'
    when confirmed=new.joined_date then 'Initial employment assignment confirmed from Joined Date.'
    else 'Initial employment assignment confirmed from the stated Effective Date; earlier history is unverified.'
  end;
  insert into public.employee_employment_assignment_revisions
    (employee_id,effective_from,employment_type,employment_status,position,
     legal_entity_id,workplace,employment_end_date,source_kind,reason,recorded_by_employee_id)
  values (new.id,coalesce(confirmed,today),
    coalesce(new.employment_type,'probation'),coalesce(new.employment_status,'active'),
    new.position,new.legal_entity_id,new.workplace,case when ended then new.resigned_date end,
    'new_employee',note,actor);
  return new;
end $$;

-- Hire already requires HR to confirm commencement and the confirmed assignment.
-- Route its start date (or the explicitly entered later assignment date) through the same trigger.
do $migration$
declare
  authority regprocedure;
  definition text;
  insert_fields text:='nationality,joined_date,employment_type,employment_status,position,department,workplace,legal_entity_id,enable_system_login,access_state,created_by)';
  insert_values text:='start_date,p_hire->>''employment_type'',''active'',jp.name';
begin
  foreach authority in array array[
    to_regprocedure('feedx_integrations.hr_recruitment_decide(uuid,uuid,uuid,text,text,text,jsonb,uuid)'),
    to_regprocedure('public.recruitment_decide(uuid,uuid,text,text,text,jsonb,uuid)')
  ] loop
    if authority is null then continue; end if;
    definition:=pg_get_functiondef(authority);
    if strpos(definition,'insert into employees(')=0 then continue; end if;
    if strpos(definition,insert_fields)=0 or strpos(definition,insert_values)=0 then
      raise exception 'Unexpected Recruitment hire Employee insert in %',authority;
    end if;
    definition:=replace(definition,insert_fields,replace(insert_fields,'joined_date,','joined_date,initial_employment_effective_from,'));
    definition:=replace(definition,insert_values,$sql$start_date,coalesce(nullif(p_hire->>'initial_employment_effective_from','')::date,start_date),p_hire->>'employment_type','active',jp.name$sql$);
    execute definition;
  end loop;
end
$migration$;
