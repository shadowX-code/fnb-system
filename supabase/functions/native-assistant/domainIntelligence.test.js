import test from 'node:test';
import assert from 'node:assert/strict';
import {assistantQuery,operations} from './business.js';
import {discoverQueries} from '../_shared/assistant/queryDiscovery.js';
import {loadJobMaterialEvidence} from '../_shared/factory/jobMaterialEvidence.js';
import {loadSupplierPurchases} from '../_shared/restaurant/supplierPurchases.js';

const search=(search,skip=[])=>discoverQueries(operations,operations.filter(op=>op.kind==='READ'&&!skip.includes(op.id))
 .map(op=>({id:op.id,availability:'connected'})),{search,page:1});

test('owner terms discover analytical dependencies without announcing disabled operations',()=>{
 for(const [prompt,operation,edge] of [
  ['What is happening with our workforce?','read_employee_directory','read_crew_roster'],
  ['Are there recurring problems with operational compliance?','read_crew_task_snapshot','read_crew_published_sop'],
  ['How did our marketing efforts perform?','read_marketing_social_performance','read_marketing_campaigns'],
  ['What risks are there in our inventory?','read_inventory_stock_evidence','read_inventory_orders'],
  ['Could quality issues affect the next production run?','read_factory_production_records','read_factory_processing_control'],
  ['Which branches were more profitable?','read_operational_financials','read_sales_records'],
 ]){
  const result=search(prompt);
  assert(result.operations.some(row=>row.operation===operation),prompt);
  assert(result.analysis_contracts.some(topic=>topic.dependencies.some(link=>link.operation===edge)),prompt);
  assert(!JSON.stringify(search(prompt,[edge])).includes(edge));
 }
 assert.equal(search('read_crew_task_snapshot').operations.length,1);
});

const response=(data,count)=>({select(){return this;},eq(){return this;},in(){return this;},order(){return this;},
 limit(){return this;},abortSignal:async()=>({data,count})});
test('the Job Order RPC only orders projected columns and material scope needs an exact reference',async()=>{
 const owner=assistantQuery('read_factory_job_summary');
 let fields;
 const projected={...response([],0),select(value){fields=value.split(',');return this;},
  order(column){assert(fields.includes(column),column);return this;},range(){return this;},ilike(){return this;}};
 const caller={rpc(name){return name==='current_user_has_permission'?response(true):projected;}};
 assert.throws(()=>owner.validate({mode:'material_evidence'}),{code:'tool_arguments_invalid'});
 assert.throws(()=>owner.validate({mode:'material_evidence',reference:'JO-5',page:2}),{code:'tool_arguments_invalid'});
 const evidence=await owner.execute(caller,{mode:'material_evidence',reference:'JO-5'});
 assert.equal(evidence.match_status,'not_found');
});

test('saved material usage resolves labels only through an independently authorized raw catalogue',async()=>{
 const tables={factory_productions:[{id:'production',job_order_id:'job',completed_at:'2026-02-01'}],
  factory_production_material_usage:[{id:'item',production_id:'production',raw_material_id:'material',actual_usage:0,uom:'kg'}],
  factory_raw_materials:[{id:'material',name:'Rub',material_code:'R1',manual_unit_cost:999}]};
 const caller={from:table=>response(tables[table]),rpc:()=>response(true)};
 const job={total_matching:1,rows:[{id:'job',completed_production_id:'production'}]};
 const full=await loadJobMaterialEvidence(caller,job,undefined,()=>true);
 assert.equal(full.production_usage.rows[0].material_code,'R1');
 assert.equal(full.production_usage.rows[0].actual_usage,0);
 assert(!JSON.stringify(full).includes('manual_unit_cost'));
 assert(full.related_read_operations.includes('read_factory_raw_catalogue'));
 const restricted=await loadJobMaterialEvidence(caller,job,undefined,name=>name!=='read_factory_raw_catalogue');
 assert(!JSON.stringify(restricted).includes('R1'));
});

