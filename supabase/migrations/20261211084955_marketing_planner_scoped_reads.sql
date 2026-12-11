create function marketing_private.planner_task_history(p_task uuid)
returns jsonb
language sql stable
set search_path to ''
as $function$
  select (select coalesce(jsonb_agg(jsonb_build_object('revision',h.revision,'action',h.action,'actor',coalesce(nullif(btrim(he.nickname),''),he.full_name),'date',h.recorded_at,'feedback',h.snapshot->>'review_feedback','state',jsonb_build_object('status',h.snapshot->'status','priority',h.snapshot->'priority','assignee_id',h.snapshot->'assignee_id','assignee_name',coalesce(nullif(btrim(ha.nickname),''),ha.full_name))) order by h.revision desc),'[]') from marketing_private.creative_task_revisions h left join public.employees he on he.id=h.actor left join public.employees ha on ha.id=nullif(h.snapshot->>'assignee_id','')::uuid where h.task_id=p_task);
$function$;
revoke all on function marketing_private.planner_task_history(uuid) from public,anon,authenticated;

create function marketing_private.planner_revision_instructions(p_task uuid,p_status text,p_revision integer)
returns text
language sql stable
set search_path to ''
as $function$
  select case when p_status='revision_needed' then
       coalesce((select case when h.action='request_revision' then h.snapshot->>'review_feedback' end
         from marketing_private.creative_task_revisions h where h.task_id=p_task and h.revision<=p_revision
           and h.action in ('request_revision','transition','approve') order by h.revision desc limit 1),'') end;
$function$;
revoke all on function marketing_private.planner_revision_instructions(uuid,text,integer) from public,anon,authenticated;

-- Keep the existing Planner authorization and task visibility rules for every projection.
create function public.marketing_planner_view(p_org uuid, p_month date, p_brand uuid, p_view text, p_task uuid)
returns jsonb
language plpgsql stable security definer
set search_path to ''
as $function$
declare
  result jsonb;
