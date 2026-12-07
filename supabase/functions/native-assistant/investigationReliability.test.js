import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatch} from './handler.js';
import {assistantQuery,createBusinessDispatcher,operations} from './business.js';
import {supplierPurchaseIntent} from '../_shared/restaurant/supplierPurchases.js';
import {createInvestigationScope} from './investigationScope.js';
import {evidenceStatus} from './investigationEvidence.js';
import {createEvidenceAccess} from './retainedEvidence.js';

const jymt={id:'7cecf344-647f-48f6-8919-15f930960005',name:'JYMT Kopitiam',code:'JYMT',is_active:true};
const friends={id:'e804c48d-6343-4bf8-99d7-9893c473948f',name:'Friends Corner',code:'FC',is_active:true};
const unknown='01a2d468-3e62-4e4c-9b72-8fbfcb3e3837';
const org1='066a29ab-a36e-4f30-a312-c00c5a55bc5a',org2='684360cb-ad7b-4be2-ad4b-d329db4c57ca';
const brand1={id:'a63894ba-bd64-4ca3-a3f9-f1a1ad6f1788',name:'Jade Kitchens',organization_id:org1};
const brand2={id:'ea0da86b-31d2-45ca-b528-add5b36e19ff',name:'Corner Foods',organization_id:org2};
const finance=assistantQuery('read_operational_financials');
const purchasing=assistantQuery('read_purchase_comparison');
const movements=assistantQuery('read_factory_raw_movements');
const access={admin:true,permissions:{[finance.permission]:true,[purchasing.permission]:true,[movements.permission]:true,...Object.fromEntries(purchasing.retainedPermissions.map(permission=>[permission,true]))}};
const config={enabled:true,provider:'openai',credential_ref:'native-assistant-openai',model:'gpt-4o-mini',
 capability_connections:{[finance.id]:true,[purchasing.id]:true,[movements.id]:true}};
const env={NATIVE_ASSISTANT_APPROVED_USE:'native-assistant-phase1a',NATIVE_ASSISTANT_APPROVAL_REFERENCE:'fixture',
 NATIVE_ASSISTANT_OPENAI_API_KEY:'fixture-key',NATIVE_ASSISTANT_MODELS:config.model};
const id='81000000-0000-4000-8000-000000000001';
const financeArgs={year:2026,month:1,outlet_id:jymt.id,compare_year:null,compare_month:null,measure:'financials'};
const annual={
 capability:purchasing.id,source:purchasing.source,version:purchasing.version,outlet:jymt,year:2026,
 requested_scope:{outlet_id:jymt.id,mode:'supplier_year',month:'2026-01-01'},aggregate_complete:true,period_complete:false,
 recorded_total:1000,monthly_totals:[{month:1,amount:1000},{month:2,amount:null}],currency:'MYR',
};
const prior=(evidence=annual)=>({turns:[{state:'completed',tool_state:'completed',prompt:'Monthly purchases at JYMT Kopitiam',evidence}]});

const query=result=>({select(){return this;},order(){return this;},limit(){return this;},eq(){return this;},ilike(){return this;},range(){return this;},
 abortSignal:async()=>result});
