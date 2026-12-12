import test from 'node:test';
import assert from 'node:assert/strict';
import {analysisStrategy,objectiveText,depthLimits,compactResult} from './analysisStrategy.js';
import {reportFreshness} from './reportFreshness.js';
import {partialInvestigationReply} from './investigationEvidence.js';
import {validateBody} from './handler.js';
import {createInvestigationScope} from './investigationScope.js';
import {assistantQuery} from './business.js';

test('task effort changes without changing access or silently converting a quarter into a month',async()=>{
 assert.equal(analysisStrategy('How many outlets?'),'quick');
 assert.equal(analysisStrategy('What evidence might explain the shortage?'),'standard');
 assert.equal(analysisStrategy('Evaluate staffing risks and supply risks'),'deep');
 assert.equal(analysisStrategy('Business report · staffing'),'report');
 assert.equal(analysisStrategy('Continue investigation · can we confirm that?'),'deep');
 assert.equal(analysisStrategy('Quick · investigate a risk'),'quick');
 assert.equal(analysisStrategy('评估生产风险'),'standard');
 assert.equal(analysisStrategy('Siasat prestasi cawangan'),'standard');
 assert.equal(objectiveText('Live certification Q3. Investigate January 2026.'),'Investigate January 2026.');
 assert.equal(objectiveText('Investigate Q3 2026.'),'Investigate Q3 2026.');
 assert.ok(Object.values(depthLimits).every(t=>t.workMs<=29000&&t.output<=1150));
 const scope=createInvestigationScope('Compare the company’s recent business performance',{now:new Date('2026-01-01T00:00:00Z'),
  caller:{from:()=>({select(){return this},order(){return this},limit(){return this},abortSignal:()=>({data:[]})})}});
 await assert.rejects(scope.bind(assistantQuery('read_operational_financials'),{year:2020,month:1,measure:'financials'},undefined,{adaptive:true}),{code:'scope_conflict'});
 const check=await scope.bind(assistantQuery('read_operational_financials'),{year:2025,month:12,measure:'financials'},undefined,{adaptive:true});
 assert.equal(check.args.year,2025);
 assert.equal(check.args.month,12);
 assert.equal(check.args.outlet_id,null);
});
test('freshness requires a visible saved version, authorized re-read and an exact, stable comparison',async()=>{
 const id='81000000-0000-4000-8000-000000000001';
 assert.throws(()=>validateBody({action:'report_freshness',turn_id:id,session_id:id,arguments:{}}));
 const record={capability:'read_example',source:'/source',as_of:'before',access_scope_proof:'fingerprint',requested_scope:{year:2026},rows:[{value:0,code:'A'}]};
 const turn={state:'completed',prompt:'Business report · review',evidence:record};
 const read=patch=>({execute:async(id,args,signal,options)=>{
  assert.deepEqual(args,record.requested_scope);assert.equal(options.adaptive,true);
  return {...record,as_of:'now',...patch};
 }});
 const check=async(t,dispatcher)=> (await reportFreshness(t,dispatcher)).status;
 assert.equal(await check(turn,read({rows:[{code:'A',value:0}]})),'unchanged');
 assert.equal(await check(turn,read({rows:[{value:null,code:'A'}]})),'changed');
 assert.equal(await check(turn,read({access_scope_proof:'revoked'})),'unknown');
 assert.equal(await check(turn,{execute(){throw Error('denied');}}),'unknown');
 assert.equal(await check({...turn,scope_withheld:true},read({})),'unknown');
 assert.equal(await check({...turn,prompt:'just a turn'},read({})),'unknown');
});
test('qualified fallbacks retain exact zero filters, and model samples never truncate private records',()=>{
 const entry={capability:'read_factory_raw_movements',aggregate_complete:true,total_matching:0,requested_scope:{sku:'C1',from:'2026-09-01',to:'2026-09-30',movement_type:'Production Usage'}};
 const reply=partialInvestigationReply({confirmed:[entry],attempts:[],business:{},reason:'provider_timeout',prompt:'Help'});
 for(const part of ['C1','2026-09-01','2026-09-30','Production Usage','0 matching','only applies'])assert.ok(reply.includes(part));
 const item={capability:'read_example',outlet_coverage:{checked:8},by_outlet:Array(8).fill({status:'missing'})};
 assert.equal(compactResult(item,'').by_outlet.length,5);
 assert.equal(item.by_outlet.length,8);
});

