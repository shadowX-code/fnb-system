import {formatDateTime} from '../../lib/dateTime.js';
import {capabilityOwnerLabel} from './assistantCapabilityPresentation.js';
import {accessLabels,gapLabels,verification,verificationLabels} from './assistantGovernance.js';

const outcomes={verified:'Returned scoped evidence',verified_zero:'Verified filtered zero',partial_coverage:'Incomplete coverage',
 no_match:'No match',missing_data:'Missing data',empty_projection:'No records returned',denied:'Permission denied',
 unresolved_scope:'Scope unresolved',invalid_filter:'Invalid filter',unavailable:'Read unavailable'};
const clean=text=>String(text||'').replaceAll('_',' ');
export default function AssistantCoverageDetails({row,runtime,onSelect}){
 const coverage=runtime.coverage,details=coverage?.details||{};
 const labels=row.gaps.filter(g=>g!=='material').map(g=>gapLabels[g]);
 return <>
  <section aria-label="Intelligence coverage" className="space-y-2 text-sm">
   <h3 className="font-semibold">Intelligence coverage</h3>
   <p className="text-text-secondary">{row.enabled.length} of {row.reads.length} {row.reads.length===1?'READ':'READs'} enabled · {row.authorized.length} authorized for you · {accessLabels[row.access]}</p>
   {labels.length>0&&<p className="text-text-secondary">{labels.join(' · ')}</p>}
   {!!row.related.length&&<div className="flex flex-wrap items-center gap-x-3">
    <span className="text-xs font-medium">Related modules</span>
    {row.related.map(id=><button type="button" key={id} className="min-h-9 text-xs text-primary-ink underline underline-offset-4" onClick={()=>onSelect(id)}>{capabilityOwnerLabel(id)}</button>)}
   </div>}
   {row.guide&&<p className="text-xs text-text-secondary">Workflow guidance is available for this module. Current activity requires separate evidence.</p>}
  </section>
  <section aria-label="Live verification" className="space-y-2 text-sm">
   <h3 className="font-semibold">Live verification</h3>
   <p className="text-xs text-text-secondary">Latest checks from your last 250 metered investigations in 30 days. A successful read does not certify the answer or an entire module.</p>
   {!row.evidence.length&&<p>{!coverage?.historyAvailable?'History unavailable.':!row.authorized.length?'No authorized READ to check.':'No live checks recorded in this window.'}</p>}
   {row.evidence.map(({op,trace})=><div key={op.id} className="border-l-2 border-border pl-3">
    <p className="font-medium">{op.label} · {verificationLabels[verification(trace)]}</p>
    <p className="text-xs text-text-secondary">{formatDateTime(trace.at)} · {outcomes[trace.outcome]||'Unavailable'} · {trace.investigation==='complete'?'Investigation completed':'Partial investigation'}</p>
   </div>)}
  </section>
  {row.reads.map(op=>{
   const info=details[op.id];
   if(!info)return null;
   return <section key={op.id} className="space-y-2 text-sm">
    <h3 className="font-semibold">Source · {info.authority}</h3>
    <p className="text-text-secondary">{info.time||info.scope}</p>
    {info.resource&&<div className="space-y-1 text-xs">
     <p>Supported operations · {info.resource.operations.map(clean).join(' · ')}</p>
     {!!info.resource.axes.length&&<p>Rank matching record counts by {info.resource.axes.map(clean).join(', ')}. Up to two dimensions, {info.resource.group_limit} records and ten groups per result.</p>}
     {info.resource.period&&<p>Compare {clean(info.resource.period.measure.split('.').at(-1))} for equal, non-overlapping periods with the same filters.</p>}
    </div>}
    <p className="text-xs text-text-secondary">{info.limitations}</p>
    {!!info.metrics.length&&<details><summary className="cursor-pointer py-2 font-medium">Metric definitions ({info.metrics.length})</summary>
     <ul className="list-disc space-y-1 pl-5 text-text-secondary">{info.metrics.map((m,i)=><li key={i}>{m.definition} {m.unit&&'('+clean(m.unit)+')'}</li>)}</ul>
    </details>}
    {info.topics.map((t,i)=><details key={i} className="border-t border-border">
     <summary className="cursor-pointer py-2 font-medium">{t.title}</summary>
     <div className="space-y-2 text-text-secondary">
      <p>{t.definition}</p>{t.formula&&<p>{clean(t.formula)}</p>}<p>{t.grain} · {t.time_basis}</p>
      <ul className="list-disc space-y-1 pl-5">{t.dependencies.map((d,index)=><li key={index}><strong>{d.role}</strong>{!d.operation&&' (unavailable)'} · {d.join}</li>)}</ul>
      <p className="text-xs">{t.limitations}</p>
     </div>
    </details>)}
   </section>;
  })}
 </>;
}
