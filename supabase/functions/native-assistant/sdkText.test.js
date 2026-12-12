import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sdkModel,sdkTextTurn} from './sdkText.js';
import {normalizeCalendarWindow} from './investigationScope.js';

test('explicit day windows preserve inclusive dates without broadening the scope',()=>{
 assert.equal(normalizeCalendarWindow('November 2 through 8, 2026'),'2026-11-02 through 2026-11-08');
 assert.equal(normalizeCalendarWindow('Nov 29 to December 2, 2026'),'2026-11-29 through 2026-12-02');
 assert.equal(normalizeCalendarWindow('February 30 through 31, 2026'),'February 30 through 31, 2026');
});
test('failed synthesis delivers only durably retained evidence and meters successful provider calls',async()=>{
 const records=[],marks=[];
 const item={capability:'read_factory_suppliers',source:'/factory/master-data/suppliers',requested_scope:{status:'active'},total_matching:4,access_scope_proof:'private-proof'};
 const business={resourceIndex:()=>['read_factory_suppliers'],turnScope:()=>({}),execute:async()=>item,formatPartial:()=> '4 active suppliers'};
 const result=await sdkTextTurn({prompt:'How many active suppliers?'},'test-key',{
  business,history:async()=>({turns:[{state:'completed',seq:1,prompt:'Private history',scope_withheld:true}]}),
  onTool:async(_,record,mark)=>{if(record)records.push(record);if(mark)marks.push(mark);},
  verify:async()=>{},transport:async()=>Response.json({usage:{input_tokens:100,output_tokens:15}}),
  run:async({tools,invoke,fetch,input})=>{
   assert.deepEqual(tools.map(t=>t.name),['read_factory_suppliers']);assert.equal(input.length,1);
   await fetch('https://api.openai.com/v1/responses',{body:JSON.stringify({model:sdkModel,store:false,max_output_tokens:1100})});
   const read=await invoke(tools[0].name,{});assert.equal(read.access_scope_proof,undefined);
   assert.deepEqual(records,[item]);throw Error('Injected synthesis outage');
  }});
 assert.match(result.reply,/Partial result/);assert.match(result.reply,/4 active suppliers/);
 assert.equal(marks[0].status,'partial');assert.equal(result.input_tokens,100);assert.equal(result.output_tokens,15);
});

test('closed tasks are quoted context and a new conversation reply needs no READ',async()=>{
 const turns=[
  {seq:1,state:'completed',prompt:'Compare the registers.',reply:'Sensitive business answer',evidence:{capability:'read_factory_suppliers'}},
  {seq:2,state:'completed',prompt:'Can we speak Chinese?',reply:'当然可以。',context_usage:{text_runtime:'agents_sdk',read_attempts:0}},
  {seq:3,state:'completed',scope_withheld:true,prompt:'Withheld scope'}
 ];
 const result=await sdkTextTurn({prompt:'在吗？'},'test-key',{
  business:{resourceIndex:()=>[],turnScope:()=>({})},history:async()=>({turns}),verify:async()=>{},
  run:async({input})=>{
   assert.deepEqual(input.filter(m=>m.role==='user'),[{role:'user',content:'在吗？'}]);
   assert.equal(input[0].role,'assistant');
   const context=input[0].content[0].text;
   assert.match(context,/Compare the registers/);assert.match(context,/当然可以/);
   assert.doesNotMatch(context,/Sensitive business answer|Withheld scope/);
   return '在，有什么我可以帮忙的吗？';
  }});
 assert.equal(result.reply,'在，有什么我可以帮忙的吗？');assert.equal(result.sdk_usage.read_attempts,0);
});
test('a failed READ cannot deliver an unsupported figure',async()=>{
 const result=await sdkTextTurn({prompt:'How many suppliers?'},'test-key',{
  business:{resourceIndex:()=>['read_factory_suppliers'],turnScope:()=>({}),execute:async()=>({no_evidence:true,error:'business_read_denied'})},
  history:async()=>({turns:[]}),verify:async()=>{},
  run:async({invoke})=>{await invoke('read_factory_suppliers',{});return 'Exactly 900 suppliers.';}
 });
 assert.equal(result.sdk_usage.read_attempts,1);assert.doesNotMatch(result.reply,/900/);
});
