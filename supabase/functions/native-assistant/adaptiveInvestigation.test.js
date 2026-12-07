import test from 'node:test';
import assert from 'node:assert/strict';
import {createBusinessDispatcher,assistantQuery} from './business.js';
import {createEvidenceAccess} from './retainedEvidence.js';
import {generateText} from './provider.js';
import {createAdaptiveInvestigation,investigationLimits} from './adaptiveInvestigation.js';

const jymt={id:'7cecf344-647f-48f6-8919-15f930960005',name:'JYMT Kopitiam',code:'JYMT',is_active:true};
const friends={id:'e804c48d-6343-4bf8-99d7-9893c473948f',name:'Friends Corner',code:'FC',is_active:true};
const id='81000000-0000-4000-8000-000000000001';
const finance='read_operational_financials',sales='read_sales_records',expenses='read_operating_expenses';
const purchaseYear='read_purchase_comparison',job='read_factory_job_summary',purchases='read_purchase_records',closing='read_inventory_checks';

function query(data){
 return {select(){return this;},order(){return this;},limit(){return this;},eq(){return this;},in(){return this;},
  ilike(){return this;},range(){return this;},gte(){return this;},lte(){return this;},abortSignal:async()=>data};
}
const present=amount=>({amount,presence:amount===null?'missing':'present'});
function reporting(args,driver){
 const isJymt=args.p_outlet_id===jymt.id;
 const outlet=isJymt?jymt:friends;
 const values=args.p_month!==1?[null,null,null,null]:driver==='expenses'?
  [2000,1000,isJymt?10000:0,isJymt?-9000:1000]:isJymt?[2000,1000,1000,0]:[43000,1000,1000,41000];
 return {outlet:{...outlet,scope:'outlet',outlet_count:1},period:{year:args.p_year,month:args.p_month},
  financials:Object.fromEntries(['revenue','purchase_based_cogs','opex','net_profit'].map((name,i)=>[name,present(values[i])])),closing_stock_evidence:null,closing_stock:null};
}
function fixture({driver='revenue',permissions=[finance,sales,expenses,purchases,closing].map(id=>assistantQuery(id).permission)}={}){
 const grants=Object.fromEntries([...permissions,...(permissions.includes(assistantQuery(purchases).permission)?[assistantQuery(purchaseYear).permission,...assistantQuery(purchaseYear).retainedPermissions]:[])].map(permission=>[permission,true]));
 const calls=[];
 const caller={
  from(name){
   calls.push(name);
   if(name==='outlets')return query({data:[jymt,friends]});
   if(name==='sales_records')return query({data:[{id,channel_name:'Dine-in',amount:43000}],count:1});
   if(name==='operating_expenses')return query({data:[{id,month:1,year:2026,amount:10000}]});
   if(name==='purchase_records')return query({data:[{id,outlet_id:jymt.id,supplier_id:id,month:1,year:2026,amount:1000,supplier:{name:'Aroma Jati'},category:{name:'Beverage'}}],count:1});
   if(name==='inventory_stock_checks')return query({data:[]});
   assert.fail(name);
  },
  rpc(name,args){
   calls.push([name,args]);
   if(name==='current_user_has_permission')return query({data:grants[args.permission_code]===true});
   if(name==='current_user_can_access_outlet')return query({data:true});
   if(name==='reporting_monthly_scope_financials')return query({data:reporting(args,driver)});
   assert.fail(name);
  },
 };
 const config={capability_connections:Object.fromEntries([finance,sales,expenses,purchaseYear,purchases,closing].map(id=>[id,true]))};
 const business=createBusinessDispatcher({caller,config,access:{permissions:grants},evidenceAccess:{fingerprint:async()=>id}});
 return {business,calls};
}

function tool(step,fields){
 const args={action:'discover',objective:'Explain the business result',question:'Find the owning source',purpose:'baseline',
  based_on:[],search:'profitability',page:1,operation:'',arguments_json:'',...fields};
 const {action,search,page,operation,arguments_json,...decision}=args;
 return {type:'function_call',name:action==='read'?operation:'investigate_business',call_id:'check_'+step,
  arguments:JSON.stringify(action==='read'?{...decision,filters:JSON.parse(arguments_json)}:{...decision,search,page})};
}
const read=(step,operation,args,purpose='baseline',based_on=[])=>tool(step,{action:'read',search:'',operation,arguments_json:JSON.stringify(args),
 question:purpose==='baseline'?'Verify the requested baseline':'Test the candidate explanation',purpose,based_on});
