import {AssistantError} from '../_shared/assistantError.js';
import {businessSemanticEntry} from '../_shared/assistant/moduleInterface.js';
import {entityKey,matchBusinessEntity,outletDirectory,readBrandContext,resolveOutlet} from '../_shared/assistant/entityResolution.js';
import {groupRecords,resourceProfile} from '../_shared/assistant/resourceAnalysis.js';
import {semanticTopics} from '../_shared/assistant/semanticDiscovery.js';

const text={type:'string'};
const optional={type:['string','null']};
const schema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const tool=(name,description,properties)=>({type:'function',name,description,strict:true,parameters:schema(properties)});
const array=items=>({type:['array','null'],items});
const maybeObject=properties=>({...schema(properties),type:['object','null']});
const value={anyOf:[{type:['string','number','boolean','null']},{type:'array',items:{type:['string','number','boolean']}}]};
const queryParameters={
 dataset:text,
 scope:maybeObject({organization:optional,brand:optional,outlet:optional}),
 filters:array(schema({field:text,value})),
 where:array(schema({field:text,op:{type:'string',enum:['eq','neq','lt','lte','gt','gte','in']},value})),
 sort:maybeObject({field:text,direction:{type:'string',enum:['asc','desc']}}),
 group_by:array(text),
 aggregate:maybeObject({function:{type:'string',enum:['count','sum','avg','min','max']},measure:optional}),
 limit:{type:['integer','null']},
};


export const gatewayTools=[
 tool('discover_datasets','Browse authorized FeedX datasets. Search a short business subject or leave search null. Optional workspace: finance, restaurant, marketing, people, crew, factory, platform or other. Use the returned dataset key for describe_dataset or query_dataset. If the response includes a description for that dataset, use its filters directly.',{search:optional,workspace:optional,page:{type:'integer'}}),
 tool('describe_dataset','Use the discovery result’s exact dataset key or its unique displayed name. Describe its canonical fields, measures, workflow meaning, relationships, scope and exact query options.',{dataset:text}),
 tool('query_dataset','Use a dataset key returned by discovery or description. Pass scope by display name/code and filters as named values from the description. Set unused fields to null. Where/sort and custom aggregates require complete authorized rows. Use separate queries for named entities or periods unless the source describes a native comparison.',queryParameters),
];

export const isGatewayTool=name=>gatewayTools.some(tool=>tool.name===name);
export const gatewayInstructions=' Use the dataset tools for current FeedX facts. Discover short business subjects, describe the matching authorized source, then query it. Select tools and additional reads yourself. Use the current request and prior verified scope where compatible. Read each requested scope and source. Never let an unrelated outlet, Brand or period carry into a different dataset. Ask only about material ambiguity the directory cannot resolve. Give no user-facing internal IDs. Use declared measures, matching coverage and business time basis. If a query requests a derived view, report only the matching view for that part. A missing, denied, disconnected, budget-limited or incomplete result is not zero. Cite the verified source and limitations.';

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const own=(obj,keys)=>object(obj)&&Object.keys(obj).every(key=>keys.includes(key));
const string=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const nullable=(v,max)=>v===null||string(v,max);
const scopedKeys=['organization','brand','outlet'];
const fieldsFor=op=>businessSemanticEntry(op).declared_fields||[];
const datasetKey=value=>entityKey(value).replace(/^read /u,'');
const workspaceFor=op=>{
 const section=op.moduleInterface.source?.split('/')[1];
 if(['sales-purchase','inventory','operations','overview'].includes(section))return 'restaurant';
 return {hr:'people',system:'platform'}[section]||section||'other';
};
const failure=(code,outcome,instruction)=>({error:code,query_outcome:outcome,no_evidence:true,not_business_evidence:true,instruction});
const bad=(field,expected)=>({...failure('tool_arguments_invalid','UNSUPPORTED','No records were checked. Retry with the allowed fields and values shown in validation.expected.'),validation:{field,reason:'unsupported_value',...expected?{expected}:{}}});
const meta=(value)=>({discovery_only:true,not_business_evidence:true,...value});
const sourceKeys=Object.keys(queryParameters);
const operators=['eq','neq','lt','lte','gt','gte','in'];
const scalar=v=>v!==null&&['string','number','boolean'].includes(typeof v);
const comparable=(a,b)=>scalar(a)&&scalar(b)&&typeof a===typeof b;
const groupLimit=500;

