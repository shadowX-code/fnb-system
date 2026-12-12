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
