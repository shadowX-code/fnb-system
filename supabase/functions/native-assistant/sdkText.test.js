import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sdkModel,sdkTextTurn} from './sdkText.js';
import {assistantQuery} from './business.js';
import {AssistantError} from './provider.js';
import {normalizeCalendarWindow} from './investigationScope.js';

test('explicit day windows preserve inclusive dates without broadening the scope',()=>{
 assert.equal(normalizeCalendarWindow('November 2 through 8, 2026'),'2026-11-02 through 2026-11-08');
 assert.equal(normalizeCalendarWindow('Nov 29 to December 2, 2026'),'2026-11-29 through 2026-12-02');
 const now=new Date('2025-12-31T17:00:00Z');
 assert.equal(normalizeCalendarWindow('July and August this year',now),'July 2026 and August 2026');
 assert.equal(normalizeCalendarWindow('February of last year',now),'February 2025');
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
   assert.equal(input.length,1);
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
 assert.equal(result.sdk_usage.failed_checks[0].code,'business_read_denied');
 assert.equal(result.sdk_usage.read_attempts,1);assert.doesNotMatch(result.reply,/900/);
});

test('an explicit unnamed SDK scope reaches a native population READ with its required nullable ID',async()=>{
 const name='read_operational_financials';
 const operation=assistantQuery(name);
 const requested={year:2026,month:null,compare_year:null,compare_month:null,measure:'yearly_outlet_review',outlet_name:null};
 const business={resourceIndex:()=>[name],turnScope:()=>({}),execute:async (_,envelope)=>{
  const {outlet_name,...args}=JSON.parse(envelope.arguments_json);
  assert.equal(outlet_name,null);
  assert.equal(operation.validate(args).outlet_id,null);
  return {capability:name,access_scope_proof:'proof'};
 }};
 await sdkTextTurn({prompt:'Compare this year'},'test-key',{business,history:async()=>({}),verify:async()=>{},onTool:async()=>{},
  run:async({tools,invoke})=>{
   assert.equal(tools[0].parameters.properties.outlet_id,undefined);
   assert.match(tools[0].parameters.properties.measure.description,/identical month coverage/);
   assert.equal((await invoke(name,requested)).evidence_id,1);
   return 'Verified.';
  }});
});

test('SDK-wrapped admission failure retains its cause and the actual rejected field',async()=>{
 const name='read_factory_suppliers';
 const marks=[];
 const business={resourceIndex:()=>[name],turnScope:()=>({}),execute:async(_,args)=>{
  if(JSON.parse(args.arguments_json).page===2)return {no_evidence:true,error:'tool_arguments_invalid',
    query_outcome:'UNSUPPORTED',validation:{reason:'unsupported_value',field:'page'}};
  return {capability:name,total_matching:2,access_scope_proof:'proof'};
 }};
 const result=await sdkTextTurn({prompt:'Compare the results'},'test-key',{business,history:async()=>({}),verify:async()=>{},
  onTool:async(_,item,mark)=>{if(mark)marks.push(mark);},
  run:async({invoke})=>{
   await invoke(name,{page:1});
   await invoke(name,{page:2});
   throw new Error('Wrapped by client',{cause:new AssistantError('investigation_budget',409)});
  }});
 assert.equal(marks[0].reason,'investigation_budget');
 assert.equal(marks[0].steps[1].field,'page');
 assert.match(result.reply,/budget/);
 assert.equal(result.sdk_usage.stop_reason,'investigation_budget');
});

test('the prior offer and scope are reauthorized without disclosing raw records',async()=>{
 const record={capability:'read_factory_suppliers',access_scope_proof:'private-proof',
  rows:[{name:'Named Supplier'},{name:'Unmentioned Supplier'}]};
 const prior={seq:1,state:'completed',prompt:'Which supplier?',reply:'Named Supplier 8200.\n1. Check the status\n2. List the others',evidence:record};
 const result=await sdkTextTurn({prompt:'That company?'},'test-key',{
  business:{resourceIndex:()=>[record.capability],turnScope:()=>({})},history:async()=>({turns:[prior]}),
  verify:async records=>assert.deepEqual(records,[record]),
  run:async({input})=>{
   const text=input[0].content[0].text;
   assert.match(text,/Named Supplier.*2. List the others/);
   assert.doesNotMatch(text,/8200|Unmentioned Supplier|private-proof/);
   return 'Which detail would you like to check?';
  }});
 assert.equal(result.sdk_usage.read_attempts,0);
});

test('a pessimistic byte estimate admits only generations that fit the existing hold',async()=>{
 for(const [actual,fits] of [[20000,true],[121000,false]]){
  const urls=[];
  const promise=sdkTextTurn({prompt:'Continue'},'test-key',{
   business:{resourceIndex:()=>[],turnScope:()=>({})},history:async()=>({}),verify:async()=>{},
   run:async({fetch})=>{
    const body={model:sdkModel,store:false,max_output_tokens:1100,tools:[],input:'x'.repeat(122000)};
    await fetch('https://api.openai.com/v1/responses',{body:JSON.stringify(body)});
    return 'Done.';
   },transport:async(url,init)=>{
    urls.push(url);
    if(url.endsWith('/input_tokens')){
     const body=JSON.parse(init.body);
     assert.equal(body.input.length,122000);
     assert.equal(body.model,sdkModel);
     assert.equal(body.max_output_tokens,undefined);
     return Response.json({object:'response.input_tokens',input_tokens:actual});
    }
    return Response.json({usage:{input_tokens:actual,output_tokens:30}});
   }
  });
  if(fits){
   const result=await promise;
   assert.equal(result.sdk_usage.token_checks,1);
   assert.equal(result.sdk_usage.provider_calls,1);
  } else await assert.rejects(promise,{code:'investigation_budget'});
  assert.equal(urls.length,fits?2:1);
 }
});

test('numbered choices and eligible scope stay paired, with intervening history unable to supply old totals',async()=>{
 const name='read_factory_suppliers';
 const record={capability:name,access_scope_proof:'proof',requested_scope:{status:'active'}};
 const turns=[
  {seq:1,state:'completed',prompt:'Other task',reply:'Old choices'},
  {seq:2,state:'completed',prompt:'Check active suppliers',reply:'Verified 812.',evidence:record},
  {seq:3,state:'completed',prompt:'Give me options',reply:'1. Check active suppliers. 2. Include archived.',
    context_usage:{text_runtime:'agents_sdk',read_attempts:0}},
 ];
 const result=await sdkTextTurn({prompt:'2'},'test-key',{
  business:{resourceIndex:()=>[name],turnScope:()=>({})},history:async()=>({turns}),verify:async()=>{},
  run:async({input})=>{
   const quoted=input[0].content[0].text;
   assert.match(quoted,/active.*2. Include archived/);
   assert.doesNotMatch(quoted,/812|Old choices/);
   assert.deepEqual(input.at(-1),{role:'user',content:'2'});
   return 'Checking.';
  }});
 assert.equal(result.sdk_usage.recent_turns,3);
});
