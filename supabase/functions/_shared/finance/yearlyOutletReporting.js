import { AssistantError } from '../assistantError.js';
import { outletDirectory } from '../assistant/entityResolution.js';
import { malaysiaPeriod } from '../restaurant/assistantBusinessPeriod.js';
import { buildYearlyFinancialDataset } from './monthlyReporting.js';
import { projectOutletPnl } from './outletPnlProjection.js';

export const yearlyReportingRpc='reporting_yearly_scope_financials';
const outletLimit=24;
const metrics={revenue:'revenue',cogs:'purchase_based_cogs',opex:'recorded_opex',grossProfit:'gross_profit',
 netProfit:'management_ebitda',margin:'gross_margin_percent'};
const reportMetrics=source=>Object.fromEntries(Object.entries(metrics).map(([key,name])=>[name,source[key]]));

async function annualReport(caller,outletId,year,signal,now){
 const {data,error}=await caller.rpc(yearlyReportingRpc,{p_outlet_id:outletId,p_year:year}).abortSignal(signal);
 if(error?.code==='42501')throw new AssistantError('business_read_denied',403);
 const outlet=data?.outlet;
 if(error||data?.year!==year||!outlet||outlet.id!==outletId||outlet.scope!==(outletId?'outlet':'all')||
  !Number.isSafeInteger(outlet.outlet_count)||outlet.outlet_count<1||outletId&&outlet.outlet_count!==1||
  !Array.isArray(data.months)||data.months.length!==12||data.months.some((m,i)=>
   m.period?.year!==year||m.period?.month!==i+1||m.outlet?.id!==outletId||m.outlet?.outlet_count!==outlet.outlet_count))
  throw new AssistantError('business_read_unavailable',503);
 const current=malaysiaPeriod('month',now);
 const dataset=buildYearlyFinancialDataset({outlet,year,monthlyContracts:data.months,currentYear:current.year,currentMonth:Number(current.from.slice(5,7))});
 const pnl=projectOutletPnl(dataset);
 return {outlet:{id:outlet.id,name:outlet.name||'All authorized outlets',scope:outlet.scope,outlet_count:outlet.outlet_count},
  year,period_mode:dataset.periodMode,elapsed_months:pnl.elapsedMonths,completeness:pnl.completeness,
  totals:reportMetrics(pnl.total),recorded_months:reportMetrics(pnl.coverage)};
}

export async function readYearlyOutletReporting(caller,args,signal,now=new Date()){
 const aggregate=await annualReport(caller,args.outlet_id,args.year,signal,now);
 // An aggregate can be unavailable even when individual outlets have comparable
 // months. Preserve the population breakdown when the aggregate loses EBITDA.
 if(args.measure==='yearly_financials'&&(args.outlet_id||aggregate.outlet.outlet_count===1||aggregate.totals.management_ebitda!==null))
  return {annual_pnl:aggregate,period_complete:aggregate.completeness==='complete'};
 const directory=await outletDirectory(caller,signal);
 const members=directory.slice(0,outletLimit),rows=[];
 for(let i=0;i<members.length;i+=4){
  signal?.throwIfAborted();
  rows.push(...await Promise.all(members.slice(i,i+4).map(async member=>{
   try{
    const report=await annualReport(caller,member.id,args.year,signal,now);
    return {outlet:{id:member.id,name:member.name},ebitda:report.totals.management_ebitda,months:report.recorded_months.management_ebitda};
   }catch(error){
    signal?.throwIfAborted();
    if(error.code==='business_read_denied')throw error;
    return {outlet:{id:member.id,name:member.name},ebitda:null,months:[],status:'query_failed'};
   }
  })));
 }
 const recorded=rows.filter(row=>Number.isFinite(row.ebitda)&&row.months.length);
 const cohorts=Object.values(Object.groupBy(recorded,row=>row.months.join(','))).map(group=>{
  const highest=Math.max(...group.map(row=>row.ebitda)),lowest=Math.min(...group.map(row=>row.ebitda));
  return {months:group[0].months,count:group.length,highest,lowest,
   highest_outlets:group.filter(row=>row.ebitda===highest).map(row=>row.outlet.name),
   lowest_outlets:group.filter(row=>row.ebitda===lowest).map(row=>row.outlet.name)};
 }).sort((a,b)=>b.count-a.count||b.months.length-a.months.length);
 const population=aggregate.outlet.outlet_count;
 const checkedAll=members.length===population&&directory.length===population;
 const comparableAll=checkedAll&&recorded.length===population&&cohorts.length===1;
 return {annual_pnl:{...aggregate,rank:{population,checked:rows.length,with_ebitda:recorded.length,
  failed:rows.filter(row=>row.status==='query_failed').length,comparable_all:comparableAll,cohorts,outlets:rows}},
  period_complete:comparableAll&&aggregate.completeness==='complete'};
}

