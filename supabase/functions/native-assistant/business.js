import {formatGroups,groupRecords,periodDeltas,requestedGrouping,resourceProfile} from '../_shared/assistant/resourceAnalysis.js';
import {discoverSemanticTopics,semanticTopics,matchSemanticTopic} from '../_shared/assistant/semanticDiscovery.js';
import {companyScope,createInvestigationScope,scopeConflict} from './investigationScope.js';
import {resumeScopedTask} from './taskResume.js';
import {queryDiscoveryTools,isQueryEnvelope,queryEnvelopeArguments,discoverQueries,excludeCompetingQueries,identifyReadOwner,namedReadSources,declaredReadName} from '../_shared/assistant/queryDiscovery.js';
import {employeeDirectoryRead,resolveDirectoryEmployee} from '../_shared/people/employeeDirectoryRead.js';
import {restaurantGapReads} from '../_shared/restaurant/gapReads.js';
import {financeGapReads} from '../_shared/finance/gapReads.js';
import {peopleGapReads} from '../_shared/people/gapReads.js';
import {crewGapReads} from '../_shared/crew/gapReads.js';
import {factoryGapReads} from '../_shared/factory/gapReads.js';
import {marketingGapReads} from '../_shared/marketing/gapReads.js';
import {restaurantCatalogueReads} from '../_shared/restaurant/catalogueReads.js';
import {assetCatalogueRead} from '../_shared/restaurant/assetCatalogueRead.js';
import {peopleCatalogueReads} from '../_shared/people/catalogueReads.js';
import {factoryCatalogueReads} from '../_shared/factory/catalogueReads.js';
import {factoryPlatformReads} from '../_shared/factory/platformReads.js';
import {crewPlatformReads} from '../_shared/crew/platformReads.js';
import {marketingPlatformReads} from '../_shared/marketing/platformReads.js';
import {peoplePlatformReads} from '../_shared/people/platformReads.js';
import {financePlatformReads} from '../_shared/finance/platformReads.js';
import {draftAction,captionAction} from '../_shared/marketing/draftAction.js';
import {plannerRead} from '../_shared/marketing/plannerRead.js';
import {reportRead} from '../_shared/finance/reportRead.js';
import {leaveRead} from '../_shared/crew/leaveRead.js';
import {employmentRead} from '../_shared/people/employmentRead.js';
import {cleaningRead} from '../_shared/factory/cleaningRead.js';
import {createDataGateway,gatewayAmounts,isGatewayTool} from './dataGateway.js';
import {AssistantError} from '../_shared/assistantError.js';
import {finishedGoodsRead} from '../_shared/factory/finishedGoodsRead.js';
import {asksWorkflow,workflowKnowledge} from '../_shared/assistant/workflowGuidance.js';
import {systemGuidance} from '../_shared/assistant/systemGuidance.js';
import {entityKey,namedOutlets,outletDirectory,resolveBrand,resolveOutlet} from '../_shared/assistant/entityResolution.js';
import {invalidArgument,permitted} from '../_shared/assistant/readContract.js';
import {operationalAnalysis,verifiedAnswerAmounts,verifyReadEvidence} from '../_shared/assistant/evidence.js';
import {affirmedOutlet,asksForAnalysis,businessReplyLanguage,confirmedOutlet,continuedPage,correctedOutletWording,outcomeFor,outletContinuation,pageRequest,previousBusinessResult,previousNamedTurn,sourcedResultSummary} from './businessQuery.js';

// Composition of implemented module contracts, not a permission or grant store.
// Discovery never makes a module executable. ACTION tools create previews only.
export const operations = [employeeDirectoryRead,...restaurantGapReads,...peopleGapReads,...financeGapReads,...marketingGapReads,...factoryGapReads,...crewGapReads,finishedGoodsRead,cleaningRead,employmentRead,leaveRead,reportRead,plannerRead,draftAction,captionAction,...factoryPlatformReads,...crewPlatformReads,...marketingPlatformReads,...peoplePlatformReads,...factoryCatalogueReads,...peopleCatalogueReads,...restaurantCatalogueReads,assetCatalogueRead,...financePlatformReads];
const queryOperations=[...operations,systemGuidance];
const guideAvailable=(config,access)=>config.enabled===true&&access.admin===true;
export function assistantQuery(id){const operation=queryOperations.find(item=>item.id===id);if(!operation)throw new AssistantError('tool_not_allowed',403);return operation;}
export function validateBusinessArguments(id,args){
 if(isQueryEnvelope(id)){const parsed=queryEnvelopeArguments(id,args);if(id==='run_business_query')assistantQuery(parsed.operation);return parsed;}
 return assistantQuery(id).validate(args);
}
export function capabilityConnected(config,id){return config.capability_connections?.[id]===true;}
export function businessOperation(id){const operation=operations.find(item=>item.id===id);if(!operation)throw new AssistantError('tool_not_allowed',403);return operation;}
export function businessToolIdentity(tool, args) {
 const id = tool === 'run_business_query' ? args?.operation : isGatewayTool(tool)?args?.dataset:tool;
 const operation = queryOperations.find(item => item.id === id);
 if (operation) return { operation: operation.id, operation_label: operation.label };
 if(isGatewayTool(tool))return {operation:tool,operation_label:'FeedX dataset gateway'};
 if (tool === 'find_business_queries') return { operation: tool, operation_label: 'FeedX query discovery' };
 return {};
}
export function businessToolArgumentShape(tool, args) {
 const id = businessToolIdentity(tool, args).operation;
 const parameters = queryOperations.find(item => item.id === id)?.tool.parameters
  || queryDiscoveryTools.find(item => item.name === id)?.parameters;
 if (!parameters) return {};
 if(isGatewayTool(tool))return {};
 let inner = args;
 if (tool === 'run_business_query') {
  try { inner = queryEnvelopeArguments(tool, args).args; } catch { return {}; }
 }
 if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return {};
 const keys = Object.keys(inner);
 return {
  fields: keys.filter(key => Object.hasOwn(parameters.properties, key)),
  unsupported_field_count: keys.filter(key => !Object.hasOwn(parameters.properties, key)).length,
  ...(parameters.properties.mode?.enum?.includes(inner.mode) ? {mode:inner.mode} : {}),
 };
}
export function businessCapabilities(config,access){
 return operations.map(operation=>({id:operation.id,module_id:operation.module_id,related_module_ids:operation.related_module_ids||[],kind:operation.kind,version:operation.version,
  label:operation.label,scope:operation.scope,permission:operation.permission,query:operation.moduleInterface?.query,policy_group:operation.policyGroup||null,
  ...(operation.knowledge?{knowledge:{...operation.moduleInterface.knowledge,availability:!capabilityConnected(config,operation.id)?'disabled':
   operation.authorized(access)&&(operation.knowledge.additional_permissions||[]).every(permission=>access.permissions?.[permission]===true)?'live_source':'denied'}}:{}),
  connection_enabled:capabilityConnected(config,operation.id),test_supported:operation.kind==='READ',test_parameters:operation.kind==='READ'?operation.tool.parameters.properties:undefined,
  ai_execution_enabled:operation.kind==='ACTION'?config.ai_action_authorizations?.[operation.id]===true:undefined,
  availability:!capabilityConnected(config,operation.id)||operation.kind==='ACTION'&&config.ai_action_authorizations?.[operation.id]!==true?'disabled':operation.authorized(access)&&
   (operation.retainedPermissions||[]).every(permission=>access.permissions?.[permission]===true)?'connected':'denied'}));
}
export function queryTool(operation){
 if(operation.kind!=='READ')return operation.tool;
 const parameters=operation.tool.parameters;
 if(operation.workspaceMonthScope){
  const {organization_id,brand_id,...fields}=parameters.properties;
  const name={type:['string','null'],maxLength:120};
  const properties={...fields,brand_name:{...name,description:'Exact Brand explicitly named by the user. Otherwise pass null for the authorized workspace scope. A workspace, team, unclear word, or guessed translation is not a Brand.'}};
  return {...operation.tool,parameters:{...parameters,properties,required:Object.keys(properties)}};
 }
 const extra={};
 if(parameters.properties.outlet_id&&!parameters.properties.outlet_name)extra.outlet_name={type:['string','null'],maxLength:120,description:'Exact human-supplied outlet name/code, or null. Use null for a required outlet_id only when providing this name.'};
 if(parameters.properties.brand_id&&!parameters.properties.brand_name)extra.brand_name={type:['string','null'],maxLength:120,description:'Exact human-supplied Brand name, or null.'};
 if(operation.employeeNameLookup)extra.employee_name={type:['string','null'],maxLength:80,description:'Exact employee name or code from the user. Supply a null employee_id when using the name.'};
 if(!Object.keys(extra).length)return operation.tool;
 const properties={...parameters.properties,...extra};
 for(const field of ['outlet','brand','employee']){
  const id=properties[field+'_id'];
  if(extra[field+'_name']&&id.type==='string')properties[field+'_id']={...id,type:['string','null']};
 }
 if(extra.brand_name&&properties.organization_id?.type==='string')properties.organization_id={...properties.organization_id,type:['string','null']};
 return {...operation.tool,parameters:{...parameters,properties,required:Object.keys(properties)}};
}

