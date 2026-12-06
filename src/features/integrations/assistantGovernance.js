// One operation may implement a whole family of views. Only its owner can edit it.
const unique=rows=>[...new Map(rows.map(row=>[row.id,row])).values()];
export const verificationLabels={checked:'Read checked',limited:'Limited',failed:'Failed',unseen:'Untested',unavailable:'Unavailable'};
export const gapLabels={missing:'Missing READ',disabled:'Policy off',semantics:'No measures',analysis:'No analysis',links:'No links',knowledge:'No guidance',material:'Material gaps',excluded:'Not applicable'};
export const accessLabels={allowed:'Authorized',limited:'Some access',denied:'Restricted',inactive:'No enabled READ',unknown:'Unknown'};
export function verification(trace){
 if(!trace?.at||!Number.isFinite(Date.parse(trace.at)))return 'unseen';
 if(['verified','verified_zero'].includes(trace.outcome))return 'checked';
 return ['partial_coverage','missing_data','no_match','empty_projection'].includes(trace.outcome)?'limited':'failed';
}
export function governingRows(inventory,coverage,available=true){
 const details=coverage?.details;
 const reads=unique(inventory.flatMap(row=>row.operations.filter(o=>o.kind==='READ')));
 const active=new Map(reads.filter(o=>o.connection_enabled===true).map(o=>[o.id,o]));
 const links=new Map();
 function link(from,to){
  if(!links.has(from))links.set(from,new Set());
  links.get(from).add(to);
 }
 for(const op of active.values())for(const topic of details?.[op.id]?.topics||[])for(const dep of topic.dependencies){
  const other=active.get(dep.operation);
  if(other&&other.module_id!==op.module_id){link(op.id,other.module_id);link(other.id,op.module_id);}
 }
 return inventory.map(row=>{
  const owned=unique(row.operations.filter(o=>o.kind==='READ'));
  const enabled=owned.filter(o=>active.has(o.id));
  const authorized=enabled.filter(o=>o.availability==='connected'&&o.knowledge?.availability!=='denied');
  const access=!available?'unknown':!enabled.length?'inactive':authorized.length===enabled.length?'allowed':authorized.length?'limited':enabled.every(o=>o.availability==='denied'||o.knowledge?.availability==='denied')?'denied':'unknown';
  const info=enabled.map(o=>details?.[o.id]).filter(Boolean);
  const known=available&&!!details&&info.length===enabled.length;
  const related=[...new Set(enabled.flatMap(o=>[...links.get(o.id)||[]]))].filter(id=>id!==row.id);
  const docs=enabled.some(o=>o.knowledge),guide=info.some(d=>d.guide.includes(row.id));
  const measured=info.some(d=>d.measured),analysis=info.some(d=>d.topics.length||d.resource?.operations.some(kind=>['group','rank','period_comparison'].includes(kind)));
  const evidence=authorized.map(op=>({op,trace:details?.[op.id]?.trace})).filter(e=>verification(e.trace)!=='unseen')
   .sort((a,b)=>Date.parse(b.trace.at)-Date.parse(a.trace.at));
  const live=coverage?.historyAvailable?verification(evidence[0]?.trace):'unavailable';
  const excluded=!owned.length&&row.coverage.classification==='not_applicable';
  const gaps=[];
  if(available){
   if(excluded)gaps.push('excluded');
   else if(!owned.length)gaps.push('missing','material');
   else if(!enabled.length)gaps.push('disabled','material');
   else if(known){
    if(!measured)gaps.push('semantics');
    if(!analysis)gaps.push('analysis');
    if(!related.length)gaps.push('links');
    if(!guide&&!docs)gaps.push('knowledge');
   }
  }
  return {...row,reads:owned,enabled,authorized,access,known,related,docs,guide,measured,analysis,evidence,live,gaps};
 });
}
export function enabledOperations(capabilities,coverage){
 const enabled=unique(capabilities.filter(c=>c.kind==='READ'&&c.connection_enabled));
 const profiles=enabled.map(c=>coverage?.details?.[c.id]?.resource);
 if(!profiles.length||profiles.some(profile=>!profile))return null;
 return Object.fromEntries(['group','rank','period_comparison','retrieve_text'].map(kind=>
  [kind,profiles.filter(p=>p.operations.includes(kind)).length]));
}
export function summarize(rows){
 const count=predicate=>rows.filter(predicate).length;
 const registered=unique(rows.flatMap(r=>r.reads)),enabled=unique(rows.flatMap(r=>r.enabled)),authorized=unique(rows.flatMap(r=>r.authorized));
 return {modules:rows.length,reads:registered.length,enabledReads:enabled.length,allowedReads:authorized.length,
  covered:count(r=>r.enabled.length),measured:count(r=>r.measured),linked:count(r=>r.related.length),analysis:count(r=>r.analysis),
  live:count(r=>r.live==='checked'),tested:count(r=>r.evidence.length),gaps:count(r=>r.gaps.includes('material'))};
}
