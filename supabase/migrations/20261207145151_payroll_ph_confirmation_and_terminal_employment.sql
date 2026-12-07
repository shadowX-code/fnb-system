-- Keep PH approvals bound to their original evidence. A directly linked People
-- confirmation of previously missing supported jurisdiction is compatible
-- only when the dated employment facts and all other PH inputs still match.
do $migration$
declare
  definition text:=pg_get_functiondef('public.payroll_ph_review_context_matches(jsonb,text,jsonb)'::regprocedure);
  anchor text:=$anchor$ if saved->'source' is distinct from current->'source'$anchor$;
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected PH evidence compatibility contract'; end if;
  execute replace(definition,anchor,$patch$ if saved->'employment' is distinct from current->'employment'
   and coalesce(saved#>>'{employment,employment_jurisdiction}','unresolved')='unresolved'
   and current#>>'{employment,employment_jurisdiction}'='peninsular_labuan'
   and coalesce(current->>'date',current->>'work_date')::date is not null
   and (saved#>>'{employment,effective_from}')::date<=coalesce(current->>'date',current->>'work_date')::date
   and (current#>>'{employment,effective_from}')::date<=coalesce(current->>'date',current->>'work_date')::date
   and (saved->'employment')-array['id','effective_from','reason','recorded_at','source_kind',
        'evidence_reference','corrects_revision_id','supersedes_revision_id','employment_jurisdiction']
     =(current->'employment')-array['id','effective_from','reason','recorded_at','source_kind',
        'evidence_reference','corrects_revision_id','supersedes_revision_id','employment_jurisdiction']
   and exists(select 1 from public.employee_employment_assignment_revisions r
     where r.id=(current#>>'{employment,id}')::uuid and r.source_kind='admin_change'
       and r.employment_jurisdiction='peninsular_labuan'
       and current#>>'{employment,employee_id}'=r.employee_id::text
       and saved#>>'{employment,id}' in (r.corrects_revision_id::text,r.supersedes_revision_id::text))
 then
   saved:=jsonb_set(saved,'{employment}',current->'employment');
 end if;
$patch$||anchor);
end
$migration$;

-- The initial terminal transition must still be dated to its real end.
-- Later rows can confirm the same terminal state and original end date.
do $migration$
declare
  definition text:=pg_get_functiondef('public.payroll_period_employment_resolve(uuid,uuid)'::regprocedure);
  declaration text:='v_inactive_before_active boolean:=false;';
  branch text:=$branch$      if v_first.id is not null and not coalesce(
        v_revision.employment_status in ('resigned','terminated')
        and v_revision.employment_end_date=v_revision.effective_from
        and (v_first.legal_entity_id,v_first.employment_type,v_first.position,v_first.workplace)
          is not distinct from
          (v_revision.legal_entity_id,v_revision.employment_type,v_revision.position,v_revision.workplace),
        false) then v_changed:=true; end if;$branch$;
begin
  if strpos(definition,declaration)=0 or strpos(definition,branch)=0 then
    raise exception 'Unexpected Payroll employment resolver contract';
  end if;
  definition:=replace(definition,declaration,declaration||' v_terminal_date date; v_terminal_status text;');
  execute replace(definition,branch,$branch$      if v_first.id is not null then
        if not coalesce(
          v_revision.employment_status in ('resigned','terminated')
          and (v_first.legal_entity_id,v_first.employment_type,v_first.position,v_first.workplace)
            is not distinct from
            (v_revision.legal_entity_id,v_revision.employment_type,v_revision.position,v_revision.workplace)
          and case when v_terminal_date is null then v_revision.employment_end_date=v_revision.effective_from
            else (v_revision.employment_status,v_revision.employment_end_date) is not distinct from
                 (v_terminal_status,v_terminal_date) end, false)
        then v_changed:=true;
        elsif v_terminal_date is null then
          v_terminal_date:=v_revision.employment_end_date;
          v_terminal_status:=v_revision.employment_status;
        end if;
      end if;$branch$);
end
$migration$;