// The ranking projection contains comparable results only. Individual amounts
// remain available in the canonical annual financials for a named outlet.
export function projectYearlyRanking(data,args){
 const pnl=data.annual_pnl;
 if(args?.measure!=='yearly_outlet_review'||!pnl?.rank||pnl.rank.comparable_all)return data;
 const cohorts=pnl.rank.cohorts.filter(group=>group.count>1);
 const matched=new Set(cohorts.map(group=>group.months.join(',')));
 const outlets=pnl.rank.outlets.map(row=>{
  if(row.ebitda===null||matched.has(row.months.join(',')))return row;
  return {outlet:row.outlet,months:row.months,ranking_status:'no_comparable_peer'};
 });
 return {...data,annual_pnl:{...pnl,rank:{...pnl.rank,cohorts,outlets,
  coverage_basis:'Compare only within a cohort of identical recorded months. Outlets without a peer have no rank.'}}};
}

export function formatYearlyOutletReporting(e,prompt=''){
 const p=e.annual_pnl;
 if(!p)return null;
 const zh=/\p{Script=Han}/u.test(prompt);
 const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});
 const heading=(p.outlet.id?p.outlet.name:zh?'全部获授权门店':'All authorized outlets')+' · '+p.year+' '+(p.period_mode==='yearly'&&p.completeness==='complete'?(zh?'全年':'full year'):(zh?'已记录月份／年初至今':'recorded months / YTD'));
 let ranking=[];
 if(p.rank){
  const r=p.rank;
  const comparable=r.cohorts.filter(group=>group.count>1);
  const lines=comparable.slice(0,3).map(g=>{
   const months=g.months.map(m=>p.year+'-'+String(m).padStart(2,'0')).join(', ');
   return zh?'月份 '+months+'（'+g.count+' 家）· 最高 '+g.highest_outlets.join(', ')+' '+money.format(g.highest)+
    ' · 最低 '+g.lowest_outlets.join(', ')+' '+money.format(g.lowest):
    'Months '+months+' ('+g.count+' outlets) · highest '+g.highest_outlets.join(', ')+' '+money.format(g.highest)+
    ' · lowest '+g.lowest_outlets.join(', ')+' '+money.format(g.lowest);
  });
  ranking=[zh?'各门店管理口径 EBITDA · '+r.with_ebitda+'/'+r.population+' 家有数据。':
   'Management EBITDA recorded for '+r.with_ebitda+' of '+r.population+' outlets.',
   ...lines,!r.comparable_all&&(zh?'覆盖月份不同或有缺项，无法核实全体门店的最高和最低。':
    'A full-population ranking could not be verified. Outlets must share the same recorded months.'),
   r.failed>0&&(zh?r.failed+' 家门店读取失败。':r.failed+' outlet reads failed.')].filter(Boolean);
  if(r.with_ebitda||e.requested_scope?.measure==='yearly_outlet_review')return [heading,...ranking].join('\n');
 }
 const labels=zh?['营收','采购口径成本','已记录运营费用','毛利','管理口径 EBITDA']:
  ['Revenue','Purchase-based cost','Recorded operating expenses','Gross profit','Management EBITDA'];
 const measureNames=Object.entries(metrics).filter(([,name])=>name!=='gross_margin_percent');
 const monthLabels=months=>months.map(m=>p.year+'-'+String(m).padStart(2,'0')).join(', ');
 return [heading,...measureNames.map(([oldName,name],i)=>{
  const key=Object.hasOwn(p.totals,name)?name:oldName;
  const months=p.recorded_months[key];
  return labels[i]+' · '+(p.totals[key]===null?(zh?'无可用数据':'Unavailable'):
   money.format(p.totals[key])+' ('+months.length+'/'+p.elapsed_months+(zh?' 个月':' months')+')'+
   (name==='management_ebitda'&&months.length?' · '+monthLabels(months):''));
 }),...ranking].join('\n');
}