const present=amount=>({amount,presence:amount===null?'missing':'present'});
function financeReport(args){
 const {p_outlet_id,p_year,p_month}=args,outlet=p_outlet_id===jymt.id?jymt:friends;
 const january=p_year===2026&&p_month===1;
 const values=january?(outlet===jymt?[2000,1000,10000,-9000]:[43000,5859,0,37141]):[null,outlet===friends?900:null,null,null];
 return {outlet:{...outlet,scope:'outlet',outlet_count:1},period:{year:p_year,month:p_month},financials:Object.fromEntries(
  ['revenue','purchase_based_cogs','opex','net_profit'].map((key,i)=>[key,present(values[i])])),
  closing_stock:null,closing_stock_evidence:null,financial_completeness:january?'complete':'incomplete'};
}
function callerFixture({outlets=[jymt,friends],brands=[brand1,brand2],permissions=access.permissions,failFinance=false,movementCount=1}={}){
 const calls=[];
 const caller={
  from(name){
   if(name==='outlets')return query({data:outlets});
   assert.equal(name,'purchase_records');
   return query({count:1,data:[{id,year:2026,month:1,outlet_id:jymt.id,amount:1000,supplier_id:brand1.id,supplier:{name:'Aroma Jati'}}]});
  },
  rpc(name,args){
   calls.push([name,args]);
   if(name==='current_user_has_permission')return query({data:permissions[args.permission_code]===true});
   if(name==='current_user_can_access_outlet')return query({data:outlets.some(row=>row.id===args.target_outlet_id)});
   if(name==='marketing_brand_context'||name==='marketing_context')
    return query({data:{brands,organizations:[{id:org1,name:'Jade Organization'},{id:org2,name:'Corner Organization'}]}});
   if(name==='reporting_monthly_scope_financials')
    return query(failFinance&&args.p_outlet_id===friends.id?{error:{code:'57014'}}:{data:financeReport(args)});
   if(name===movements.rpc)return query({count:movementCount});
   assert.fail(name);
  },
 };
 return {caller,calls};
}
function call(operation,args,index){
 return {type:'function_call',name:operation,arguments:JSON.stringify(args),call_id:'tool_'+index};
}
const message=text=>({type:'message',content:[{type:'output_text',text}]});
function providerReply(...output){
 return new Response(JSON.stringify({status:'completed',output,usage:{input_tokens:10,output_tokens:5}}));
}
async function conversation(prompt,replies,{history=prior(),fixture=callerFixture(),permissions=access.permissions}={}){
 let saved;
 const payloads=[];
 const tools=[],choices=[];
 const result=await dispatch({action:'respond',session_id:id,turn_id:id},{
  caller:fixture.caller,protectEvidence:true,access:{...access,permissions},get:key=>env[key],
  rpc:async(action,payload)=>{
   if(action==='claim')return {state:'running',lease_id:id,model:config.model,kind:'turn',prompt};
   if(action==='status')return {config};
   if(action==='history')return history;
   if(action==='tool_record'){saved=payload.evidence;return {};}
   if(action==='finish')return {state:'completed',...payload,evidence:saved};
   return {};
  },
  transport:async(url,{body})=>{
   assert.match(url,/api\.openai\.com/);
   const request=JSON.parse(body);
   tools.push(request.tools?.map(tool=>tool.name)||[]);
   choices.push(request.tool_choice);
   const previous=request.input.at(-1);
   if(previous?.type==='function_call_output')payloads.push(JSON.parse(previous.output));
   const response=replies.shift();
   assert(response,'Unexpected provider call');
   return response();
  },
 });
 return {result,tools,choices,payloads,reads:fixture.calls.filter(([name])=>name==='reporting_monthly_scope_financials').map(([,args])=>args)};
}

test('audit COGS follow-up binds the verified JYMT month and preserves both stock periods on incomplete synthesis',async()=>{
 const prompt='For the highest-cost month you found at that outlet, investigate inventory-adjusted COGS. Check Purchase, Sales, prior and current Closing Stock.';
 const {result,reads,tools}=await conversation(prompt,[
  ()=>providerReply(call(finance.id,{...financeArgs,measure:'inventory_adjusted_cogs'},1)),
  ()=>new Response(JSON.stringify({status:'incomplete',output:[],incomplete_details:{reason:'max_output_tokens'}})),
 ]);
 assert(tools[0].includes(finance.id));
 assert.deepEqual(reads.map(a=>[a.p_outlet_id,a.p_year,a.p_month]),[[jymt.id,2026,1],[jymt.id,2025,12]]);
 assert.equal(result.evidence.resolved_scope.outlet.id,jymt.id);
 assert.equal(result.evidence.investigation.reason,'provider_reply_incomplete');
 assert.deepEqual(result.evidence.investigation.steps.map(step=>step.status),['partial_coverage']);
 assert.match(result.reply,/Partial result/);
 assert.match(result.reply,/Purchase Ratio 50%/);
 assert.match(result.reply,/opening stock 2025-12 unpublished, closing stock 2026-01 unpublished/);
 assert.match(result.reply,/Inventory-adjusted Actual COGS unavailable/);
 assert.equal(result.evidence.metric_evidence[0].value,null);
 assert.equal(result.input_tokens,null);
 assert(!JSON.stringify(result.evidence).includes(unknown));
});

