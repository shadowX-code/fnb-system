import test from 'node:test';import assert from 'node:assert/strict';
import {operations,createBusinessDispatcher} from './business.js';
import {generateText} from './provider.js';
const id='10000000-0000-4000-8000-000000000001';
const calls=[];const caller={rpc(name,args){calls.push([name,args]);return {abortSignal:async()=>({data:name==='current_user_has_permission'?true:name==='employee_employment_assignment_read'?{state:'resolved',assignment:{id,position:'Cook',private:'excluded'},revisions:[{private:'excluded'}]}:{}})}}};
test('domain adapter uses fixed RPC, current permission and a narrow projection',async()=>{const operation=operations.find(x=>x.id==='read_employee_assignment');const result=await operation.execute(caller,{employee_id:id});assert.equal(result.assignment.position,'Cook');assert(!JSON.stringify(result).includes('excluded'));assert.equal(calls.at(-1)[0],'employee_employment_assignment_read');assert.throws(()=>operation.validate({employee_id:id,rpc:'anything'}));});
test('every registered operation has one module identity and bounded tool schema',()=>{assert.equal(new Set(operations.map(o=>o.id)).size,114);for(const o of operations){assert(o.module_id&&o.permission);assert.equal(o.tool.parameters.additionalProperties,false);}assert.equal(operations.filter(x=>x.kind==='READ').length,112);});
test('new reads require connection and human permission independently',async()=>{for(const o of operations.filter(x=>x.kind==='READ')){await assert.rejects(createBusinessDispatcher({caller,config:{},access:{permissions:{[o.permission]:true}}}).execute(o.id,{}),{code:'capability_disconnected'});await assert.rejects(createBusinessDispatcher({caller,config:{capability_connections:{[o.id]:true}},access:{permissions:{}}}).execute(o.id,{}),{code:o.deniedCode});}});
test('ACTION connection cannot substitute separate AI authorization',async()=>{const b=createBusinessDispatcher({caller,config:{capability_connections:{prepare_marketing_draft:true}},access:{permissions:{'marketing_content.create':true}}});assert(!b.tools.some(x=>x.name==='prepare_marketing_draft'));await assert.rejects(b.execute('prepare_marketing_draft',{}),{code:'action_not_authorized'});});
test('two independently authorized tools produce combined context and aggregate usage',async()=>{let n=0;const invoked=[],events=[];const tools=['one','two'].map(name=>({type:'function',name,parameters:{type:'object',properties:{}}}));const result=await generateText({kind:'turn',model:'gpt-4o-mini',prompt:'Compare two sources',context:[]},'fixture',{business:{tools,execute:async name=>{invoked.push(name);return {capability:name,source:'/fixture',as_of:'fixture'};},format:()=>null},onTool:(state,e)=>events.push([state,e]),transport:async(_,init)=>{const body=JSON.parse(init.body);n++;if(n===3)assert.equal(body.input.filter(x=>x.type==='function_call_output').length,2);return new Response(JSON.stringify({status:'completed',usage:{input_tokens:10,output_tokens:10},output:n<3?[{type:'function_call',name:n===1?'one':'two',call_id:'call'+n,arguments:'{}'}]:[{type:'message',content:[{type:'output_text',text:'Two sourced results.'}]}]}));}});assert.deepEqual(invoked,['one','two']);assert.equal(result.input_tokens,30);assert.equal(events.filter(x=>x[0]==='completed').length,2);});

test('comparison discovery withholds a connected read when a required source permission is missing',()=>{
 const op=operations.find(o=>o.id==='read_purchase_comparison');
 const permissions=Object.fromEntries([op.permission,...op.retainedPermissions].map(k=>[k,true]));
 const state=()=>createBusinessDispatcher({config:{capability_connections:{[op.id]:true}},access:{permissions}}).capabilities.find(c=>c.id===op.id);
 assert.equal(state().availability,'connected');
 permissions['tax_settings.view']=false;
 assert.equal(state().availability,'denied');
 assert.equal(state().connection_enabled,true);
});
