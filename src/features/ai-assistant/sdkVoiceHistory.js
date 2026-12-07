import {createQueryRecovery} from '../../../supabase/functions/_shared/assistant/queryRecovery.js';

const toolFailureReasons = {
 scope_conflict: 'The tool arguments conflict with the requested business scope.',
 period_scope_required: 'This read requires a supported reporting period.',
 business_read_denied: 'Current user permissions or scope deny this read.',
 factory_read_denied: 'Current user permissions or scope deny this read.',
 capability_disconnected: 'AI access for this capability is disabled.',
 tool_arguments_invalid: 'The arguments do not match the registered query schema.',
 tool_not_allowed: 'The requested operation is not registered for Assistant use.',
 action_not_authorized: 'The action is outside current AI or human authority.',
 business_read_unavailable: 'The authorized data source could not return a result.',
 business_result_limit: 'The result exceeds the bounded read. A narrower query is needed.',
 inventory_unavailable: 'The authorized inventory source could not return a result.',
 inventory_scope_changed: 'Inventory scope changed during the read.',
 inventory_result_limit: 'The catalogue exceeds the bounded read.',
 inventory_detail_ambiguous: 'More than one authorized record matched this exact SKU.',
 asset_outlet_required: 'Asset Tracking needs the outlet name or code.',
 asset_outlet_unresolved: 'The outlet name or code did not identify one outlet in your authorized scope.',
 entity_unresolved: 'No exact match was found in the authorized scope.',
 entity_ambiguous: 'Please confirm the exact name or code. A similar name cannot confirm the identity.',
 entity_scope_required: 'Confirm the outlet or item name, or repeat the spoken question if it was not captured.',
 knowledge_scope_required: 'This knowledge source needs the named outlet, Brand or Legal Entity.',
 knowledge_scope_unresolved: 'The requested scope could not be identified uniquely within your current authorized sources.',
 voice_request_limit: 'This voice session reached its tool-call limit.',
 voice_turn_tool_limit: 'This spoken request reached its tool-call limit. A new request has its own allowance.',
 voice_tool_turn_unavailable: 'This Voice tool no longer belongs to the current saved utterance.',
 voice_session_expired: 'This voice session expired or was revoked. Start a new session.',
 realtime_not_authorized: 'Voice access is no longer available.',
 authentication_required: 'Sign in again before querying.',
 provider_timeout: 'The request timed out.',
};

function attemptedOperation(tool, args) {
 const operation = tool === 'run_business_query' ? args?.operation : tool;
 return typeof operation === 'string' && /^[a-z][a-z0-9_]{0,99}$/.test(operation) ? operation : undefined;
}