const domainOf=operation=>{
 const root=operation.moduleInterface?.source?.split('/')[1];
 return ['operations','sales-purchase','inventory'].includes(root)?'restaurant':root||null;
};
export function createBusinessDispatcher({caller,config,access,readFactory,loadConfig,sessionId,evidenceAccess}={}){
 const capabilities=businessCapabilities(config||{},access||{});
 const withGuide=(base,current)=>guideAvailable(current,access||{})?[...base,{id:systemGuidance.id,availability:'connected'}]:base;
 const indexed=withGuide(capabilities,config||{});
 const intended=prompt=>queryOperations.filter(operation=>typeof prompt==='string'&&operation.queryIntent?.(prompt));
 const queryClauses=prompt=>prompt.split(/\s*[,，]?\s*(?:[;；?？。]|\b(?:and|also|then|separately|serta|dan)\b|另外|以及|并且|並且|同时|同時)\s*/iu).map(s=>s.trim()).filter(Boolean);
 const measureListOwner=(prompt,matches,clauses)=>{
  const owners=matches.filter(op=>op.ownsMeasureList?.(prompt,clauses,matches.filter(other=>other!==op).map(other=>other.id)));
  return owners.length===1?owners[0]:null;
 };
 const planned=prompt=>{
  const matches=intended(prompt);
  if(matches.length>1)return measureListOwner(prompt,matches,queryClauses(prompt));
  if(matches.length!==1)return null;
  if(matches[0].ownsMeasureList){
   const clauses=queryClauses(prompt);
   if(clauses.length>1&&!matches[0].ownsMeasureList(prompt,clauses,[]))return null;
  }
  const compound=/\b(?:also|separately|then|and what|and how|and which|serta)\b|另外|以及|并且|並且|同时|同時/iu.test(prompt);
  if(compound&&discoveryRows(queryOperations,indexed,{search:prompt.slice(0,240),page:1}).operations.some(other=>other.operation!==matches[0].id))return null;
  return matches[0];
 };
 const permittedSources=available=>new Set(available.filter(c=>c.availability==='connected'&&c.knowledge?.availability!=='denied').map(c=>c.id));
 const discoveryRows=(ops,available,params)=>discoverQueries(ops.map(operation=>({...operation,tool:queryTool(operation)})),
  available.filter(c=>c.knowledge?.availability!=='denied'),params);
 function resources(ops,available,params){
  const allowed=permittedSources(available);
  const result=discoveryRows(ops,available,params);
  result.operations=result.operations.map(row=>{
   const op=assistantQuery(row.operation);
   return {...row,resource:resourceProfile(op)};
  });
  if(!result.operations.length&&!result.requested_query_unavailable&&params.page===1)result.authorized_resources=ops.filter(op=>op.kind==='READ'&&allowed.has(op.id)).map(op=>op.id);
  // Exact lookups describe the owner, including optional, permitted paths.
  const exact=ops.find(op=>op.id===params.search&&op.kind==='READ'&&allowed.has(op.id));
  if(exact){
   const topics=semanticTopics(exact).map(({key,formula,basis,dependencies})=>({owner:exact.id,key,formula,basis,
    dependencies:dependencies.map(({operation,role,join})=>({role,join,...allowed.has(operation)?{operation}:{}}))}));
   if(topics.length)result.analysis_contracts=topics;
  }
  return result;
 }
 const policyBlockedResource=(prompt,current=config)=>{
  const named=queryOperations.filter(op=>op.kind==='READ'&&declaredReadName(op,prompt));
  if(named.length!==1)return null;
  const [owner]=named;
  return owner.authorized(access||{})&&(owner.retainedPermissions||[]).every(p=>access?.permissions?.[p]===true)&&
   !capabilityConnected(current||{},owner.id)?owner:null;
 };
 const planFor=operation=>{
  if(!operation)return null;
  const availability=indexed.find(item=>item.id===operation.id)?.availability;
  return {operation:operation.id,tool:availability==='connected'?queryTool(operation):null,
   unavailableCode:availability==='denied'?operation.deniedCode:'capability_disconnected'};
 };
 // A narrower scope is a new question. Only the owner can declare one and only
 // currently discoverable READs may be offered. Never execute it as a fallback.
 function unavailableDiscovery(plan,available,prompt){
  const requested=assistantQuery(plan.operation);
  const permissionState=available.find(row=>row.id===plan.operation)?.availability;
  const error=permissionState==='disabled'?'capability_disconnected':'business_read_denied';
  const language=businessReplyLanguage(prompt);
  const options=(requested.narrowerReads?.[plan.intent]||[]).flatMap(id=>{
   const entry=available.find(row=>row.id===id&&row.kind==='READ'&&row.availability==='connected');
   if(!entry)return [];
   const target=assistantQuery(id);
   return [{operation:id,label:entry.label,scope:entry.scope,offer:target.narrowerOffer?.[language]}];
  });
  const offer=options.length===1?options[0].offer:null;
  return {discovery_only:true,not_business_evidence:true,requested_query_unavailable:true,error,total_operations:0,
   page:1,has_more:false,preferred_operation:null,operations:[],narrower_reads:options,
   next_step:{kind:options.length?'offer_narrower_scope':'report_unavailable'},
   ...(offer?{answer_hint:offer}:{}),
   instruction:'The requested scope is unavailable with current access. Only offer a listed narrower scope for a new request. Do not call it automatically, substitute another metric or infer that all business sources are unavailable.'};
 }
 // A coordinated question can name several owners. Keep each clause with its own
 // authority and filters. A list of outlets or two dates alone is not a new read.
 let lastGoalPrompt, lastGoal;
 function planGoal(prompt){
  if(asksWorkflow(prompt))return null;
  if(typeof prompt!=='string'||!prompt.trim())return null;
  if(lastGoalPrompt===prompt)return lastGoal;
  lastGoalPrompt=prompt;
  lastGoal=null;
  const clauses=queryClauses(prompt);
  if(clauses.length<2||clauses.length>5)return null;
  if(measureListOwner(prompt,intended(prompt),clauses))return null;
  const steps=[];
  for(const wording of clauses){
   const matches=intended(wording);
   const explicit=matches.length===1?matches[0]:null;
   const result=discoveryRows(queryOperations.filter(op=>op.kind!=='ACTION'),indexed,{search:wording.slice(0,240),page:1});
   // A compound plan only coordinates independently identified reads. Keep open
   // discovery for ambiguous or unsupported clauses rather than forcing a substitute.
   const preferred=result.preferred_operation||(result.total_operations===1?result.operations[0].operation:null);
   const operation=explicit||(preferred?assistantQuery(preferred):null);
   if(!operation&&steps.length&&/^(?:(?:please|briefly)\s+)*(?:recommend|suggest|give (?:one|a) (?:recommendation|next check)|cadangkan|建议|建議)/iu.test(wording)&&!result.total_operations)continue;
   if(!operation||steps.some(step=>step.operation===operation.id))return null;
   const prior=steps.at(-1);
   const sameOutlet=prior&&operation.tool.parameters.properties.outlet_id&&
    assistantQuery(prior.operation).tool.parameters.properties.outlet_id&&
    (outletContinuation(wording)||/\b(?:there|at that location|di sana)\b|在那[里裡]|那[家間]店/iu.test(wording));
   steps.push({...planFor(operation),wording,intent:operation.queryIntent?.(wording),...(sameOutlet?{outletWording:prior.outletWording||prior.wording}:{})});
  }
  if(steps.length>=2&&steps.length<=4)lastGoal=steps;
  return lastGoal;
 }
 async function planTurn(prompt,history,signal,{textPages=false}={}){
  if(!prompt)return null;
  if(asksWorkflow(prompt)||planGoal(prompt))return null;
  const textPage=textPages?await finishedGoodsRead.planTextPage(prompt,history):null;
  if(textPage)return {...planFor(finishedGoodsRead),textPage};
  // Page-only turns reuse an exact authorized query, never a guessed or mixed one.
  if(pageRequest(prompt)){
   const page=continuedPage(prompt,await history?.(),id=>operations.find(op=>op.id===id));
   if(page.pagination_reply)return page;
   return {...planFor(assistantQuery(page.operation)),page};
  }
  const operation=planned(prompt);
  if(operation&&(!asksForAnalysis(prompt)||operation.resolveAnalyticalQuery))return {...planFor(operation),intent:operation.queryIntent(prompt),wording:prompt};
  if(asksForAnalysis(prompt))return null;
  // Domain-owned follow-ups may constrain the most recent successful scope.
  if(history){
   const previous=previousBusinessResult(await history());
   const prior=operations.find(op=>op.id===previous?.capability);
   const followUp=prior?.followUp?.(prompt,previous);
   if(followUp)return {...planFor(prior),followUp};
   const intent=prior?.contextualIntent?.(prompt,previous);
   if(intent)return {...planFor(prior),intent,contextualOutlet:previous.outlet.id};
  }
  const resume=await resumeScopedTask({prompt,history,planned,operationFor:id=>operations.find(op=>op.id===id),caller,signal});
  return resume?{...planFor(resume.owner),intent:resume.owner.queryIntent?.(resume.wording),wording:resume.wording,
   outlet:resume.outlet,resumeArguments:resume.args,scopePending:!resume.outlet}:null;
 }
 async function resolveTurnScope(operation,plan,prompt,history,signal){
  if(plan?.resumeArguments)return {named:plan.outlet?[plan.outlet]:[],inherited:null};
  const wording=correctedOutletWording(prompt);
  const directory=plan&&prompt&&!plan.outlet?await outletDirectory(caller,signal):[];
  let named=plan?.outlet?[plan.outlet]:namedOutlets(directory,wording);
  if(!named.length&&plan?.outletWording){
   return {named:namedOutlets(directory,correctedOutletWording(plan.outletWording)),inherited:null};
  }
  const inherited=plan?.contextualOutlet||null;
  if(named.length||!history||!outletContinuation(prompt)&&!affirmedOutlet(prompt))return {named,inherited};
  const prior=await history();
  // A confirmed adjacent name takes priority over older saved results.
  if(plan&&affirmedOutlet(prompt)){
   const pending=previousNamedTurn(prior);
   if(pending)named=namedOutlets(directory,correctedOutletWording(pending));
   if(named.length)return {named,inherited:null};
  }
  const domain=domainOf(operation);
  return {named,inherited:confirmedOutlet(prior,operation.id,domain==='restaurant'?domain:null)};
 }
 function turnArguments(operation,plan,prompt,named,outletId){
  const defaults=plan.resumeArguments||operation.prepareArguments?.(plan.wording||prompt);
  if(!defaults)return null;
  if(outletId)return {...defaults,outlet_id:outletId,outlet_name:null,...defaults.outlet_scope?{outlet_scope:'named',outlet_names:[]}:{}};
  if(named.length===1)return {...defaults,outlet_name:named[0].name,outlet_id:null,...defaults.outlet_scope?{outlet_scope:'named',outlet_names:[]}:{}};
  if(named.length>1&&defaults.outlet_scope&&named.length<=12)return {...defaults,outlet_scope:'each_outlet',outlet_names:named.map(outlet=>outlet.name)};
  if(!named.length&&defaults.outlet_scope&&!outletContinuation(prompt)&&
   (defaults.outlet_scope==='each_outlet'||!/\b(?:at|for|in|di)\s+|在|门店|門店/iu.test(prompt)))return defaults;
  return null;
 }
 function groundedRecommendation(evidences,prompt,goal){
  if(!asksForAnalysis(prompt)||!evidences.length||evidences.some(e=>!e?.capability||e.no_evidence||e.not_business_evidence||outcomeFor(e)!=='SUCCESS'))return null;
  const language=/\p{Script=Han}/u.test(prompt)?'zh':/\b(?:berapa|semak|perbelanjaan|kos|cadang(?:an|kan)?|mengapa|kenapa)\b/iu.test(prompt)?'ms':'en';
  const facts=[],checks=[];
  for(const evidence of evidences){
   const owner=assistantQuery(evidence.capability);
   if(owner.kind!=='READ'||evidence.version!==owner.moduleInterface.evidence_version||evidence.source!==owner.moduleInterface.source)return null;
   const wording=goal?.find(step=>step.operation===owner.id)?.wording||prompt;
   const formatted=owner.format?.(evidence,wording);
   if(!formatted)return null;
   facts.push(formatted);
   const check=owner.nextCheck?.(evidence,language);
   if(check&&!checks.includes(check))checks.push(check);
  }
  // A comparative question also needs the actual compared values and change.
  // The monetary comparison formatter retains ownership of those answers.
  if(!checks.length||operationalAnalysis(evidences,assistantQuery)?.comparisons.length)return null;
  return [...facts,...checks].join('\n');
 }
 const currentCapabilities=async()=>businessCapabilities(loadConfig?await loadConfig():config||{},access||{});
 const dispatcher={
  capabilities,
  guidance_sources:guideAvailable(config||{},access||{})?[{id:systemGuidance.id,module_id:systemGuidance.module_id,...systemGuidance.knowledge,availability:'live_source',retrieval:'current_release'}]:[],
  tools:(()=>{const offered=queryOperations.filter(operation=>indexed.find(item=>item.id===operation.id)?.availability==='connected');return offered.length>8?queryDiscoveryTools:offered.map(queryTool);})(),
  policyBlockedResource,
  workspaceRead(prompt){
   const reads=queryOperations.filter(op=>op.kind==='READ');
   const operation=discoveryRows(reads,indexed,{search:prompt.slice(0,240),page:1}).preferred_operation;
   const owner=operation&&assistantQuery(operation);
   return owner?.workspaceMonthScope?queryTool(owner):null;
  },
  voiceDiscoveryHint(prompt){
   const reads=queryOperations.filter(op=>op.kind==='READ');
   return discoveryRows(reads,indexed,{search:prompt.slice(0,240),page:1}).preferred_operation;
  },
  voiceTools(){
   const allowed=permittedSources(indexed);
   const reads=queryOperations.filter(operation=>operation.kind==='READ'&&allowed.has(operation.id));
   if(reads.length>0&&reads.length<=12){
    const direct=reads.filter(operation=>!operation.workspaceMonthScope);
    return direct.length===reads.length?direct.map(queryTool):[...direct.map(queryTool),...queryDiscoveryTools];
   }
   // Keep common entity resolution immediately available. The same authorized
   // discovery and READ envelope cover the rest of a large catalogue.
   const directories=new Set(['read_outlet_directory','read_employee_directory','read_platform_brands','read_legal_entities']);
   return [...reads.filter(operation=>directories.has(operation.id)).map(queryTool),...queryDiscoveryTools];
  },
  async voiceVocabulary(signal){
   const available=permittedSources(indexed);
   const authorizedReads=queryOperations.filter(operation=>operation.kind==='READ'&&available.has(operation.id));
   const terms=authorizedReads.flatMap(operation=>operation.transcriptionTerms||[]);
   const sources=authorizedReads.filter(operation=>operation.voiceVocabulary).slice(0,7);
   const deadline=AbortSignal.any([AbortSignal.timeout(1400),...(signal?[signal]:[])]);
   const results=await Promise.allSettled(sources.map(operation=>this.execute(operation.id,{mode:'list',page:1},deadline,{adaptive:true})));
   // Only publish vocabulary fields that each authorized owner explicitly declared.
   // Interleave sources so an outlet or supplier catalogue cannot consume the prompt.
   const rows=results.map((result,index)=>result.status==='fulfilled'?
    (result.value.rows||[]).slice(0,8).map(row=>sources[index].voiceVocabulary
     .flatMap(field=>row[field]||[]).filter(name=>typeof name==='string'&&name.length<=72&&
      /^[\p{L}\p{M}\p{N} .&'’()_-]+$/u.test(name)&&name.trim()).map(name=>name.trim())):[]);
   return [...new Set([...terms,...Array.from({length:8},(_,index)=>rows.flatMap(list=>list[index]||[])).flat()])];
  },
  analyze(evidences){
   const analysis=operationalAnalysis(evidences,assistantQuery);
   const deltas=periodDeltas(evidences,assistantQuery);
   return deltas.length?{...analysis,period_deltas:deltas}:analysis;
  },
  supportingChecks(items,prompt,outlets=[]){
   if(!items.length)return [];
   const owners=new Set(items.map(e=>assistantQuery(e.capability)).filter(op=>op.supportingChecks));
   const support=[...owners].flatMap(op=>op.supportingChecks(items.filter(e=>e.capability===op.id),items,prompt));
   const remaining=[];
   for(const item of items){
    const {outlet,period}=item.resolved_scope||{};
    if(!outlet||!outlets.some(row=>row.id===outlet.id))continue;
    for(const next of outlets){
     const covered=items.some(e=>e.capability===item.capability&&e.resolved_scope?.outlet?.id===next.id&&
      e.resolved_scope?.period?.from===period?.from&&e.resolved_scope?.period?.to===period?.to);
     if(!covered&&!remaining.some(e=>e.operation===item.capability&&e.outlet_name===next.name&&e.month===period?.from))
      remaining.push({operation:item.capability,requirement:'Compare the same requested measure for the other outlet',
       outlet_name:next.name,month:period?.from,scope_coverage:true});
    }
   }
   return [...support,...remaining];
  },
  groundedRecommendation,
  reviewPriorities(items){
   // Only owner-projected observations can suggest checks. Never compare unlike counts.
   const signals=new Map();
   items.forEach((item,i)=>{
    const owner=assistantQuery(item.capability);
    const signal=owner.reviewSignal?.(item);
    if(signal&&!signals.has(owner.id))signals.set(owner.id,{...signal,index:i+1});
   });
   return [...signals.values()].sort((a,b)=>Number(b.exception)-Number(a.exception)).slice(0,3)
    .map(({text,index},i)=>(i+1)+'. '+text+' ['+index+']');
  },
  resourceIndex(){
   const allowed=permittedSources(indexed);
   return queryOperations.filter(op=>op.kind==='READ'&&allowed.has(op.id)).map(op=>op.id);
  },
  investigationIndex(){
   // Brief owner vocabulary for broad questions. No hidden paths or schemas.
   const allowed=permittedSources(indexed);
   return queryOperations.filter(op=>op.kind==='READ'&&allowed.has(op.id))
    .flatMap(op=>semanticTopics(op).map(t=>t.terms[0])).filter(Boolean).slice(0,32);
  },
  namedReadSources(prompt){
   const allowed=permittedSources(indexed);
   const reads=queryOperations.filter(op=>op.kind==='READ'&&allowed.has(op.id));
   // An explicitly named metric can change the source without changing scope.
   const owners=reads.filter(op=>semanticTopics(op).some(topic=>topic.kind==='metric'&&
    matchSemanticTopic(prompt,topic.terms||[])>0)).map(op=>op.id);
   return [...new Set([...owners,...namedReadSources(reads,prompt)])];
  },
  investigationSources(prompt){
   const reads=queryOperations.filter(op=>op.kind==='READ'||op===systemGuidance);
   const found=resources(reads,indexed,{search:prompt.trim().slice(0,240),page:1});
   if(!companyScope(prompt))return found;
   // Authorized owners declare a population summary that needs no inferred
   // outlet, Brand or date. The model still chooses the actual checks.
   const summaries=reads.filter(op=>op.populationSummary).flatMap(op=>
    resources(reads,indexed,{search:op.id,page:1}).operations);
   const merged=[...new Map([...summaries,...found.operations].map(row=>[row.operation,row])).values()];
   return {...found,operations:merged,total_operations:merged.length,population_summaries:summaries.map(row=>row.operation)};
  },
  async semanticContext(prompt){
   if(typeof prompt!=='string'||!prompt.trim())return [];
   const current=loadConfig?await loadConfig():config||{};
   const connected=permittedSources(businessCapabilities(current,access||{}));
   return discoverSemanticTopics(queryOperations,connected,prompt.slice(0,240),{includeSources:false});
  },
  validAnswerAmounts:(reply,evidences,options)=>verifiedAnswerAmounts(reply,evidences,id=>{
   const owner=assistantQuery(id);
   return owner.gatewayMeasures&&evidences.some(item=>item.capability===id&&item.gateway_view)?
    {...owner,answerAmounts:item=>[...(owner.answerAmounts?.(item)||[]),...gatewayAmounts(item)]}:owner;
  },options),
  planGoal,
  planTurn,
  async resolveMonthlyReads(prompt,signal){
   if(asksWorkflow(prompt))return [];
   const owners=operations.filter(operation=>operation.monthlyRead?.matches(prompt));
   if(!owners.length)return [];
   const scopeContext=createInvestigationScope(prompt,{caller,signal});
   const scoped=await scopeContext.namedMonthlyScope();
   if(!scoped)return [];
   return scoped.windows.flatMap(({from})=>owners.map(operation=>({
    operation:operation.id,scopeContext,args:{...operation.monthlyRead.arguments(from),outlet_id:scoped.outlet.id},
   })));
  },
  turnScope:evidenceAccess?(prompt,history,signal)=>createInvestigationScope(prompt,{history,caller,signal}):undefined,
  measureOwner(prompt){
   const id=identifyReadOwner(queryOperations,prompt.slice(0,240));
   return id?planFor(assistantQuery(id)):null;
  },
  async unavailableRead(plan,prompt){
   if(!assistantQuery(plan.operation).narrowerReads?.[plan.intent])return null;
   const current=loadConfig?await loadConfig():config||{};
   return unavailableDiscovery(plan,businessCapabilities(current,access||{}),prompt);
  },
  plan(prompt){
   if(asksWorkflow(prompt)||planGoal(prompt))return null;
   const operation=planned(prompt);
   if(asksForAnalysis(prompt)&&!operation?.resolveAnalyticalQuery)return null;
   return operation?{...planFor(operation),intent:operation.queryIntent(prompt),wording:prompt}:null;
  },
  async resolvedArguments(plan,prompt,history,signal){
   if(!plan?.tool||plan.scopePending)return null;
   const operation=assistantQuery(plan.operation);
   if(plan.followUp&&operation.format)return plan.followUp;
   if(plan.page&&operation.formatsListPages===true)return plan.page.args;
   if(!plan.resumeArguments&&!operation.prepareArguments?.(plan.wording||prompt))return null;
   const current=loadConfig?await loadConfig():config||{};
   if(!capabilityConnected(current,operation.id)||!operation.authorized(access||{}))throw new AssistantError('business_read_denied',403);
   await permitted(caller,operation.permission,signal);
   const {named,inherited}=await resolveTurnScope(operation,plan,prompt,history,signal);
   return turnArguments(operation,plan,prompt,named,inherited);
  },
  excludedForPrompt:prompt=>excludeCompetingQueries(operations,prompt),
  toolsForPrompt(prompt,excluded=new Set()){
   if(typeof prompt!=='string'||!prompt.trim())return [];
   const goal=planGoal(prompt);
   if(goal)return goal.filter(step=>step.tool&&!excluded.has(step.operation)).map(step=>step.tool);
   const searchable=queryOperations.filter(operation=>!excluded.has(operation.id)&&operation.kind!=='ACTION');
   const question=prompt.slice(0,240);
   // Discover each question separately so a strong match on one domain cannot
   // hide the resource referenced by the other question.
   const clauses=question.split(/\b(?:and|also)\s+(?=(?:what|how|which|show|count|list)\b)|另外|以及|并且|並且/iu).slice(0,2);
   const matches=clauses.map(search=>discoveryRows(searchable,indexed,{search,page:1}).operations);
   const ranked=matches.length===1?matches[0]:[...matches.map(rows=>rows[0]).filter(Boolean),...matches.flat()];
   return [...new Set([...(asksWorkflow(prompt)&&guideAvailable(config||{},access||{})?[systemGuidance.id]:[]),...ranked.map(item=>item.operation)])].slice(0,2).map(id=>queryTool(assistantQuery(id)));
  },
 async execute(id,args,signal,{correctArguments=false,excluded,prompt,history,withOutcome=false,turnPlan,currentEvidence=[],scopeContext,adaptive=false,modelDriven=false,gateway=false,gatewayScope}={}){
   if(!adaptive&&pageRequest(prompt)){
    turnPlan=turnPlan??await planTurn(prompt,history,signal);
    if(turnPlan?.pagination_reply)return {query_outcome:turnPlan.query_outcome,answer_hint:turnPlan.pagination_reply,no_evidence:true,not_business_evidence:true};
   }
   const blocked=adaptive?new Set():excluded||excludeCompetingQueries(operations,prompt);
   const goal=adaptive?null:planGoal(prompt);
   const enveloped=id==='run_business_query';
   if(isQueryEnvelope(id)){
    const parsed=queryEnvelopeArguments(id,args);
    if(id==='find_business_queries'){
     const current=loadConfig?await loadConfig():config||{};
     const plan=adaptive?null:turnPlan??(await planTurn(prompt,history,signal));
     const available=withGuide(businessCapabilities(current,access||{}),current);
     const namedBlocked=policyBlockedResource(parsed.search,current)||(!adaptive||modelDriven?policyBlockedResource(prompt,current):null);
     const requestedUnavailable=plan&&!available.some(row=>row.id===plan.operation&&row.availability==='connected');
     const candidates=queryOperations.filter(operation=>!blocked.has(operation.id)&&
      (!adaptive||operation.kind==='READ'||operation===systemGuidance)&&(!asksForAnalysis(prompt)||operation.kind!=='ACTION')&&(!goal||goal.some(step=>step.operation===operation.id))&&(!plan||operation.id===plan.operation));
     const knownSearch=typeof prompt==='string'&&prompt.trim()?prompt.trim().slice(0,240):null;
     const discover=adaptive?resources:discoveryRows;
     const toolResult=discover(candidates,available,plan?{search:plan.operation,page:1}:parsed);
     const transcriptResult=!plan&&knownSearch&&parsed.page===1&&(!adaptive||!toolResult.operations.length&&!toolResult.requested_query_unavailable)
      ?discover(candidates,available,{search:knownSearch,page:1}):null;
     const useTranscript=transcriptResult&&(transcriptResult.analysis_contracts?.length||transcriptResult.preferred_operation||!toolResult.operations.length&&transcriptResult.operations.length);
     const hint=!adaptive&&!requestedUnavailable&&!useTranscript&&!toolResult.operations.length?await scopeContext?.describe():null;
     const previous=hint?.owner&&parsed.page===1?discoveryRows(candidates,available,{search:hint.owner,page:1}):null;
     // A prior owner may help the model search again. It is never a preferred
     // execution for a newly requested measure with no matching declaration.
     const contextual=previous?.operations.length?{...previous,preferred_operation:null,next_step:{kind:'select_match'},
      instruction:'The prior source can verify its declared facts only. If it cannot answer the new ask, refine discovery or report the missing evidence.'}:null;
     const result=namedBlocked?{discovery_only:true,not_business_evidence:true,requested_query_unavailable:true,total_operations:0,
      page:parsed.page,has_more:false,preferred_operation:null,operations:[],next_step:{kind:'report_unavailable'},
      query_outcome:'UNAUTHORIZED',error:'capability_disconnected',instruction:'AI access is disabled for the explicitly named source. Do not report substitute data as its result.'}:
      requestedUnavailable?unavailableDiscovery(plan,available,prompt):
      useTranscript?{...transcriptResult,search_origin:'user_turn'}:contextual?{...contextual,search_origin:'prior_scope'}:{...toolResult,search_origin:plan?'planned_owner':'tool_search'};
     return withOutcome?{...result,query_outcome:outcomeFor(result)}:result;
    }
    id=parsed.operation;args=parsed.args;
   }
   const operation=assistantQuery(id);
   if(adaptive&&operation.kind!=='READ'&&operation!==systemGuidance)throw new AssistantError('tool_not_allowed',403);
   const step=goal?.find(item=>item.operation===id);
   const plan=adaptive?null:step??turnPlan??(await planTurn(prompt,history,signal));
   const supplementaryGuide=id===systemGuidance.id&&asksWorkflow(prompt);
   if(blocked.has(id)||!supplementaryGuide&&(goal&&!step||plan&&plan.operation!==id)||operation.kind==='ACTION'&&asksForAnalysis(prompt))throw new AssistantError('tool_not_allowed',403);
   if(step)prompt=step.wording;
   // ACTION requires a separate, server-owned execution authority and confirmed
   // intent. Neither a tool argument nor the human's existing permission grants it.

   const current=loadConfig?await loadConfig():config||{};
   if(operation.kind==='ACTION'&&current.ai_action_authorizations?.[id]!==true)throw new AssistantError('action_not_authorized',403);
   if(operation.kind==='GUIDANCE'){
    if(!guideAvailable(current,access||{}))throw new AssistantError('business_read_denied',403);
   }else{
    if(!capabilityConnected(current,id))throw new AssistantError('capability_disconnected',403);
    if(!operation.authorized(access||{}))throw new AssistantError(operation.deniedCode,403);
   }
   if(!gateway&&operation.kind==='READ'&&typeof prompt==='string'&&operation.scopeTextArguments){
    const proposed=operation.scopeTextArguments(args,prompt,plan?.intent);
    if(args?.measure!=null&&proposed?.measure!==args.measure&&proposed?.measure!=null)
     scopeConflict('measure',{measure:proposed.measure});
    if(!modelDriven)args=proposed;
   }
   const domain=domainOf(operation);
   let resolvedScope=gatewayScope,groupBy;
   try{
    if(args===undefined)invalidArgument('invalid_json');
    if(operation.kind==='READ'&&args&&typeof args==='object'&&!Array.isArray(args)){
     args={...args};
     if(adaptive&&Object.hasOwn(args,'group_by')){
      groupBy=requestedGrouping(operation,args.group_by);
      if(groupBy===false)invalidArgument('unsupported_value','group_by');
      delete args.group_by;
      // Grouping is an aggregate of the filtered list. Never change a
      // domain-specific measure, filter or continuation coordinate.
      if(groupBy&&args.mode==='summary'&&args.page===1)args.mode='list';
     }
     const properties=operation.tool.parameters.properties;
     const accepted={...properties,...queryTool(operation).parameters.properties};
     if(Object.keys(args).some(key=>!Object.hasOwn(accepted,key)))invalidArgument('unexpected_field');
     if(plan?.textPage&&operation===finishedGoodsRead)args={...args,...plan.textPage.args};
     if(plan?.page||plan?.followUp)args=plan.page?.args||plan.followUp;
     if(modelDriven&&scopeContext){
      await permitted(caller,operation.permission,signal);
      const scoped=await scopeContext.validate(operation,args,{currentEvidence});
      args=scoped.args;
      resolvedScope=scoped.resolved;
     }else if(scopeContext){
      await permitted(caller,operation.permission,signal);
      const scoped=await scopeContext.bind(operation,args,correctedOutletWording(prompt),{
       preset:Boolean(plan?.page||plan?.followUp||plan?.textPage||plan?.resumeArguments),hasPlan:Boolean(plan),currentEvidence,adaptive,
      });
      args=scoped.args;
      resolvedScope=scoped.resolved;
     }
     if(!gateway&&properties.outlet_id&&!plan?.page&&!plan?.followUp&&(!scopeContext||plan?.resumeArguments)){
      if(args.outlet_name!=null&&(typeof args.outlet_name!=='string'||!args.outlet_name.trim()||args.outlet_name.length>120))
       invalidArgument('unsupported_value','outlet_name');
      // Only an independently identified single-domain turn can bind a name from the whole utterance.
      const scopeText=correctedOutletWording(prompt);
      if(plan)await permitted(caller,operation.permission,signal);
      const {named,inherited}=await resolveTurnScope(operation,plan,prompt,history,signal);
      const resolved=plan?turnArguments(operation,plan,prompt,named,inherited):null;
      if(resolved)args={...args,...resolved};
      else if(named.length>1)throw new AssistantError('entity_ambiguous',409);
      else if(named[0]){args.outlet_name=named[0].name;args.outlet_id=null;}
      if(plan&&!resolved&&!named.length&&(!step||step.intent||args.outlet_name||args.outlet_id)){
       const wording=' '+entityKey(scopeText)+' ';
       const supplied=args.outlet_name||args.outlet_id;
       if(inherited||!supplied||!wording.includes(' '+entityKey(supplied)+' ')){
        if(!inherited)throw new AssistantError('entity_scope_required',409);
        args.outlet_name=null;
        args.outlet_id=inherited;
       }
      }
      if(!plan&&!args.outlet_name&&!args.outlet_id&&inherited)args.outlet_id=inherited;
      if(!properties.outlet_name){
       if(args.outlet_name){
        const outlet=await resolveOutlet(caller,{outlet_name:args.outlet_name},signal);
        if(!outlet)throw new AssistantError('entity_unresolved',409);
        args.outlet_id=outlet.id;
       }
       delete args.outlet_name;
      }
     }
     if(operation.employeeNameLookup&&Object.hasOwn(args,'employee_name')){
      const name=args.employee_name;
      if(name!==null){
       if(typeof name!=='string'||!name.trim()||name.length>80)invalidArgument('unsupported_value','employee_name');
       if(!capabilityConnected(current,employeeDirectoryRead.id))throw new AssistantError('capability_disconnected',403);
       await permitted(caller,operation.permission,signal);
       await permitted(caller,employeeDirectoryRead.permission,signal);
       const values=employeeDirectoryRead.validate({mode:'list',query:name.trim()});
       const employee=await resolveDirectoryEmployee(caller,values,signal);
       if(args.employee_id&&args.employee_id!==employee.id)throw new AssistantError('entity_ambiguous',409);
       args.employee_id=employee.id;
      }
      delete args.employee_name;
     }
     if(properties.brand_id&&!properties.brand_name){
      if(args.brand_name!=null){
       if(typeof args.brand_name!=='string'||!args.brand_name.trim()||args.brand_name.length>120)invalidArgument('unsupported_value','brand_name');
       const brand=await resolveBrand(caller,args.brand_name,signal);
       if(!brand)throw new AssistantError('entity_unresolved',409);
       args.brand_id=brand.id;
       if(properties.organization_id&&brand.organization_id)args.organization_id=brand.organization_id;
      }
      delete args.brand_name;
     }
    }
    if(plan?.scopePending)throw new AssistantError('entity_scope_required',409);
    // An owner may require its canonical population summary. Do not
    // turn a population review back into a page or drop the verified total.
    if(groupBy&&args.mode==='summary'&&operation.populationArguments)groupBy=null;
    const limitation=!gateway&&typeof prompt==='string'&&operation.unsupportedEvidence?.find(topic=>matchSemanticTopic(prompt,topic.terms));
    if(limitation&&!currentEvidence.some(item=>item.capability===id&&item.coverage?.reason===limitation.reason))args={...args,...limitation.arguments};
    const normalized=operation.validate(args);
    if(groupBy&&(normalized.mode!=='list'||normalized.page!==1))invalidArgument('invalid_combination','group_by');
    signal?.throwIfAborted();
    if(operation.kind==='READ'&&!operation.knowledge){
     const prior=currentEvidence.find(row=>{
      if(row?.capability!==id||row.source!==operation.moduleInterface.source||row.version!==operation.version||
       JSON.stringify(row.grouping?.axes??null)!==JSON.stringify(groupBy??null)||!row.requested_scope||
       Object.keys(normalized).length!==Object.keys(row.requested_scope).length)return false;
      // A complete, ungrouped list already supplies the exact filtered count.
      // A count cannot answer a request for records, or another scope or page.
      const countOnly=operation.countOnlySummary&&adaptive&&!groupBy&&normalized.mode==='summary'&&row.requested_scope.mode==='list'&&
       normalized.page===1&&row.aggregate_complete===true&&Number.isSafeInteger(row.total_matching)&&
       row.total_matching>=0&&outcomeFor(row)==='SUCCESS'&&operation.moduleInterface.query_kinds.includes('count');
      return Object.entries(normalized).every(([key,value])=>countOnly&&key==='mode'||
       JSON.stringify(row.requested_scope[key])===JSON.stringify(value));
     });
     if(prior)return {operation:id,query_outcome:outcomeFor(prior),already_read:true,not_business_evidence:true,
      instruction:'This exact scope is already covered. Use its earlier evidence. For another requested part, use the other entity, measure or source.'};
    }
    // caller is the authenticated human client, never the service-role client.
    const evidence=await (readFactory&&id===finishedGoodsRead.id?readFactory(args,signal):operation.kind==='GUIDANCE'?operation.execute(caller,args,signal,sessionId,query=>workflowKnowledge(query,operations,
     op=>capabilityConnected(current,op.id)&&op.authorized(access||{})&&(op.knowledge?.additional_permissions||[]).every(p=>access?.permissions?.[p]===true),caller,signal,{prompt,history})):operation.execute(caller,args,signal,sessionId,{groupBy,modelDriven,connectedRead:relatedId=>{
      const related=assistantQuery(relatedId);
      return related.kind==='READ'&&capabilityConnected(current,relatedId)&&related.authorized(access||{})&&
       [...related.retainedPermissions||[],...related.knowledge?.additional_permissions||[]].every(permission=>access?.permissions?.[permission]===true);
     }}));
    if(operation.kind==='READ')verifyReadEvidence(operation.moduleInterface,id,evidence,normalized);
    const outlet=resolvedScope?.outlet;
    if(outlet&&evidence.outlet?.id===outlet.id&&!evidence.outlet.name)
     evidence.outlet={...outlet,...evidence.outlet};
    if(groupBy&&!evidence.grouping)evidence.grouping=groupRecords(evidence.rows,evidence.aggregate_complete===true?(evidence.total_matching??evidence.total_count):null,groupBy,20);
    // A grouping read has already validated the original page. Keep only
    // the requested aggregate, not incidental record identities, in history.
    if(groupBy){
     delete evidence.rows;
     delete evidence.returned_count;
     delete evidence.returned;
     delete evidence.pageable;
     evidence.projection='grouped_counts';
     if(operation.groupLimitation)evidence.grouping.interpretation=operation.groupLimitation;
    }
    const scopeProof=evidenceAccess&&operation.kind==='READ'&&!evidence.no_evidence&&!evidence.not_business_evidence
     ?await evidenceAccess.fingerprint():null;
    return withOutcome&&operation.kind!=='ACTION'?{...evidence,...operation.kind==='READ'&&!evidence.requested_scope?{requested_scope:normalized}:{},
     ...(Object.keys(resolvedScope||{}).length?{resolved_scope:resolvedScope}:{}),
     ...(scopeProof?{access_scope_proof:scopeProof}:{}),query_outcome:outcomeFor(evidence),query_domain:domain}:evidence;
   }catch(error){
    if(error.code==='business_result_limit'&&['single_record_exceeds_evidence_limit','metadata_exceeds_evidence_limit'].includes(error.diagnostic?.reason))
     return {error:'business_result_limit',reason:error.diagnostic.reason,not_business_evidence:true,no_evidence:true,
      query_outcome:'EXECUTION_ERROR',operation:id,operation_label:operation.label,
      instruction:error.diagnostic.reason==='single_record_exceeds_evidence_limit'?'Even one record exceeds the safe response size. Explain the limitation and direct the user to the owning module.':'The required summary metadata exceeds the safe response size. Explain the limitation and direct the user to the owning module.'};
    if((enveloped||correctArguments)&&error.code==='tool_arguments_invalid')return {error:'tool_arguments_invalid',not_business_evidence:true,no_evidence:true,
     ...(withOutcome?{query_outcome:'UNSUPPORTED'}:{}),operation:id,operation_label:operation.label,
     parameters:queryTool(operation).parameters,description:operation.tool.description,
     validation:error.diagnostic?.validation||{reason:'invalid_combination'},
     instruction:modelDriven&&error.diagnostic?.validation?.reason==='unexpected_field'?
      'Retry with only these allowed argument names: '+Object.keys(queryTool(operation).parameters.properties).join(', ')+'. Keep the verified entity and period. No data was read.':
      'Retry using the schema, operation description and validation fields. Preserve explicit supported filters. No business result or action was produced.'};
    throw error;
   }
  },
  formatFollowUpAnswer(id,evidence,prompt,options){return assistantQuery(id).formatFollowUpAnswer?.(evidence,prompt,options)||null;},
  verifiedFollowUpRecovery(attempt,item,prompt){
   const rejected=assistantQuery(attempt.operation);
   const owner=assistantQuery(item.capability);
   const formatter=owner.formatFollowUpAnswer;
   if(!formatter||formatter!==rejected.formatFollowUpAnswer||item.aggregate_complete!==true)return false;
   const conflict=attempt.scopeConflict;
   const {outlet,period}=item.resolved_scope||{};
   if(!conflict||!outlet||!period)return false;
   const expected=conflict.expected;
   const requested=attempt.requestedScope;
   if(!expected||!requested)return false;
   if(conflict.field==='period'){
    const identity=entityKey(requested.outlet_id||requested.outlet_name);
    return identity&&[outlet.id,outlet.name,outlet.code].some(value=>entityKey(value)===identity)&&
     expected.from===period.from&&expected.to===period.to&&Boolean(formatter(item,prompt));
   }
   if(conflict.field==='outlet'){
    const expectedIdentity=entityKey(expected.outlet_name||expected.outlet_code);
    return expectedIdentity&&[outlet.name,outlet.code].some(value=>entityKey(value)===expectedIdentity)&&
     period.month&&requested.month===period.from&&requested.mode!==rejected.annualMode&&Boolean(formatter(item,prompt));
   }
   return false;
  },
  permitsInitialRead(id,scope){return scope.permitsInitialRead?.(assistantQuery(id))??true;},
  requiresQualification(items,reply){
   return items.some(e=>assistantQuery(e.capability).requiresQualification?.(items,reply));
  },
  reportContext(e,prompt,language){
   const owner=assistantQuery(e.capability);
   if(owner.kind!=='READ'||owner.moduleInterface.source!==e.source||owner.moduleInterface.evidence_version!==e.version)return null;
   return owner.reportContext?.(e,prompt,language);
  },
  formatCount(item,prompt){
   const owner=assistantQuery(item.capability);
   const filters=item.requested_scope;
   return owner.format?.(item,prompt)||
    [owner.label,filters.name,filters.code].filter(Boolean).join(' · ')+' — '+sourcedResultSummary(item,prompt);
  },
  authoritativeSummary(item,prompt){return Boolean(item.grouping)||assistantQuery(item.capability).authoritativeSummary?.(item,prompt);},
  sourceLabel(id){return assistantQuery(id)?.label;},
  formatPartial(id,evidence,prompt){return (evidence.grouping&&assistantQuery(id).label+' · '+formatGroups(evidence))||assistantQuery(id).formatEvidence?.(evidence,prompt)||null;},
  format(id,evidence,prompt,options){return assistantQuery(id).format?.(evidence,prompt,options)||null;},
  completeTextPage(evidence,plan){return plan?.textPage?finishedGoodsRead.completeTextPage(evidence,plan.textPage):null;},
 };
 dispatcher.gateway=createDataGateway({operations,business:dispatcher,currentCapabilities,queryTool,caller});
 return dispatcher;
}

export async function businessAccess(caller){
 const unique=[...new Set(operations.flatMap(o=>[o.permission,...o.retainedPermissions||[],...o.evidencePermissions||[],...o.knowledge?.additional_permissions||[]]))];
 const {data,error}=await caller.rpc('native_assistant_permissions',{p_codes:unique});
 if(error||!data||typeof data!=='object'||Array.isArray(data))throw new AssistantError('admin_required',403);
 const permissions=Object.fromEntries(unique.map(permission=>[permission,data[permission]===true]));
 return {admin:true,permissions,factory:permissions['factory_finished_goods.view']===true};
}

// Explicit existing members only. Never derive blanket access from module IDs.
export function modulePolicyMembers(id){
 const members=operations.filter(o=>o.kind==='READ'&&o.policyGroup===id);
 if(!members.length)throw new AssistantError('tool_not_allowed',403);
 return members.map(o=>o.id);
}