test('paraphrased Purchase Ratio carries a verified outlet and switches only the requested month',async()=>{
 const january=financeReport({p_outlet_id:jymt.id,p_year:2026,p_month:1});
 const saved={...annual,capability:finance.id,source:finance.source,version:finance.version,report:january,
  requested_scope:{outlet_id:jymt.id,year:2026,month:1,measure:'purchase_ratio'}};
 const prompt='What share of revenue went to purchases at that outlet in June?';
 const {result,reads,payloads}=await conversation(prompt,[
  ()=>providerReply(call(finance.id,{...financeArgs,month:6,measure:'purchase_ratio'},1)),
  ()=>providerReply(message('The purchase ratio for JYMT in June was 0%.')),
 ],{history:prior(saved)});
 assert.deepEqual(reads.map(a=>[a.p_outlet_id,a.p_year,a.p_month]),[[jymt.id,2026,6]]);
 assert.deepEqual(payloads[0].metric_evidence.map(item=>[item.metric,item.status,item.value]),[['purchase_ratio','missing',null]]);
 assert.match(result.reply,/JYMT Kopitiam · 2026-06/);
 assert.match(result.reply,/Purchase Ratio unavailable/);
 assert.doesNotMatch(result.reply,/0%/);
});

test('profitability wording discovers Finance and validates both named scopes and explicit June even when one read fails',async()=>{
 const prompt='Compare JYMT Kopitiam and Friends Corner profitability in June 2026. Explain the underlying drivers of the margin gap.';
 const fixture=callerFixture({failFinance:true});
 const {result,reads,tools}=await conversation(prompt,[
  ()=>providerReply(call(finance.id,{...financeArgs,month:6,outlet_id:jymt.id},1)),
  ()=>providerReply(call(finance.id,{...financeArgs,month:6,outlet_id:friends.id},2)),
  ()=>providerReply(message('Both outlets are profitable.')),
 ],{fixture});
 assert(tools[0].includes(finance.id));
 assert.deepEqual(reads.map(a=>[a.p_outlet_id,a.p_year,a.p_month]),[[jymt.id,2026,6],[friends.id,2026,6]]);
 assert.equal(result.evidence.investigation.status,'partial');
 assert.equal(result.evidence.investigation.steps[1].code,'business_read_unavailable');
 assert.match(result.reply,/Friends Corner/);
 assert.match(result.reply,/Revenue unavailable/);
 assert.doesNotMatch(result.reply,/Both outlets are profitable/);
});

test('paraphrased follow-ups preserve verified scope, explicit changes win, and an unknown correction never falls back',async()=>{
 const fixture=callerFixture();
 for(const [prompt,outlet,month] of [
  ['Could you dig deeper into the month you found there?',jymt,1],
  ['What about February at Friends Corner?',friends,2],
  ['For the same branch, use February 2026 instead.',jymt,2],
 ]){
  const scope=createInvestigationScope(prompt,{...fixture,history:async()=>prior()});
  const bound=await scope.bind(finance,{...financeArgs,month,outlet_id:outlet.id});
  assert.equal(bound.args.outlet_id,outlet.id,prompt);
  assert.equal(bound.args.month,month,prompt);
  assert.equal(bound.args.year,2026,prompt);
 }
 const prompt='Switch to Unlisted Branch at that same period.';
 const scope=createInvestigationScope(prompt,{...fixture,history:async()=>prior()});
 await assert.rejects(scope.bind(finance,{...financeArgs,outlet_name:'Unlisted Branch'}),{code:'entity_scope_required'});
 const ambiguous=createInvestigationScope('Check that month at that outlet.',{...fixture,history:async()=>prior({
  ...annual,monthly_totals:[{month:1,amount:1000},{month:2,amount:1000}],
 })});
 await assert.rejects(ambiguous.bind(finance,financeArgs),{code:'period_scope_required'});
});

test('canonical brand controls organization including cross-organization follow-up changes',async()=>{
 const fixture=callerFixture();
 const op=assistantQuery('read_marketing_overview');
 const priorBrand={capability:op.id,requested_scope:{brand_id:brand1.id,organization_id:org1}};
 const context=prompt=>createInvestigationScope(prompt,{...fixture,history:async()=>prior(priorBrand)});
 const offered={brand_id:unknown,organization_id:unknown,brand_name:null};
 for(const [prompt,brand] of [['Dig deeper for that brand.',brand1],['What about Corner Foods instead?',brand2]]){
  await assert.rejects(context(prompt).bind(op,offered),{code:'scope_conflict'});
  const result=await context(prompt).bind(op,{brand_id:brand.id,organization_id:brand.organization_id,brand_name:null});
  assert.equal(result.args.brand_id,brand.id);
  assert.equal(result.args.organization_id,brand.organization_id);
 }
 await assert.rejects(context('Switch to the Unknown Brand.').bind(op,{...offered,brand_name:'Unknown Brand'}),{code:'entity_unresolved'});
});

