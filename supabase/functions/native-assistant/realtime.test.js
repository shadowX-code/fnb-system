import {finishedGoodsFixture} from '../../../qa/fixtures/assistantFinishedGoods.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from './handler.js';
import { assistantQuery } from './business.js';

const id = '249ec7e0-df75-4145-8a34-ec2baf82f9ef';
const request = { action:'realtime_sdk_connect', provider:'openai', session_id:id, request_id:id, voice:'cedar', connection_protocol:'server_webrtc_v1' };
const approved = {
 NATIVE_ASSISTANT_REALTIME_API_KEY:'fixture-only',
 NATIVE_ASSISTANT_REALTIME_APPROVED_USE:'native-assistant-staging-realtime-evaluation',
 NATIVE_ASSISTANT_REALTIME_APPROVAL_REFERENCE:'fixture',
};
const fail = () => assert.fail('Must stop before reservation or provider call');
test('Realtime requires separate provider authorization', async () => {
 for (const [get, canEdit] of [[() => undefined, true]]) {
  await assert.rejects(dispatch(request, { rpc:async () => ({ config:{enabled:true}, can_edit:canEdit }), get, reserveRealtime:fail, transport:fail }), { code:'realtime_not_authorized' });
 }
});
test('OpenAI conversation startup rejects the retired custom transport', async () => {
 await assert.rejects(dispatch({...request,action:'realtime_connect'}, {rpc:fail,transport:fail}), {code:'invalid_request'});
});

test('Grok receives a separate credential and returns only ephemeral authorization', async () => {
 const {connection_protocol,...grokBase}=request;const grok = { ...grokBase, action:'realtime_connect', provider:'grok', voice:'eve' };
 const result = await dispatch(grok, {
  rpc: async () => ({ config: { enabled:true, capability_connections:{read_factory_finished_goods:true} }, can_edit:true }),
  get: key => ({
   NATIVE_ASSISTANT_GROK_API_KEY:'fixture-long-lived',
   NATIVE_ASSISTANT_GROK_APPROVED_USE:'native-assistant-staging-realtime-evaluation',
   NATIVE_ASSISTANT_GROK_APPROVAL_REFERENCE:'fixture',
  })[key],
  access:{factory:true},
  reserveRealtime:async action => assert.equal(action,'start'),
  transport:async (url, init) => {
   assert.equal(url,'https://api.x.ai/v1/realtime/client_secrets');
   assert.equal(JSON.parse(init.body).expires_after.seconds,60);
   return Response.json({value:'fixture-short-lived',expires_at:Math.floor(Date.now()/1000)+60});
  },
 });
 assert.equal(result.client_secret,'fixture-short-lived');
 assert.equal(result.tools[0].name,'read_factory_finished_goods');
 assert.ok(!JSON.stringify(result).includes('fixture-long-lived'));
});

test('Realtime inventory requires canonical permission and a charged reservation', async () => {
 const { voice, connection_protocol, ...base } = request;
 const tool = { ...base, action:'realtime_tool', operation:'read_factory_finished_goods', arguments:{ query:'Sauce', availability:'low' } };
 const ctx = { rpc:async()=>({config:{enabled:true,capability_connections:{read_factory_finished_goods:true}},can_edit:true}), get:key=>approved[key], reserveRealtime:fail, readFactory:fail };
 await assert.rejects(dispatch(tool,{...ctx,reserveRealtime:async()=>{}}),{code:'factory_read_denied'});
 await assert.rejects(dispatch(tool,{...ctx,access:{factory:true},reserveRealtime:async()=>{throw Error('lease denied');}}),{code:'assistant_unavailable',diagnostic:{operation:'read_factory_finished_goods',operation_label:'Factory Finished Goods',stage:'lease',query_outcome:'EXECUTION_ERROR'}});
 const result = await dispatch(tool,{...ctx,access:{factory:true},
  reserveRealtime:async action=>assert.equal(action,'tool'),
  readFactory:finishedGoodsFixture([{product_name:'Sauce',current_balance:2,uom:'unit'}]),
 });
 assert.equal(result.query,'Sauce');
});