test('supplier and displayed category totals use the same complete snapshot without counting missing months',async()=>{
 const outlet={id:'shop'},base={outlet_id:'shop',year:2026,month:1,supplier_id:'s',supplier:{name:'East',category:'Dry'}};
 const entries=[{...base,id:'1',amount:10,category:{name:'Tea'}},{...base,id:'2',amount:0},{...base,id:'3',amount:2,category:{name:'Tea'}}];
 const e=await loadSupplierPurchases({from:()=>response(entries,entries.length)},{month:'2026-01-01',page:1},outlet,true);
 assert.deepEqual(e.category_breakdown.map(r=>[r.category_name,r.amount,r.supplier_fallback_count]),[['Tea',12,0],['Dry',0,1]]);
 assert.equal(e.monthly_totals[1].amount,null);
 assert.equal(e.recorded_total,12);
});

test('population review ranks only complete EBITDA, qualifies missing and failed outlets, and fails closed on denial',async()=>{
 const finance=assistantQuery('read_operational_financials');
 const members=['A','B','C','D'].map((name,i)=>({id:'10000000-0000-4000-8000-00000000000'+i,name,is_active:true}));
 const args={year:2026,month:1,measure:'outlet_review',outlet_id:null};
 const caller=denied=>({from:()=>response([...members]),rpc(name,{p_outlet_id:id}){
  if(name==='current_user_has_permission')return response(true);
  const member=members.find(x=>x.id===id);
  if(member?.name==='D')return {abortSignal:async()=>({error:{code:denied?'42501':'503'}})};
  const amount=member?.name==='A'?0:member?.name==='B'?-5:null;
  const source=amount===null?{amount:null,presence:'missing'}:{amount,presence:'present'};
  return response({period:{month:1,year:2026},outlet:{id,name:member?.name||'All Outlets',scope:id?'outlet':'all',outlet_count:id?1:members.length},
   financial_completeness:amount===null?'incomplete':'complete',financials:{revenue:source,purchase_based_cogs:source,opex:source,net_profit:source}});
 }});
 const evidence=await finance.execute(caller(false),args);
 assert.equal(evidence.period_complete,false);
 assert.equal(evidence.outlet_coverage.complete,2);
 assert.deepEqual(evidence.by_outlet.map(row=>[row.outlet.name,row.status]),[['B','complete'],['A','complete'],['C','missing'],['D','query_failed']]);
 assert(finance.answerAmounts(evidence).includes(0));
 assert.match(finance.formatEvidence(evidence),/Comparable outlets 2\/4/);
 assert.throws(()=>finance.validate({...args,outlet_id:members[0].id}),{code:'tool_arguments_invalid'});
 await assert.rejects(finance.execute(caller(true),args),{code:'business_read_denied'});
});

test('exact job material enquiries use the versioned owner detail, never a raw SKU as product',()=>{
 const jobs=assistantQuery('read_factory_job_summary');
 const args={mode:'list',page:1,sku:'ABC'};
 const chosen=jobs.scopeTextArguments(args,'Which ingredients did job JO261101-102 consume? Check raw material ABC.');
 assert.equal(chosen.mode,'material_evidence');
 assert.equal(chosen.reference,'JO261101-102');
 assert.equal(chosen.sku,null);
 assert.equal(jobs.scopeTextArguments(args,'Compare usage on JO261101-102 and JO261101-103.'),args);
 assert.equal(jobs.scopeTextArguments(args,'Status of JO261101-102?'),args);
});

test('only compatible and complete financial evidence supports the largest arithmetic driver',()=>{
 const owner=assistantQuery('read_operational_financials');
 const entry=(id,sales,cost,opex)=>({requested_scope:{measure:'financials'},report:{outlet:{id,name:id},period:{month:1,year:2026},financial_completeness:'complete',
  financials:Object.fromEntries(Object.entries({revenue:sales,purchase_based_cogs:cost,opex,net_profit:sales-cost-opex}).map(([k,amount])=>[k,{presence:'present',amount}]))}});
 const a=entry('First',800,100,60),b=entry('Second',300,80,90);
 const [fact]=owner.comparisonHighlights([a,b]);
 assert.match(fact.label,/revenue/);
 assert.equal(fact.value,-500);
 b.report.period.month=2;
 assert.deepEqual(owner.comparisonHighlights([a,b]),[]);
 b.report.period.month=1;b.report.financial_completeness='incomplete';
 assert.deepEqual(owner.comparisonHighlights([a,b]),[]);
});

test('marketing metric slots do not imply measured outcomes',()=>{
 const op=assistantQuery('read_marketing_social_performance');
 assert.equal(op.scopeTextArguments({mode:'summary'},'Assess engagement').mode,'list');
 assert.match(op.formatEvidence({rows:[{growth:null,cumulative:null},{growth:null,cumulative:0}]}),/1\/2 displayed/);
});