test('model-driven scope checks reject an explicit entity or period conflict without reaching the owner',async()=>{
 const fixture=callerFixture();
 const validate=(prompt,args)=>createInvestigationScope(prompt,fixture).validate(finance,args);
 await assert.rejects(validate('I meant Friends Corner in January 2026.',financeArgs),error=>
  error.code==='scope_conflict'&&error.diagnostic.scope_conflict.expected.outlet_name===friends.name);
 await assert.rejects(validate('Switch to Friends Corner, same question.',{...financeArgs,outlet_id:unknown}),error=>
  error.code==='scope_conflict'&&error.diagnostic.scope_conflict.expected.outlet_name===friends.name);
 assert(!fixture.calls.some(([rpc,args])=>rpc==='current_user_can_access_outlet'&&args.target_outlet_id===unknown));
 await assert.rejects(validate('I meant J-Y-M-T Kopitiam in February 2026.',financeArgs),error=>
  error.code==='scope_conflict'&&error.diagnostic.scope_conflict.expected.from==='2026-02-01');
 const proposed={...financeArgs,month:2};
 const result=await validate('I meant J-Y-M-T Kopitiam in February 2026.',proposed);
 assert.equal(result.args.outlet_id,jymt.id);
 assert.equal(result.args.month,2);
 const change=createInvestigationScope('At that same outlet, use March instead.',{
  ...fixture,history:async()=>({turns:[{state:'completed',prompt:'January 2026 at JYMT Kopitiam',evidence:{
   capability:finance.id,requested_scope:financeArgs,outlet:jymt,
  }}]}),
 });
 await assert.rejects(change.validate(finance,financeArgs),error=>
  error.code==='scope_conflict'&&error.diagnostic.scope_conflict.expected.from==='2026-03-01');
 assert.equal((await change.bind(finance,{...financeArgs,month:3})).args.month,3);
 assert(!fixture.calls.some(([rpc])=>rpc==='reporting_monthly_scope_financials'));
});

test('retained evidence is withheld for denied source permissions and stale outlet or Brand visibility',async()=>{
 const fixture=callerFixture();
 const owner=createEvidenceAccess({...fixture,access,lookup:assistantQuery,loadConfig:async()=>config});
 const proof=await owner.fingerprint();
 const turn={state:'completed',reply:'Privileged aggregate',evidence:{...annual,access_scope_proof:proof}};
 assert.equal((await owner.redact(turn)).reply,turn.reply);
 const policies=[
  {fixture:callerFixture({outlets:[friends]}),access},
  {fixture:callerFixture({brands:[brand2]}),access},
  {fixture,access:{...access,permissions:{...access.permissions,[purchasing.permission]:false}}},
 ];
 for(const policy of policies){
  const {turns}=await dispatch({action:'history',session_id:id},{
   protectEvidence:true,caller:policy.fixture.caller,access:policy.access,
   rpc:async action=>action==='history'?{turns:[turn]}:{config},
  });
  assert.equal(turns[0].evidence,null);
  assert.equal(turns[0].reply,null);
  assert.equal(turns[0].scope_withheld,true);
  const scope=createInvestigationScope('Investigate the same outlet and month.',{
   caller:policy.fixture.caller,history:async()=>({turns}),
  });
  assert.equal(await scope.describe(),null);
 }
});

test('Factory maps received to the posted type and rejects unknown filters upstream of the ledger',async()=>{
 const fixture=callerFixture();
 const business=createBusinessDispatcher({...fixture,access,config});
 const read=params=>business.execute(movements.id,{mode:'summary',sku:'C1',movement_type:params},undefined,{correctArguments:true,withOutcome:true});
 const posted=await read('received');
 assert.equal(posted.total_matching,1);
 assert.equal(fixture.calls.find(([name])=>name===movements.rpc)[1].p_movement_type,'Receiving');
 const invalid=await read('teleported');
 assert.equal(evidenceStatus(invalid),'invalid_filter');
 assert.equal(fixture.calls.filter(([name])=>name===movements.rpc).length,1);
 assert.equal(evidenceStatus({...posted,total_matching:0}),'verified_zero');
 assert.equal(evidenceStatus({error:'entity_unresolved'}),'unresolved_scope');
 assert.equal(evidenceStatus({error:'capability_disconnected'}),'unavailable');
 assert.equal(evidenceStatus({error:'business_read_unavailable'}),'query_failed');
 assert.equal(evidenceStatus({rows:[]}), 'empty_projection');
});