test('SDK admission issues a scoped server ticket without a provider call or fixed allowance', async () => {
 const order=[];
 const ctx={rpc:async()=>({config:{enabled:true},can_edit:false}),get:key=>approved[key],transport:fail,
  issueVoiceTicket:async(args,config)=>{order.push('ticket');assert.equal(args.voice,'cedar');assert.ok(config.instructions);return {client_secret:'ek_fx_fixture',webrtc_url:'fixed-server-route'};},
  reserveRealtime:async(action)=>{order.push(action);return {state:'reserved'};}};
 const result=await dispatch(request,ctx);
 assert.equal(result.client_secret,'ek_fx_fixture');assert.deepEqual(order,['sdk_baseline','ticket','sdk_issued']);
 assert.ok(!JSON.stringify(result).includes(approved.NATIVE_ASSISTANT_REALTIME_API_KEY));
 await assert.rejects(dispatch(request,{...ctx,reserveRealtime:async()=>({replayed:true,state:'active'})}),{code:'voice_session_active'});
});

test('SDK startup classifies provider rejections without disclosing response text or unsafe metadata', async () => {
 const { createRealtimeCall } = await import('./realtime.js');
 const cases = [
  [429, 'rate_limit_exceeded', 'realtime_rate_limited'],
  [429, 'insufficient_quota', 'provider_quota_exhausted'],
  [429, 'credit_balance_exhausted', 'provider_credit_exhausted'],
  [429, 'api_key_spend_limit_exceeded', 'provider_budget_exhausted'],
  [429, null, 'realtime_429_unclassified'],
  [401, 'invalid_api_key', 'realtime_permission_denied'],
  [503, 'secret-fixture', 'realtime_provider_temporary'],
 ];
 for (const [status, code, expected] of cases) {
  await assert.rejects(createRealtimeCall({sdp:'v=0\r\n',voice:'cedar',tools:[]}, key=>approved[key], {
   transport:async()=>Response.json({error:{code,message:'private-fixture',type:'secret-fixture'}}, {
    status, headers:{'retry-after':'15','x-request-id':'req_fixture123'},
   }),
  }), error => {
   assert.equal(error.code, expected);
   assert.equal(error.diagnostic.http_status, status);
   assert.equal(error.diagnostic.provider_error_code,code==='secret-fixture'?'unrecognized_redacted':code);
   assert.equal(error.diagnostic.provider_error_type,'unrecognized_redacted');
   assert.equal(error.diagnostic.retry_after_seconds,15);
   assert.equal(error.diagnostic.request_id,'req_fixture123');
   assert.doesNotMatch(JSON.stringify(error.diagnostic),/private-fixture|secret-fixture/);
   return true;
  });
 }
});


test('an owned End remains available when Assistant provider readiness is disabled',async()=>{
 const {voice,connection_protocol,...base}=request;
 const result=await dispatch({...base,action:'realtime_end'},{rpc:async()=>({config:{enabled:false}}),get:()=>undefined,endVoice:async args=>{assert.equal(args.request_id,id);return {state:'closed'};},transport:fail});
 assert.deepEqual(result,{state:'closed'});
});

test('cancelled SDK authorization cannot leave a late ticket after the client has ended startup',async()=>{
 const controller=new AbortController();controller.abort();const actions=[];
 await assert.rejects(dispatch(request,{signal:controller.signal,rpc:async()=>({config:{enabled:true}}),get:key=>approved[key],reserveRealtime:async action=>{actions.push(action);return{state:'reserved'};},issueVoiceTicket:fail,transport:fail}),{code:'cancelled'});
 assert.deepEqual(actions,['sdk_baseline','end']);
});

test('transcript-gated SDK admission turns off provider auto-response only for the negotiated connection',async()=>{
 const {createRealtimeCall}=await import('./realtime.js');
 for(const awaitTranscript of [false,true]){
  let ticket;
  await dispatch({...request,...awaitTranscript?{await_transcript:true}:{}},{
   rpc:async()=>({config:{enabled:true}}),get:key=>approved[key],reserveRealtime:async()=>({state:'reserved'}),
   issueVoiceTicket:async(_args,config)=>{ticket=config;return {client_secret:'fixture'};}
  });
  assert.equal(Boolean(ticket.awaitTranscript),awaitTranscript);
  await createRealtimeCall({sdp:'v=0\r\n',voice:'cedar',...ticket},key=>approved[key],{transport:async(_url,req)=>{
   const session=JSON.parse(req.body.get('session'));
   assert.equal(session.audio.input.turn_detection.create_response,!awaitTranscript);
   assert.equal(session.audio.input.turn_detection.interrupt_response,true);
   assert.equal(session.audio.input.transcription.model,'gpt-transcribe');
   return new Response('v=0\r\n',{headers:{Location:'/v1/realtime/calls/rtc_fixture'}});
  }});
 }
});

