import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, History, RefreshCw } from 'lucide-react';
import Drawer from '../../components/ui/Drawer.jsx';
import SelectField from '../../components/forms/SelectField.jsx';
import TrendChart from '../../components/charts/TrendChart.jsx';
import A4TableExportModal from '../../components/print/A4TableExportModal.jsx';
import { assistantCall } from './nativeAssistantService.js';
import { cancelAssistantTurn, executeAssistantTurn } from './assistantTurn.js';
import { observeInvestigation } from './investigationActivity.js';
import { followPrefix, formatAmount, isAvailable, isReport, projectReport, reportPrefix, reportRows, reportTime } from './reportProjection.js';

const exportColumns = [
  {key:'section',label:'Subject',minWidth:48,value:row=>row.section,defaultSelected:true},
  {key:'detail',label:'Evidence and analysis',minWidth:132,value:row=>row.detail,defaultSelected:true},
];
const exportSort = [{value:'report',label:'Report order',compare:(a,b)=>a.id-b.id}];
const freshnessLabels = {
  changed:'Source data changed. Regenerate before making decisions.',
  unchanged:'Checked sources still match this version.',
  checking:'Checking source data…',
  unknown:'Source freshness has not been verified.',
};

function Evidence({source}) {
  return <section className="space-y-3 border-t border-border pt-4">
    <header><h4 className="font-semibold">{source.source}</h4>
      <p className="text-sm text-text-secondary">{[source.filters,source.asOf && new Date(source.asOf).toLocaleString()].filter(Boolean).join(' · ')}</p>
    </header>
    {source.values.length>0 && <table className="w-full text-sm">
      <caption className="sr-only">Key figures for {source.source}</caption>
      <tbody>{source.values.map(({name,value},i)=><tr key={i} className="border-b border-border">
        <th scope="row" className="py-2 text-left font-medium">{name}</th>
        <td className="py-2 pl-2 text-right tabular-nums">{value}</td>
      </tr>)}</tbody>
    </table>}
    {source.series.length>0 && <>
      {source.series.some(s=>s.data.some(Number.isFinite)) && <div className="overflow-x-auto">
        <div className="min-w-[480px]">
          <TrendChart type="bar" preserveGaps labels={source.series[0].labels} series={source.series.map((s,i)=>({
            ...s,fill:i?'var(--theme-muted)':'var(--theme-primary)',format:formatAmount,
          }))}/>
        </div>
      </div>}
      <details><summary className="cursor-pointer font-medium">Monthly values</summary>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr><th className="text-left">Month</th>{source.series.map(s=><th key={s.name} className="text-right">{s.name}</th>)}</tr></thead>
          <tbody>{source.series[0].labels.map((label,i)=><tr key={i}><th className="text-left">{label}</th>
            {source.series.map(s=><td key={s.name} className="text-right tabular-nums">{formatAmount(s.data[i])}</td>)}</tr>)}</tbody>
        </table></div>
      </details>
    </>}
    {source.notes.map((note,i)=><p key={i} className="text-sm text-text-secondary">{note}</p>)}
  </section>;
}