test('audit purchase question uses the bounded authorized year without discarding a supported driver',async()=>{
 const {result,tools}=await conversation('Analyze JYMT Kopitiam monthly purchases in 2026 and explain the main cost drivers.',[
  ()=>providerReply(call(purchasing.id,{outlet_id:jymt.id,outlet_name:null,month:'2026-01-01',
   mode:'supplier_year',supplier_name:null,page:1},1)),
  ()=>providerReply(message('Aroma Jati accounts for RM1,000. There was no purchasing activity after January because of a supply chain issue.')),
 ],{history:{turns:[]}});
 assert(tools[0].includes(purchasing.id));
 assert.equal(result.evidence.requested_scope.month,'2026-01-01');
 assert.equal(result.evidence.resolved_scope.outlet.id,jymt.id);
 assert.equal(result.evidence.investigation.steps[0].status,'partial_coverage');
 assert.match(result.reply,/Aroma Jati/);
 assert.match(result.reply,/Missing records do not establish zero activity or a cause/);
 assert.doesNotMatch(result.reply,/supply chain issue/);
});

test('a Factory zero ledger count never supports a model claim that there was no inventory problem',async()=>{
 const prompt='Investigate the current Factory inventory issue for C1. Check for receiving movements.';
 const args={mode:'summary',from:null,to:null,page:1,sku:'C1',item_name:null,batch:null,reference:null,movement_type:'received'};
 const {result}=await conversation(prompt,[
  ()=>providerReply(call(movements.id,args,1)),
  ()=>providerReply(message('There is no inventory problem and there were no recent receipts.')),
 ],{history:{turns:[]},fixture:callerFixture({movementCount:0})});
 assert.equal(result.evidence.requested_scope.movement_type,'Receiving');
 assert.equal(result.evidence.investigation.reason,'unverified_empty');
 assert.equal(result.evidence.investigation.steps[0].status,'verified_zero');
 assert.match(result.reply,/only applies to the filters that were checked/);
 assert.doesNotMatch(result.reply,/no recent receipts/);
});

test('incomplete provider output preserves both successful outlet reads and their June coverage',async()=>{
 const prompt='Compare JYMT Kopitiam and Friends Corner profitability for June 2026 on the same operating basis. Report available values and missing inputs.';
 const {result,choices}=await conversation(prompt,[
  ()=>providerReply(call(finance.id,{...financeArgs,month:6,outlet_id:jymt.id},1)),
  ()=>providerReply(call(finance.id,{...financeArgs,month:6,outlet_id:friends.id},2)),
  ()=>new Response(JSON.stringify({status:'incomplete',output:[]})),
 ]);
 assert.deepEqual(choices[0],{type:'function',name:finance.id});
 assert.equal(result.evidence.items.length,2);
 assert.equal(result.evidence.investigation.reason,'provider_reply_incomplete');
 assert.match(result.reply,/JYMT Kopitiam · 2026-06/);
 assert.match(result.reply,/Friends Corner · 2026-06/);
 assert.match(result.reply,/900\.00/);
});

test('the full policy catalog exposes the source for the literal Staging audit paraphrases',()=>{
 const permissions=Object.fromEntries(operations.map(op=>[op.permission,true]));
 const connections=Object.fromEntries(operations.map(op=>[op.id,true]));
 const full=createBusinessDispatcher({access:{admin:true,permissions},config:{enabled:true,capability_connections:connections}});
 const names=prompt=>full.toolsForPrompt(prompt).map(tool=>tool.name);
 assert(names('Compare JYMT Kopitiam and Friends Corner profitability for June 2026 on the same operating basis. Report only available values and state any missing inputs.').includes(finance.id));
 assert(names('Find a Factory raw material stock issue, then check posted receipt movements and see what the evidence supports about open production jobs. Separate missing evidence from zero receipts.').includes('read_factory_raw_catalogue'));
});