test('Voice sends only vocabulary projected by current authorized READs',async()=>{
 const connections={read_outlet_directory:true,read_factory_equipment:true,read_factory_suppliers:true};
 const permissions={'outlets.view':true,'factory_equipment.view':true};
 const queried=[];
 const caller={
  rpc:()=>({abortSignal:async()=>({data:true})}),
  from(table){
   queried.push(table);
   const rows=table==='outlets'?[{id,name:'Example Corner',code:'ECK',is_active:true}]:
    [{id,name:'Kettle Line',equipment_code:'KE-04',updated_at:'private-fixture'}];
   return {select(){return this;},order(){return this;},range(){return this;},abortSignal:async()=>({data:rows,count:1})};
  },
 };
 let ticket;
 const response=await dispatch(request,{
  rpc:async()=>({config:{enabled:true,capability_connections:connections}}),caller,access:{permissions},
  get:key=>approved[key],reserveRealtime:async()=>({state:'reserved'}),
  issueVoiceTicket:async(_args,config)=>{ticket=config;return {client_secret:'fixture'};},
 });
 assert.deepEqual(queried.toSorted(),['factory_equipment','outlets']);
 for(const word of ['Example Corner','ECK','Kettle Line','KE-04'])assert(response.transcription_prompt.includes(word));
 assert.equal(ticket.transcriptionHint,response.transcription_prompt);
 assert(!response.transcription_prompt.includes('private-fixture'));
});

test('Voice directory READ preserves an empty name filter and surfaces one verified code match',async()=>{
 const item={id,equipment_code:'EQ-Z9',name:'Kettle Line',status:'active'};
 const queried=[];
 const caller={
  rpc:()=>({abortSignal:async()=>({data:true})}),
  from(table){
   assert.equal(table,'factory_equipment');
   return {
    select(){return this;},order(){return this;},range(){return this;},
    ilike(field,value){queried.push(field);this.rows=item[field]===value?[item]:[];return this;},
    async abortSignal(){return {data:this.rows,count:this.rows.length};},
   };
  },
 };
 const read=assistantQuery('read_factory_equipment');
 const args={name:'EQ-Z9'};
 const text=await read.execute(caller,args);
 assert.equal(text.total_matching,0);
 assert.equal(text.exact_code_match,undefined);
 assert.deepEqual(queried.splice(0),['name']);
 const voice=await read.execute(caller,args,undefined,undefined,{modelDriven:true});
 assert.equal(voice.total_matching,0);
 assert.deepEqual(voice.rows,[]);
 assert.deepEqual(voice.exact_code_match.record,item);
 assert.deepEqual(queried,['name','equipment_code']);
});

test('Voice charges the same argument fingerprint for direct and wrapped calls',async()=>{
 const toolRequest={action:'realtime_tool',session_id:id,request_id:id,turn_id:id,provider:'openai'};
 const fingerprints=[];
 const context={
  rpc:async action=>action==='history'?{turns:[{request_id:id,voice_input_available:true,prompt:'Show the equipment catalogue'}]}:{config:{enabled:true}},
  get:key=>approved[key],protectEvidence:true,caller:{},access:{permissions:{}},
  reserveRealtime:async(_action,args)=>{fingerprints.push(args.tool_fingerprint);return {duplicate:true};},
 };
 const direct=await dispatch({...toolRequest,operation:'read_factory_equipment',arguments:{mode:'summary',page:1}},context);
 const wrapped=await dispatch({...toolRequest,operation:'run_business_query',
  arguments:{operation:'read_factory_equipment',arguments_json:'{"page":1,"mode":"summary"}'}},context);
 assert(direct.already_read&&wrapped.already_read);
 assert.match(fingerprints[0],/^[a-f0-9]{64}$/);
 assert.equal(fingerprints[0],fingerprints[1]);
});
