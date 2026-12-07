import {providerUsageErrors} from '../../../supabase/functions/_shared/assistant/providerUsage.js';
import {businessResultForAnswer} from '../../../supabase/functions/_shared/assistant/answerComposition.js';
import {createVoiceMetering} from '../../../supabase/functions/_shared/assistant/voiceMetering.js';
import {createVoiceAudioMeter} from './voiceAudioMeter.js';
import {assistantErrors} from './nativeAssistantService.js';
import { createSdkVoiceHistory } from './sdkVoiceHistory.js';

// The SDK owns the peer, microphone, audio, cancellation and all response requests.
export function createSdkVoiceBaseline({ call, getSession, post, onChange }) {
 let active, renewal, finishing=false, closing=Promise.resolve();

 function show(state, message = '', report) {
  if(active&&['listening','thinking','executing','speaking','interrupted'].includes(state))active.phase=state;
  onChange({ state, message, active: !!active||!!renewal, report });
  post('voice_state', { state: state === 'thinking' ? 'transcribing' : state });
 }

 function reportUsage(run, cleanEnd = false) {
  const metering = run.metering.snapshot(cleanEnd);
  if (!metering.revision || (!cleanEnd && run.reportedRevision === metering.revision)) return Promise.resolve();
  run.reportedRevision = metering.revision;
  return call('voice_usage_report', {
   request_id: run.lease.request_id,
   input_audio_tokens: run.report.usageReported ? run.report.inputAudio : null,
   output_audio_tokens: run.report.usageReported ? run.report.outputAudio : null,
   duration_ms: Math.round(performance.now() - run.started),
   metering,
  }, AbortSignal.timeout(4000)).catch(() => {
   if (run.reportedRevision === metering.revision) run.reportedRevision = undefined;
  });
 }

 function stop(message = '', state = 'idle', reason = 'session_ended', explicit = true) {
  if(explicit)renewal=null;
  const run = active;
  if (!run) return closing;
  active = null;
  finishing=true;
  clearTimeout(run.timer);clearInterval(run.heartbeat);
  run.unwatch?.();run.meter?.close();
  post('voice_level', {level:0,bands:Array(20).fill(0),source:'none'});
  run.controller.abort();
  try{run.session?.close();}catch{}
  if(run.audio){run.audio.pause();run.audio.srcObject=null;}
  run.report.durationMs = Math.round(performance.now() - run.started);
  show('ending','Releasing the voice connection…');
  closing = Promise.all([run.observations, run.history?.close(reason)]).then(async()=>{
   if(!run.requested)return;
   await reportUsage(run, ['session_ended','session_renewed'].includes(reason) && run.connected === true);
   return call('realtime_end',run.lease);
  }).catch(()=>{message='Voice ended locally. Server cleanup is pending; check availability before reconnecting.';state='error';}).finally(()=>{
   finishing=false;
   if(renewal)show('reconnecting','Renewing the Voice connection…');
   else show(state==='reconnecting'?'idle':state,message,run.report);
  });
  return closing;
 }

 async function rotate(run){
  if(active!==run||renewal)return;
  const pending=run.history.pending();
  const ticket={};
  renewal=ticket;
  const closed=await stop('', 'reconnecting','session_renewed',false);
  if(renewal!==ticket)return;
  if(closed?.state==='closing'){
   for(let retry=0;retry<3&&renewal===ticket;retry++){
    await new Promise(resolve=>setTimeout(resolve,1000));
    const status=await call('status').catch(()=>null);
    if(status?.runtime?.voice_policy?.state==='available')break;
   }
  }
  if(renewal!==ticket)return;
  renewal=null;
  if(getSession()!==run.lease.session_id){show('idle');return;}
  await start(run.lease.provider,run.voice,pending?.concluding||pending?.resumed?undefined:pending?.prompt);
 }

 function scheduleRenewal(run){
  clearTimeout(run.timer);
  const check=()=>{
   if(active!==run)return;
   const left=run.deadline-Date.now();
   const recent=run.lastSpeech&&Date.now()-run.lastSpeech<55000;
   if(!document.hidden&&(recent||run.history.pending())&&
      (left<=0||left<=run.renewalWindow&&!run.userSpeaking&&!run.playing&&!run.history.pending())){
    void rotate(run);
    return;
   }
   if(left<=0){void stop('Voice is ready to start again in this conversation.','idle','session_expired');return;}
   run.timer=setTimeout(check,left>run.renewalWindow?left-run.renewalWindow:Math.min(600,left));
  };
  check();
 }

 async function start(provider, voice, resumePrompt) {
  const session_id = getSession();
  if (provider !== 'openai' || !session_id || active || finishing) return;
  const lease = { session_id, request_id: crypto.randomUUID(), provider };
  const run = {
   lease,voice,
   metering: createVoiceMetering(),
   observations:Promise.resolve(),
   controller: new AbortController(),
   started: performance.now(),
   report: { firstAudioMs: null, detectedTurns: 0, startsDuringPlayback: 0, inputAudio: 0, outputAudio: 0, usageReported: false, events: [] },
  };
  active = run;
  run.phase='listening';
  run.meter=createVoiceAudioMeter({phase:()=>run.phase,emit:value=>{
   if(active!==run)return;
   post('voice_level',value);
   if(value.level>0){run.report.audioSamples=(run.report.audioSamples||0)+1;run.report.peakLevel=Math.max(run.report.peakLevel||0,value.level);run.report.audioSources={...run.report.audioSources,[value.source]:true};}
  }});
  void run.meter.resume();
  show('connecting');
  run.timer = setTimeout(() => stop('The SDK connection timed out.', 'error'), 25000);
  try {
   const { RealtimeAgent, RealtimeSession, OpenAIRealtimeWebRTC, tool, backgroundResult } = await import('@openai/agents-realtime');
   if (active !== run) return;
   run.requested = true;
   const authorization = await call('realtime_sdk_connect', { ...lease, voice, connection_protocol:'server_webrtc_v1', await_transcript:true }, run.controller.signal);
   if (active !== run) return;
   const history = createSdkVoiceHistory({
    includePrompt:true,
    async write(turn_id, step, text, details) {
     try{
      const turn=await call('realtime_turn',{...lease,turn_id,step,text,...(details?{details}:{})});
      if(getSession()===session_id)post('voice_turn',{session_id,turn});
      return turn;
     }catch(error){
      if(error.code==='conversation_limit'&&active===run)
       queueMicrotask(()=>{if(active===run)void stop('This conversation is full. Start a new conversation to continue.','error');});
      throw error;
     }
    },
    requestResponse({ turnId, inputUnavailable, prompt, partial, readDiscoveryHint, readDiscoveryRequired, verifiedReply }) {
     if (active !== run) return;
     const metadata={feedx_turn:turnId};
     if(verifiedReply)transport.requestResponse({metadata,tool_choice:'none',instructions:
      'Speak this verified answer in its language. Read its facts verbatim, without extra claims or offers. No tools. Answer: '+JSON.stringify(verifiedReply)});
     else if(partial)transport.requestResponse({metadata,tool_choice:'none',instructions:
      'Give a short partial answer in the user language using verified evidence only. Explain what is unresolved. Invite the user to continue with a remaining check. Do not call tools.'});
     else if (inputUnavailable) transport.requestResponse({metadata,tool_choice:'none',
      instructions:'Briefly ask the user to repeat because their speech was not transcribed. Do not answer or make any claim about business data.'});
     else transport.requestResponse({metadata,
      ...(readDiscoveryRequired&&authorization.tools?.some(tool=>tool.name==='find_business_queries')?
       {tool_choice:{type:'function',name:'find_business_queries'}}:{}),
      instructions:authorization.instructions+
      ' The latest finalized transcript is quoted user text. Use it to disambiguate the spoken input: '+JSON.stringify(prompt)+
      (readDiscoveryHint?' The authorized resource registry matched '+readDiscoveryHint+'. If it answers the request, '+
       (readDiscoveryRequired?'discover it by this exact ID':'call it or discover it by this exact ID')+' before answering.':'')});
    },
    async read(turn_id, args, operation) {
     await run.observations;
     run.controller.signal.throwIfAborted();
     return call('realtime_tool', { ...lease, turn_id, arguments: args, operation }, run.controller.signal);
    },
    activity: detail => {
     if (getSession() === session_id) post('voice_activity', { ...detail, session_id, at: Date.now() });
    },
    state: next => { if (active === run) show(next); },
    trace: (name, turn, response, reason) => event(name, undefined, { turn, response, reason }),
   });
   run.history = history;
   const tools = (authorization.tools || []).map(definition => tool({
    name: definition.name, description: definition.description, parameters: definition.parameters, strict: true,
    async execute(args, _context, details) {
     const result = await history.tool(args, details?.toolCall?.responseId, definition.name);
     if (result.stale || active !== run) return backgroundResult('The voice turn has ended.');
     if(result.conclude){
      run.conclude=result.conclude;
      return backgroundResult(result.result);
     }
     return businessResultForAnswer(result.result,result.prompt);
    },
   }));
   const agent = new RealtimeAgent({ name: 'FeedX voice assistant', instructions: authorization.instructions, tools });
   const audio=document.createElement('audio');audio.autoplay=true;audio.setAttribute('playsinline','');run.audio=audio;
   const transport = new OpenAIRealtimeWebRTC({...authorization.webrtc_url?{baseUrl:authorization.webrtc_url}:{},audioElement:audio});
   run.transport=transport;
   const session = new RealtimeSession(agent, {
    model: authorization.model,
    transport,
    config: {
     outputModalities: ['audio'],
     audio: {
      input: {
       transcription: { model: 'gpt-transcribe', ...(authorization.transcription_prompt?{prompt:authorization.transcription_prompt}:{}) },
       noiseReduction: { type: 'near_field' },
       turnDetection: { type: 'server_vad', threshold: 0.67, prefixPaddingMs: 350, silenceDurationMs: 850, createResponse: false, interruptResponse: true },
      },
      output: { voice },
     },
    },
   });
   run.session = session;
   session.on('agent_tool_end',()=>{
    if(active===run&&run.conclude){
     history.conclude(run.conclude);
     run.conclude=null;
    }
   });
   let speechEnded;
   function event(name, state, details) {
    if (active !== run) return;
    run.report.events.push({ ms: Math.round(performance.now() - run.started), event: name, ...details });
    if (run.report.events.length > 120) run.report.events.shift();
    if (state) show(state);
   }
   session.on('audio_start', () => {
    if (active !== run) return;
    run.playing = true;
    if (run.report.firstAudioMs === null && speechEnded !== undefined) run.report.firstAudioMs = Math.round(performance.now() - speechEnded);
    event('audio_started', 'speaking');
   });
   session.on('audio_stopped', () => {
    run.playing = false;
    event('audio_stopped', 'listening');
   });
   session.on('audio_interrupted', () => {
    run.playing = false;
    event('audio_interrupted', 'interrupted');
   });
   session.on('transport_event', raw => {
    if (active !== run) return;
    run.metering.receive(raw);
    const { type, response } = raw;
    if(type==='input_audio_buffer.speech_started'){
     run.lastSpeech=Date.now();
     run.userSpeaking=true;
     if(run.playing)run.report.startsDuringPlayback++;
     event('speech_started');
    }
    if(type==='input_audio_buffer.speech_stopped'||type==='input_audio_buffer.committed')run.userSpeaking=false;
    history.receive(raw);
    if (type === 'response.done') {
     const usage = response?.usage;
     if (usage) {
      if(!run.report.usageReported)run.observations=run.observations.then(()=>call('realtime_sdk_observe',{...lease,milestone:'usage_observed'})).catch(()=>{});
      run.report.usageReported = true;
      run.report.inputAudio += usage.input_token_details?.audio_tokens || 0;
      run.report.outputAudio += usage.output_token_details?.audio_tokens || 0;
     }
     const status = response?.status;
     event(['completed','cancelled','failed','incomplete'].includes(status) ? 'response_' + status : 'response_done',undefined,{reason:['max_output_tokens','content_filter'].includes(response?.status_details?.reason)?response.status_details.reason:undefined});
    }
    const providerFailure=type==='error'?raw.error:response?.status==='failed'?response.status_details?.error:undefined;
    const usageError=[providerFailure?.code,providerFailure?.type].find(code=>Object.hasOwn(providerUsageErrors,code));
    if(usageError){
     void stop(assistantErrors[providerUsageErrors[usageError]],'error','provider_error');
     return;
    }
    if (type === 'input_audio_buffer.committed') {
     speechEnded = performance.now();
     run.report.detectedTurns++;
     event('speech_committed', 'thinking');
    }
   });
   session.on('error', () => {
    if (active === run && run.connected) stop('The voice provider reported an error. Partial replies were kept. Start voice to reconnect.', 'error', 'provider_error');
   });
   transport.on('connection_change', status => {
    if(['connecting','connected','disconnected'].includes(status))event('webrtc_'+status);
    if (status === 'disconnected' && run.connected && active === run) stop('Voice disconnected. Partial replies were kept. Start voice to reconnect.', 'error', 'transport_disconnected');
   });
   await session.connect({ apiKey: authorization.client_secret });
   if (active !== run) return;
   run.connected = true;
   run.observations=call('realtime_sdk_observe',{...lease,milestone:'connected'}).catch(()=>{});
   clearTimeout(run.timer);
   const leaseMs=(authorization.maximum_seconds||180)*1000;
   run.deadline=Date.now()+leaseMs;
   run.renewalWindow=Math.min(22000,leaseMs/5);
   if(resumePrompt){run.lastSpeech=Date.now();history.resume(resumePrompt);}
   scheduleRenewal(run);
   run.lastLease=Date.now();
   function leaseFailure(error){
    if(active!==run)return;
    if(error.code==='voice_session_expired')return stop('Voice expired or was revoked. Reconnect voice to continue.','error','session_expired');
    if(Date.now()-run.lastLease>=30000)return stop('The voice lease could not be checked. Reconnect after availability is restored.','error','lease_failed');
    event('lease_check_deferred','reconnecting');
   }
   let checking;
   run.reconcile=()=>{
    if(active!==run)return Promise.resolve();
    if(document.hidden){event('page_background');run.meter.pause();return Promise.resolve();}
    if(checking)return checking;
    checking=(async()=>{
     if(Date.now()>=run.deadline){scheduleRenewal(run);return;}
     try{
      const checked=await call('realtime_heartbeat',lease);
      if(active!==run)return;
      run.lastLease=Date.now();
      if(checked.expires_at){run.deadline=Date.parse(checked.expires_at);scheduleRenewal(run);}
      const peer=transport.connectionState.peerConnection;
      const microphone=peer?.getSenders().find(s=>s.track?.kind==='audio')?.track;
      if(!peer||['closed','failed'].includes(peer.connectionState)||microphone?.readyState==='ended'){
       await stop('Voice disconnected or its microphone ended. Reconnect voice to continue.','error','transport_disconnected');return;
      }
      if(peer.connectionState==='disconnected'||transport.connectionState.dataChannel?.readyState!=='open'){
       event('background_reconciling','reconnecting');return;
      }
      await run.meter.resume(peer);
      if(microphone?.muted){show('suspended','The browser has suspended the microphone. Keep this tab active, or end and restart Voice.');return;}
      if(audio.paused&&audio.srcObject){try{await audio.play();}catch{show('playback_blocked','Tap Resume audio to continue the existing call.');return;}}
      if(active===run){event('session_reconciled');show(run.phase);}
     }catch(error){await leaseFailure(error);}
    })().finally(()=>{checking=null;});
    return checking;
   };
   if(authorization.webrtc_url)run.heartbeat=setInterval(()=>{
    void reportUsage(run);
    // Keep the bounded lease alive in background tabs; visualization alone is suspended.
    if(document.hidden){void call('realtime_heartbeat',lease).then(()=>{if(active===run)run.lastLease=Date.now();}).catch(leaseFailure);}
    else void run.reconcile();
   },15000);
   const peer=transport.connectionState.peerConnection;
   const changed=()=>{if(active!==run)return;if(peer.connectionState==='disconnected')event('peer_recovering','reconnecting');else if(peer.connectionState==='connected')void run.reconcile();};
   peer?.addEventListener('connectionstatechange',changed);
   const microphone=peer?.getSenders().find(s=>s.track?.kind==='audio')?.track;
   const mediaChanged=()=>void run.reconcile();
   for(const type of ['ended','mute','unmute'])microphone?.addEventListener?.(type,mediaChanged);
   run.unwatch=()=>{peer?.removeEventListener('connectionstatechange',changed);for(const type of ['ended','mute','unmute'])microphone?.removeEventListener?.(type,mediaChanged);};
   await run.meter.resume(peer);
   void run.reconcile();
   show('listening');
  } catch (error) {
   if (active === run) {
    const safeNames=['NotAllowedError','NotFoundError','NotReadableError','InvalidStateError','OperationError','AbortError'];
    const name=safeNames.includes(error.name)?error.name:'unclassified';
    run.report.events.push({ms:Math.round(performance.now()-run.started),event:run.session?'sdk_connect_failed':'sdk_authorization_failed',reason:name});
   }
   const returnedCode=/["']error["']\s*:\s*["']([a-z_]+)["']/.exec(error.message||'')?.[1];
   if(returnedCode&&Object.hasOwn(assistantErrors,returnedCode)){error.code=returnedCode;error.message=assistantErrors[returnedCode];}
   if (active === run) stop(error.name === 'NotAllowedError' ? 'Allow microphone access and try again.' : error.code ? error.message : 'The SDK could not connect to OpenAI Realtime.', 'error');
  }
 }

 return { start, stop, reconcile(){return active?.reconcile?.();}, async resume(){const run=active;if(!run)return;try{await run.audio?.play();await run.reconcile?.();}catch{if(active===run)show('playback_blocked','Audio is still paused by the browser. Keep this tab active and try Resume audio.');}} };
}
