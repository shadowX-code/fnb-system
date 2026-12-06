import {AssistantError} from '../_shared/assistantError.js';
import {businessReplyLanguage,outcomeFor} from './businessQuery.js';
import {evidenceStatus} from './investigationEvidence.js';

const object=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const text={type:'string'};
const choices=(...values)=>({type:'string',enum:values});
const list=items=>({type:'array',items});
const purpose=choices('baseline','coverage','comparison','breakdown','alternative','corroboration');
const ending=choices('sufficient','no_authorized_path','clarification');
const findingType=choices('confirmed','derived','possible');
const id={type:'integer'};

export function investigationDiscovery(result,{compact=false}={}){
 const operations=result.operations.map(({operation,kind,module,description,parameters})=>({
  operation,kind,module,...(!compact&&description?{description:description.slice(0,370)}:{}),
  ...(parameters?{parameters:{...parameters,properties:Object.fromEntries(Object.entries(parameters.properties).map(([name,{description,...schema}])=>[name,schema]))}}:{})
 }));
 if(!compact)return {...result,operations};
 return {discovery_only:true,not_business_evidence:true,operations,
  instruction:'Earlier authorized schemas. Search an exact operation for its full definition and read only if it addresses a remaining question.'};
}

export const investigationLimits={steps:7,reads:5,outputTokens:1150,turnTokens:19000,inputBytes:24000,cumulativeBytes:69000,minimumFinalTokens:280};

export const investigationTool={
 type:'function',name:'investigate_business',strict:true,
 description:'Take one evidence-driven investigation step. Search for a metric, relationship or specific READ, or execute a READ from the returned schemas. Check the result before selecting the next step. Use the original question to define the objective and say briefly what this step checks. Cite prior evidence IDs when they motivate the step.',
 parameters:object({
  action:choices('discover','read'),objective:text,question:text,purpose,
  based_on:list(id),search:text,page:id,operation:text,arguments_json:text,
 }),
};

export const investigationOutput={format:{type:'json_schema',name:'feedx_investigation_result',strict:true,
 schema:object({stop:ending,findings:list(object({type:findingType,statement:text,evidence:list(id)})),unknowns:list(text),next_check:text})}};

export const investigationInstructions=
 ' Investigate the business objective one step at a time. Use investigate_business for all discovery and reads. '+
 'For discover, give search and page (normally 1) and leave operation and arguments_json empty. For read, give an offered READ ID and its exact JSON arguments, with empty search and page 1. '+
 'Use a short objective and one testable question per step. based_on contains earlier positive evidence IDs, or negative historical IDs for source selection only. '+
 'Read a baseline, inspect scope and coverage, then use its result to choose a breakdown, comparison, relevant dependency or alternative explanation. Prefer a specific date, known entity, and canonical summary. '+
 'Resolve aliases and compare compatible scopes before interpreting changes. Do not retry identical reads or broaden explicit scope. Search for related authorized sources when they can resolve a gap. '+
 'Stop with sufficient evidence, no useful authorized path, or one scope question. Return only findings linked to current positive evidence IDs, using confirmed for source facts, derived for canonical calculations, and possible for an explanation tested against distinct sources. '+
 'A filtered zero or missing result describes its scope only. Report unavailable inputs in unknowns and keep next_check conditional. No finding establishes a material business cause from arithmetic, temporal coincidence or missing records.';

const encoder=new TextEncoder();
const clean=(input,limit)=>typeof input==='string'&&encoder.encode(input).length<=limit&&input.trim()&&!/[\u0000-\u001f]/u.test(input)?input.trim():null;
const sameKeys=(value,schema)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===schema.required.length&&schema.required.every(field=>Object.hasOwn(value,field));
const dedupe=arr=>[...new Set(arr)];
const allowedRefs=(refs,min,max)=>Array.isArray(refs)&&refs.length<=4&&refs.every(ref=>Number.isInteger(ref)&&ref!==0&&ref>=min&&ref<=max);
const keyFor=(search,page)=>[...new Set(search.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])].sort().join(' ')+'|'+page;
const secretSafe=(value,secret)=>!secret||!JSON.stringify(value).includes(secret);
const humanLanguage={
 en:{confirmed:'Verified',derived:'Calculated',possible:'Possible explanation',unknowns:'Still unknown',next:'Next check'},
 zh:{confirmed:'已核实',derived:'计算结果',possible:'可能的解释',unknowns:'仍待核实',next:'下一步核查'},
 ms:{confirmed:'Disahkan',derived:'Dikira',possible:'Penjelasan yang mungkin',unknowns:'Masih belum diketahui',next:'Semakan seterusnya'},
};