begin
  perform marketing_private.require_access(p_org,p_brand,'marketing_planner.view');
  if p_month is null or extract(day from p_month)<>1 then raise exception 'Choose a planning month.'; end if;
  if p_view is null or p_view not in ('board','task','preview','history','targets','templates','drafts','legacy')
    or ((p_view in ('task','preview','history')) is distinct from (p_task is not null))
    or (p_view='drafts' and p_brand is null) then raise exception 'Choose a Planner view.'; end if;

  if p_view='history' then
    select jsonb_build_object('history',marketing_private.planner_task_history(t.id)) into result
    from public.marketing_creative_tasks t where t.id=p_task and t.organization_id=p_org
      and (p_brand is null or t.brand_id=p_brand)
      and marketing_private.brand_allowed(p_org,t.brand_id) and marketing_private.creative_task_visible_in_month(t,p_month);
    return coalesce(result,'{"history":[]}'::jsonb);
  end if;

  if p_view='preview' then
    select jsonb_build_object('assets', coalesce(jsonb_agg(to_jsonb(a) - 'cleanup_lease' - 'cleanup_started_at' order by array_position(t.asset_ids,a.id)) filter (where a.id is not null),'[]'))
    into result
    from public.marketing_creative_tasks t
    left join public.marketing_assets a on a.id=any(t.asset_ids) and a.organization_id=t.organization_id and a.brand_id=t.brand_id
    where t.id=p_task and t.organization_id=p_org and (p_brand is null or t.brand_id=p_brand)
      and marketing_private.brand_allowed(p_org,t.brand_id) and marketing_private.creative_task_visible_in_month(t,p_month);
    return result;
  end if;

  select jsonb_build_object(
 'tasks', case when p_view in ('task','legacy') then (select coalesce(jsonb_agg(to_jsonb(t)||case when p_view='task' then jsonb_build_object(
    'history_count',(select count(*) from marketing_private.creative_task_revisions h where h.task_id=t.id),
    'revision_instructions',marketing_private.planner_revision_instructions(t.id,t.status,t.revision)
  ) else jsonb_build_object('history',marketing_private.planner_task_history(t.id)) end||jsonb_build_object('carried_forward',t.planning_month<p_month,'brand_name',b.name,'assignee_name',coalesce(nullif(btrim(e.nickname),''),e.full_name),'blocker_owner_name',coalesce(nullif(btrim(bo.nickname),''),bo.full_name),'linked_status',c.status,
  'assets',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from public.marketing_assets a where a.id=any(t.asset_ids)
    and (p_view='legacy' or (a.organization_id=t.organization_id and a.brand_id=t.brand_id))) ) order by t.manual_order,t.created_at),'[]')
  from public.marketing_creative_tasks t join public.brands b on b.id=t.brand_id left join public.employees e on e.id=t.assignee_id left join public.employees bo on bo.id=t.blocker_owner left join public.marketing_content c on c.id=t.linked_content_id
  where (p_view='legacy' or t.id=p_task) and t.organization_id=p_org and marketing_private.creative_task_visible_in_month(t,p_month) and (p_brand is null or t.brand_id=p_brand) and marketing_private.brand_allowed(p_org,t.brand_id))
 when p_view='board' then (
   select coalesce(jsonb_agg(jsonb_build_object(
     'id',t.id,'organization_id',t.organization_id,'brand_id',t.brand_id,'brand_name',b.name,
     'title',t.title,'brief',t.brief,'status',t.status,'priority',t.priority,'content_type',t.content_type,
     'assignee_id',t.assignee_id,'assignee_name',coalesce(nullif(btrim(e.nickname),''),e.full_name),
     'due_date',t.due_date,'planned_publish_date',t.planned_publish_date,'planning_month',t.planning_month,
     'blocked',t.blocked,'blocker_reason',t.blocker_reason,'linked_content_id',t.linked_content_id,
     'revision',t.revision,'manual_order',t.manual_order,'created_at',t.created_at,
     'carried_forward',t.planning_month<p_month,
     'checklist_total',jsonb_array_length(t.checklist),
     'checklist_done',(select count(*) from jsonb_array_elements(t.checklist) step where step->'done'='true'::jsonb),
     'revision_instructions',marketing_private.planner_revision_instructions(t.id,t.status,t.revision),
     'completed_at',case when t.status='completed' then
       (select h.recorded_at from marketing_private.creative_task_revisions h where h.task_id=t.id
        and h.action='approve' order by h.revision desc limit 1) end,
     'cover',media.cover,'attachment_count',coalesce(media.total,0)
   ) order by t.manual_order,t.created_at),'[]')
   from public.marketing_creative_tasks t join public.brands b on b.id=t.brand_id
   left join public.employees e on e.id=t.assignee_id
   left join lateral (
     select jsonb_build_object('id',a.id,'filename',a.filename,'mime_type',a.mime_type,'state',a.state,'object_path',a.object_path) cover,
       count(*) over () total
     from public.marketing_assets a where a.id=any(t.asset_ids) and a.organization_id=t.organization_id and a.brand_id=t.brand_id
     order by array_position(t.asset_ids,a.id) limit 1
   ) media on true
   where t.organization_id=p_org and marketing_private.creative_task_visible_in_month(t,p_month)
     and (p_brand is null or t.brand_id=p_brand) and marketing_private.brand_allowed(p_org,t.brand_id)
 ) end,
 'members', case when p_view in ('legacy','board') then (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',coalesce(nullif(btrim(e.nickname),''),e.full_name),'brand_ids',(select coalesce(jsonb_agg(b.id),'[]') from public.brands b where b.organization_id=p_org and marketing_private.brand_allowed(p_org,b.id) and marketing_private.creative_assignee_allowed(p_org,b.id,e.id)))),'[]') from public.organization_memberships m join public.employees e on e.id=m.employee_id where m.organization_id=p_org and e.auth_user_id is not null and e.is_active and e.enable_system_login and e.access_state='active') end,
 'targets', case when p_view in ('legacy','targets') then (select coalesce(jsonb_agg(jsonb_build_object('brand_id',b.id,'brand_name',b.name,'posts',mt.posts,'reels',mt.reels,'revision',mt.revision,'overridden',mt.overridden,'default_posts',coalesce(df.posts,0),'default_reels',coalesce(df.reels,0),'default_revision',coalesce(df.revision,0),
  'planned_posts',(select count(*) from public.marketing_creative_tasks t where t.brand_id=b.id and t.planning_month=p_month and t.content_type='post' and t.deleted_at is null),
  'planned_reels',(select count(*) from public.marketing_creative_tasks t where t.brand_id=b.id and t.planning_month=p_month and t.content_type='reel' and t.deleted_at is null),
  'completed_posts',(select count(*) from public.marketing_creative_tasks t where t.brand_id=b.id and t.planning_month=p_month and t.content_type='post' and t.status='completed' and t.deleted_at is null),
  'completed_reels',(select count(*) from public.marketing_creative_tasks t where t.brand_id=b.id and t.planning_month=p_month and t.content_type='reel' and t.status='completed' and t.deleted_at is null)
 ) || marketing_private.creative_publication_counts(p_org,b.id,p_month) order by b.name),'[]') from public.brands b join public.marketing_creative_month_targets mt on mt.brand_id=b.id and mt.month=p_month left join public.marketing_creative_target_defaults df on df.brand_id=b.id where b.organization_id=p_org and (p_brand is null or b.id=p_brand) and marketing_private.brand_allowed(p_org,b.id)) end,
 'templates', case when p_view in ('legacy','templates') then (select coalesce(jsonb_agg(to_jsonb(tp) order by tp.title),'[]') from public.marketing_creative_templates tp where tp.organization_id=p_org and (p_brand is null or tp.brand_id=p_brand) and marketing_private.brand_allowed(p_org,tp.brand_id)) end,
 'drafts', case when p_view in ('legacy','drafts') then case when public.current_user_has_permission('marketing_content.view') then (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'brand_id',c.brand_id,'title',r.payload->>'title') order by c.updated_at desc),'[]') from public.marketing_content c join public.marketing_content_revisions r on r.content_id=c.id and r.revision=c.revision where c.organization_id=p_org and c.status='draft' and (p_brand is null or c.brand_id=p_brand) and marketing_private.brand_allowed(p_org,c.brand_id)) else '[]'::jsonb end end
 ) into result;
 return (select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(result) where value<>'null'::jsonb);
end;
$function$;

revoke all on function public.marketing_planner_view(uuid,date,uuid,text,uuid) from public,anon;
grant execute on function public.marketing_planner_view(uuid,date,uuid,text,uuid) to authenticated;

-- Older clients retain the exact original response during rollout.
create or replace function public.marketing_planner_read(p_org uuid,p_month date,p_brand uuid default null)
returns jsonb language sql stable security definer set search_path to public
as $function$
  select public.marketing_planner_view(p_org,p_month,p_brand,'legacy',null);
$function$;