test('report export rechecks independently registered source gates including related reads',async()=>{
 const {reportExportAllowed}=await import('./reportFreshness.js');
 const turn={state:'completed',prompt:'Business report · overview',evidence:{capability:'read_factory_job_summary',related_read_operations:['read_factory_recipe_versions']}};
 const caller=revoked=>({
  from(){return {select(){return this;},in(_,values){return {abortSignal:async()=>({data:values.map(code=>({code}))})};}};},
  rpc(_,args){return {abortSignal:async()=>({data:Object.fromEntries(args.p_codes.map(code=>[code,code!==revoked]))})};},
 });
 assert.equal(await reportExportAllowed(turn,caller(),assistantQuery),true);
 for(const code of ['reports.export','factory_product_recipes.export','factory_job_orders.export'])
  assert.equal(await reportExportAllowed(turn,caller(code),assistantQuery),false);
});

test('each analytical read has a strict typed contract with the canonical enums and no free-form arguments',async()=>{
 const {investigationRead,normalizeDecision}=await import('./adaptiveInvestigation.js');
 const {operations,queryTool}=await import('./business.js');
 for(const op of operations.filter(op=>op.kind==='READ')){
  const tool=investigationRead({operation:op.id,...queryTool(op)});
  assert.equal(tool.name,op.id);
  const filters=tool.parameters.properties.filters;
  assert.equal(filters.additionalProperties,false);
  assert.deepEqual(filters.required,Object.keys(filters.properties));
  assert(!tool.parameters.properties.arguments_json);
  if(filters.properties.outlet_name)assert(!filters.properties.outlet_id);
 }
 const fields={objective:'Review',question:'Which records?',purpose:'baseline',based_on:[],filters:{mode:'summary'}};
 assert.equal(normalizeDecision('read_sales_records',fields).arguments_json,'{"mode":"summary"}');
 assert.equal(normalizeDecision('read_sales_records',{...fields,operation:'prepare_marketing_caption'}),null);
});

test('a retained drill-down stays on the sole supported outlet month while ambiguous evidence stays unresolved',async()=>{
 const outlet={id:'81000000-0000-4000-8000-000000000009',name:'Example'};
 const annual={capability:'annual',requested_scope:{mode:'supplier_year',month:'2026-01-01'},outlet,aggregate_complete:true,
  monthly_totals:[{month:3,amount:0},{month:4,amount:200}]};
 const march={capability:'monthly',requested_scope:{mode:'supplier_totals',month:'2026-03-01'},resolved_scope:{outlet}};
 const scope=(items,prompt='What about that same outlet?')=>createInvestigationScope(prompt,{history:async()=>({turns:[{state:'completed',evidence:{items}}]})}).describe();
 const expected=[{from:'2026-03-01',to:'2026-03-31'}];
 assert.deepEqual((await scope([annual,march])).periods,expected);
 assert.deepEqual((await scope([march])).periods,expected);
 assert.equal((await scope([annual,march,{...march,requested_scope:{month:'2026-04-01'}}])).periods.length,3);
 assert.equal((await scope([annual,{...march,resolved_scope:{outlet:{...outlet,id:'different'}}}])).periods.length,2);
 assert.equal((await scope([{...annual,aggregate_complete:false},march])).periods.length,2);
 assert.equal((await scope([annual,march],'Compare the same year')).periods.length,2);
});

test('an undated same-outlet read does not erase or transfer a verified period',async()=>{
 const prior={state:'completed',evidence:{capability:'sales',requested_scope:{month:'2026-05-01'},outlet:{id:'a'}}};
 const through=(id,history=prior)=>createInvestigationScope('For the same period, check expenses',{history:async()=>({turns:[
  history,{state:'completed',prompt:'Check assets at that same outlet',evidence:{capability:'assets',requested_scope:{mode:'list'},outlet:{id}}}
 ]})}).describe();
 assert.equal((await through('a')).periods[0].from,'2026-05-01');
 assert.deepEqual((await through('b')).periods,[]);
 assert.deepEqual((await through('a',{...prior,scope_withheld:true})).periods,[]);
});

test('partial evidence renders a paginated total once and preserves later distinct filter results',()=>{
 const entry=(page,status,total)=>({capability:'read_outlet_directory',total_matching:total,aggregate_complete:true,
  requested_scope:{mode:'list',page,status}});
 const confirmed=[entry(1,'all',22),entry(2,'all',22),entry(1,'active',8),entry(1,'inactive',14)];
 const reply=partialInvestigationReply({confirmed,attempts:[],prompt:'Check the outlets',business:{}});
 assert.equal(reply.match(/22 matching records/g)?.length,1);
 assert.match(reply,/14 matching records/);
});