const final=(findings=[],{stop='sufficient',unknowns=[],next_check=''}={})=>({type:'message',content:[{type:'output_text',
 text:JSON.stringify({stop,findings,unknowns,next_check})}]});
const reported=(outlet_id,month=1,measure='financials')=>({outlet_id,year:2026,month,measure,compare_year:null,compare_month:null});
const facts=(statement,evidence)=>({type:'confirmed',statement,evidence});

async function play(prompt,script,{f=fixture(),history}={}){
 const trace=[],snapshots=[],payloads=[],receipts=[];
 let scriptError;
 const result=await generateText({prompt,model:'gpt-4o-mini',kind:'turn'},'fixture-provider',{...f,history,adaptive:true,
  onTool:(status,evidence)=>{if(status==='completed'&&evidence)receipts.push(evidence);},
  onInvestigation:record=>snapshots.push(record),
  onTrace:(operation,args,outcome,count,validation,decision)=>trace.push({operation:args?.operation||operation,outcome,decision}),
  transport:async(_url,{body})=>{
   const payload=JSON.parse(body);
   payloads.push(payload);
   assert.equal(payload.text.format.name,'feedx_investigation_result');
   assert(Buffer.byteLength(body)<=investigationLimits.inputBytes);
   const last=payload.input.at(-1);
   let result;
   try{result=await script(payloads.length,last?.type==='function_call_output'?JSON.parse(last.output):null,payload);}catch(error){scriptError=error;throw error;}
   if(result instanceof Response)return result;
   assert(result,'Unexpected replay provider call');
   return Response.json({status:'completed',output:[result],usage:{input_tokens:150,output_tokens:30}});
  }}).catch(error=>{throw scriptError||error;});
 if(scriptError)throw scriptError;
 return {result,trace,snapshots,payloads,receipts,calls:f.calls};
}

test('one unseen profitability question branches to different source owners based on returned evidence',async()=>{
 const prompt='Why was there such a gap between JYMT Kopitiam and Friends Corner in January 2026? Investigate their profitability.';
 for(const driver of ['revenue','expenses']){
  const next=driver==='revenue'?sales:expenses;
  const f=fixture({driver});
  const out=await play(prompt,(n,last,payload)=>{
   if(n===1)return tool(n,{});
   if(n===2){
    assert(last.analysis_contracts.some(topic=>topic.key==='net_profit'));
    assert(last.operations.some(row=>row.operation===next));
    return read(n,finance,reported(jymt.id));
   }
   if(n===3)return read(n,finance,reported(friends.id),'comparison',[last.evidence_id]);
   if(n===4){
    const largest=last.verified_comparisons.comparisons.filter(row=>/revenue|expense/i.test(row.metric))
     .toSorted((a,b)=>Math.abs(b.difference)-Math.abs(a.difference))[0];
    const selected=largest.metric.includes('revenue')?sales:expenses;
    assert.equal(selected,next);
    return read(n,selected,{outlet_id:driver==='revenue'?friends.id:jymt.id,month:'2026-01-01'},'alternative',[1,2]);
   }
   assert.equal(last?.evidence_id??JSON.parse(payload.input[1].content).observations.at(-1).evidence_id,3);
   return final([facts('The recorded components differ across the two outlets.',[1,2,3])]);
  },{f});
  assert.equal(out.receipts.length,3,JSON.stringify(out.snapshots.at(-1)));
  assert.deepEqual(out.trace.map(x=>x.operation),['find_business_queries',finance,finance,next]);
  assert.deepEqual(out.trace[3].decision.based_on,[1,2]);
  assert(out.snapshots.some(record=>record.status==='running'&&record.steps.length===3));
  assert.equal(out.snapshots.at(-1).status,'complete',JSON.stringify(out.snapshots.at(-1)));
  assert.equal(out.snapshots.at(-1).runtime.provider_calls,5);
  assert.equal(out.result.input_tokens,750);
 }
});