test('spoken day windows survive cross-domain binding without altering a current balance',async()=>{
 const prompt='Compare planned shifts and current assets at Friends Corner from 1 to 7 November 2026';
 const scope=createInvestigationScope(prompt,callerFixture());
 for(const id of ['read_crew_roster','read_crew_attendance','read_asset_catalogue']){
  const {args}=await scope.bind(assistantQuery(id),{mode:'summary',outlet_name:friends.name,from:id==='read_asset_catalogue'?null:'2026-11-01',to:id==='read_asset_catalogue'?null:'2026-11-07'},prompt,{adaptive:true});
  assert.equal(args.from,id==='read_asset_catalogue'?null:'2026-11-01');
  assert.equal(args.to,id==='read_asset_catalogue'?null:'2026-11-07');
 }
 assert.equal(evidenceStatus({requested_scope:{mode:'summary'},summary:{total:51},rows:[],total_count:51,aggregate_complete:true,query_outcome:'SUCCESS'}),'verified');
});

test('retained rule citations follow the current read owner permission and connection',async()=>{
 const id='read_employee_directory',permission=assistantQuery(id).permission;
 const turn={reply:'private',evidence:{capability:'read_assistant_system_guidance',knowledge:{citations:[{read_owner:id}]}}};
 const access={admin:true,permissions:{[permission]:true}};
 const check=createEvidenceAccess({access,lookup:assistantQuery});
 const policy={enabled:true,capability_connections:{[id]:true}};
 assert.equal((await check.redact(turn,policy)).reply,'private');
 access.permissions[permission]=false;
 assert.equal((await check.redact(turn,policy)).reply,null);
 access.permissions[permission]=true;
 policy.capability_connections[id]=false;
 assert.equal((await check.redact(turn,policy)).reply,null);
});

test('month aliases resolve from verified wording and reject an invented month',async()=>{
 const read=assistantQuery('read_crew_feedback_summary');
 const bind=prompt=>createInvestigationScope(prompt,callerFixture()).bind(read,{outlet_name:friends.name,period:'2025-02'},prompt,{adaptive:true});
 assert.equal((await bind('Feedback at Friends Corner in September 2026')).args.period,'2026-09-01');
 await assert.rejects(bind('Feedback at Friends Corner'),{code:'period_scope_required'});
});

test('same-item follow-up re-reads a single verified SKU without carrying observations past revocation or a correction',async()=>{
 const op=assistantQuery('read_factory_raw_catalogue');
 const evidence={capability:op.id,source:op.source,mode:'detail',rows:[{material_code:'C1'}],
  requested_scope:{mode:'detail',sku:'C1'},total_matching:1};
 const bind=async(prompt,turns)=>{
  const scope=createInvestigationScope(prompt,{history:async()=>({turns})});
  return (await scope.bind(op,{mode:'summary',sku:null},prompt,{adaptive:true})).args;
 };
 const prompt='Check that same material against payroll.';
 const turns=[{state:'completed',evidence}];
 assert.equal((await bind(prompt,turns)).sku,'C1');
 assert.equal((await bind('For that same material, switch to SKU C2.',turns)).sku,'C2');
 assert.equal((await bind(prompt,[...turns,{scope_withheld:true}])).sku,null);
 assert.equal((await bind(prompt,[{evidence:{items:[evidence,evidence]}}])).sku,null);
 assert.equal((await bind('Show the stock totals',turns)).sku,null);
});

test('new company review cannot reuse a previous month or invented exact-match filters',async()=>{
 const prompt='Across the whole company, which risks matter? Rank them.';
 const scope=createInvestigationScope(prompt,{history:()=>prior(),caller:callerFixture().caller});
 const bind=async(id,args)=>(await scope.bind(assistantQuery(id),args,prompt,{adaptive:true})).args;
 assert.equal(await scope.describe(),null);
 const jobs=await bind('read_factory_job_summary',{mode:'list',status:'active',from:'2026-08-01',to:'2026-08-31'});
 assert.deepEqual([jobs.mode,jobs.status,jobs.from,jobs.to],['summary',null,null,null]);
 const hiring=await bind('read_recruitment_openings',{mode:'summary',status:'active',workplace:'Company'});
 assert.deepEqual([hiring.status,hiring.workplace],[null,null]);
 const staff=await bind('read_employee_directory',{mode:'summary',query:'teams',outlet_id:jymt.id});
 assert.deepEqual([staff.outlet_id,staff.query],[null,'']);
});
test('single-period financial support requires the matching amount and preserves reconciled management meaning',()=>{
 const e={requested_scope:{measure:'financials'},report:financeReport({p_outlet_id:jymt.id,p_year:2026,p_month:1})};
 const prompt='Trace the largest cost contribution';
 const check=rows=>finance.supportingChecks([e],[{capability:'read_operating_expenses',requested_scope:{month:'2026-01-01'},outlet:jymt,rows}],prompt);
 assert.equal(check([])[0].operation,'read_operating_expenses');
 assert.equal(check([{amount:100}]).length,1);
 assert.equal(check([{amount:10000}]).length,0);
 assert.match(finance.formatEvidence(e,prompt),/Management EBITDA.*Larger recorded cost component · operating expenses/);
 assert.equal(finance.supportingChecks([e],[],'Show the monthly revenue').length,0);
});

