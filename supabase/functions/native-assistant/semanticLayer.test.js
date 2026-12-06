import test from 'node:test';
import assert from 'node:assert/strict';
import {assistantQuery,businessCapabilities,createBusinessDispatcher,operations,queryTool} from './business.js';
import {discoverQueries} from '../_shared/assistant/queryDiscovery.js';
import {evidenceStatus} from './investigationEvidence.js';

const finance=assistantQuery('read_operational_financials');
const outlet={id:'7cecf344-647f-48f6-8919-15f930960005',name:'JYMT Kopitiam',code:'JYMT',scope:'outlet',outlet_count:1};
const amount=(value,presence=value===null?'missing':'present')=>({amount:value,presence});
const publication=(value,valued=5,total=5)=>({amount:value,valuation_status:valued===total?'complete':'partial',valued_item_count:valued,total_item_count:total});
const args={outlet_id:outlet.id,year:2026,month:1,compare_year:null,compare_month:null};
function report({year=2026,month=1,purchases=1000,revenue=2000,closing=null,purchasePresence}={}){
 return {outlet,period:{year,month},financial_completeness:'complete',closing_stock:closing?.valuation_status==='complete'?closing.amount:null,
  closing_stock_evidence:closing,financials:{revenue:amount(revenue),purchase_based_cogs:amount(purchases,purchasePresence),opex:amount(10000),net_profit:amount(-9000)}};
}
function fixture({current=report(),opening=report({year:2025,month:12}),permission=true}={}){
 const reads=[];
 return {reads,caller:{rpc(name,a){
  if(name==='current_user_has_permission')return {abortSignal:async()=>({data:permission})};
  assert.equal(name,'reporting_monthly_scope_financials');
  reads.push([a.p_year,a.p_month,a.p_outlet_id]);
  const record=a.p_year===2026&&a.p_month===1?current:opening;
  return {abortSignal:async()=>record instanceof Error?Promise.reject(record):record?.code?{error:record}:{data:record}};
 }}};
}

const registered=operations.map(operation=>({...operation,tool:queryTool(operation)}));
const connected=Object.fromEntries(operations.map(operation=>[operation.id,true]));
const allPermissions=Object.fromEntries(operations.map(operation=>[operation.permission,true]));
const search=(prompt,permissions=allPermissions)=>discoverQueries(registered,businessCapabilities({capability_connections:connected},{permissions}),{search:prompt,page:1});

test('semantic discovery names relevant definitions and authorized source paths on demand',()=>{
 const result=search('What made actual cost of goods sold high? Check sales and closing stock.');
 assert.equal(result.not_business_evidence,true);
 const actual=result.analysis_contracts.find(topic=>topic.key==='inventory_adjusted_cogs');
 assert(actual.requested_read);
 assert.match(actual.formula,/Opening inventory .* closing inventory/);
 assert(actual.dependencies.some(dep=>dep.operation==='read_sales_records'));
 assert(actual.dependencies.some(dep=>dep.operation==='read_inventory_checks'&&dep.mode==='closing'));
 assert(result.operations.some(op=>op.operation==='read_operational_financials'&&op.parameters.properties.measure.enum.includes('inventory_adjusted_cogs')));
 assert(result.operations.some(op=>op.operation==='read_sales_records'));
 assert.equal(search('hello there').analysis_contracts,undefined);
 const ratio=search('What share of revenue went to purchases?').analysis_contracts[0];
 assert.equal(ratio.key,'purchase_ratio');
 assert.equal(ratio.requested_read,true);
 assert.match(ratio.formula,/net Revenue/);
});

test('metadata hides restricted paths and the READ remains independently authorized',async()=>{
 const result=search('Actual COGS',{'reports.view':true});
 const actual=result.analysis_contracts[0];
 const edge=actual.dependencies.find(dep=>dep.role==='Closing publication and revision status');
 assert.deepEqual(Object.keys(edge).sort(),['available','join','role']);
 assert.equal(edge.available,false);
 assert(!JSON.stringify(result).includes('read_inventory_checks'));
 assert(!JSON.stringify(result).includes('read_sales_records'));
 assert.equal(search('Actual COGS',{'factory_raw_inventory.view':true}).analysis_contracts,undefined);
 const denied=fixture({permission:false});
 await assert.rejects(finance.execute(denied.caller,{...args,measure:'inventory_adjusted_cogs'}),{code:'business_read_denied'});
 assert.equal(denied.reads.length,0);
});