function decode(name,args){
 if(!object(args))return null;
 if(name==='discover_datasets')return own(args,['search','workspace','page'])&&nullable(args.search,120)&&nullable(args.workspace,40)&&
  Number.isSafeInteger(args.page)&&args.page>=1&&args.page<=20?args:null;
 if(name==='describe_dataset')return own(args,['dataset'])&&string(args.dataset,100)?args:null;
 if(name!=='query_dataset'||!own(args,sourceKeys)||!string(args.dataset,100)||JSON.stringify(args).length>4000)return null;
 const {dataset,filters,...structured}=args;
 if(filters!=null&&(!Array.isArray(filters)||filters.length>20||
  filters.some(filter=>!own(filter,['field','value'])||!string(filter.field,80)||!Object.hasOwn(filter,'value'))||
  new Set(filters.map(filter=>filter.field)).size!==filters.length))return null;
 const query=Object.fromEntries(Object.entries(structured).filter(([,value])=>value!=null&&!(Array.isArray(value)&&!value.length)));
 if(object(query.scope))query.scope=Object.fromEntries(Object.entries(query.scope).filter(([,value])=>value!=null));
 if(filters)query.filters=Object.fromEntries(filters.map(({field,value})=>[field,value]));
 return {dataset,query};
}

function match(row,conditions){
 return conditions.every(({field,op,value})=>{
  const actual=row[field];
  if(op==='in')return value.some(v=>Object.is(actual,v));
  if(op==='eq'||op==='neq')return op==='eq'?Object.is(actual,value):!Object.is(actual,value);
  if(!comparable(actual,value))return false;
  return (op==='lt'&&actual<value)||(op==='lte'&&actual<=value)||(op==='gt'&&actual>value)||(op==='gte'&&actual>=value);
 });
}

function transform(rows,query,op){
 const matching=rows.filter(row=>match(row,query.where||[]));
 const shown=query.sort?matching.toSorted((left,right)=>{
  const {field,direction}=query.sort;
  const a=left[field],b=right[field];
  if(a===b)return 0;
  if(a==null)return 1;if(b==null)return -1;
  return (a<b?-1:1)*(direction==='desc'?-1:1);
 }):matching;
 const measure=query.aggregate?.measure?op.gatewayMeasures[query.aggregate.measure]:null;
 const aggregation=()=>query.aggregate&&{...query.aggregate,unit:measure?.unit||'records'};
 const aggregate=records=>{
  const kind=query.aggregate.function;
  if(kind==='count')return records.length;
  const values=records.map(row=>row[measure.field]);
  if(!values.length||!values.every(Number.isFinite))return null;
  if(kind==='min')return Math.min(...values);
  if(kind==='max')return Math.max(...values);
  const sum=values.reduce((total,value)=>total+value,0);
  return Math.round((kind==='avg'?sum/values.length:sum)*100)/100;
 };
 const fact=records=>{
  const value=aggregate(records);
  return {...aggregation(),value,status:value==null?'MISSING_DATA':'SUCCESS'};
 };
 const grouping=query.group_by?groupRecords(matching,matching.length,query.group_by,groupLimit):null;
 if(query.aggregate&&grouping?.status==='verified')
  for(const group of grouping.top)group.aggregate=fact(matching.filter(row=>
   query.group_by.every((key,i)=>Object.is(row[key],group.values[i]))));

 return {scope:'Complete matching records in the canonical query result',status:'verified',
  total_matching:matching.length,...query.aggregate?{aggregate:fact(matching)}:{},
  ...grouping?{grouping}:{},rows:shown.slice(0,query.limit??10),truncated:shown.length>(query.limit??10)};
}

