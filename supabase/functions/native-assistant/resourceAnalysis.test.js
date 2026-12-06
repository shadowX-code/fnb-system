import test from 'node:test';
import assert from 'node:assert/strict';
import {createBusinessDispatcher,assistantQuery} from './business.js';
import {investigationRead} from './adaptiveInvestigation.js';
import {createInvestigationScope} from './investigationScope.js';
import {groupRecords,periodDeltas,requestedGrouping,resourceProfile} from '../_shared/assistant/resourceAnalysis.js';
import {countedRows} from '../_shared/assistant/readContract.js';
import {knowledgeResult} from '../_shared/assistant/knowledge.js';

const id='read_recruitment_openings',op=assistantQuery(id);
function dispatcher(permission=true){
 const caller={rpc(name){return {abortSignal(){
  if(name==='current_user_has_permission')return {data:permission};
  assert.equal(name,'recruitment_admin_data');
  return {data:{openings:Array.from({length:26},(_,i)=>({id:i,title:'redacted',status:i<21?'open':'draft',workplace:'A'}))}};
 }}}};
 return createBusinessDispatcher({caller,config:{capability_connections:{[id]:true,read_employee_directory:true}},
  access:{permissions:{[op.permission]:permission}},evidenceAccess:{fingerprint:async()=>'verified'}});
}
test('resource discovery hides unauthorized relationships and projects only declared dimensions',async()=>{
 const b=dispatcher();
 assert.deepEqual(b.resourceIndex(),[id]);
 const found=b.investigationSources(id);
 assert.ok(!JSON.stringify(found.analysis_contracts).includes('read_employee_directory'));
 assert.deepEqual(b.investigationSources('zzzz').authorized_resources,[id]);
 assert.deepEqual(dispatcher(false).resourceIndex(),[]);
 const tool=investigationRead(found.operations[0]);
 assert.deepEqual(tool.parameters.properties.filters.properties.group_by.items.enum,['workplace','status']);
 for(const val of [[],['title'],['status','status'],['__proto__'],['id'],['status','workplace','title'],'status'])
  assert.equal(requestedGrouping(op,val),false);
 assert.equal(resourceProfile(assistantQuery('read_payroll_holiday_policy')).operations.includes('retrieve_text'),true);
});
test('ranking applies filters before grouping, preserves proof and suppresses incidental record identities',async()=>{
 const args={mode:'list',page:1,workplace:'A',group_by:['workplace','status']};
 const opts={adaptive:true,withOutcome:true,prompt:'rank current openings by status'};
 const b=dispatcher(),e=await b.execute(id,args,null,opts);
 assert.equal(e.grouping.matched,26);
 assert.equal((await b.execute(id,{...args,mode:'summary'},null,opts)).grouping.matched,26);
 assert.equal(e.grouping.top[0].count,21);
 assert.match(b.formatPartial(id,e,opts.prompt),/staffing targets/);
 assert.equal(e.access_scope_proof,'verified');
 assert.ok(!JSON.stringify(e).includes('redacted'));
 assert.equal((await b.execute(id,{...args,status:'draft'},null,opts)).grouping.matched,5);
 assert.equal((await b.execute(id,args,null,{...opts,currentEvidence:[e]})).already_read,true);
 assert.equal((await b.execute(id,{...args,group_by:['status']},null,{...opts,currentEvidence:[e]})).grouping.axes.length,1);
 await assert.rejects(dispatcher(false).execute(id,args,null,opts),{code:'business_read_denied'});
 for(const bad of [{group_by:['title']},{page:2},{mode:'detail'},{sql:'select 1'}])
  await assert.rejects(b.execute(id,{...args,...bad},null,opts),{code:'tool_arguments_invalid'});
});
test('ranked counts handle ties, null, wrong shape, empty and oversized sets without extrapolation',async()=>{
 const rows=Array.from({length:11},(_,i)=>({status:i||null}));
 const result=groupRecords(rows,11,['status'],20);
 assert.ok(result.more_groups&&result.tie_at_cutoff&&result.top.every(row=>row.rank===1));
 assert.equal(groupRecords([],0,['status'],20).status,'verified');
 assert.equal(groupRecords(rows,12,['status'],20).status,'incomplete');
 assert.equal(groupRecords(rows,11,['status'],10).status,'incomplete');
 assert.equal(groupRecords([{}],1,['status'],10).status,'unavailable');
 const query={range(start,end){assert.equal(start,0);assert.equal(end,499);return {abortSignal:()=>({data:Array(500).fill(rows[0]),count:501})}}};
 const r=await countedRows(query,{page:1,mode:'list'},['status'],null,['status']);
 assert.equal(r.rows.length,20);
 assert.equal(r.grouping.status,'incomplete');
});
test('compatible count pairs require matching filters, scope proof, periods and authoritative versions',()=>{
 const read=assistantQuery('read_marketing_inbox_metrics');
 const base={capability:read.id,source:read.source,version:read.version,access_scope_proof:'A',query_outcome:'SUCCESS',
  requested_scope:{brand_id:'same',from:'2026-11-01',to:'2026-11-07'},summary:{volume:0}};
 const later={...base,requested_scope:{...base.requested_scope,from:'2026-11-08',to:'2026-11-14'},summary:{volume:12}};
 const compare=(...items)=>periodDeltas([base,...items],assistantQuery);
 assert.equal(compare(later)[0].difference,12);
 assert.equal(compare(later,later).length,1);
 for(const patch of [{summary:{}},{access_scope_proof:null},{access_scope_proof:'B'},{version:99},{period_complete:false},
  {requested_scope:{...later.requested_scope,brand_id:'other'}},{requested_scope:{...later.requested_scope,to:'2026-11-15'}}])
  assert.deepEqual(compare({...later,...patch}),[]);
 assert.deepEqual(compare(later,{...later,summary:{volume:5}}),[]);
});
test('shared month wording binds either requested range without inventing a third window',async()=>{
 const scope=createInvestigationScope('Compare 1–7 and 8–14 November 2026',{}),operation={id:'test_range',tool:{parameters:{properties:{from:{type:'string'},to:{type:'string'}}}}};
 const bind=(from,to)=>scope.bind(operation,{from,to},undefined,{adaptive:true});
 assert.equal((await bind('2026-11-01','2026-11-07')).args.to,'2026-11-07');
 assert.equal((await bind('2026-11-08','2026-11-14')).args.from,'2026-11-08');
 await assert.rejects(bind('2026-11-01','2026-11-14'),{code:'period_scope_required'});
});
test('an authorized document can be refined by exact section without unrelated body text',()=>{
 const doc={document_id:'X',version:2,title:'Operations',state:'published',sections:Array.from({length:7},(_,i)=>({title:'Topic '+i,text:'body '+i}))};
 const browse=knowledgeResult(null,[doc],{}).knowledge;
 assert.equal(browse.other_matching_sections.length,3);
 assert.ok(!JSON.stringify(browse).includes('body 6'));
 assert.equal(knowledgeResult('Topic 6',[doc],{}).knowledge.citations[0].excerpt,'body 6');
});

test('owner status constraints reject treating a requirement as an execution log',()=>{
 const owner=assistantQuery('read_factory_equipment_cleaning_requirements');
 assert.throws(()=>owner.validate({status:'missed'}),{code:'tool_arguments_invalid'});
 assert.equal(owner.validate({recurrence:'daily'}).recurrence,'daily');
});
test('a new population question cannot inherit a previous outlet via an incidental pronoun',async()=>{
 const prompt='Rank our openings by status and compare that mix with the employee directory grouped by employment status.';
 const caller={from(){return {select(){return this},order(){return this},limit(){return this},abortSignal(){return {data:[]}}}}};
 const scope=createInvestigationScope(prompt,{caller});
 const {args}=await scope.bind(assistantQuery('read_employee_directory'),{mode:'list',page:1,outlet_name:'Wrong',workplace:'Wrong'},prompt,{adaptive:true});
 assert.equal(args.outlet_id,null);
 assert.equal(args.workplace,null);
 assert.equal(args.mode,'summary');
});