test('COGS follow-up reauthorizes old scope, discovers dependencies, and preserves opening and closing evidence after synthesis failure',async()=>{
 const f=fixture();
 const original=await f.business.execute(finance,reported(jymt.id),undefined,{withOutcome:true});
 const history=async()=>({turns:[{state:'completed',evidence:original}]});
 const out=await play('Dig deeper at that outlet. What stock was actually consumed? Investigate actual COGS and verify Purchase and Closing Stock.',(n,last,payload)=>{
  if(n===1){
   assert.doesNotMatch(payload.instructions,/"history_id"/);
   assert.match(payload.input[1].content,/"history_id":-1/);
   return tool(n,{search:'inventory-adjusted COGS',based_on:[-1]});
  }
  if(n===2){
   const contract=last.analysis_contracts.find(topic=>topic.key==='inventory_adjusted_cogs');
   assert(contract.dependencies.some(dependency=>dependency.operation===sales));
   assert(contract.dependencies.some(dependency=>dependency.operation===purchases));
   assert(contract.dependencies.some(dependency=>dependency.operation===closing));
   return read(n,finance,reported(jymt.id,1,'inventory_adjusted_cogs'),'coverage',[-1]);
  }
  assert.equal(last.metric_evidence[0].status,'unpublished');
  assert.equal(last.evidence_id,1);
  return Response.json({status:'incomplete',output:[]});
 },{f,history});
 assert.equal(out.receipts.length,1,JSON.stringify(out.snapshots.at(-1)));
 assert.equal(out.receipts[0].requested_scope.outlet_id,jymt.id);
 assert.deepEqual(out.receipts[0].metric_evidence[0].inputs.slice(0,2).map(input=>input.period),[{year:2025,month:12},{year:2026,month:1}]);
 assert.match(out.result.reply,/50%/);
 assert.match(out.result.reply,/Actual COGS unavailable/);
 assert.equal(out.snapshots.at(-1).reason,'provider_reply_incomplete');
 assert.equal(out.result.input_tokens,null);
});

test('discovery and repeated reads stop without another source call; measured budget retains the earlier receipt',async()=>{
 const out=await play('Investigate what explains profitability for JYMT Kopitiam in January 2026.',(n,last)=>{
  if(n===1)return tool(n,{});
  if(n===2)return read(n,finance,reported(jymt.id));
  if(n===3)return read(n,finance,{...reported(jymt.id)},'corroboration',[last.evidence_id]);
  assert.equal(last.already_read,true);
  return Response.json({status:'completed',output:[tool(n,{search:'profitability',purpose:'comparison',based_on:[1]})],
   usage:{input_tokens:18500,output_tokens:40}});
 });
 assert.equal(out.receipts.length,1,JSON.stringify(out.snapshots.at(-1)));
 assert.equal(out.calls.filter(pair=>Array.isArray(pair)&&pair[0]==='reporting_monthly_scope_financials').length,1);
 assert.equal(out.snapshots.at(-1).reason,'investigation_budget');
 assert.match(out.result.reply,/execution budget/);
 assert.equal(out.result.input_tokens,18950);
});

test('an undiscovered or restricted operation is never executed or treated as a finding',async()=>{
 const f=fixture({permissions:[assistantQuery(sales).permission]});
 const out=await play('Investigate why the Actual COGS at JYMT Kopitiam was high in January 2026.',(n,last)=>{
  if(n===1)return tool(n,{search:'Actual COGS'});
  if(n===2){
   assert(!last.operations?.some(item=>item.operation===finance));
   return read(n,finance,reported(jymt.id),'coverage');
  }
  return final([],{stop:'no_authorized_path',unknowns:['Actual COGS evidence unavailable.']});
 },{f});
 assert.equal(out.receipts.length,0);
 assert.equal(out.calls.filter(pair=>Array.isArray(pair)&&pair[0]==='reporting_monthly_scope_financials').length,0);
 assert.equal(out.snapshots.at(-1).status,'unavailable');
 assert.match(out.result.reply,/verif/i);
});