function selectionError(code,outcome){
 return failure(code,outcome,'No records were checked. Specify the intended authorized business entity by name or code. Do not guess or substitute a different entity.');
}
async function scopedArgs(op,query,caller,signal){
 const fields=op.tool.parameters.properties;
 const scope=query.scope||{};
 const args={...query.filters},resolved={};
 for(const key of scopedKeys){
  if(Object.hasOwn(scope,key)&&!Object.hasOwn(fields,key+'_id'))return {error:bad('scope.'+key,scopedKeys.filter(k=>Object.hasOwn(fields,k+'_id')))};
 }
 if(fields.outlet_id){
  if(scope.outlet){
   const outlet=await resolveOutlet(caller,{outlet_name:scope.outlet},signal);
   if(!outlet)return {error:selectionError('entity_unresolved','NO_MATCH')};
   args.outlet_id=outlet.id;
   resolved.outlet=outlet;
  }else if(!op.gatewayRequiresOutlet&&[fields.outlet_id.type].flat().includes('null'))args.outlet_id=null;
  else {
   const visible=await outletDirectory(caller,signal);
   if(visible.length!==1)return {error:{...selectionError('entity_scope_required','AMBIGUOUS'),
    options:visible.slice(0,40).map(({name,code})=>({name,code}))}};
   args.outlet_id=visible[0].id;
   resolved.outlet=visible[0];
  }
  if(fields.outlet_name)args.outlet_name=null;
 }
 if(fields.organization_id||fields.brand_id){
  const directory=await readBrandContext(caller,signal,{organizationNames:true});
  const org=scope.organization?matchBusinessEntity(directory.organizations,scope.organization):null;
  const brand=scope.brand?matchBusinessEntity(directory.brands,scope.brand):null;
  if(scope.organization&&!org||scope.brand&&!brand)return {error:selectionError('entity_unresolved','NO_MATCH')};
  if(org&&brand&&brand.organization_id!==org.id)return {error:selectionError('scope_conflict','AMBIGUOUS')};
  const orgId=org?.id||brand?.organization_id||(directory.organizations.length===1?directory.organizations[0].id:null);
  const brands=directory.brands.filter(row=>!orgId||row.organization_id===orgId);
  if(fields.organization_id){
   if(!orgId)return {error:{...selectionError('entity_scope_required','AMBIGUOUS'),
    options:directory.organizations.slice(0,20).map(row=>({name:row.name,code:row.code}))}};
   args.organization_id=orgId;
   resolved.organization_id=orgId;
  }
  if(fields.brand_id){
   const required=![fields.brand_id.type].flat().includes('null');
   const selected=brand||(required&&brands.length===1?brands[0]:null);
   if(required&&!selected)return {error:{...selectionError('entity_scope_required','AMBIGUOUS'),
    options:brands.slice(0,40).map(({name,code})=>({name,code}))}};
   args.brand_id=selected?.id??null;
   if(selected)resolved.brand={id:selected.id,name:selected.name,organization_id:selected.organization_id};
  }
 }
 return {args,resolved};
}

const scopeIds=new Set(['organization_id','brand_id','outlet_id','organization_name','brand_name','outlet_name','employee_id']);
function publicFilters(op,queryTool){
 const source=op.workspaceMonthScope?op.tool:queryTool(op);
 const properties={...source.parameters.properties};
 return Object.fromEntries(Object.entries(properties).filter(([key])=>!scopeIds.has(key)));
}