test('owner correction uses bound coordinates without granting access or changing submitted filters',()=>{
 const finance=assistantQuery('read_operational_financials');
 const input={measure:'outlet_review'};
 assert.deepEqual(finance.boundArguments(input,'',{}),{});
 assert.equal(finance.boundArguments(input,'',{outlet:{id:'single'}}).measure,'financials');
 const raw=assistantQuery('read_factory_raw_catalogue');
 const a={mode:'list',page:1,sort:'balance_desc',sku:'A1',query:'Pear',availability:'all',status:'all',uom:null};
 const result=raw.validate({...a,...raw.boundArguments(a,'How much is left for SKU A1 (Pear)?')});
 assert.equal(result.query,'Pear');assert.equal(result.mode,'detail');assert.equal(result.sku,'A1');
 const purchase=assistantQuery('read_purchase_records');
 assert.deepEqual(purchase.boundArguments({mode:'summary',sort:'amount_desc'},'Investigate cost risks.'),{mode:'list'});
});

test('report conclusions keep the financial result and distinguish a monthly total from transaction evidence',async()=>{
 const {reportConclusion}=await import('./investigationEvidence.js');
 const business={reportContext:(e,p,l)=>assistantQuery(e.capability).reportContext(e,p,l)};
 const financials=Object.fromEntries(Object.entries({revenue:300,purchase_based_cogs:100,opex:500,net_profit:-300}).map(([key,amount])=>[key,{amount,presence:'present'}]));
 const report={capability:'read_operational_financials',requested_scope:{measure:'financials'},report:{financials,outlet:{name:'Outlet',id:'a'},period:{year:2026,month:1},financial_completeness:'complete'}};
 const opex={capability:'read_operating_expenses',requested_scope:{month:'2026-01-01'},total_amount:500,recorded_months:1,missing_months:[],outlet:{name:'Outlet'}};
 const result=reportConclusion('Next check · None, all done.',[report,opex],business,'Trace the supporting expense records.');
 assert.equal(result.gap,true);assert.match(result.reply,/Management EBITDA.*300\.00/);assert.match(result.reply,/monthly totals only/);
 assert.doesNotMatch(result.reply,/all done/);assert.match(result.reply,/\[2\]/);
 report.report.financials.opex.presence='missing';
 assert.equal(reportConclusion('Partial',[report],business,'What happened?').reply,'Partial');
});

test('job pipeline and grouped recipe or stock counts cannot certify production impact',()=>{
 const pipeline=assistantQuery('read_factory_operational_pipeline'),raw=assistantQuery('read_factory_raw_catalogue'),recipe=assistantQuery('read_factory_recipe_versions');
 const items=[pipeline,recipe,raw].map(({id})=>({capability:id}));
 assert(pipeline.requiresQualification(items));assert(!pipeline.requiresQualification(items.slice(0,1)));
 const text=recipe.formatEvidence({requested_scope:{mode:'summary',measure:'current_products',status:'active'},total_matching:3,aggregate_complete:true,
  current_products:{total:6,by_status:{draft:3,active:3,archived:0}}},'Assess production readiness');
 assert.match(text,/6 current product standards.*3 active.*3 draft/);
 assert.doesNotMatch(text,/6 active/);
 assert.match(raw.formatEvidence({mode:'summary',total_scoped_materials:7,low_stock_count:1,out_of_stock_count:1}),/1 low stock.*1 out of stock.*cannot establish/);
});

test('production vocabulary exposes ingredient evidence and keeps filtered registers separate from dashboards',()=>{
 const result=search('Could ingredient availability constrain the next run?');
 assert(result.operations.some(r=>r.operation==='read_factory_raw_catalogue'));
 const recipes=assistantQuery('read_factory_recipe_versions');
 assert.deepEqual(recipes.boundArguments({status:'all'}),{status:null});
 assert.deepEqual(recipes.boundArguments({status:'draft'}),{});
 const jobs=assistantQuery('read_factory_job_summary');
 assert.deepEqual(jobs.boundArguments({mode:'summary',status:'all',from:'2026-09-01',to:'2026-09-30'}),{status:null,mode:'list'});
});
