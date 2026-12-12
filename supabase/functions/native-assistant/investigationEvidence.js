import {categoryFilters} from '../_shared/assistant/resourceAnalysis.js';
import {businessFailureReply,businessReplyLanguage,outcomeFor,sourceLimitation,sourcedResultSummary} from './businessQuery.js';

export function evidenceStatus(evidence){
 if(evidence.already_read)return 'reused';
 if(evidence.error){
  if(evidence.error==='scope_conflict')return 'scope_conflict';
  if(evidence.error==='capability_disconnected'||evidence.error==='discovery_unresolved')return 'unavailable';
  if(/(?:_unresolved|_scope_required|entity_ambiguous)$/.test(evidence.error))return 'unresolved_scope';
  if(evidence.error==='tool_arguments_invalid')return 'invalid_filter';
  return outcomeFor(evidence)==='UNAUTHORIZED'?'denied':'query_failed';
 }
 const outcome=outcomeFor(evidence);
 if(evidence.discovery_only)return evidence.total_operations?'discovered':'unavailable';
 if(outcome==='MISSING_DATA')return 'missing_data';
 if(outcome==='NO_MATCH')return 'no_match';
 if(outcome==='AMBIGUOUS')return 'unresolved_scope';
 if(outcome!=='SUCCESS')return outcome==='UNAUTHORIZED'?'denied':'unavailable';
 if(evidence.grouping&&evidence.grouping.status!=='verified')return 'partial_coverage';
 if(evidence.metric_evidence?.length){
  if(evidence.metric_comparison_error||evidence.metric_evidence.some(entry=>entry.status!=='available'))return 'partial_coverage';
  return 'verified';
 }
 if(evidence.open_jobs)return evidence.exposure_complete?'verified':'partial_coverage';
 if(evidence.job&&evidence.pinned_bom&&evidence.production_usage){
  return evidence.pinned_bom.status==='recorded'&&evidence.production_usage.status==='recorded'?'verified':'partial_coverage';
 }
 if(evidence.outlet_coverage&&!evidence.period_complete)return evidence.outlet_coverage.complete?'partial_coverage':'missing_data';
 if(evidence.comparison_report&&Object.values(evidence.comparison_report.financials||{}).some(v=>v.presence!=='present'))return 'partial_coverage';
 const measures=Object.values(evidence.report?.financials||{});
 if(evidence.closing_stock?.status==='unavailable'||measures.length&&measures.every(value=>value?.presence==='missing'))return 'missing_data';
 if(evidence.closing_stock?.status==='partial'||evidence.period_complete===false||measures.some(value=>value?.presence==='missing'||value?.presence==='partial'))return 'partial_coverage';
 if(evidence.aggregate_complete===true&&(evidence.total_matching??evidence.total_count)===0)return 'verified_zero';
 if(evidence.aggregate_complete===true&&Number.isSafeInteger(evidence.total_count)&&evidence.requested_scope?.mode==='summary')
  return evidence.total_count===0?'verified_zero':'verified';
 if(Array.isArray(evidence.rows)&&!evidence.rows.length&&!Number.isSafeInteger(evidence.total_matching))return 'empty_projection';
 return 'verified';
}

export function unresolvedToolFailures(attempts,confirmed,business,prompt){
 return attempts.filter((attempt,index)=>{
  if(!attempt.code||attempt.operation==='find_business_queries')return false;
  if(!['tool_arguments_invalid','scope_conflict'].includes(attempt.code))return true;
  return !attempts.slice(index+1).some(later=>{
   const item=confirmed[later.evidence_id-1];
   if(!item||outcomeFor(item)!=='SUCCESS')return false;
   if(later.operation===attempt.operation)return true;
   return attempt.code==='scope_conflict'&&evidenceStatus(item)==='verified'&&
    business.verifiedFollowUpRecovery?.(attempt,item,prompt);
  });
 });
}

const claimLabel={
 en:{partial:'Partial result. I verified the evidence below, but could not complete the investigation.',none:'I couldn’t verify this part of the investigation.'},
 zh:{partial:'以下是已核实的部分结果，其余问题尚未完成核实。',none:'这部分仍未核实。'},
 ms:{partial:'Ini hasil yang dapat disahkan. Siasatan belum lengkap.',none:'Bahagian ini belum dapat disahkan.'},
};

