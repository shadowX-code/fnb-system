import AnalyzeWithAI from './AnalyzeWithAI.jsx';
import SelectField from '../../components/forms/SelectField.jsx';
import AssistantActions from './AssistantActions.jsx';
import VoiceUsage from './VoiceUsage.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import VoiceInteraction from './VoiceInteraction.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import {assistantCall} from './nativeAssistantService.js';
import { ClipboardCheck, Ellipsis, ArrowLeft, AudioLines, Download, History, Brain, Plus, Maximize2, Minimize2 } from 'lucide-react';
import { HistoryDrawer, MemoryDrawer } from './AssistantDrawers.jsx';
import useNetworkFullscreen from '../operations-network/useNetworkFullscreen.js';
import { ASSISTANT_STAGING_ALLOWED } from './assistantEnvironment.js';
import useAssistantBridge from './useAssistantBridge.js';
import './aiAssistant.css';

export default function AiAssistantPage({ ui, auth }) {
  const root = useRef(null), frame = useRef(null);
  const [drawer,setDrawer]=useState(null),[threadError,setThreadError]=useState('');
  const openUsage=useCallback(()=>setDrawer('usage'),[]);
  const [depth,setDepthLabel]=useState("Auto");
  const [selectedPilot,setSelectedPilot]=useState(null);
  const {pilotAvailable,selectSdkText,setDepth,realtimeState,realtimeRef,refreshAvailability,setHudView,thread,threadAction,renameThread}=useAssistantBridge(frame, ASSISTANT_STAGING_ALLOWED ? auth?.user?.id : null,openUsage);
  useEffect(()=>{if(!pilotAvailable)setSelectedPilot(null);},[pilotAvailable,auth?.user?.id]);
  const runtimeSelector=pilotAvailable&&<SelectField ariaLabel="Text runtime" className="w-40" value={selectedPilot===auth?.user?.id?"sdk":"legacy"} options={[{value:"legacy",label:"Legacy Text"},{value:"sdk",label:"Text pilot · GPT-5.4 mini"}]} onChange={value=>{selectSdkText(value==="sdk");setSelectedPilot(value==="sdk"?auth.user.id:null);}}/>;
  const {provider,voice:preferredVoice}=realtimeState.voiceDefault||{};
  const { fullscreen, notice, toggleFullscreen } = useNetworkFullscreen(root, { native: false });
  useEffect(()=>setHudView(fullscreen),[fullscreen,setHudView]);
  const voiceLocked=realtimeState.active||['connecting','reconnecting','ending'].includes(realtimeState.state);
  const [compact,setCompact]=useState(false),[pending,setPending]=useState(0);
  const menu=useRef(null);
  useEffect(()=>{
    if(typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(([entry])=>setCompact(entry.contentRect.width<1240));
    observer.observe(root.current);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    setPending(0);
    if(!thread?.id||drawer||!ASSISTANT_STAGING_ALLOWED)return;
    const controller=new AbortController();
    assistantCall('action_list',{session_id:thread.id},controller.signal).then(({intents})=>{
      if(!controller.signal.aborted)setPending(intents.filter(i=>i.state==='preview'&&Date.parse(i.expires_at)>Date.now()).length);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[thread,drawer,auth?.user?.id]);
  const threadControls=<>
    <button type="button" className="btn-ghost" onClick={()=>setDrawer('actions')}><ClipboardCheck size={16}/> Pending actions{pending>0&&' ('+pending+')'}</button>
    <button type="button" className="btn-ghost" aria-label="History" onClick={()=>setDrawer('history')}><History size={16}/> History</button>
    <button type="button" className="btn-ghost" onClick={()=>setDrawer('memory')}><Brain size={16}/> <span className="assistant-memory-label">Personal memory</span></button>
  </>;
  const secondary=<>{threadControls}
    <button type="button" className="btn-ghost" onClick={toggleFullscreen}><Maximize2 size={16}/> Immersive view</button>
    {auth?.hasPermission?.('reports.export')&&<AnalyzeWithAI auth={auth} label="Export report" exportMode disabled={voiceLocked}/>}
    <a className="btn-ghost assistant-source-link" href="/open-source/jarvis/source.zip" download aria-label="HUD source & license" title="HUD source & license"><Download size={16}/>{compact&&' HUD source & license'}</a>
  </>;
  async function newThread(){
    setThreadError('');
    try{await threadAction('new');}catch(cause){setThreadError(cause.message);}
  }
  const [hudTime,setHudTime]=useState(()=>new Date());
  useEffect(()=>{
    if(!fullscreen)return;
    setHudTime(new Date());
    const clock=setInterval(()=>setHudTime(new Date()),15000);
    return ()=>clearInterval(clock);
  },[fullscreen]);
  return <section ref={root} className={`assistant-page${fullscreen ? ' assistant-fullscreen' : ''}`}>
    {!fullscreen&&<header className="assistant-standard-header">
      <div className="assistant-thread-heading">
        <button type="button" className="btn-ghost" aria-label="Back to workspace" onClick={()=>ui?.returnFromNetwork?.()}><ArrowLeft size={16}/></button>
        <div><h1 title={thread?.title||'AI Assistant'}>{thread?.title||'AI Assistant'}</h1><p>AI Assistant</p></div>
      </div>
      <nav aria-label="Conversation controls" className="assistant-header-actions">
        {ASSISTANT_STAGING_ALLOWED&&<>
          {runtimeSelector}
          <SelectField ariaLabel="Analysis depth" className="w-28" value={depth}
            options={['Auto','Quick','Standard','Deep','Report'].map(value=>({value,label:value}))}
            onChange={value=>{setDepthLabel(value);setDepth(value);}}/>
          <AnalyzeWithAI auth={auth} label="Reports" disabled={voiceLocked} onOpenThread={id=>threadAction('history',id)}/>
        </>}
        <button type="button" className="btn-primary" disabled={voiceLocked} aria-label="New conversation" title={voiceLocked?'End voice to start a new conversation':'New conversation'} onClick={newThread}><Plus size={16}/> <span>New conversation</span></button>
        {compact?<details className="assistant-overflow" ref={menu} onKeyDown={event=>{
          if(event.key==='Escape'){menu.current.open=false;menu.current.querySelector('summary').focus();}
        }} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}}>
          <summary aria-label="More conversation controls" className="btn-secondary"><Ellipsis size={18}/></summary>
          <div onClick={event=>{if(event.target.closest('button,a'))menu.current.open=false;}}>{secondary}</div>
        </details>:secondary}
      </nav>
    </header>}
    {fullscreen&&<header className="assistant-hud-header">
      <div className="assistant-hud-brand"><svg className="assistant-hud-mark" viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M18 3v30M5 10l26 16M5 26l26-16M18 3 31 10v16L18 33 5 26V10Z" stroke="currentColor" strokeWidth="1.1"/><path d="m18 10 7 8-7 8-7-8z" fill="currentColor" fillOpacity=".28" stroke="currentColor"/><circle cx="18" cy="18" r="2" fill="currentColor"/></svg><div><strong>FeedX / AI Assistant</strong><small>F&B Operations Intelligence</small></div></div>
      <div className="assistant-hud-clock"><time dateTime={hudTime.toISOString()}>{hudTime.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',hour12:false})}</time><small>{hudTime.toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'})}</small></div>
      <div className="assistant-hud-provider"><AudioLines size={17} aria-hidden="true"/><span>{provider==='openai'?'OpenAI Realtime SDK':provider==='grok'?'Grok Voice':'Voice unavailable'}</span>{provider==='openai'&&<small className="assistant-hud-model"><span>Model</span>gpt-realtime-2.1-mini</small>}<a href="/open-source/jarvis/source.zip" download className="btn-ghost" aria-label="HUD source and license"><Download size={15}/></a></div>
      <nav className="assistant-hud-thread-actions" aria-label="Conversation controls">{runtimeSelector}{threadControls}</nav>
    </header>}
    {threadError&&<p className="assistant-thread-error" role="alert">{threadError}</p>}
    {notice && <p className="text-sm text-slate-600" role="status">{notice}</p>}
    <div className="assistant-stage" data-voice-state={realtimeState.state}>
    {ASSISTANT_STAGING_ALLOWED ? <iframe ref={frame} onLoad={()=>setHudView(fullscreen)} className="assistant-frame" title="FeedX AI Assistant — isolated Jarvis conversation HUD" src="/open-source/jarvis/index.html" sandbox="allow-scripts allow-downloads" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'" referrerPolicy="no-referrer" />
      : <div role="status" className="rounded-xl border p-6">AI Assistant is available on canonical Staging only. No services are connected.</div>}
    {ASSISTANT_STAGING_ALLOWED&&<VoiceInteraction state={realtimeState} controller={realtimeRef} onRefresh={refreshAvailability} onUsage={openUsage} immersive={fullscreen}/>}
    {fullscreen&&<button type="button" className="btn-ghost assistant-view-switch" onClick={toggleFullscreen}><Minimize2 size={15}/> Standard view</button>}
    </div>
    {drawer==='actions'&&<AssistantActions sessionId={thread?.id} onClose={()=>setDrawer(null)}/>}
    {drawer==='history'&&<HistoryDrawer close={()=>setDrawer(null)} thread={thread} locked={voiceLocked} act={threadAction} rename={renameThread}/>}
    {drawer==='usage'&&<Drawer title="Voice usage" description="Environment availability and session safety" width="sm" onClose={()=>setDrawer(null)} className="assistant-drawer"><VoiceUsage onSaved={refreshAvailability}/></Drawer>}
    {drawer==='memory'&&<MemoryDrawer close={()=>setDrawer(null)} voiceActive={voiceLocked}/>}

  </section>;
}