test('Agentship reuses the programme authority and separates missing periods from present exposure',async()=>{
 const op=assistantQuery('read_factory_agentship_overview');
 const a={programme:'North',month:'2026-11-01'};
 let calls=[];
 const c={rpc(name,args){
  calls.push([name,args]);
  if(name==='current_user_has_permission')return query({data:true});
  if(name==='factory_agents_admin_read')return query({data:{programmes:[{name:'North',id},{name:'South',id:unknown}],private_contact:'do-not-emit'}});
  assert.equal(name,'factory_agentship_trade_admin');
  assert.deepEqual(args,{p_programme:id,p_action:'trade_overview',p_data:{month:'2026-11'}});
  return query({data:{as_of:'2026-12-07',month:'2026-11',period_available:false,net_sales:200,active_agents:1,expired_lots:0,ranks:['do-not-emit']}});
 }};
 await assert.rejects(op.execute(c,{...a,programme:null}),{code:'entity_scope_required'});
 await assert.rejects(op.execute(c,{...a,programme:'Elsewhere'}),{code:'entity_unresolved'});
 assert.equal(calls.filter(([name])=>name==='factory_agentship_trade_admin').length,0);
 const e=await op.execute(c,a);
 assert.equal(e.monthly,null);
 assert.equal(e.period_complete,false);
 assert.equal(e.current.expired_lots,0);
 assert.equal(e.current.expiring_lots,null);
 assert.match(op.formatEvidence(e),/monthly results unavailable/);
 assert.doesNotMatch(JSON.stringify(e),/do-not-emit/);
 assert.throws(()=>op.project({report:{month:'2026-10'}},a),{code:'business_read_unavailable'});
 const d=op.project({programme:'North',report:{as_of:'2026-12-07',month:'2026-11',period_available:true,net_sales:0,completed_packs:0}},a);
 assert.equal(d.monthly.net_sales,0);
 const facts={...d,current:{...d.current,expiring_lots:1,outstanding_consignment:0,overdue_consignment:0,overdue_statements:0}};
 assert.match(op.formatEvidence(facts),/custody first/);
 for(const item of [e,facts])assert.doesNotMatch(op.formatEvidence(item),/\.\./);
 for(const outstanding_consignment of [null,42])assert.doesNotMatch(op.formatEvidence({...facts,current:{...facts.current,outstanding_consignment}}),/custody first/);
});
test('optional fulfilment links stay out of receivables discovery and respect authorization',async()=>{
 const {discoverSemanticTopics}=await import('../_shared/assistant/semanticDiscovery.js');
 const owner='read_factory_agentship_overview',dispatch='read_factory_dispatch_summary';
 const topics=(terms,ids)=>discoverSemanticTopics(operations,new Set(ids),'consignment exposure '+terms).find(t=>t.owner===owner).dependencies;
 assert.deepEqual(topics('expiry and outstanding money',[owner,dispatch]),[]);
 assert.equal(topics('warehouse dispatch',[owner,dispatch])[0].operation,dispatch);
 assert.equal(topics('delivery',[owner])[0].available,false);
 assert.equal(topics('delivery',[owner])[0].operation,undefined);
});
test('a count-only return with positive matches does not imply empty records or certification',async()=>{
 const {businessResultForAnswer}=await import('../_shared/assistant/answerComposition.js');
 const owner=assistantQuery('read_crew_skill_requirements');
 const a={mode:'summary',name:null,category:null,status:null,page:1,page_size:20};
 const data=owner.project({skills:[{name:'Prep',certification_method:'manager_review'},{name:'Close',certification_method:'learning_and_review'}]},a);
 const e={...data,requested_scope:a,capability:owner.id};
 const facts=businessResultForAnswer(e);
 assert.equal(facts.total_matching,2);
 assert.equal(facts.rows,undefined);
 assert.deepEqual(e.rows,[]);
 assert.match(owner.formatEvidence(e),/manager review 1/);
 assert.equal(owner.boundArguments({...a,status:'certified'},'Which skills must be certified?').status,null);
 assert.equal(owner.boundArguments({...a,status:'inactive'},'List inactive skills').status,undefined);
});

