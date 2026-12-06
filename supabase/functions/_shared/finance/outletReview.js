import {outletDirectory} from '../assistant/entityResolution.js';
import {AssistantError} from '../assistantError.js';

const metrics=['revenue','purchase_based_cogs','opex','net_profit'];
const priority={complete:0,incomplete:1,missing:2,query_failed:3};
const maxOutlets=24;

// This is a projection of independently authorized monthly reports. The
// aggregate's population count guards against a partial directory. No single
// partial report can take part in the operational EBITDA ordering.
export async function reviewOutlets(caller,aggregate,read,signal){
 const directory=await outletDirectory(caller,signal);
 const population=aggregate.outlet.outlet_count;
 const members=directory.sort((a,b)=>Number(b.is_active)-Number(a.is_active)||a.id.localeCompare(b.id)).slice(0,maxOutlets);
 const by_outlet=[];
 for(let start=0;start<members.length;start+=4){
  signal?.throwIfAborted();
  const batch=await Promise.all(members.slice(start,start+4).map(async member=>{
   const outlet={id:member.id,name:member.name};
   try{
    const report=await read(member.id);
    const financials={};
    for(const key of metrics){
     const value=report.financials?.[key];
     if(!['present','missing','partial'].includes(value?.presence)||value.presence==='present'&&!Number.isFinite(value.amount))
      throw new AssistantError('business_read_unavailable',503);
     financials[key]={presence:value.presence,amount:value.presence==='present'?value.amount:null};
    }
    const count=metrics.filter(key=>financials[key].presence==='present').length;
    if(!count)return {outlet,status:'missing'};
    const complete=count===4&&report.financial_completeness==='complete';
    if(!complete)financials.net_profit={presence:'missing',amount:null};
    return {outlet,period:report.period,status:complete?'complete':'incomplete',financials};
   }catch(error){
    signal?.throwIfAborted();
    // A current permission denial invalidates the directory snapshot.
    if(error.code!=='business_read_unavailable')throw error;
    return {outlet,status:'query_failed'};
   }
  }));
  by_outlet.push(...batch);
 }
 by_outlet.sort((a,b)=>priority[a.status]-priority[b.status]||
  (a.status==='complete'?a.financials.net_profit.amount-b.financials.net_profit.amount:0)||a.outlet.id.localeCompare(b.outlet.id));
 const counts=Object.fromEntries(Object.keys(priority).map(key=>[key,by_outlet.filter(row=>row.status===key).length]));
 return {report:aggregate,by_outlet,period_complete:counts.complete===population&&directory.length===population,
  outlet_coverage:{population,checked:members.length,...counts,directory_matches:directory.length===population,
   truncated:members.length<directory.length||members.length<population,
   basis:'Active outlets checked first, up to 24. Complete operational EBITDA ascending, then gaps. Only complete rows are comparable. Unchecked or unavailable outlets cannot be ranked.'}};
}

export function reviewSummary(evidence,prompt=''){
 const coverage=evidence.outlet_coverage;
 const chinese=/\p{Script=Han}/u.test(prompt),malay=/\b(?:cawangan|prestasi|perniagaan)\b/iu.test(prompt);
 const label=chinese?'可比门店':malay?'Cawangan boleh dibandingkan':'Comparable outlets';
 const missing=chinese?'其余门店数据不完整或未核实。':malay?'Data cawangan lain tidak lengkap atau belum disahkan.':'Other outlets have missing or unverified inputs.';
 const fmt=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});
 const rows=evidence.by_outlet.filter(row=>row.status==='complete').slice(0,3);
 return [evidence.report.period.year+'-'+String(evidence.report.period.month).padStart(2,'0'),label+' '+coverage.complete+'/'+coverage.population,
  ...rows.map(row=>row.outlet.name+' · EBITDA '+fmt.format(row.financials.net_profit.amount)),
  !evidence.period_complete&&missing,
  !evidence.period_complete&&(chinese?'先核对未录入的营收、采购及运营费用。':malay?'Semak hasil, belian dan belanja operasi yang belum lengkap.':'Check missing revenue, purchases and operating expenses before ranking the full population.')].filter(Boolean).join(' · ');
}