test('a broad purchasing investigation follows the month with entered costs to its recorded supplier and category',async()=>{
 const out=await play('Investigate what pushed up costs in JYMT Kopitiam’s month-by-month purchasing in 2026.',(n,last)=>{
  if(n===1)return tool(n,{search:'purchase comparison'});
  if(n===2)return read(n,purchaseYear,{outlet_id:jymt.id,mode:'supplier_year',month:'2026-01-01'});
  if(n===3){
   const recorded=last.monthly_totals.filter(row=>row.amount!==null);
   assert.deepEqual(recorded.map(row=>row.month),[1]);
   return tool(n,{search:purchases,based_on:[1],purpose:'breakdown',question:'Which entries explain the only recorded month?'});
  }
  if(n===4)return read(n,purchases,{outlet_id:jymt.id,month:'2026-01-01'},'breakdown',[1]);
  assert.equal(last.rows[0].category_name,'Beverage');
  return final([facts('Aroma Jati supplied the recorded Beverage purchase in January.',[2])],{unknowns:['Other months lack recorded entries.']});
 });
 assert.deepEqual(out.trace.map(entry=>entry.operation),['find_business_queries',purchaseYear,'find_business_queries',purchases]);
 assert.match(out.result.reply,/Aroma Jati/);
 assert.match(out.result.reply,/missing|recorded/i);
 assert.equal(out.snapshots.at(-1).status,'partial');
});

test('Factory shortage replay changes source after an empty usage filter and checks completed receiving independently',async()=>{
 const raw='read_factory_raw_catalogue',movements='read_factory_raw_movements',receipts='read_factory_raw_control_evidence';
 const grants=Object.fromEntries([raw,movements,receipts].map(key=>[assistantQuery(key).permission,true]));
 const calls=[];
 const caller={
  from(name){assert.equal(name,'factory_raw_materials');return query({data:[{id,material_code:'C1',name:'Chicken',uom:'kg',current_balance:1,min_stock_level:5,status:'active'}]});},
  rpc(name,args){
   calls.push([name,args]);
   if(name==='current_user_has_permission')return query({data:grants[args.permission_code]===true});
   if(name==='factory_get_master_id_snapshot')return query({data:[id]});
   if(name==='factory_list_raw_material_movements')return query({data:[],count:0});
   if(name==='factory_mesti_raw_material_control_receiving_report')return query({data:[{
    id,received_date:'2026-09-05',raw_material_id:id,material_code:'C1',uom:'kg',received_qty:10,status:'completed'}]});
   assert.fail(name);
  }
 };
 const config={capability_connections:{[raw]:true,[movements]:true,[receipts]:true}};
 const f={business:createBusinessDispatcher({caller,config,access:{permissions:grants},evidenceAccess:{fingerprint:async()=>id}}),calls};
 const out=await play('Investigate the Factory inventory issue for Chicken C1. Could September 2026 production usage or receiving explain it?',(n,last)=>{
  if(n===1)return tool(n,{search:'factory inventory issue'});
  if(n===2)return read(n,raw,{mode:'detail',sku:'C1'});
  if(n===3){
   assert.equal(last.rows[0].stock_status,'Low Stock');
   return read(n,movements,{sku:'C1',movement_type:'Production Usage',mode:'summary'},'breakdown',[1]);
  }
  if(n===4){
   assert.equal(last.status,'verified_zero');
   return read(n,receipts,{from:'2026-09-01',to:'2026-09-30',code:'C1'},'alternative',[2]);
  }
  assert.equal(last.rows[0].received_date,'2026-09-05');
  return final([facts('A completed receipt was recorded in September.',[3])],{stop:'no_authorized_path',unknowns:['Cause of the shortage remains unknown.']});
 },{f});
 assert.deepEqual(out.trace.map(entry=>entry.operation),['find_business_queries',raw,movements,receipts]);
 assert.equal(out.snapshots.at(-1).steps[3].purpose,'alternative');
 assert.match(out.result.reply,/recorded balance 1 kg/);
 assert.match(out.result.reply,/completed receipt line matches/);
 assert.match(out.result.reply,/does not establish|missing|partial/i);
});