test('Purchase Ratio uses complete net Revenue and preserves recorded zero, missing, incomplete and incompatible states',async()=>{
 for(const [current,status,value] of [
  [report(),'available',50],[report({purchases:0}),'available',0],[report({purchases:null}),'missing',null],
  [report({revenue:0}),'incompatible',null],[report({revenue:-10}),'incompatible',null],
  [report({purchases:25,purchasePresence:'partial'}),'incomplete',null],
 ]){
  const {caller,reads}=fixture({current});
  const evidence=await finance.execute(caller,{...args,measure:'purchase_ratio'});
  assert.deepEqual([evidence.metric_evidence[0].status,evidence.metric_evidence[0].value],[status,value]);
  assert.deepEqual(reads,[[2026,1,outlet.id]]);
 }
 assert.equal(finance.scopeTextArguments({measure:'financials'},'What share of revenue went to purchases?').measure,'purchase_ratio');
 assert.equal(finance.scopeTextArguments({measure:'financials'},'Compare purchase-based COGS and OpEx.').measure,'financials');
});

test('Actual COGS checks immediately preceding and current publications and retains qualified evidence on failure',async()=>{
 for(const [opening,current,status] of [
  [report({year:2025,month:12}),report(),'unpublished'],
  [report({year:2025,month:12,closing:publication(0)}),report({closing:publication(140,1,3)}),'incomplete'],
  [report({year:2025,month:12,closing:publication(0)}),report({closing:publication(0)}),'unavailable'],
  [new Error('transport failure'),report({closing:publication(0)}),'query_failed'],
 ]){
  const {caller,reads}=fixture({current,opening});
  const evidence=await finance.execute(caller,{...args,measure:'inventory_adjusted_cogs'});
  const [actual,ratio]=evidence.metric_evidence;
  assert.equal(actual.status,status);
  assert.equal(actual.value,null);
  assert.equal(ratio.value,50);
  assert.equal(evidenceStatus(evidence),'partial_coverage');
  assert.deepEqual(reads,[[2026,1,outlet.id],[2025,12,outlet.id]]);
  if(status==='unavailable')assert(actual.inputs.slice(0,2).every(input=>input.status==='available'&&input.value===0));
  if(status==='query_failed')assert.equal(actual.inputs[0].error,'business_read_unavailable');
  assert.match(finance.formatEvidence(evidence),/Inventory-adjusted Actual COGS unavailable/);
  assert.match(finance.formatEvidence(evidence),/Purchase Ratio 50%/);
 }
});

test('a Factory inventory question discovers receipts, ledger, jobs and BOM with grain and coverage boundaries',()=>{
 const result=search('Investigate a Factory inventory issue and whether production jobs explain the shortage.');
 const inventory=result.analysis_contracts.find(topic=>topic.key==='recorded_balance');
 assert(inventory);
 assert.match(inventory.limitations,/zero matching posted events/);
 assert.deepEqual(inventory.dependencies.filter(dep=>dep.available).map(dep=>dep.operation),[
  'read_factory_raw_movements','read_factory_raw_control_evidence','read_factory_job_summary',
  'read_factory_recipe_versions','read_factory_operational_pipeline','read_factory_batch_lineage',
 ]);
 assert(result.analysis_contracts.find(topic=>topic.key==='job_and_versioned_bom').limitations.includes('matching published SOP and recipe version'));
 assert(result.operations.some(op=>op.operation==='read_factory_raw_control_evidence'));
});

test('the same dispatcher publishes matched metadata without executing or retaining a domain read',async()=>{
 const {caller,reads}=fixture();
 const dispatcher=createBusinessDispatcher({caller,config:{capability_connections:connected},access:{permissions:allPermissions}});
 const result=await dispatcher.execute('find_business_queries',{search:'raw material receipts',page:1},undefined,{withOutcome:true});
 assert(result.analysis_contracts.some(topic=>topic.key==='raw_movement_and_receiving'));
 assert(!result.capability);
 assert.deepEqual(reads,[]);
});

test('peer profitability is computed only for matching coordinates and complete recorded cost inputs',()=>{
 const corner={...outlet,id:'another',name:'Friends Corner',code:'FC'};
 const evidence=(r)=>({capability:finance.id,source:finance.source,version:finance.version,report:r,query_outcome:'SUCCESS'});
 const base=report(),peer={...report(),outlet:corner,financials:{revenue:amount(43000),purchase_based_cogs:amount(5859),opex:amount(0),net_profit:amount(37141)}};
 const dispatcher=createBusinessDispatcher({config:{},access:{}});
 const result=dispatcher.validAnswerAmounts('Both were profitable.',[evidence(base),evidence(peer)],{compare:true});
 const cost=result.comparisons.find(row=>row.metric==='Reported operating expenses');
 const profit=result.comparisons.find(row=>row.metric==='Operational management EBITDA');
 assert.equal(cost.observed.value,0);
 assert.equal(profit.difference,46141);
 assert.equal(dispatcher.analyze([evidence(base),evidence({...peer,period:{year:2026,month:6}})]),null);
});
