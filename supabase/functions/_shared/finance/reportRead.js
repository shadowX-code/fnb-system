import {compareOperationalReports} from './operationalComparison.js';
import {costTrendIntent,costWindows,formatCostTrend,ownsCostMeasureList,readCostTrend} from './costTrend.js';
import {AssistantError} from '../assistantError.js';
import {verifyClosingCoverage} from '../restaurant/closingValuation.js';
import {invalidArgument,readContract,uuid} from '../assistant/readContract.js';

const year={type:'number',minimum:2000,maximum:2100};
const month={type:'number',minimum:1,maximum:12};
const rpc='reporting_monthly_scope_financials';
const argsFor=(outlet,year,month)=>({p_outlet_id:outlet,p_year:year,p_month:month});
const financialMeasures={revenue:'Operational revenue',purchase_based_cogs:'Purchase-based cost of goods',
 opex:'Reported operating expenses',net_profit:'Operational management EBITDA'};
const reportMonth=report=>report.period.year+'-'+String(report.period.month).padStart(2,'0');
const unsupportedActualCost=/\b(?:inventory[- ]adjusted|stock[- ]adjusted|actual)\s+(?:cogs|cost of (?:goods sold|sales))\b|实际.{0,6}(?:销货成本|銷貨成本)|库存调整.{0,6}成本|kos jualan sebenar/iu;
export function operationalCostLimitation(prompt=''){
 if(!unsupportedActualCost.test(prompt))return null;
 if(/\p{Script=Han}/u.test(prompt))return '现有报表提供采购口径成本与已发布的期末库存估值。库存调整后的销货成本和比率尚无可验证的指标来源。';
 if(/\b(?:kos|belian|cawangan)\b/iu.test(prompt))return 'Laporan ini menyediakan kos berasaskan belian dan nilai stok penutup yang diterbitkan. Kos jualan terlaras stok dan rasionya belum mempunyai sumber metrik yang disahkan.';
 return 'Inventory-adjusted COGS and its ratio are unavailable from this reporting measure. The available figures use recorded purchases, and published stock valuations have separate coverage.';
}
const closingRequest=prompt=>/\b(?:published closing stock|closing stock valuation|month[- ]end stock valuation)\b|月末库存估值|月末庫存估值|nilai stok penutup/iu.test(prompt)&&
 !/\b(?:sales|purchases?|cogs|revenue|profitability|ebitda|opex)\b|营收|營收|采购|採購/iu.test(prompt);


function publishedClosing(report){
 const entry=report.closing_stock_evidence;
 const scope={outlet:report.outlet,period:report.period,currency:'MYR'};
 if(!entry)return {...scope,status:'unavailable',amount:null,valued_items:null,total_items:null,actual_count_date:null};
 const {amount,valuation_status:status,valued_item_count:valued,total_item_count:total}=entry;
 verifyClosingCoverage(entry);
 if(amount!=null&&!Number.isFinite(amount)||status==='complete'&&amount==null||
   report.closing_stock!=null&&(status!=='complete'||report.closing_stock!==amount))throw new AssistantError('business_read_unavailable',503);
 return {...scope,status,amount:amount??null,valued_items:valued??null,total_items:total??null,actual_count_date:entry.actual_count_date??null};
}