test('a scoped year can drill into a returned month, while an invented month stays unresolved',async()=>{
 const f=fixture();
 const prior={capability:'read_purchase_comparison',source:'/restaurant/purchases/comparison',outlet:jymt,year:2026,
  requested_scope:{outlet_id:jymt.id,mode:'supplier_year',month:'2026-01-01'},aggregate_complete:true,monthly_totals:[{month:1,amount:1000}]};
 const prompt='Investigate purchasing performance for JYMT in 2026';
 const scopeContext=f.business.turnScope(prompt,undefined);
 const month=await f.business.execute(purchases,{outlet_id:jymt.id,month:'2026-01-01'},undefined,
  {prompt,currentEvidence:[prior],adaptive:true,scopeContext});
 assert.equal(month.requested_scope.month,'2026-01-01');
 await assert.rejects(f.business.execute(purchases,{outlet_id:jymt.id,month:'2026-06-01'},undefined,
  {prompt,currentEvidence:[prior],adaptive:true,scopeContext}),{code:'period_scope_required'});
});

test('job evidence resolves an exact pinned archived BOM and saved consumption under separate grants',async()=>{
 const operation=assistantQuery(job);
 const run='81000000-0000-4000-8000-000000000002',sop='81000000-0000-4000-8000-000000000003',recipe='81000000-0000-4000-8000-000000000004';
 const jobRow={id,job_order_no:'JO260105-01',product_name:'Sample',production_sop_id:sop,sop_version:'v3',completed_production_id:run};
 const datasets={
  factory_production_sops:[{id:sop,version:'v3',status:'archived',recipe_id:recipe,recipe_version:'v2'}],
  factory_product_recipes:[{id:recipe,recipe_code:'BOM-S1',version:'v2',status:'archived',yield_quantity:10,uom:'kg'}],
  factory_product_recipe_items:[{id,recipe_id:recipe,raw_material_id:id,quantity_used:2,uom:'kg'}],
  factory_productions:[{id:run,job_order_id:id,batch_no:'PB260105-01',completed_at:'2026-01-05T01:00:00Z'}],
  factory_production_material_usage:[{id,production_id:run,raw_material_id:id,standard_usage:2,actual_usage:3,uom:'kg'}],
 };
 const caller=missing=>({
  from(name){assert(datasets[name]);return query({data:datasets[name]});},
  rpc(name,args){return name==='current_user_has_permission'?query({data:args.permission_code!==missing}):query({data:[jobRow],count:1});},
 });
 const args={mode:'material_evidence',reference:jobRow.job_order_no};
 const complete=await operation.execute(caller(null),args,undefined,undefined,{connectedRead:()=>true});
 assert.equal(complete.pinned_bom.status,'recorded');
 assert.equal(complete.pinned_bom.rows[0].quantity_used,2);
 assert.equal(complete.production_usage.rows[0].actual_usage,3);
 assert.equal((await operation.execute(caller(null),args,undefined,undefined,{connectedRead:related=>related!=='read_factory_recipe_versions'})).pinned_bom.status,'unavailable');
 const all=Object.fromEntries([job,...complete.related_read_operations].map(id=>[id,true]));
 const permissions=Object.fromEntries(Object.keys(all).map(id=>[assistantQuery(id).permission,true]));
 const access=createEvidenceAccess({caller:caller(null),access:{permissions},lookup:assistantQuery,
  loadConfig:async()=>({capability_connections:{...all,read_factory_recipe_versions:false}})});
 assert.equal((await access.redact({evidence:complete,reply:'Historical BOM'})).scope_withheld,true);
 const restricted=await operation.execute(caller('factory_product_recipes.view'),args,undefined,undefined,{connectedRead:()=>true});
 assert.equal(restricted.pinned_bom.status,'denied');
 assert(!restricted.pinned_bom.rows);
 assert.equal(restricted.production_usage.status,'recorded');
 datasets.factory_production_sops[0].version='v4';
 assert.equal((await operation.execute(caller(null),args,undefined,undefined,{connectedRead:()=>true})).pinned_bom.status,'incompatible');
});

