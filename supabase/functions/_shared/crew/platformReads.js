import {AssistantError} from '../assistantError.js';
import {collectionRead} from '../assistant/collectionRead.js';
import {readContract,uuid,date,month,page,pick,rowsEvidence,rpcPageEvidence,boundedPeriod} from '../assistant/readContract.js';
import {crewSopKnowledge} from './sopKnowledge.js';
const outlet={outlet_id:uuid};
const paged={queryKinds:['list','count','filter'],aggregates:'source_reported',pagination:'Exact count of matching rows before paging, 20 per page. Any separately labeled summary retains the source scope.'};
// The submission authority admits these labels. Never forward a free-text
// value, contact, employee identity or moderation history to the provider.
const labels=new Set(['Friendly','Helpful','Attentive','Fast','Knowledgeable','Greeting','Response Time','Accuracy',
 'Cleanliness','Product Knowledge','Taste','Portion','Temperature','Presentation','Value','Freshness','Service Speed',
 'Atmosphere','Ordering','Waiting Time','Comfort','Overall Value']);
function feedbackThemes(data){
 const rows=Array.isArray(data.rows)?data.rows.slice(0,20):[];
 const counts=new Map();
 for(const row of rows){
  if(!['crew','food','outlet'].includes(row.scope)||row.scoring_status==='excluded'||row.trust_state==='review_required')continue;
  for(const field of ['positive_tags','improvement_tags']){
   if(!Array.isArray(row[field]))continue;
   for(const label of new Set(row[field].filter(t=>labels.has(t)))){
    const key=[row.scope,field,label].join(' / ');
    counts.set(key,(counts.get(key)||0)+1);
   }
  }
 }
 return {observed_tags:Object.fromEntries(counts),checked:rows.length,
  limitations:'Latest 20 submissions at most. Excluded and review-required entries omitted from tags. Tags can overlap. Missing tags are unknown, never evidence of satisfaction or an individual performance rating.'};
}
export const crewPlatformReads=[
 readContract({
  id:'read_crew_access_status',module_id:'crew_employees',version:2,label:'Crew access status',permission:'crew_employees.view',source:'/crew',
  scope:'Authorized outlet employee registry; access and employment status are separate.',
  description:'Count or list employees by name/code and employment status. Access-state summary covers the unfiltered outlet. No passcodes, phone numbers or grants.',
  properties:{...outlet,page,query:{type:'string',maxLength:80},employment_status:{type:'string',enum:['all','active','resigned','terminated']}},
  normalizeArguments:a=>({query:'',employment_status:'all',...a}),interface:paged,
  rpc:'crew_access_admin_page',arguments:a=>({p_outlet_id:a.outlet_id,p_filters:{query:a.query,employment_status:a.employment_status==='all'?'':a.employment_status},p_page:a.page,p_page_size:20}),
  project:(d,a)=>({...rpcPageEvidence(d.rows.map(r=>({...r,access_state:r.crew_access?.access_state??'not_enabled'})),d.total_count,a.page,['id','full_name','employee_code','employment_status','is_active','access_state']),
   summary:pick(d.summary,['active','locked','not_enabled']),summary_scope:'All scoped outlet records before the requested filters.'}),
 }),
 readContract({id:'read_crew_feedback_summary',periodMeasure:'summary.total_feedback',calendarMonthArgument:'period',version:2,interface:{aggregates:'source_reported',
  semantics:{entities:['customer feedback','guest experience'],time:'Submission month selected at this outlet.',
   relationships:['A submission may have several tags. An included score applies only to eligible Crew feedback.'],
   metrics:{submissions:{field:'summary.total_feedback',unit:'submissions',definition:'Recorded submissions before moderation and scoring exclusions.'}},
   analysis_relationships:{guest_experience:{
    title:'Service themes and operational records',terms:['guests flag','guest concerns','customer comments','feedback themes','service complaints','customer complaints','customer experience','guest experience','guest feedback','guest concerns','service quality'],
    definition:'Structured guest-selected labels are observations, separate from scored feedback and operational proof.',grain:'Outlet × submission month and bounded labels',dimensions:['outlet','submission_month','scope','tag'],
    time_basis:'Submission date may differ from visit and task dates.',basis:'guest_selected_tags',
    dependencies:[{operation:'read_crew_published_sop',role:'Published service standards',join:'Same authorized outlet and procedure. Check effective version.'},
     {operation:'read_crew_task_snapshot',role:'Operational follow-through',join:'Check matching business dates and assignment state independently.'},
     {operation:'read_crew_attendance',role:'Recorded staffing presence',join:'Compare compatible dates only. Never attribute a submission to an employee.'}],
    limitations:'Latest tags do not establish prevalence or cause. No customer identities, comments or disciplinary conclusions.',
   }}}},discoveryTerms:['customer feedback','guest feedback','customer complaints','customer satisfaction','顾客反馈'],module_id:'crew_customer_feedback',label:'Customer feedback summary',permission:'crew_feedback.view',source:'/crew',scope:'Authorized outlet and month; aggregate only, no customer contacts or feedback bodies',
  // A published standard cannot supply an observed customer theme.
  requiresQualification:items=>items.some(e=>e.capability==='read_crew_feedback_summary')&&items.some(e=>e.knowledge),
  authoritativeSummary:e=>Number.isSafeInteger(e.summary?.total_feedback),
  formatEvidence:e=>Number.isSafeInteger(e.summary?.total_feedback)?[e.resolved_scope?.outlet?.name,e.requested_scope.period,e.summary.total_feedback+' submissions',(e.summary.review_required_feedback??'Unknown')+' Crew submissions awaiting review',
   ...Object.entries(e.observed_tags||{}).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([label,n])=>label.replace('improvement_tags','needs improvement').replace('positive_tags','positive')+' '+n),
   'Tags overlap and cover at most the latest '+(e.checked??20)+' submissions, excluding flagged entries.',
   Object.keys(e.observed_tags||{}).some(k=>k.includes('improvement_tags'))?'Check these concerns against dated task records and the effective standard. Tags alone cannot establish a breach.':'Absence of a concern in this sample does not establish satisfaction.'].filter(Boolean).join(' · '):null,description:'Read canonical feedback counts, trust categories and sampled guest-selected themes. No attribution, moderation or follow-up.',properties:{outlet_id:uuid,period:{...month,description:'First day of the requested submission month, YYYY-MM-01.'}},rpc:'crew_feedback_admin_page',arguments:a=>({p_outlet_id:a.outlet_id,p_period:a.period,p_filters:{},p_page:1,p_page_size:20}),project:d=>({...feedbackThemes(d),summary:pick(d.summary,['total_feedback','crew_feedback','food_feedback','outlet_feedback','included_feedback','review_required_feedback','positive_feedback','needs_improvement_feedback','excluded_feedback'])})}),
 collectionRead({id:'read_crew_roster',discoveryTerms:['planned shifts','scheduled shifts','duty roster','shift coverage','rota'],
  analysisRelationships:{shift_presence:{
   title:'Shift coverage and recorded presence',terms:['planned shifts','roster gaps','staffing gap','scheduled shifts','no-show','no shows','shift coverage'],
   definition:'A roster entry is a schedule record. Verified presence and approved leave require separate evidence.',
   grain:'Outlet × employee × roster date',dimensions:['outlet','roster_date','employee'],time_basis:'Same business dates, including overnight shifts.',basis:'scheduled_entries',
   dependencies:[{operation:'read_crew_attendance',role:'Observed time records',join:'Match outlet, employee and roster day. Confirm status.'},
    {operation:'read_crew_leave',role:'Leave approvals',join:'Same employee and overlapping approved dates.'}],
   limitations:'Missing time entries do not establish an absence. Check roster types, coverage and leave before any assertion.'}},
  module_id:'crew_roster',label:'Duty roster assignments',permission:'crew_roster.view',source:'/crew',scope:'Authorized outlet; requested dates',description:'Read saved roster assignments from canonical roster read model. No publication or schedule mutation.',properties:{outlet_id:uuid,from:date,to:date},check:boundedPeriod,rpc:'list_duty_roster_read_model',arguments:a=>({p_outlet_id:a.outlet_id,p_start_date:a.from,p_end_date:a.to}),
  records:d=>d.map(row=>({...row,shift_name:row.shift_template?.name,entry_type:row.entry_type})),
  fields:['id','outlet_id','employee_id','roster_date','shift_template','status','start_time','end_time','entry_type','shift_name'],
  filters:{shift_name:['shift_name'],entry_type:['entry_type']},
  sortBy:[{key:'roster_date'},{key:'employee_id'},{key:'id'}],
  metric:{unit:'roster entries',definition:'Recorded roster entries matching the outlet, date range and filters. Multiple days for one employee count separately.',time:'Requested roster date range.'},
 }),
 readContract({
  id:'read_crew_attendance',discoveryTerms:['attendance','absenteeism','lateness','late arrivals','attendance issues','timekeeping','kehadiran','出勤'],module_id:'crew_attendance',version:2,label:'Attendance records',permission:'crew_attendance.view',source:'/crew/attendance',
  scope:'Authorized outlet and requested dates; filters apply to attendance rows and their exact count.',
  description:'Read or count attendance rows by recorded position or Admin exception filter. Unfiltered period summary includes distinct employees present. No GPS, device or exception reasons.',
  properties:{...outlet,from:date,to:date,page,position:{type:'string',maxLength:80,nullable:true},
   status:{type:'string',enum:['all','verified','variance','location_exception','incomplete','no_roster']}},
  normalizeArguments:a=>({position:null,status:'all',...a}),check:boundedPeriod,interface:paged,
  rpc:'crew_attendance_admin_page',arguments:a=>({p_outlet_id:a.outlet_id,p_from:a.from,p_to:a.to,p_page:a.page,p_page_size:20,p_filters:{position:a.position??'all',status:a.status}}),
  project:(d,a)=>({...rpcPageEvidence(d.rows,d.total_count,a.page,['id','employee_id','clock_in_at','clock_out_at','status','roster_date','clock_in_variance_minutes']),
   summary:pick(d.summary,['present','variance','exceptions','incomplete','non_working','no_roster','large_variance']),summary_scope:'Outlet and dates, before position and status filters. Present counts distinct employee identities.'}),
 }),
 ...[['read_crew_cash_checkouts','crew_cash_checkout','checkouts',['id','business_date','status','counted_cash','pos_expected_cash','variance','reconciliation_status']],['read_crew_cash_ledger','crew_cash_deposit','ledger',['id','occurred_at','entry_type','activity','amount_in','amount_out','balance']]].map(([id,module,listing,keys])=>readContract({id,module_id:module,label:listing==='ledger'?'Cash deposit ledger':'Cash checkout records',permission:module+'.view',source:'/crew/cash-checkout',scope:'Authorized outlet, requested dates; no payment or approval',description:'Read existing cash '+listing+' evidence. Omits receiver and contact information. Current balances may include dates outside the requested row window.',properties:{...outlet,from:date,to:date,page},check:boundedPeriod,rpc:'crew_cash_admin_page',arguments:a=>({p_outlet_id:a.outlet_id,p_from:a.from,p_to:a.to,p_listing:listing,p_page:a.page,p_page_size:20}),formatEvidence(e){
   if(!Number.isSafeInteger(e.total_matching))return;
   return [e.resolved_scope?.outlet?.name,e.requested_scope.from+' to '+e.requested_scope.to,
    e.total_matching+' matching '+(listing==='ledger'?'deposit ledger entries':'cash checkouts'),
    'Reconciliation needs matched dated handovers. The current outlet balance is outside this period calculation.'].filter(Boolean).join(' · ');
  },interface:{...paged,queryKinds:['list','count'],semantics:{
   entities:[listing],time:listing==='ledger'?'Entry occurrence in requested outlet date range.':'Checkout business dates in the requested outlet range.',
   relationships:['The current whole-outlet balance is independent of this filtered period.'],
   metrics:{records:{field:'total_matching',unit:'records',definition:'Matching '+listing+' rows before pagination. No monetary total or reconciliation is implied.'}},
   analysis_relationships:{cash_controls:{
    title:'Checkout discrepancies and handover',terms:['cash control','cash handover','cash variance','deposit reconciliation'],
    definition:'Compare counted cash with the recorded POS expectation on a checkout. A deposit row is a separate custody event.',grain:'Outlet and dated cash event',dimensions:['outlet','date'],basis:'cash_register',time_basis:'Business date and ledger occurrence can differ.',
    dependencies:[{operation:listing==='ledger'?'read_crew_cash_checkouts':'read_crew_cash_ledger',role:'Counterpart register',join:'Use the same outlet and verify handover references and timing. A shared date is insufficient.'}],
    limitations:'Never infer a bank balance, missing money or staff fault from a variance or unmatched dates.',
   }},
  }},version:2,project:(d,a)=>({...rpcPageEvidence(d.rows,d.total_count,a.page,keys),summary_scope:'Current whole-outlet cash ledger across dates, separate from the filtered rows.',summary:pick(d.summary,['current_balance','available_balance','total_added','total_collected','pending_handover'])})})),
 collectionRead({id:'read_crew_sop_catalogue',module_id:'crew_sop_library',label:'Published SOP catalogue',permission:'crew_sop_library.view',source:'/crew/sop-library',scope:'Authorized outlet; current published SOP metadata only',description:'List published SOP identities and versions for an authorized outlet. Drafts are excluded. Use read_crew_published_sop for actual text.',properties:outlet,rpc:'crew_sop_admin_library',arguments:a=>({p_outlet_id:a.outlet_id}),
  records:d=>d.sops.filter(s=>s.status==='published').map(s=>({...s,versions:s.versions.filter(v=>v.status==='published').map(v=>pick(v,['id','version','effective_date','published_at']))})),
  fields:['id','title','summary','outlet_id','category','versions'],
  filters:{title:['title'],category:['category']},
  sortBy:[{key:'title'},{key:'id'}],
  metric:{unit:'published SOPs',definition:'One published SOP identity per matching catalogue entry, independent of the number of revisions.',time:'Current published catalogue. Document retrieval verifies the effective version separately.'},
 }),
 crewSopKnowledge,
 readContract({
  id:'read_crew_reward_cycles',module_id:'crew_reward',version:2,label:'Reward cycle status',permission:'crew_reward.view',source:'/crew/reward',
  scope:'Authorized outlet and requested calendar month; selected cycle metadata only',
  description:'Read the recorded reward cycle for the requested month with participant and qualified counts. No individual pay, calculation, finalization or payments.',
  properties:{...outlet,month},rpc:'crew_reward_admin_data',arguments:a=>({p_outlet_id:a.outlet_id,p_period:a.month}),
  interface:{queryKinds:['list','count','detail'],authority:'crew_reward_admin_data',aggregates:'complete_filtered_scope',
   pagination:'Only the selected outlet and month. Zero matching cycles does not imply zero qualifying employees.'},
  project(d,a){
   if(!Array.isArray(d.cycles))throw new AssistantError('business_read_unavailable',503);
   const matching=d.cycles.filter(c=>c.period_start===a.month);
   return {...rowsEvidence(matching,['id','period_start','status','participant_count','qualified_count']),total_matching:matching.length,aggregate_complete:true};
  },
 }),
 collectionRead({id:'read_crew_skill_requirements',module_id:'crew_growth',related_module_ids:['crew_growth_skills'],label:'Skill requirements',permission:'crew_growth.view',source:'/crew/growth',scope:'Authorized outlet; skill definitions, not employee scoring',description:'Read skill definitions, requirements version and certification rules; no employee evaluations.',properties:outlet,rpc:'crew_growth_admin_data',arguments:a=>({p_outlet_id:a.outlet_id}),
  analysisRelationships:{skill_coverage:{
   title:'Skill requirements and deployment',terms:['training readiness','skill gaps','required skills','certification requirements'],
   definition:'Current required skills define a standard. They do not count certified or available staff.',grain:'Outlet and skill version',dimensions:['outlet','category','status'],basis:'skill_definitions',time_basis:'Current version and validity, separate from dated shifts.',
   dependencies:[{operation:'read_crew_sop_catalogue',role:'Published standards',join:'Verify the same outlet, task and effective version.'},
    {operation:'read_crew_roster',role:'Scheduled work',join:'Use matching outlet and dates. A planned shift does not prove qualification.'}],
   limitations:'Actual skill gaps require verified assignments and valid employee certification. Do not infer individual competence.',
  }},
  boundArguments(a,text){
   const result={};
   if(a.status&&!['active','inactive'].includes(a.status.toLowerCase())&&!/\bstatus\b/iu.test(text))result.status=null;
   if(a.mode==='summary'&&/\b(?:which|methods?|what skills|list)\b/iu.test(text))Object.assign(result,{mode:'list',page:1});
   return result;
  },
  decorate:(_data,_args,matched)=>{
   const methods={};
   for(const row of matched){
    const key=['learning','manager_review','manual','learning_and_review'].includes(row.certification_method)?row.certification_method:'unspecified';
    methods[key]=(methods[key]||0)+1;
   }
   return {certification_methods:methods};
  },
  authoritativeSummary:e=>Boolean(e.certification_methods),
  discoveryTerms:['certified skills','skills','certification','training requirements','qualified staff'],
  formatEvidence(e){
   if(!Number.isSafeInteger(e.total_matching))return;
   return [e.resolved_scope?.outlet?.name,e.total_matching+' matching skill definitions',
    ...Object.entries(e.certification_methods||{}).map(([method,n])=>method.replaceAll('_',' ')+' '+n),
    ...e.rows.slice(0,10).map(row=>[row.name,row.certification_method?.replaceAll('_',' ')].filter(Boolean).join(' — ')),
    e.rows.length&&e.rows.length<e.total_matching?'Names shown are a sample. Method totals cover all matching definitions.':null,
    'Definitions alone do not verify anyone’s qualification.'].filter(Boolean).join(' · ');
  },
  records:d=>d.skills,
  fields:['id','name','category','description','status','certification_method','validity_months','requirements_version','updated_at'],
  filters:{name:['name'],category:['category'],status:['status']},
  sortBy:[{key:'name'},{key:'id'}],
  metric:{unit:'skill definitions',definition:'Matching skill definitions registered at the selected outlet. This count does not measure employees or certifications.',time:'Current definition and requirements version.'},
 }),
 readContract({id:'read_crew_team_review_summary',calendarMonthArgument:'month',
  interface:{aggregates:'source_reported',semantics:{entities:['team reviews'],time:'Selected outlet review month and its review window.',
   relationships:['Eligibility and submissions are separate populations.'],
   metrics:{received:{field:'summary.reviews_received',unit:'reviews',definition:'Reviews received in this outlet review cycle, not distinct reviewers or ratings.'}},
   analysis_relationships:{review_coverage:{
    title:'Review cycle and scheduled workforce',terms:['review completeness','team review coverage','team reviews','review window'],
    definition:'Check the window and owner-reported readiness before escalating incomplete reviews.',grain:'Outlet and review month',dimensions:['outlet','month'],basis:'team_review_window',time_basis:'Selected review period. Window close can fall in a different month.',
    dependencies:[{operation:'read_crew_skill_requirements',role:'Required skills',join:'Current requirements at the outlet, separate from individual certificates and historical eligibility.'},
     {operation:'read_crew_roster',role:'Scheduled shifts',join:'Same outlet and review period. Roster presence does not determine eligibility.'}],
    limitations:'Do not divide reviews by crew, infer opinion, or attribute an outstanding review to an employee.',
   }}}},
  formatEvidence(e){
   const s=e.summary;
   if(!Number.isSafeInteger(s?.eligible_crew)||!Number.isSafeInteger(s.reviews_received))return;
   return [e.resolved_scope?.outlet?.name,e.requested_scope.month,s.eligible_crew+' eligible crew',s.reviews_received+' reviews received',
    'A review count cannot verify a skill certificate.'].filter(Boolean).join(' · ');
  },
  module_id:'crew_team_review',label:'Team review completeness',permission:'crew_performance.review',source:'/crew/team-review',scope:'Authorized outlet and month; aggregate review completeness only',description:'Read team-review window and aggregate counts. Does not return individual comments, submit reviews or calculate scores.',properties:{...outlet,month},rpc:'crew_team_review_admin',arguments:a=>({p_outlet_id:a.outlet_id,p_period:a.month}),project:d=>({period_start:d.period_start,window:pick(d.window,['opens_at','closes_at','status','frozen']),summary:pick(d.summary,['eligible_crew','reviews_received','ready','admin_required'])})}),
];