// Observe SDK events without taking ownership of transport, playback or response creation.
export function createSdkVoiceHistory({ write, read, state, trace, activity = () => {}, requestResponse, includePrompt = false, inputDeadlineMs = 8000, tokenBudget = 96000, id = () => crypto.randomUUID() }) {
 const inputs = new Map();
 const responses = new Map();
 let current, writes = Promise.resolve();

 function save(turn, step, text = '', details) {
  const saved = writes.then(() => write(turn.id, step, text, details));
  writes = saved.catch(() => trace('history_write_failed'));
  return saved;
 }

 function finish(turn, step, text, reason = step, owner) {
  if (!turn || turn.finished) return;
  turn.finished = true;
  clearTimeout(turn.inputTimer);
  activity({ turn_id: turn.id, phase: step });
  trace('turn_' + step, turn.number, owner?.number, reason);
  void save(turn, step, text || '', {reason}).catch(() => {});
 }

 function openResponse(turn,options) {
  if(turn!==current||turn.finished||turn.responseRequested)return;
  turn.responseRequested=true;
  clearTimeout(turn.inputTimer);
  requestResponse({turnId:turn.id,...options});
 }
 function receive({ type, item_id, response, response_id, transcript, delta }) {
  if (type === 'input_audio_buffer.speech_started' && requestResponse && current && !current.responseRequested)
   finish(current, 'interrupted', '', 'provider_cancelled');
  if (type === 'input_audio_buffer.committed' && item_id && !inputs.has(item_id)) {
   if(requestResponse && current && !current.responseRequested)finish(current, 'interrupted', '', 'provider_cancelled');
   current = { id: id(), number: inputs.size + 1, tokens:0, repeated:0, recovery:createQueryRecovery({modelDriven:true}) };
   current.inputReady = new Promise(resolve => { current.settleInput = resolve; });
   inputs.set(item_id, current);
   activity({ turn_id: current.id, phase: 'processing' });
   current.started = save(current, 'start');
   void current.started.catch(() => {});
   if(requestResponse){
    const turn=current;
    turn.inputTimer=setTimeout(()=>openResponse(turn,{inputUnavailable:true}),inputDeadlineMs);
   }
  }
  if (type === 'conversation.item.input_audio_transcription.completed' || type === 'conversation.item.input_audio_transcription.failed') {
   const turn = inputs.get(item_id);
   if (turn&&!turn.inputHandled) {
    turn.inputHandled=true;
    turn.prompt=transcript?.trim()?transcript.slice(0,2000):undefined;
    const saved=transcript?.trim()?save(turn,'input',transcript.slice(0,2000)):Promise.resolve();
    void saved.then(result=>{
     turn.settleInput();
     if(requestResponse)openResponse(turn,{prompt:turn.prompt,inputUnavailable:!turn.prompt,
      ...(result?.read_discovery_hint?{readDiscoveryHint:result.read_discovery_hint}:{}),
      ...(result?.read_discovery_required?{readDiscoveryRequired:true}:{})});
    },()=>{
     turn.settleInput();
     if(requestResponse)openResponse(turn,{inputUnavailable:true});
    });
   }
  }
  if (type === 'response.created' && response?.id && current && !current.finished && !responses.has(response.id)) {
   if(response.metadata?.feedx_turn&&response.metadata.feedx_turn!==current.id)return;
   const owner = { turn: current, number: responses.size + 1 };
   responses.set(response.id, owner);
   current.response = owner;
  }
  if (['output_audio_buffer.started', 'output_audio_buffer.cleared', 'output_audio_buffer.stopped'].includes(type)) {
   const owner = responses.get(response_id);
   if (type === 'output_audio_buffer.started' && owner && owner.turn.response === owner && !owner.turn.finished) {
    activity({ turn_id: owner.turn.id, phase: 'speaking' });
   }
   trace(type, owner?.turn.number, owner?.number);
   return;
  }
  if (['response.output_audio_transcript.delta', 'response.audio_transcript.delta'].includes(type)) {
   const owner = responses.get(response_id);
   if (owner && typeof delta === 'string') owner.transcript = ((owner.transcript || '') + delta).slice(0, 3000);
  }
  if (['response.output_audio_transcript.done', 'response.audio_transcript.done'].includes(type)) {
   const owner = responses.get(response_id);
   if (owner && typeof transcript === 'string') owner.transcript = transcript.slice(0, 3000);
  }
  if (type !== 'response.done') return;
  const owner = responses.get(response?.id);
  const turn = owner?.turn;
  if (!turn || turn.finished || turn.response !== owner) return;
  const used=response.usage?.total_tokens;
  if(Number.isSafeInteger(used)&&used>0)turn.tokens+=used;
  if (response.status === 'completed' && (owner.tool || response.output?.some(item => item.type === 'function_call'))) {
   trace('tool_response_done', turn.number, owner.number, response.status);
   return;
  }
  const text = response.output?.flatMap(item => item.role === 'assistant'
   ? (item.content || []).map(content => content.type === 'output_audio' || content.type === 'audio' ? content.transcript : null)
   : []).filter(Boolean).join(' ').slice(0, 3000) || owner.transcript || '';
  if (response.status === 'cancelled') {
   finish(turn, 'interrupted', text, 'provider_cancelled', owner);
   return;
  }
  if (response.status !== 'completed') {
   if(turn.partial){finish(turn,'complete',turn.partial,'provider_completed',owner);return;}
   const incomplete = response.status === 'incomplete';
   const reason = ['max_output_tokens', 'content_filter'].includes(response.status_details?.reason)
    ? response.status_details.reason : incomplete ? 'provider_incomplete' : 'provider_failed';
   finish(turn, incomplete ? 'unfinished' : 'failed', text, reason, owner);
   return;
  }
  finish(turn, text || turn.partial ? 'complete' : 'unavailable', text || turn.partial, text ? 'provider_completed' : 'missing_assistant_transcript', owner);
 }

 return {
  receive,
  async tool(args, responseId, operation) {
   const owner = responses.get(responseId);
   const turn = owner?.turn;
   const ownsTurn = () => turn && turn === current && turn.response === owner && !turn.finished;
   if (!ownsTurn() || turn.concluding || turn.toolPending || owner.tool) return { stale: true };
   owner.tool = true;
   turn.toolPending = true;
   state('executing');
   const attempted = attemptedOperation(operation, args);
   const tool = { turn_id: turn.id, operation: owner.number, capability: attempted };
   trace('business_tool_started', turn.number, owner.number, attempted);
   try {
    await turn.started;
    // Admission and scope checks use the same turn's finalized transcript,
    // including when the model starts with discovery.
    let timer;
    try { await Promise.race([turn.inputReady,new Promise(resolve => { timer=setTimeout(resolve,1200); })]); }
    finally { clearTimeout(timer); }
    await writes;
    if (!ownsTurn()) return { stale: true };
    activity({ ...tool, phase: 'executing' });
    const cached=turn.recovery.before(operation,args);
    turn.repeated=cached?turn.repeated+1:0;
    const result=turn.tokens>=tokenBudget||turn.repeated>=3?{execution_limit:'provider_or_no_progress',
     instruction:'Conclude using verified evidence only. Explain which checks remain and offer to continue them.'}:
     cached||await read(turn.id,args,operation);
    if (!ownsTurn()) return { stale: true };
    turn.recovery.after(operation,args,result);
    if(result.spoken_summary){
     turn.verifiedReply=result.spoken_summary;
     return {result,conclude:turn.id};
    }
    if(result.execution_limit){
     turn.partial=result.partial_reply;
     return {result,conclude:turn.id};
    }
    activity({ ...tool, label: result.operation_label, phase: result.error || result.no_evidence ? 'failed' : 'complete' });
    trace('business_tool_finished', turn.number, owner.number, result.error || (result.discovery_only ? 'discovery' : 'returned'));
    return { result, ...includePrompt&&turn.prompt?{prompt:turn.prompt}:{} };
   } catch (error) {
    if (!ownsTurn()) return { stale: true };
    const code = Object.hasOwn(toolFailureReasons, error.code) ? error.code : 'assistant_unavailable';
    const capability = error.diagnostic?.operation || attempted;
    const label = error.diagnostic?.operation_label;
    const denied = ['business_read_denied','factory_read_denied','capability_disconnected','action_not_authorized'].includes(code);
    activity({ ...tool, capability, label, phase: denied ? 'denied' : 'failed' });
    trace('business_tool_failed', turn.number, owner.number, code);
    const reason = error.diagnostic?.stage === 'evidence'
     ? 'The operation result could not be saved to this conversation.'
     : toolFailureReasons[code] || 'The tool request did not finish successfully.';
    const instruction=code==='tool_not_allowed'&&operation==='run_business_query'
     ? 'Discover the intended domain with find_business_queries and use a returned operation ID and schema. No business read occurred.'
     : denied?'Explain the permission limitation. Do not retry this denied read.':
      ['voice_request_limit','voice_turn_tool_limit','voice_tool_turn_unavailable'].includes(code)?
      'Finish using verified results and explain any remaining limit. Do not call another tool for this utterance.':
      'Use an authorized source or correct the arguments and retry if useful. Clarify only if the requested scope cannot be verified.';
    const result={ error:code,operation:capability,operation_label:label,reason,
     query_outcome:error.diagnostic?.query_outcome||(denied?'UNAUTHORIZED':'EXECUTION_ERROR'),no_evidence:true,instruction,
     ...(error.diagnostic?.scope_conflict?{scope_conflict:error.diagnostic.scope_conflict}:{}) };
    turn.recovery.after(operation,args,result);
    return {result};
   } finally {
    turn.toolPending = false;
    if (ownsTurn()) state('thinking');
   }
  },
  conclude(turnId){
   if(current?.id!==turnId||current.finished||current.concluding)return;
   current.concluding=true;
   requestResponse(current.verifiedReply?{turnId,verifiedReply:current.verifiedReply}:{turnId,partial:true});
  },
  pending(){return current&&!current.finished?{prompt:current.prompt,concluding:current.concluding,resumed:current.resumed}:null;},
  resume(prompt){
   const item_id=id();
   receive({type:'input_audio_buffer.committed',item_id});
   current.resumed=true;
   receive({type:'conversation.item.input_audio_transcription.completed',item_id,transcript:prompt});
  },
  close(reason = 'session_ended') {
   for (const turn of inputs.values()) {
    turn.settleInput();
    if(turn.partial)finish(turn,'complete',turn.partial,'provider_completed',turn.response);
    else finish(turn, 'unfinished', turn.response?.transcript, reason, turn.response);
   }
   return writes;
  },
 };
}