test('a proposed explanation needs an evidence-led alternative check and current evidence references',()=>{
 const engine=createAdaptiveInvestigation('fixture-key');
 const e=[{capability:finance},{capability:sales}];
 const claim={stop:'sufficient',unknowns:[],next_check:'',findings:[{type:'possible',statement:'Channel mix may explain the movement.',evidence:[1,2]}]};
 const answer=(value,attempts)=>engine.finish(JSON.stringify(value),e,'Investigate changes',{},attempts);
 assert.equal(answer(claim,[]),'');
 assert.match(answer(claim,[{decision:{purpose:'alternative',based_on:[1]},evidence_id:2}]),/Possible explanation/);
 assert.throws(()=>answer({...claim,findings:[facts('An invented earlier result.',[-1])]},[]),{code:'provider_reply_invalid'});
 assert.equal(answer({...claim,findings:[facts('The loss was caused by a staffing issue.',[1])]},[]),'');
});

test('a calendar year offers compatible contracts before any single-month drill-down',async()=>{
 const f=fixture(),prompt='Review purchasing at JYMT Kopitiam across 2026.';
 const scope=f.business.turnScope(prompt);
 assert.equal(scope.permitsInitialRead(assistantQuery(purchases)),false);
 assert.equal(scope.permitsInitialRead(assistantQuery(purchaseYear)),true);
 assert.equal(scope.permitsInitialRead(assistantQuery(finance)),false);
 const options={prompt,adaptive:true,scopeContext:scope};
 await assert.rejects(f.business.execute(purchaseYear,{outlet_id:jymt.id,mode:'supplier_month',month:'2026-05-01'},undefined,options),{code:'scope_conflict'});
 const result=await f.business.execute(purchaseYear,{outlet_id:jymt.id,mode:'supplier_year',month:'2026-01-01'},undefined,options);
 assert.equal(result.requested_scope.mode,'supplier_year');
 await assert.rejects(f.business.execute(purchases,{outlet_id:jymt.id,mode:'supplier_totals',month:'2026-01-01'},undefined,options),{code:'period_scope_required'});
});

test('strict discovery and first reads cannot invent evidence references',async()=>{
 const out=await play('Investigate January 2026 profitability at Friends Corner.',(n,last,payload)=>{
  if(n<=2){
   assert(payload.tools.every(t=>!t.parameters.required.includes('based_on')&&!t.parameters.properties.based_on));
   const call=n===1?tool(n,{}):read(n,finance,reported(friends.id));
   const args=JSON.parse(call.arguments);
   delete args.based_on;
   return {...call,arguments:JSON.stringify(args)};
  }
  assert(payload.tools.some(t=>t.parameters.properties.based_on));
  return final([facts('Revenue was 43000.',[1])]);
 });
 assert.equal(out.receipts.length,1);
 assert.deepEqual(out.trace[1].decision.based_on,[]);
});

test('same-scope follow-up offers fresh prior owners ahead of unrelated default sources',async()=>{
 const f=fixture();
 const original=await f.business.execute(sales,{outlet_id:jymt.id,month:'2026-01-01',channel:null,mode:'list',page:1},undefined,{withOutcome:true});
 const history=async()=>({turns:[{state:'completed',evidence:{...original,resolved_scope:{outlet:jymt,period:{year:2026,month:1,from:'2026-01-01',to:'2026-01-31'}}}}]});
 const out=await play('For that same outlet and month, which records should we check?',(n,last,payload)=>{
  if(n===1){
   assert.deepEqual(payload.tools.map(t=>t.name),[sales,'investigate_business']);
   return read(n,sales,original.requested_scope,'baseline',[-1]);
  }
  assert(last?.evidence_id,JSON.stringify(last));
  return final([facts('One matching record.',[1])]);
 },{f,history});
 assert.equal(out.receipts[0].capability,sales);
});

test('structured answers preserve multilingual text while reporting only bounded validation codes',()=>{
 const engine=createAdaptiveInvestigation('fixture-key');
 const answer=(statement,refs=[1])=>engine.finish(JSON.stringify({stop:'sufficient',unknowns:[],next_check:'',
  findings:[facts(statement,refs)]}),[{capability:finance}],'Review',{},[]);
 assert.match(answer('情况'.repeat(65)),/情况/);
 assert.equal(answer('Earnings cannot be derived as there are no expenses recorded.'),'');
 for(const [s,refs,field] of [['many'.repeat(85),[1],'statement'],['private',[2],'citation']])
  assert.throws(()=>answer(s,refs),err=>err.code==='provider_reply_invalid'&&JSON.stringify(err.diagnostic)===JSON.stringify({answer_field:field}));
});

