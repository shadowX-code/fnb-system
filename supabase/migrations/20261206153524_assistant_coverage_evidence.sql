-- Optional scheduled first delivery. Keep default immediate refresh and all
-- existing save, optimistic revision, role and outlet checks in one authority.
do $migration$
declare
  original text:=pg_get_functiondef('public.assistant_monthly_review(text,uuid,jsonb)'::regprocedure);
  current_clause text:='if desired then perform feedx_integrations.refresh_monthly_review(w); end if;';
begin
  if strpos(original,current_clause)=0 then raise exception 'review_contract_changed'; end if;
  execute replace(original,current_clause,
    'if desired and not (w.revision=1 and p_options @> ''{"schedule_first":true}''::jsonb) then perform feedx_integrations.refresh_monthly_review(w); end if;');
end $migration$;

-- Configuration-only trace projection. No prompts, identifiers, outlet names,
-- business values or other employees' activity leave the request ledger.
create function public.assistant_coverage_evidence()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
 if auth.uid() is null or public.current_user_has_permission('roles.view') is not true then
  raise exception using errcode='42501',message='settings_view_required';
 end if;
 with recent as materialized (
   select finished_at,evidence from feedx_integrations.native_assistant_requests
   where user_id=auth.uid() and kind='turn' and state='completed' and finished_at>now()-interval '30 days'
     and created_at>now()-interval '31 days' and evidence is not null
     and coalesce(input_tokens,0)>0 and coalesce(output_tokens,0)>0
   order by finished_at desc, id desc limit 250
 ), steps as (
   select finished_at, step->>'operation' op,step->>'status' outcome, n,
    evidence#>>'{investigation,status}' as investigation
   from recent cross join lateral jsonb_array_elements(
     case when jsonb_typeof(evidence#>'{investigation,steps}')='array'
     then evidence#>'{investigation,steps}' else '[]'::jsonb end
   ) with ordinality as s(step,n)
   where step->>'operation' ~ '^read_[a-z0-9_]{1,90}$' and step->>'status' <> 'reused'
 ), latest as (
   select distinct on (op) * from steps order by op,finished_at desc,n desc
 )
 select coalesce(jsonb_object_agg(op,jsonb_build_object('at',finished_at,
    'outcome',case when outcome in ('verified','verified_zero','missing_data','no_match','empty_projection','partial_coverage','denied','unresolved_scope','invalid_filter') then outcome else 'unavailable' end,
    'investigation',case when investigation='complete' then 'complete' else 'partial' end)), '{}'::jsonb)
 into result from latest;
 return result;
end $$;
revoke all on function public.assistant_coverage_evidence() from public,anon,service_role;
grant execute on function public.assistant_coverage_evidence() to authenticated;
notify pgrst,'reload schema';