export default function AssistantReports({ userId, allowExport, context, exportMode=false, objective='', onClose, onOpenThread }) {
  const [ask,setAsk]=useState(Boolean(context));
  const scope=Object.entries(context||{}).filter(([,value])=>value);
  const prefix=(ask?'':reportPrefix)+(scope.length?scope.map(([key,value])=>key+' · '+value).join(' | ')+'\n':'');
  const [draft,setDraft] = useState(objective), [question,setQuestion] = useState('');
  const [session,setSession] = useState(null), [index,setIndex] = useState(null);
  const [selected,setSelected] = useState(null), [busy,setBusy] = useState(''), [error,setError] = useState('');
  const [exporting,setExporting] = useState(false), [fresh,setFresh] = useState('unknown');
  const active = useRef(null), admittedSession = useRef(null);
  const turn = session?.turns.find(t=>t.id===selected);
  const report = useMemo(()=>projectReport(turn),[turn]);
  const rows = useMemo(()=>report && reportRows(report,freshnessLabels[fresh]),[report,fresh]);
  const versions = session?.turns.filter(t=>t.state==='completed' && (ask||isReport(t)||t.prompt?.startsWith(followPrefix))) || [];
  const latest = session?.turns.at(-1);
  const canContinue = isAvailable(turn) && latest?.id===selected;
  const previousReport = session?.turns.findLast(t=>isReport(t) && t.seq<=turn?.seq);
  function stop() {
    const a = active.current;
    active.current = null;
    if (!a) return;
    if (a.begin) {
      cancelAssistantTurn(a,assistantCall);
      observeInvestigation(userId,null);
    } else a.controller.abort();
  }
  useEffect(()=>()=>stop(),[userId]);

  // Recheck through the same owner-gated reads. A failed check never means "unchanged".
  useEffect(()=>{
    if (ask || !report || !session) return;
    const controller = new AbortController();
    setFresh('checking');
    assistantCall('report_freshness',{session_id:session.session_id,turn_id:selected,before_seq:turn.seq+1},controller.signal)
      .then(result=>{if (!controller.signal.aborted) setFresh(['changed','unchanged'].includes(result.status)?result.status:'unknown');})
      .catch(cause=>{
        if (controller.signal.aborted) return;
        setFresh('unknown');
        if (['turn_unavailable','authentication_required','admin_required','session_unavailable','business_read_denied'].includes(cause.code)) {
          setExporting(false);setSelected(null);setSession(null);admittedSession.current=null;
          setError('This report is unavailable under your current access.');
        }
      });
    return ()=>controller.abort();
  },[ask,report,selected,session,turn]);

  async function run(label,work) {
    if (active.current) return;
    const a = {controller:new AbortController()};
    active.current = a;
    setError('');setBusy(label);
    try {await work(a,()=>active.current===a);}
    catch (cause) {if (active.current===a) setError(cause.message);}
    finally {if (active.current===a) {active.current=null;setBusy('');}}
  }
  useEffect(()=>{if(exportMode)history();},[exportMode]);
  function history(more=false) {
    setAsk(false);
    const tail = more && index?.sessions.at(-1);
    run('Loading reports…',async(a,current)=>{
      const page = await assistantCall('session_list',{query:reportPrefix.trim(),...(tail && {before_id:tail.id,before_activity:tail.last_activity_at})},a.controller.signal);
      if (current()) setIndex({...page,sessions:[...(more ? index.sessions : []),...page.sessions]});
    });
  }
  function load(id,older=false) {
    run('Opening private history…',async(a,current)=>{
      const page = await assistantCall('history',{session_id:id,...(older && {before_seq:session.turns[0].seq})},a.controller.signal);
      if (!current()) return;
      setSession({...page,session_id:id,turns:[...page.turns,...(older ? session.turns : [])]});
      const newest = page.turns.findLast(t=>t.state==='completed' && (isReport(t)||t.prompt?.startsWith(followPrefix)));
      setSelected(newest?.id || (older ? selected : null));setIndex(null);setQuestion('');
    });
  }
  function openVersion(id) {
    const requested=session.turns.find(t=>t.id===id);
    if (!requested) return;
    run('Checking current access…', async(a,current)=>{
      const page=await assistantCall('history',{session_id:session.session_id,before_seq:requested.seq+1},a.controller.signal);
      if (!current()) return;
      const saved=page.turns.find(t=>t.id===id);
      if (!saved) throw new Error('That report is no longer available.');
      setSession(previous=>({...previous,turns:previous.turns.map(t=>t.id===id?saved:t)}));
      setSelected(id);setQuestion('');
    });
  }
  function generate(text) {
    run('Preparing the investigation…',async(a,current)=>{
      const id = session?.session_id || admittedSession.current || (await assistantCall('session_new',{},a.controller.signal)).session_id;
      if (!current()) return;
      admittedSession.current=id;
      Object.assign(a,{session_id:id,request_id:crypto.randomUUID(),text});
      const result = await executeAssistantTurn(a,{call:assistantCall,current,
        onThinking:()=>setBusy('Reviewing the question…'),
        progressFor:status=>{
          if (!current()) return;
          const progress = observeInvestigation(userId,status);
          if (progress?.status==='running') setBusy('Checking evidence · '+progress.steps+' checks · '+progress.sources+' sources');
        },
      });
      if (!current()) return;
      a.begin = null;
      if (!isAvailable(result)) throw new Error(result?.scope_withheld ? 'Access changed. This answer is unavailable.' : 'No answer was completed. Review the conversation in History.');
      setBusy(ask?'Opening the answer…':'Opening the saved version…');
      const page = await assistantCall('history',{session_id:id},a.controller.signal);
      if (!current()) return;
      setSession({...page,session_id:id});setSelected(a.turn_id);setQuestion('');
    });
  }
  async function verifyExport(signal) {
    const args={session_id:session.session_id,turn_id:selected,before_seq:turn.seq+1};
    const decision=await assistantCall('report_export',args,signal);
    if (!decision.allowed) throw new Error('This report is unavailable under your current access.');
  }
  function preview() {
    run('Checking export access…',async(a,current)=>{
      try {
        await verifyExport(a.controller.signal);
        if (current()) setExporting(true);
      } catch (cause) {
        if (current()) {setSession(null);setSelected(null);admittedSession.current=null;}
        throw cause;
      }
    });
  }
  return <>
    <Drawer title={ask?'Ask AI':exportMode?'Export a saved report':'Business reports'} eyebrow="AI Assistant" width="lg" onClose={onClose}
      description="Private to your account. Reports and follow-ups use the same data permissions and Text budget as conversations.">
      <div className="space-y-4 break-words text-sm text-text-primary">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary" disabled={!!busy} onClick={()=>{setIndex(null);setSession(null);setSelected(null);setDraft(objective);setAsk(Boolean(context));admittedSession.current=null;setQuestion('');setError('');}}>{context?'New analysis':'New report'}</button>
          <button type="button" className="btn-ghost inline-flex items-center gap-2" disabled={!!busy} onClick={()=>history()}><History size={15}/> Report history</button>
          {session && onOpenThread && <button className="btn-ghost" disabled={!!busy} type="button" onClick={()=>run('Opening conversation…',async()=>{await onOpenThread(session.session_id);onClose();})}>Open conversation</button>}
        </div>
        {busy && <p role="status">{busy}</p>}
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        {index ? <>
          {!index.sessions.length && <p className="rounded-xl border border-border p-5 text-text-secondary">No saved report conversations.</p>}
          {index.sessions.map(s=><button type="button" key={s.id} disabled={!!busy} onClick={()=>load(s.id)}
            className="block w-full border-b border-border pb-3 text-left">
            <strong>{s.title}</strong><span className="block text-text-secondary">{new Date(s.last_activity_at).toLocaleString()}</span>
          </button>)}
          {index.has_more && <button type="button" className="btn-secondary" disabled={!!busy} onClick={()=>history(true)}>Older reports</button>}
        </> : !session ? <form className="space-y-3" onSubmit={event=>{event.preventDefault();generate(prefix+draft.trim());}}>
          {context && <>
            <div role="group" aria-label="Analysis format" className="flex gap-2">
              {[true,false].map(chat=><button key={String(chat)} type="button" disabled={!!busy} aria-pressed={chat===ask}
                className={chat===ask?'btn-primary':'btn-secondary'} onClick={()=>{setAsk(chat);admittedSession.current=null;}}>
                {chat?'Ask AI':'Generate Report'}</button>)}
            </div>
            <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border p-4">
              {scope.map(([key,value])=><div key={key}><dt className="text-xs text-text-secondary">{key}</dt><dd className="font-semibold">{value}</dd></div>)}
            </dl>
          </>}
          <label className="block font-semibold">{ask?'What would you like to investigate?':'What should the report cover?'}
            <textarea className="control mt-2 block min-h-32 w-full resize-y font-normal" rows={5} maxLength={Math.max(0,2000-prefix.length)}
              value={draft} onChange={event=>setDraft(event.target.value)} disabled={!!busy}
              placeholder="Include the business question, outlets or brand, and reporting period."/>
          </label>
          <p className="text-text-secondary">Only the displayed scope and request are sent. Table search, sorting and hidden filters are excluded. The Assistant can check related authorized sources.</p>
          <button type="submit" className="btn-primary" disabled={!draft.trim()||!!busy||prefix.length+draft.trim().length>2000}>{ask?'Send question':'Generate report'}</button>
        </form> : <>
          {versions.length>0 && <SelectField ariaLabel="Saved version" value={selected} disabled={!!busy}
            onChange={openVersion}
            options={versions.toReversed().map((t,i)=>({value:t.id,label:(isReport(t)?'Report':ask?'Question':'Follow-up')+' · '+(versions.length-i)+' · '+reportTime(t)}))}/>}
          {session.has_more && <button type="button" className="btn-ghost" disabled={!!busy} onClick={()=>load(session.session_id,true)}>Older versions</button>}
          {!report ? <p role="status">{turn?.scope_withheld?'Access changed. This version is unavailable.':'No completed report in these messages. Check the conversation in Assistant History.'}</p> :
            <article className="space-y-4">
              <h3 className="whitespace-pre-line text-base font-semibold">{report.objective}</h3>
              <p role="status" className="rounded-lg border border-border p-3">{report.coverage} · {ask?'Answer':'Saved'} · {reportTime(turn)}{!ask&&' · '+freshnessLabels[fresh]}</p>
              <div className="flex flex-wrap items-center gap-2">
                {previousReport && isAvailable(previousReport) && <button type="button" className="btn-secondary" disabled={!!busy} onClick={()=>generate(previousReport.prompt)}><RefreshCw size={15}/> Regenerate</button>}
                {!ask && allowExport && report.sources.length>0 && <button type="button" className="btn-secondary" disabled={!!busy||fresh==='checking'} onClick={preview}><Download size={15}/> Print / Export</button>}
              </div>
              <section className="space-y-2">
                <h3 className="text-base font-semibold">{isReport(turn)?'Executive summary':'Findings'}</h3>
                {report.reply.split('\n').filter(Boolean).map((line,i)=><p key={i} className="whitespace-pre-wrap leading-relaxed">{line}</p>)}
              </section>
              {canContinue && <form className="space-y-2" onSubmit={event=>{event.preventDefault();generate((ask?'':followPrefix)+question.trim());}}>
                <label className="block font-semibold">Investigate a finding
                  <textarea className="control mt-2 block min-h-20 w-full resize-y font-normal" maxLength={2000-followPrefix.length}
                    disabled={!!busy} rows={2} value={question} onChange={event=>setQuestion(event.target.value)} placeholder="Which alternative explanation does the evidence support?"/>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" className="btn-primary" disabled={!!busy||!question.trim()}>Continue investigation</button>
                  {report.coverage==='Partial evidence' && <button type="button" className="btn-secondary" disabled={!!busy}
                    onClick={()=>setQuestion(('Check the unresolved evidence for this objective. '+report.objective).slice(0,2000-followPrefix.length))}>
                    Use unresolved question
                  </button>}
                </div>
              </form>}
              {!canContinue && <p className="text-text-secondary">Use the latest conversation turn for follow-ups.</p>}
              {report.sources.length>0 && <h3 className="text-base font-semibold">Sources and coverage</h3>}
              {report.sources.map(source=><Evidence key={source.source} source={source}/>)}
            </article>}
        </>}
      </div>
    </Drawer>
    {exporting && allowExport && report && <A4TableExportModal title="Business report" fixedLayout beforeExport={verifyExport} subtitle={reportTime(turn)+' · '+report.coverage}
      filename={'feedx-report-'+turn.seq+'.pdf'} rows={rows} columns={exportColumns} sortOptions={exportSort} onClose={()=>setExporting(false)}/>}
  </>;
}