export function createAdaptiveInvestigation(secret){
 const offered=new Set(), searches=new Set(), requests=new Set();
 let goal=null, readAttempts=0, assessment=null;
 return {
  accept(args,currentCount,priorCount){
   const invalid=()=>{throw new AssistantError('tool_arguments_invalid',400);};
   if(!sameKeys(args,investigationTool.parameters)||!secretSafe(args,secret)||!purpose.enum.includes(args.purpose)||
    !allowedRefs(args.based_on,-priorCount,currentCount)||!clean(args.objective,140)||!clean(args.question,160))invalid();
   const decision={objective:args.objective.trim(),question:args.question.trim(),purpose:args.purpose,based_on:dedupe(args.based_on)};
   goal??=decision.objective;
   if(args.action==='discover'&&clean(args.search,240)&&Number.isInteger(args.page)&&args.page>=1&&args.page<=20&&args.operation===''&&args.arguments_json===''){
    const search=keyFor(args.search,args.page);
    const repeated=searches.has(search);
    searches.add(search);
    return {tool:'find_business_queries',args:{search:args.search,page:args.page},repeated,decision};
   }
   if(args.action!=='read'||args.search!==''||args.page!==1||!offered.has(args.operation)||
    typeof args.arguments_json!=='string'||args.arguments_json.length>4000)invalid();
   const params={operation:args.operation,arguments_json:args.arguments_json};
   let normalized=args.arguments_json;
   try{
    const decoded=JSON.parse(normalized);
    if(decoded&&typeof decoded==='object'&&!Array.isArray(decoded))
     normalized=JSON.stringify(Object.fromEntries(Object.entries(decoded).sort(([a],[b])=>a.localeCompare(b))));
   }catch{}
   const request=args.operation+'|'+normalized;
   const repeated=requests.has(request);
   if(!repeated){
    if(readAttempts>=investigationLimits.reads)throw new AssistantError('investigation_limit',409);
    readAttempts++;
   }
   requests.add(request);
   return {tool:'run_business_query',args:params,repeated,decision};
  },
  offer(rows){for(const row of rows||[])if(row.kind==='READ'&&row.parameters)offered.add(row.operation);},
  finish(raw,confirmed,prompt,business,attempts){
   const invalid=()=>{throw new AssistantError('provider_reply_invalid',502);};
   let value;
   try{value=JSON.parse(raw);}catch{invalid();}
   if(!secretSafe(value,secret)||!sameKeys(value,investigationOutput.format.schema)||!ending.enum.includes(value.stop)||
    !Array.isArray(value.findings)||value.findings.length>5||!Array.isArray(value.unknowns)||value.unknowns.length>4||
    value.unknowns.some(item=>!clean(item,200))||!(value.next_check===''||clean(value.next_check,220)))invalid();
   const language=humanLanguage[businessReplyLanguage(prompt)];
   const facts=[], findings=[];
   for(const row of value.findings){
    if(!sameKeys(row,investigationOutput.format.schema.properties.findings.items)||!findingType.enum.includes(row.type)||
     !clean(row.statement,300)||!allowedRefs(row.evidence,1,confirmed.length)||!row.evidence.length)invalid();
    const references=dedupe(row.evidence);
    const evidence=references.map(ref=>confirmed[ref-1]);
    if(evidence.some(item=>outcomeFor(item)!=='SUCCESS'))invalid();
    if(row.type==='derived'&&!business.analyze?.(evidence)&&!evidence.some(item=>item.analysis||item.metric_evidence?.some(metric=>metric.status==='available')))
     continue;
    if(row.type==='possible'&&(!attempts.some(step=>['alternative','corroboration'].includes(step.decision?.purpose)&&
     references.includes(step.evidence_id)&&step.decision.based_on.some(ref=>references.includes(ref)))||new Set(evidence.map(item=>item.capability)).size<2||evidence.every(item=>evidenceStatus(item)!=='verified')))
     continue;
    if(row.type!=='possible'&&/\b(?:caused by|the (?:root |primary )?cause (?:was|is)|proved that)\b|是由.{0,25}造成/iu.test(row.statement))continue;
    if(business.validAnswerAmounts?.(row.statement,evidence)===false)continue;
    findings.push({type:row.type,evidence:references});
    facts.push(language[row.type]+' · '+row.statement.trim()+' ['+references.join(', ')+']');
   }
   const clarification=value.stop==='clarification'&&/[?？]$/u.test(value.next_check.trim())?value.next_check.trim():null;
   assessment={stop:value.stop,findings,unknowns:value.unknowns.map(item=>item.trim()),...(clarification?{clarification}:{})};
   if(!confirmed.length&&clarification)return clarification;
   return [...facts,...value.unknowns.map(item=>language.unknowns+' · '+item.trim()),
    ...(value.next_check?[language.next+' · '+value.next_check.trim()]:[])].join('\n');
  },
  record(){return {goal,...assessment,read_attempts:readAttempts};},
 };
}

// Historical observations guide selection. They never receive current-evidence IDs.
export async function priorInvestigationEvidence(history){
 const snapshot=await history?.();
 const saved=(snapshot?.turns||[]).slice(-8).toReversed().find(turn=>turn.scope_withheld||turn.evidence?.investigation?.scope_blocked||
  turn.state==='completed'&&turn.evidence);
 if(!saved?.evidence||saved.scope_withheld||saved.evidence.investigation?.scope_blocked)return [];
 return (saved.evidence.items||[saved.evidence]).filter(item=>item.source&&item.capability&&!item.error).slice(0,4).map((item,index)=>{
  const args=item.requested_scope||{};
  const scope=item.resolved_scope||{};
  return {history_id:-index-1,operation:item.capability,outcome:evidenceStatus(item),as_of:item.as_of,
   outlet:scope.outlet?.name||item.outlet?.name||item.report?.outlet?.name,
   period:scope.period||item.report?.period,measure:args.measure,sku:args.sku,reference:args.reference||args.batch,
   metric_status:item.metric_evidence?.map(({metric,status})=>({metric,status}))};
 });
}
