import {AssistantError} from '../assistantError.js';
import {readBrandContext} from '../assistant/entityResolution.js';
import {readContract,uuid,month,page,pick} from '../assistant/readContract.js';
import {canReviewPlannerTask} from './plannerReview.js';
import {malaysiaPeriod} from '../restaurant/assistantBusinessPeriod.js';

const statuses=['all','planned','in_progress','in_review','revision_needed','completed'];
const views=['tasks','awaiting_review','reviewable_by_me','assigned_to_me','assigned_to_me_for_review'];
const rowFields=['id','title','brand_name','status','content_type','due_date','revision','updated_at','blocked','carried_forward'];

export const plannerRead=readContract({
 id:'read_marketing_plan',module_id:'marketing_planner',version:3,related_module_ids:['marketing_planning_insights'],
 label:'Content Planner creative tasks',permission:'marketing_planner.view',retainedPermissions:['marketing_workspace.access'],evidencePermissions:['marketing_planner.approve'],
 workspaceMonthScope:true,scope:'Current human organization membership and authorized Brands',source:'/marketing/planner',
 discoveryPhrases:['marketing plan','creative plan','creative tasks','content planner','content planning','creative production review','content review','perancangan kandungan','内容计划','內容計劃','内容策划','內容策劃'],
 description:'Read Content Planner creative production tasks. Null month uses the current Malaysia planning month. Null Brand covers authorized Brands in the Planner organization. Includes unfinished tasks carried forward. Distinguish the In Review queue, approval eligibility and explicitly assigned creative work. Publishing has a separate source.',
 properties:{organization_id:{...uuid,nullable:true},brand_id:{...uuid,nullable:true},month:{...month,nullable:true},page,
  status:{type:'string',enum:statuses},
  view:{type:'string',enum:views,description:'Use awaiting_review for all In Review tasks, including blocked. Use reviewable_by_me for tasks eligible for this caller’s production review, including eligible Planned and In Progress tasks. Set status=in_review for the actionable review queue. assigned_to_me means creative work assignment only. assigned_to_me_for_review is unsupported: Planner has no recorded reviewer assignment.'}},
 normalizeArguments:args=>args&&typeof args==='object'&&!Array.isArray(args)?
  {organization_id:null,brand_id:null,month:null,page:1,status:'all',view:'tasks',...args}:args,
 rpc:'marketing_planner_read',
 async load(caller,args,signal){
  if(args.view==='assigned_to_me_for_review')return {};
  const context=await readBrandContext(caller,signal,{organizationNames:true});
  const brand=args.brand_id?context.brands.find(row=>row.id===args.brand_id):null;
  const organization=context.organizations.find(row=>row.id===(args.organization_id||brand?.organization_id||context.organizations[0]?.id));
  if(!organization||args.brand_id&&(!brand||brand.organization_id!==organization.id))
   throw new AssistantError('business_read_denied',403);
  const period=args.month||malaysiaPeriod('month').from;
  const [planner,approval]=await Promise.all([
   caller.rpc('marketing_planner_read',{p_org:organization.id,p_brand:brand?.id??null,p_month:period}).abortSignal(signal),
   caller.rpc('current_user_has_permission',{permission_code:'marketing_planner.approve'}).abortSignal(signal),
  ]);
  if(planner.error?.code==='42501')throw new AssistantError('business_read_denied',403);
  if(planner.error||!Array.isArray(planner.data?.tasks)||approval.error||typeof approval.data!=='boolean')
   throw new AssistantError('business_read_unavailable',503);
  if(args.view==='reviewable_by_me'&&!approval.data)throw new AssistantError('business_read_denied',403);
  if(!context.actor_employee_id)throw new AssistantError('business_read_unavailable',503);
  return {tasks:planner.data.tasks,canApprove:approval.data,actor:context.actor_employee_id,
   planning_scope:{organization:organization.name,brand:brand?.name??null,month:period}};
 },
 project(data,args){
  if(args.view==='assigned_to_me_for_review')return {no_evidence:true,not_business_evidence:true,query_outcome:'UNSUPPORTED',
   answer_hint:'Content Planner records creative work assignees and production review eligibility. It has no reviewer assignment field.'};
  const {tasks,canApprove,actor,planning_scope}=data;
  const visible=tasks.filter(task=>args.status==='all'||task.status===args.status);
  const awaiting=visible.filter(task=>task.status==='in_review');
  const reviewable=visible.filter(task=>canReviewPlannerTask(task,canApprove));
  const assigned=visible.filter(task=>task.assignee_id===actor);
  const selected={tasks:visible,awaiting_review:awaiting,reviewable_by_me:reviewable,assigned_to_me:assigned}[args.view];
  const first=(args.page-1)*20;
  const rows=selected.slice(first,first+20).map(task=>({...pick(task,rowFields),
   can_review_production:canReviewPlannerTask(task,canApprove),assigned_to_me:task.assignee_id===actor}));
  return {planning_scope,total_matching:selected.length,aggregate_complete:true,page:args.page,page_size:20,returned:rows.length,
   truncated:selected.length>first+20,rows,review:{awaiting_review:awaiting.length,blocked_awaiting_review:awaiting.filter(task=>task.blocked).length,
    reviewable_awaiting:awaiting.filter(task=>canReviewPlannerTask(task,canApprove)).length,reviewable_production:reviewable.length,
    assigned_creative_work:assigned.length,caller_can_approve:canApprove,reviewer_assignment_available:false}};
 },
 interface:{fields:[...rowFields,'can_review_production','assigned_to_me'],semantics:{
  entities:['Content Planner','creative production task','Brand'],time:'Selected Malaysia planning month and unfinished work carried forward.',
  relationships:['Creative work assignment and authority to review production are independent. Publishing has its own workflow.'],
  metrics:{creative_task_count:{field:'total_matching',unit:'tasks',definition:'Tasks in the authorized planning view and selected filters.'},
   awaiting_review:{field:'review.awaiting_review',unit:'tasks',definition:'Tasks in In Review, including blocked tasks.'},
   reviewable_awaiting:{field:'review.reviewable_awaiting',unit:'tasks',definition:'Unblocked In Review tasks the caller has permission to review.'},
   assigned_creative_work:{field:'review.assigned_creative_work',unit:'tasks',definition:'Tasks with the caller as the creative work assignee. No reviewer assignment is implied.'}}},
  queryKinds:['count','list','filter'],authority:'marketing_planner_read',aggregates:'complete_filtered_scope',
  pagination:'Exact filtered count before paging; up to 20 task summaries.',
  unsupported:['Reviewer assignment, publishing outcomes, provider delivery, targets, member rosters and private task bodies are outside this read.']},
});