test('compatibility field names cannot relabel management EBITDA as net profit',async()=>{
 const f=fixture();
 const out=await play('Analyze profitability at Friends Corner for January 2026.',n=>n===1?
  read(n,finance,reported(friends.id)):final([facts('Net profit was MYR 41,000.',[1])]),{f});
 assert.match(out.result.reply,/Management EBITDA/i);
 assert.doesNotMatch(out.result.reply,/Net profit/i);
});

test('a follow-up offers the matched metric owner alongside requested supporting records',async()=>{
 const f=fixture();
 const history=async()=>({turns:[{state:'completed',evidence:{capability:sales,source:'sales_records',requested_scope:{month:'2026-01-01'},outlet:jymt}}]});
 await play('For the same period and outlet, check expenses and purchases. How far do they explain earnings?',(n,last,payload)=>{
  if(n===1){
   assert(payload.tools.some(t=>t.name===finance));
   return read(n,expenses,{outlet_id:jymt.id,outlet_name:null,year:2026,month:'2026-01-01',page:1},'baseline',[-1]);
  }
  assert.equal(last.status,'verified');
  assert(!payload.tools.some(t=>t.name===expenses));
  assert(payload.tools.some(t=>t.name===finance));
  return final([facts('Checked expenses.',[1])]);
 },{f,history});
});

test('same outlet can switch to a newly named authorized source without inheriting a source restriction',async()=>{
 const f=fixture();
 const original=await f.business.execute(sales,{outlet_id:jymt.id,month:'2026-01-01',channel:null,mode:'list',page:1},undefined,{withOutcome:true});
 const history=async()=>({turns:[{state:'completed',evidence:{...original,resolved_scope:{outlet:jymt,period:{year:2026,month:1,from:'2026-01-01',to:'2026-01-31'}}}}]});
 const out=await play('For that same outlet and month, investigate operating expenses.',(n,last,payload)=>{
  if(n===1){
   assert(payload.tools.some(t=>t.name===expenses));
   return read(n,sales,original.requested_scope,'baseline',[-1]);
  }
  return final([facts('One matching record.',[1])]);
 },{f,history});
 assert.equal(out.receipts.length,1);
});

test('a verified supplier follow-up clears an earlier conflict at the equivalent read owner',async()=>{
 const prompt='For the higher-expense outlet that month, which supplier led recorded purchases and how much was recorded?';
 const month='2026-01-01';
 const period={year:2026,month:1,from:month,to:'2026-01-31'};
 const prior=[friends,jymt].map(outlet=>({
  capability:expenses,source:assistantQuery(expenses).source,requested_scope:{month},resolved_scope:{outlet,period},
  outlet,year:2026,recorded_months:1,missing_months:[],total_amount:outlet===jymt?10000:0,
 }));
 const history=async()=>({turns:[{state:'completed',evidence:{items:prior}}]});
 for(const [attemptedOutlet,verified] of [[jymt,true],[friends,false]]){
  const run=await play(prompt,(n,last)=>{
   if(n===1)return read(n,purchaseYear,{outlet_name:attemptedOutlet.name,month,mode:'supplier_year'});
   if(n===2){
    assert.equal(last.error,'scope_conflict');
    assert.deepEqual(last.scope_conflict.expected,{from:month,to:period.to});
    return read(n,purchases,{outlet_name:jymt.name,month,mode:'supplier_totals'});
   }
   assert.equal(last.evidence_id,1);
   return final([facts('Aroma Jati led JYMT Kopitiam’s January purchases at MYR 1,000.',[1])]);
  },{history});
  assert.match(run.result.reply,/Aroma Jati.*JYMT Kopitiam.*January 2026.*1,000/);
  assert.equal(run.result.reply.includes('The read conflicted with the requested scope.'),!verified);
  assert.equal(run.snapshots.at(-1).status,verified?'complete':'partial');
  assert.equal(run.snapshots.at(-1).steps[0].code,'scope_conflict');
 }
});