export function partialInvestigationReply({confirmed,attempts,prompt,business,reason,missingOutlets=[]}){
 const language=businessReplyLanguage(prompt);
 const rendered=new Map();
 const summary=confirmed.slice(0,7).map((item,index)=>{
  const status=evidenceStatus(item);
  const formatted=business.formatPartial?.(item.capability,item,prompt)||business.format?.(item.capability,item,prompt)||business.format?.(item.capability,item,'');
  const missing=status==='missing_data'&&{en:'No value was available for the requested scope.',zh:'此范围内没有可核实的数值。',ms:'Nilai untuk skop ini tiada.'}[language];
  const empty=status==='no_match'&&businessFailureReply('NO_MATCH',prompt);
  const detail=sourceLimitation(item,prompt)||formatted||missing||empty||sourcedResultSummary(item,prompt);
  if(!detail)return null;
  const args=item.requested_scope||{};
  const fields=['sku','code','item_name','query','reference','from','to','month','year'];
  const filters=[!formatted&&business.sourceLabel?.(item.capability),item.resolved_scope?.outlet?.name,item.resolved_scope?.brand?.name,...categoryFilters(args),...fields.map(key=>args[key])]
   .filter(v=>v!=null&&v!==''&&v!=='all'&&['string','number'].includes(typeof v));
  const scoped=['verified_zero','no_match','empty_projection'].includes(status)||!formatted;
  const context=scoped?[...new Set(filters)].join(' · ').slice(0,140):'';
  const lines=[context,detail].filter(Boolean).join(' — ').split('\n');
  // Summary and detail projections can share an identical opening count.
  // Keep every record line and never deduplicate across scopes.
  const {mode,page,...criteria}=args;
  const key=JSON.stringify([item.capability,item.resolved_scope,item.outlet?.id,criteria,lines[0]]);
  const previous=rendered.get(key);
  if(['summary','list'].includes(mode)){
   const repeatedCount=previous&&previous.total===item.total_matching&&item.aggregate_complete===true&&
    Number.isSafeInteger(item.total_matching)&&previous.page!==page&&lines.length===1&&!formatted;
   if(previous&&(previous.mode!==mode||repeatedCount))lines.shift();
   rendered.set(key,{mode,page,total:item.total_matching});
  }
  const line=lines.join('\n');
  if(!line)return null;
  const cap=confirmed.length>5?280:confirmed.length>=4?405:650;
  return '['+(index+1)+'] '+(line.length>cap?line.slice(0,cap-1)+'…':line);
 }).filter(Boolean);
 const lastError=unresolvedToolFailures(attempts,confirmed,business,prompt).at(-1);
 const why=lastError&&businessFailureReply(lastError.outcome,prompt,lastError.code);
 const analysis=business.analyze?.(confirmed);
 const deltas=(analysis?.period_deltas||[]).map(d=>'['+d.baseline.evidence+' → '+d.observed.evidence+'] '+d.measure.split('.').at(-1).replaceAll('_',' ')+' · '+d.baseline.value+' → '+d.observed.value+' ('+(d.difference>0?'+':'')+d.difference+')');
 const highlights=analysis?.highlights?.map(f=>f.scope+' · '+f.label+' '+new Intl.NumberFormat('en-MY',{style:'currency',currency:f.unit}).format(f.value))||[];
 const support=reason==='missing_support'&&{en:'The arithmetic difference is verified. Supporting records for the main contribution remain incomplete. Its business cause is unconfirmed.',zh:'已核实差额，但主要贡献的支持记录不完整，原因尚未确认。',ms:'Perbezaan disahkan. Rekod sokongan belum lengkap dan puncanya belum disahkan.'}[language];
 const coverage=confirmed.some(item=>['partial_coverage','missing_data'].includes(evidenceStatus(item)))&&{
  en:'Missing records do not establish zero activity or a cause.',
  zh:'缺少记录不能证明没有发生业务活动，也不能证明原因。',
  ms:'Rekod yang tiada tidak mengesahkan aktiviti sifar atau puncanya.',
 }[language];
 const note=(reason==='unverified_empty'||confirmed.some(item=>['verified_zero','no_match','empty_projection'].includes(evidenceStatus(item))))&&{
  en:'A result with no matching records only applies to the filters that were checked. It does not establish that there is no issue.',
  zh:'没有匹配记录仅适用于已核查的筛选条件，不能证明没有问题。',
  ms:'Tiada rekod sepadan hanya terpakai kepada penapis yang disemak. Ini tidak mengesahkan bahawa tiada masalah.',
 }[language];
 const limit=['investigation_limit','investigation_budget','context_limit'].includes(reason)&&{
  en:'The investigation reached its execution budget. Ask to continue with a remaining check using the same scope.',
  zh:'本次调查已达到执行上限。可在同一范围内继续核查待解决的问题。',
  ms:'Siasatan mencapai had pelaksanaan. Minta sambung semakan yang belum selesai dalam skop yang sama.',
 }[language];
 const stalled=reason==='investigation_stalled'&&{
  en:'The available reads stopped adding evidence. Ask to continue with one unresolved check or a narrower scope.',
  zh:'可用查询未再提供新证据。可继续核查一项未解决的问题，或缩小范围。',
  ms:'Bacaan yang tersedia tiada bukti baharu. Minta semak satu isu yang belum selesai atau kecilkan skop.',
 }[language];
 const outlets=missingOutlets.length>0&&{en:'No verified result for: ',zh:'尚未核实的门店：',ms:'Tiada hasil yang disahkan untuk: '}[language]+missingOutlets.join(', ')+'.';
 const unavailable=!confirmed.length&&!why&&attempts.some(a=>a.operation==='find_business_queries'&&a.status==='unavailable')&&{
  en:'No matching source was available to check with your current access. No records were verified. Try a narrower subject or specify the outlet and period.',
  zh:'当前权限下未找到可核实的匹配来源。尚未核实任何记录。请缩小范围或指定门店和时间。',
  ms:'Tiada sumber sepadan dapat disemak dengan akses semasa. Tiada rekod disahkan. Nyatakan skop, cawangan dan tempoh.',
 }[language];
 return [summary.length?claimLabel[language].partial:claimLabel[language].none,unavailable,...highlights,...summary,...deltas,support,coverage,note,outlets,limit,stalled,why].filter(Boolean).join('\n');
}