export function createDataGateway({operations,business,currentCapabilities,queryTool,caller}){
 const reads=operations.filter(op=>op.kind==='READ');
 const byId=new Map(reads.map(op=>[op.id,op]));
 const workspaces=[...new Set(reads.map(workspaceFor))].sort();

 function describe(op,allowed){
  const entry=businessSemanticEntry(op);
  const profile=resourceProfile(op);
  const filters=publicFilters(op,queryTool);
  const defaults=op.normalizeArguments?.({})||{};
  const required_filters=Object.keys(filters).filter(key=>!Object.hasOwn(defaults,key));
  const managedScope=scopedKeys.filter(key=>Object.hasOwn(op.tool.parameters.properties,key+'_id'));
  const relationships=semanticTopics(op).map(topic=>({name:topic.title||topic.key,definition:topic.definition,grain:topic.grain,
   time_basis:topic.time_basis,limitations:topic.limitations,dependencies:(topic.dependencies||[]).flatMap(dep=>
    allowed.has(dep.operation)?[{dataset:dep.operation,role:dep.role,join:dep.join,mode:dep.mode}]:[])}));
  return {dataset:op.id,label:op.label,description:entry.description,source:entry.source,scope:entry.scope,
   authority:entry.authority,managed_scope:managedScope,filters,required_filters,fields:entry.declared_fields,
   semantics:{entities:entry.semantics?.entities,time:entry.semantics?.time,metrics:entry.semantics?.metrics&&Object.fromEntries(Object.entries(entry.semantics.metrics).map(([key,{analysis,...value}])=>[key,value]))},
   relationships,group_by:profile?.axes||[],period_comparison:profile?.period||null,calendar_scopes:profile?.calendar_scopes,
   aggregate_measures:op.gatewayMeasures||{},row_operations:'where, sort and custom measures require every matching source row on an authorized complete page. Group-only uses the source’s bounded population window. Native filters and modes are preferred for large populations.',
   limits:entry.pagination,unsupported:entry.query?.unsupported};
 }
 const names=op=>[op.id,op.label,op.moduleInterface.source,...op.resourceNames||[]].map(datasetKey);
 return {tools:gatewayTools,async execute(name,raw,signal,options){
  const input=decode(name,raw);
  if(!input)return bad(name==='query_dataset'?'query':'dataset');
  const caps=await currentCapabilities();
  const allowed=new Set(caps.filter(c=>c.availability==='connected'&&c.knowledge?.availability!=='denied').map(c=>c.id));
  if(name==='discover_datasets'){
   const search=entityKey(input.search);
   const words=search.split(' ').filter(Boolean);
   if(input.workspace&&!workspaces.includes(input.workspace))return bad('workspace');
   const candidates=reads.filter(op=>allowed.has(op.id)&&(!input.workspace||workspaceFor(op)===input.workspace));
   const scored=candidates.map(op=>{
    const primary=entityKey([op.label,...op.resourceNames||[],op.id,op.module_id].join(' '));
    const entry=businessSemanticEntry(op);
    const metrics=Object.entries(entry.semantics?.metrics||{}).flatMap(([key,metric])=>[key,metric.definition]);
    const body=entityKey([primary,...op.discoveryPhrases||[],...op.discoveryTerms||[],...metrics,...semanticTopics(op).flatMap(t=>t.terms||[])].join(' '));
    const score=!words.length?1:words.reduce((sum,word)=>sum+(((' '+primary+' ').includes(' '+word+' '))?3:body.includes(word)?1:0),0)+
     (primary.includes(search)?5:0);
    return {op,score};
   }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score||a.op.label.localeCompare(b.op.label));
   const start=(input.page-1)*10;
   const operations=scored.slice(start,start+10).map(({op})=>({dataset:op.id,operation:op.id,label:op.label,workspace:workspaceFor(op),
    scope:op.scope,source:op.moduleInterface.source,kind:'READ'}));
   const unique=input.page===1&&scored.length&&(scored.length===1||search&&names(scored[0].op).includes(datasetKey(search))&&
    !scored.slice(1).some(({op})=>names(op).includes(datasetKey(search))))?scored[0].op:null;
   return meta({operations,total_operations:scored.length,page:input.page,has_more:scored.length>start+10,
    ...unique?{description:describe(unique,allowed)}:{},
    workspaces:workspaces.filter(section=>reads.some(op=>workspaceFor(op)===section&&allowed.has(op.id))),
    query_outcome:operations.length?'SUCCESS':'NO_MATCH',
    instruction:operations.length?'Copy a returned dataset key into describe_dataset or query_dataset. If the description is included you already have its filters. No records checked.':'No dataset matched. Use a short subject without entity names or dates, or clear search and browse an authorized workspace.'});
  }

  const exact=byId.get(input.dataset);
  const matches=exact?[]:reads.filter(op=>allowed.has(op.id)&&names(op).includes(datasetKey(input.dataset)));
  const op=exact||matches.length===1&&matches[0];
  if(!op)return failure(matches.length>1?'entity_ambiguous':'dataset_not_found',matches.length>1?'AMBIGUOUS':'NO_MATCH',
   'Run discover_datasets and copy the exact dataset key it returned. Do not invent an identifier.');
  if(!allowed.has(op.id)){
   const denied=caps.find(c=>c.id===op.id)?.availability!=='disabled';
   return failure(denied?'business_read_denied':'capability_disconnected','UNAUTHORIZED','No records were checked. Do not substitute a different dataset for this result.');
  }
  const filters=publicFilters(op,queryTool);
  const profile=resourceProfile(op);
  if(name==='describe_dataset')return meta({operations:[{dataset:op.id,operation:op.id,kind:'READ',label:op.label}],
   total_operations:1,query_outcome:'SUCCESS',...describe(op,allowed)});

  const query=input.query;
  if(query.scope!==undefined&&(!own(query.scope,scopedKeys)||Object.values(query.scope).some(v=>!nullable(v,120))))return bad('scope');
  if(query.filters!==undefined&&!own(query.filters,Object.keys(filters)))return bad('filters',Object.keys(filters));
  const fields=fieldsFor(op);
  const where=query.where??[];
  if(!Array.isArray(where)||where.length>8||where.some(condition=>!own(condition,['field','op','value'])||
   !fields.includes(condition.field)||!operators.includes(condition.op)||(condition.op==='in'?
    !Array.isArray(condition.value)||!condition.value.length||condition.value.length>16||condition.value.some(v=>!scalar(v)):
    !scalar(condition.value)&&condition.value!==null)))return bad('where',{fields,operators,canonical_filters:Object.keys(filters)});
  if(query.sort!==undefined&&(!own(query.sort,['field','direction'])||!fields.includes(query.sort.field)||!['asc','desc'].includes(query.sort.direction)))return bad('sort',{fields,directions:['asc','desc']});
  if(query.aggregate!==undefined&&(!own(query.aggregate,['function','measure'])||
   !['count','sum','avg','min','max'].includes(query.aggregate.function)||
   (query.aggregate.function==='count'?query.aggregate.measure!=null:
    typeof query.aggregate.measure!=='string'||!Object.hasOwn(op.gatewayMeasures||{},query.aggregate.measure))))return bad('aggregate',{count:{measure:null},measures:Object.keys(op.gatewayMeasures||{}),instruction:'Use filters for the canonical measure or set aggregate to null.'});
  if(query.group_by!==undefined&&(!Array.isArray(query.group_by)||query.group_by.length<1||query.group_by.length>2||
   new Set(query.group_by).size!==query.group_by.length||query.group_by.some(field=>!profile?.axes.includes(field))))return bad('group_by',profile?.axes||[]);
  if(query.limit!==undefined&&(!Number.isSafeInteger(query.limit)||query.limit<1||query.limit>20))return bad('limit',{min:1,max:20});
  const rowOps=Boolean(where.length||query.sort||query.aggregate);
  const resolved=await scopedArgs(op,query,caller,signal);
  if(resolved.error)return resolved.error;
  const args=resolved.args;
  if(rowOps&&args.mode&&args.mode!=='list'&&query.aggregate?.function!=='count')return bad('filters.mode');
  if(rowOps&&!args.mode&&op.tool.parameters.properties.mode?.enum?.includes('list'))args.mode='list';
  if(query.group_by&&!rowOps)args.group_by=query.group_by;
  const canonical=await business.execute(op.id,args,signal,{...options,gateway:true,gatewayScope:resolved.resolved,adaptive:true,modelDriven:true,withOutcome:true});
  if(canonical.no_evidence||canonical.query_outcome!=='SUCCESS')return canonical;
  const result=rowOps?{...canonical,gateway_query:{where,sort:query.sort,group_by:query.group_by,aggregate:query.aggregate,limit:query.limit}}:canonical;
  if(!rowOps)return query.limit&&Array.isArray(result.rows)?{...result,gateway_view:{status:'verified',rows:result.rows.slice(0,query.limit),
   total_matching:result.total_matching,truncated:result.truncated||result.rows.length>query.limit}}:result;
  if(query.aggregate?.function==='count'&&!where.length&&!query.sort&&!query.group_by&&
   result.aggregate_complete===true&&Number.isSafeInteger(result.total_matching))
   return {...result,gateway_view:{status:'verified',aggregate:{function:'count',value:result.total_matching,unit:'records',status:'SUCCESS'}}};
  const complete=result.aggregate_complete===true&&Array.isArray(result.rows)&&result.total_matching===result.rows.length&&!result.truncated&&
   (result.page==null||result.page===1)&&result.rows.length<=groupLimit;
  const rowFields=[...where.map(c=>c.field),...query.sort?[query.sort.field]:[],...query.group_by||[]];
  if(!complete||result.rows.some(row=>rowFields.some(key=>!Object.hasOwn(row,key)||row[key]!==null&&!scalar(row[key]))))
   return {...result,gateway_view:{status:'incomplete',instruction:'No complete derived result. Use narrower canonical filters or a supported native measure. Do not infer totals or rank from the available page.'}};
  return {...result,gateway_view:transform(result.rows,query,op)};
 }};
}

// The evidence store retains the canonical result, including its original page.
export function gatewayModelResult(result){
 if(!result.gateway_view){
  const {access_scope_proof,...evidence}=result;
  return evidence;
 }
 const {rows,returned_count,returned,access_scope_proof,...evidence}=result;
 if(result.gateway_query){
  for(const field of ['total_matching','total_count','aggregate_complete','summary','recorded_total','recorded_sales_total','entry_count'])
   delete evidence[field];
 }
 return evidence;
}

export function gatewayAmounts(result){
 const view=result.gateway_view;
 return [view?.aggregate,...(view?.grouping?.top||[]).map(group=>group.aggregate)]
  .filter(item=>item?.unit==='MYR'&&item.status==='SUCCESS').map(item=>item.value);
}