export const reportRead=readContract({
 answerAmounts(e){
  if(e.cost_trend)return e.cost_trend.months.flatMap(m=>[m.purchase_based_cogs,m.recorded_opex]).filter(Number.isFinite);
  if(e.closing_stock)return [e.closing_stock,e.comparison_closing_stock].filter(o=>o?.status==='complete').map(o=>o.amount);
  const amounts=[e.report,e.comparison_report].filter(Boolean).flatMap(report=>
   Object.values(report.financials).filter(value=>value.presence==='present').map(value=>value.amount));
  for(const [key,value] of Object.entries(e.analysis||{})){
   if(key==='ebitda_contributions_myr'&&value)amounts.push(...Object.values(value));
   else if(key.endsWith('_change_myr'))amounts.push(value);
  }
  return amounts;
 },
 analysisObservations(e){
  if(e.cost_trend)return e.cost_trend.months.flatMap(m=>[['purchase_based_cogs',financialMeasures.purchase_based_cogs],['recorded_opex',financialMeasures.opex]]
   .filter(([key])=>m[key]!==null).map(([key,metric])=>({metric,unit:'MYR',population:'reported outlet',grain:'month',period:m.period,outlet:e.cost_trend.outlet,value:m[key]})));
  return [e.report,e.comparison_report].filter(report=>report?.outlet?.id).flatMap(report=>
   Object.entries(financialMeasures).filter(([key])=>report.financials?.[key]?.presence==='present').map(([key,metric])=>({
    metric,unit:'MYR',population:'reported outlet',grain:'month',
    period:reportMonth(report),outlet:report.outlet,
    value:report.financials[key].amount,
   })));
 },
 comparisonFacts(e){
  if(!e.comparison_report)return [];
  const reports=[e.comparison_report,e.report];
  const facts=[];
  for(const [key,label] of Object.entries(financialMeasures)){
   if(reports.every(r=>r.financials[key]?.presence==='present'))continue;
   for(const r of reports)facts.push({label,scope:r.outlet.name+' · '+reportMonth(r),unit:'MYR',
    value:r.financials[key]?.presence==='present'?r.financials[key].amount:null});
  }
  const scope=e.report.outlet.name+' · '+reportMonth(e.comparison_report)+' → '+reportMonth(e.report);
  const analysis=e.analysis;
  if(!analysis)return [...facts,{label:'Finance analysis',scope,value:e.analysis_limitation}];
  facts.push({label:'Performance zone',scope,value:analysis.performance_zone},
   {label:'Revenue growth',scope,value:analysis.revenue_growth_percent,unit:'%'},
   {label:'Management EBITDA margin',scope,value:analysis.ebitda_margin_percent,unit:'%'});
  const drivers=analysis.ebitda_contributions_myr;
  if(drivers){
   for(const [key,amount] of Object.entries(drivers))facts.push({label:'Contribution to EBITDA change · '+
    ({revenue:financialMeasures.revenue,purchase_based_cogs:financialMeasures.purchase_based_cogs,recorded_opex:financialMeasures.opex})[key],
    scope,value:amount,unit:'MYR'});
  }else facts.push({label:'EBITDA change attribution',scope,value:analysis.attribution});
  return facts;
 },
 id:'read_operational_financials',module_id:'finance_overview',version:3,
 related_module_ids:['finance_statements','finance_analysis','finance_costs','dashboard','outlet-pnl','sp-dashboard'],
 label:'Operational monthly financials',permission:'reports.view',scope:'Canonical Reporting authorized outlets, MYR',source:'/finance/overview',
 discoveryTerms:['profitability','EBITDA'],
 discoveryPhrases:['monthly financials','operational financials','operational revenue','outlet profitability','compare profitability','profitability','outlet operating profit','margin gap','operational EBITDA','management EBITDA','management profit','inventory-adjusted COGS','closing stock','closing stock valuation','published closing stock','monthly revenue','operational cost trend','monthly purchase-based COGS and OPEX','trend kos operasi','运营成本趋势','營運成本趨勢','published closing stock value','month-end stock valuation','nilai stok penutup','月末库存估值','hasil bulanan','laporan kewangan bulanan','月度营收','月度營收','月度财务','月度財務'],
 queryIntent:prompt=>closingRequest(prompt)?'closing_stock':costTrendIntent(prompt),
 ownsMeasureList:ownsCostMeasureList,
 explicitMeasure:prompt=>closingRequest(prompt)||costTrendIntent(prompt)||
  /\b(?:cogs|profitability|operational financials|revenue|ebitda|opex|purchase ratio)\b/iu.test(prompt),
 relativeComparison(args,prompt,scope){
  if(!['closing_stock','financials'].includes(args.measure)||!/closing stock|库存|庫存|stok penutup/iu.test(prompt)||
   !/(?:prior|previous)\s+and\s+current|opening\s+and\s+closing|上月.{0,5}本月/iu.test(prompt))return null;
  const previous=new Date(Date.UTC(scope.year,scope.month-2,1));
  return {year:previous.getUTCFullYear(),month:previous.getUTCMonth()+1};
 },
 scopeTextArguments:(args,prompt,intent)=>(Object.hasOwn(costWindows,intent)||intent==='closing_stock'||closingRequest(prompt))&&
  args&&typeof args==='object'&&!Array.isArray(args)?{...args,measure:closingRequest(prompt)?'closing_stock':intent}:args,
 description:'Read monthly operational revenue, purchase-based costs, recorded operating expenses and management EBITDA. A current month and an earlier comparison month at one outlet also return its Finance performance zone, cost movements and reconciled EBITDA driver contributions when supported. Driver arithmetic does not establish business causation. Set both compare_year and compare_month for a different period at one named outlet, or set both to null for a single report. Use a null outlet only for a single monthly report over the authorized Reporting scope. Preserve unavailable or incomplete values. This is purchase-based COGS. The published closing stock mode supplies separate inventory evidence; inventory-adjusted COGS is not a reported measure. No statutory or cash metrics.',
 properties:{outlet_id:{...uuid,nullable:true},year,month,compare_year:{...year,nullable:true},compare_month:{...month,nullable:true},
  measure:{type:'string',enum:['financials','closing_stock',...Object.keys(costWindows)],description:'Use cost_trend_6m or cost_trend_12m for one named outlet and consecutive calendar months ending at year/month. Returns purchase-based COGS and recorded OPEX in MYR; missing values and unclassified labour stay unavailable. Set both comparisons to null. Use closing_stock for published valuation and item coverage; otherwise financials.'}},
 normalizeArguments:args=>args&&typeof args==='object'&&!Array.isArray(args)
  ?{measure:'financials',compare_year:null,compare_month:null,...args}:args,
 check(args){
  if(Object.hasOwn(costWindows,args.measure)){
   if(!args.outlet_id)invalidArgument('cost_trend_requires_outlet','outlet_id');
   if(args.compare_year!==null||args.compare_month!==null)invalidArgument('cost_trend_has_own_period','measure');
   if(args.year===year.minimum&&args.month<costWindows[args.measure])invalidArgument('unsupported_value','year');
  }
  if((args.compare_year===null)!==(args.compare_month===null))
   invalidArgument('paired_period_required',args.compare_year===null?'compare_year':'compare_month');
  if(args.compare_year!==null&&!args.outlet_id)invalidArgument('comparison_requires_outlet','outlet_id');
  if(args.compare_year===args.year&&args.compare_month===args.month)
   invalidArgument('different_period_required','compare_month');
 },
 rpc,arguments:a=>argsFor(a.outlet_id,a.year,a.month),
 async load(caller,a,signal){
  async function read(y,m,readSignal=signal){
   const {data,error}=await caller.rpc(rpc,argsFor(a.outlet_id,y,m)).abortSignal(readSignal);
   readSignal?.throwIfAborted();
   if(error?.code==='42501')throw new AssistantError('business_read_denied',403);
   const outlet=data?.outlet;
   if(error||!outlet||outlet.id!==a.outlet_id||outlet.scope!==(a.outlet_id?'outlet':'all')||
    !Number.isSafeInteger(outlet.outlet_count)||outlet.outlet_count<1||(a.outlet_id&&outlet.outlet_count!==1)||
    data.period?.year!==y||data.period?.month!==m)throw new AssistantError('business_read_unavailable',503);
   return data;
  }
  if(Object.hasOwn(costWindows,a.measure))return {cost_trend:await readCostTrend(a,read,signal)};
  const report=await read(a.year,a.month);
  if(a.measure==='closing_stock'){
   const closing_stock=publishedClosing(report);
   return {closing_stock,...(a.compare_year?{comparison_closing_stock:publishedClosing(await read(a.compare_year,a.compare_month))}:{})};
  }
  if(!a.compare_year)return {report};
  const comparison_report=await read(a.compare_year,a.compare_month);
  const currentFollowsComparison = a.year*12+a.month > a.compare_year*12+a.compare_month;
  if(!currentFollowsComparison)return {report,comparison_report,analysis:null,
   analysis_limitation:'Finance performance analysis requires a comparison month before the current month.'};
  return {report,comparison_report,analysis:compareOperationalReports(report,comparison_report)};
 },
 project:data=>({...data,limitations:'Operational reporting only. Preserve missing/partial source indicators. A comparison needs recorded values from both periods; missing data is not zero.'}),
 formatEvidence(e,prompt=''){
  if(!e.report)return null;
  const zh=/\p{Script=Han}/u.test(prompt),ms=!zh&&/\b(?:kos|bulan|cawangan)\b/iu.test(prompt);
  const labels=zh?['营收','采购口径成本','已记录运营费用','管理口径 EBITDA']:
   ms?['Hasil','Kos berasaskan belian','Belanja operasi direkod','EBITDA pengurusan']:
   ['Revenue','Purchase-based cost','Recorded operating expenses','Management EBITDA'];
  const missing=zh?'无可用数据':ms?'tiada data':'unavailable';
  const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR',minimumFractionDigits:2});
  const needsClosing=/closing stock|opening stock|期末库存|期末庫存|stok penutup/iu.test(prompt);
  return [e.comparison_report,e.report].filter(Boolean).map(report=>{
   const values=report===e.comparison_report&&needsClosing?[]:Object.keys(financialMeasures).map((key,index)=>{
    const value=report.financials?.[key];
    return labels[index]+' '+(value?.presence==='present'&&Number.isFinite(value.amount)?money.format(value.amount):missing);
   });
   if(needsClosing){
    const closing=publishedClosing(report);
    const label=zh?'已发布期末库存估值':ms?'Nilai stok penutup diterbitkan':'Published Closing Stock';
    values.push(label+' '+(closing.status==='complete'?money.format(closing.amount):closing.amount==null?missing:
     money.format(closing.amount)+' ('+({complete:'complete',partial:zh?'部分':ms?'separa':'partial'}[closing.status]||missing)+')'));
   }
   return report.outlet.name+' · '+reportMonth(report)+' — '+values.join(', ')+'.';
  }).join('\n');
 },
 format(e,prompt='',options={}){
  if(e.cost_trend)return formatCostTrend(e.cost_trend,prompt,options);
  if(!e.closing_stock)return null;
  const zh=/\p{Script=Han}/u.test(prompt),ms=!zh&&/\b(?:stok|nilai|berapa|cawangan)\b/iu.test(prompt);
  return [e.comparison_closing_stock,e.closing_stock].filter(Boolean).map(v=>{
   const scope=v.outlet.name+' · '+reportMonth(v);
   if(v.status==='unavailable')return scope+(zh?'：没有可用的已发布月末估值。':ms?' — Nilai penutup yang diterbitkan tidak tersedia.':' — Published closing valuation unavailable.');
   const amount=v.amount==null?(zh?'金额未记录':ms?'amaun tidak tersedia':'amount unavailable'):'RM'+new Intl.NumberFormat('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}).format(v.amount);
   const label=v.status==='partial'?(zh?'部分估值':ms?'Penilaian separa':'Partial closing valuation'):(zh?'完整估值':ms?'Penilaian penuh':'Complete closing valuation');
   const coverage=v.valued_items!=null&&v.total_items!=null?' · '+v.valued_items+'/'+v.total_items+(zh?' 项已估值':ms?' item dinilai':' items valued'):'';
   const counted=v.actual_count_date?' · '+(zh?'盘点日期 ':ms?'Tarikh kiraan ':'Counted ')+v.actual_count_date:'';
   return [scope,label,amount].join(' · ')+coverage+counted;
  }).join('\n');
 },
 interface:{semantics:{
  entities:['monthly operational report','outlet'],time:'Selected Reporting calendar month; compare the same outlet across explicit months.',
  relationships:['Reporting aggregates the Restaurant sales, purchase and expense authorities within the reporting scope.'],
  metrics:{
   revenue:{field:'report.financials.revenue.amount',unit:'MYR',definition:'Recorded sales amount for the reporting scope and month.'},
   purchase_based_cogs:{field:'report.financials.purchase_based_cogs.amount',unit:'MYR',definition:'Purchase-based operational cost. This basis differs from statutory COGS.'},
   operating_expenses:{field:'report.financials.opex.amount',unit:'MYR',definition:'Reported monthly outlet operating expense when the scope has recorded inputs.'},
   published_closing_value:{field:'closing_stock.amount',unit:'MYR',definition:'Value of published month-end evidence for this scope. Partial covers only valued items; unavailable or wholly unvalued is never zero.'},
   net_profit:{field:'report.financials.net_profit.amount',unit:'MYR',definition:'Operational management EBITDA, recorded as net_profit for compatibility: revenue less purchase-based costs and recorded operating expenses. Requires complete inputs.'},
   revenue_growth:{field:'analysis.revenue_growth_percent',unit:'percent',definition:'Current revenue growth relative to complete positive earlier revenue at the same outlet.'},
   ebitda_margin:{field:'analysis.ebitda_margin_percent',unit:'percent',definition:'Operational EBITDA as a share of complete positive current revenue.'},
   opex_change:{field:'analysis.recorded_opex_change_myr',unit:'MYR',definition:'Current minus comparison recorded operating expense when both amounts are complete.'},
   purchase_cost_change:{field:'analysis.purchase_based_cogs_change_myr',unit:'MYR',definition:'Current minus comparison posted purchase-based cost when both amounts are complete.'},
   monthly_cost_history:{field:'cost_trend.months',unit:'MYR',definition:'Six or twelve consecutive months of operational purchase-based COGS and recorded OPEX ending at the selected month for one authorized outlet. Missing source figures remain gaps. Labour is not separately classified.'},
  }},queryKinds:['summary','period_comparison'],authority:rpc,fields:['report','comparison_report','closing_stock','comparison_closing_stock','analysis','analysis_limitation','cost_trend','limitations'],
  aggregates:'source_reported',pagination:'One or two explicit monthly reports, or a complete 6/12-month operational cost window for one outlet. Each measure keeps its own missing flags.',
  unavailable:'Source incompleteness stays unavailable. No audit, statutory or cash-balance authority.'},
});