// Append only current-owner, permission-checked context. A limitation wins
// over a suggestion that there is nothing left to verify.
export function reportConclusion(reply,confirmed,business,prompt){
 const language=businessReplyLanguage(prompt);
 const entries=confirmed.map((item,i)=>{
  const note=business.reportContext?.(item,prompt,language);
  return note?.text?{...note,line:note.text+' ['+(i+1)+']'}:null;
 }).filter(Boolean);
 if(!entries.length)return {reply,gap:false};
 const gap=entries.some(note=>note.gap);
 const lead=entries.filter(note=>!note.gap).map(note=>note.line);
 const gaps=entries.filter(note=>note.gap).map(note=>note.line);
 const analysis=reply.split('\n').filter(line=>!gap||!/^Next check · (?:None|No further|Nothing)/iu.test(line));
 const combined=[...lead,...analysis,...gaps].join('\n');
 return {gap,reply:combined.length<=3000?combined:reply};
}

export function investigationRecord(attempts,confirmed,reason,runtime,running=false){
 if(!attempts.length&&!reason&&!runtime)return null;
 return {version:runtime?2:1,status:running?'running':reason?(confirmed.length?'partial':'unavailable'):'complete',
  ...(reason?{reason}:{}),...(runtime?{runtime}:{}),scope_blocked:!confirmed.length&&attempts.some(a=>
   ['unresolved_scope','invalid_filter','denied'].includes(a.status)),
  steps:attempts.slice(0,runtime?7:5).map(({operation,status,code,outcome,validation,decision,evidence_id,elapsed_ms})=>({
   operation,status,outcome,...code?{code}:{},...(validation?.field||validation?.fields?.length?{field:validation.field||validation.fields[0]}:{}),
   ...(decision?{purpose:decision.purpose,based_on:decision.based_on,question:decision.question}:{}),
   ...(evidence_id?{evidence_id}:{}),...(Number.isFinite(elapsed_ms)?{elapsed_ms}:{}),
  }))};
}

// Render only identities returned by this turn's approved document projections.
export function citedExcerpts(reply,confirmed,prompt){
 const citations=confirmed.flatMap(e=>e.knowledge?.citations||[])
  .filter(c=>c.document_id&&c.title&&c.version!=null&&c.section&&c.excerpt);
 if(!citations.length)return reply;
 const language=businessReplyLanguage(prompt);
 const note={en:'Only excerpts were checked. They cannot establish what is absent elsewhere or whether a procedure was followed.',
  ms:'Hanya petikan disemak. Kandungan lain dan pematuhan sebenar belum disahkan.',
  zh:'只核实了所列摘录，无法据此判断其他章节的内容或实际执行情况。'}[language];
 const clean=value=>String(value).replace(/[\u0000-\u001f<>]/gu,' ').trim().slice(0,90);
 const citationsText=[...new Set(citations.map(c=>[clean(c.title),'v'+clean(c.version),clean(c.section)].join(' · ')))].slice(0,4);
 const body=reply.split('\n').map(paragraph=>paragraph.split(/(?<=[.!?]) +/u).filter(line=>!/\b(?:not (?:explicitly )?(?:covered|mentioned|detailed|specified|included|documented|addressed) (?:in|by) (?:the |this )?(?:current |published )*(?:sop|policy|agreement|document)|(?:sop|policy|agreement|document) (?:does not|doesn't) (?:cover|mention|specify|include|address))\b/iu.test(line)).join(' ')).join('\n').trim();
 const sources=[note,...citationsText].join('\n');
 return body.length+sources.length+2<=3000?[body,sources].filter(Boolean).join('\n\n'):body||sources;
}