test('programme knowledge projects only the currently authorized common agreement',async()=>{
 const op=assistantQuery('read_factory_programme_agreement');
 const args={programme:null,query:'returns'};
 const row={id,version:2,published_at:'2026-10-02',title:'Terms',terms:'Returns require approval.'};
 let version=2,allow=true;
 const caller={rpc(name,a){return query({data:name==='current_user_has_permission'?allow:a.p_view==='agents'?
  {programmes:[{name:'Central',id}]}:{programme_id:id,current_agreement_version:version,rows:['PRIVATE'],
   agreements:[row,{...row,version:3,terms:'PRIVATE'},{...row,agent_id:id,terms:'PRIVATE'}]}});}};
 const result=await op.execute(caller,args);
 assert.match(result.knowledge.citations[0].excerpt,/approval/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
 version=null;
 assert.equal((await op.execute(caller,args)).knowledge.status,'no_current_version');
 version=4;
 await assert.rejects(op.execute(caller,args),{code:'business_read_unavailable'});
 allow=false;
 await assert.rejects(op.execute(caller,args),{code:'business_read_denied'});
});


test('a directory count keeps its own identity scope in Voice and Text',async()=>{
 const equipment=assistantQuery('read_factory_equipment');
 const make=prompt=>createInvestigationScope(prompt,callerFixture());
 const filters={name:friends.name,code:null,mode:'summary',page:1};
 const mixed=make('How many current assets are at Friends Corner, and how many Factory equipment records are there?');
 for(const check of [mixed.bind,mixed.validate]){
  await assert.rejects(check(equipment,filters),error=>
   error.code==='scope_conflict'&&error.diagnostic.scope_conflict.expected.name===null);
  assert.equal((await check(equipment,{...filters,name:null})).args.name,null);
 }
 const explicit=make('How many Factory equipment records are named Friends Corner?');
 assert.equal((await explicit.validate(equipment,filters)).args.name,friends.name);
});

test('named-month purchase ranking selects the monthly owner and preserves exact authorized code',async()=>{
 const prompt='For JYMT Kopitiam in January 2026, which supplier had the highest recorded purchase amount?';
 assert.equal(supplierPurchaseIntent(prompt),'supplier_month');
 assert.equal(supplierPurchaseIntent('Rank suppliers by recorded purchases at JYMT Kopitiam during 2026.'),'supplier_year');
 const scope=createInvestigationScope(prompt,callerFixture());
 const args={...financeArgs,outlet_id:'JYMT'};
 assert.equal((await scope.validate(finance,args)).args.outlet_id,jymt.id);
 assert.equal((await scope.bind(finance,args)).args.outlet_id,jymt.id);
 await assert.rejects(scope.validate(finance,{...args,outlet_id:'FC'}),{code:'scope_conflict'});
});

test('signed Sales Input total requires every matching amount on the authorized page',()=>{
 const sales=assistantQuery('read_sales_records');
 const data={rows:[{amount:43000},{amount:-1000}],total_matching:2};
 const args={mode:'list',page:1};
 assert.equal(sales.project(data,args).recorded_sales_total,42000);
 assert.equal(sales.project({...data,total_matching:3},args).recorded_sales_total,undefined);
 assert.equal(sales.project({...data,rows:[{amount:0},{amount:null}]},args).recorded_sales_total,undefined);
 assert.equal(sales.project(data,{...args,mode:'summary'}).recorded_sales_total,42000);
 assert.deepEqual(sales.project(data,{...args,mode:'summary'}).rows,[]);
 assert.equal(sales.project({rows:[],total_matching:0},{...args,mode:'summary'}).recorded_sales_total,0);
});
