import {reviewOutlets,reviewSummary} from './outletReview.js';
import {compareOperationalReports} from './operationalComparison.js';
import {costTrendIntent,costWindows,formatCostTrend,ownsCostMeasureList,readCostTrend} from './costTrend.js';
import {AssistantError} from '../assistantError.js';
import {verifyClosingCoverage} from '../restaurant/closingValuation.js';
import {matchSemanticTopic} from '../assistant/semanticDiscovery.js';
import {actualCogsEvidence,financeAnalyses,purchaseRatioEvidence} from './reportSemantics.js';
import {invalidArgument,readContract,requireArgumentValues,uuid} from '../assistant/readContract.js';
import {formatYearlyOutletReporting,projectYearlyRanking,readYearlyOutletReporting,yearlyReportingRpc} from './yearlyOutletReporting.js';

const year={type:'number',minimum:2000,maximum:2100};
const month={type:'number',minimum:1,maximum:12};
const rpc='reporting_monthly_scope_financials';
const argsFor=(outlet,year,month)=>({p_outlet_id:outlet,p_year:year,p_month:month});
const financialMeasures={revenue:'Operational revenue',purchase_based_cogs:'Purchase-based cost of goods',
 opex:'Reported operating expenses',net_profit:'Operational management EBITDA'};
const reportMonth=report=>report.period.year+'-'+String(report.period.month).padStart(2,'0');
const metricModes=['purchase_ratio','inventory_adjusted_cogs'];
const yearlyModes=['yearly_financials','yearly_outlet_review'];
const selectedMeasure=prompt=>{
 const modes=metricModes.map(mode=>[mode,matchSemanticTopic(prompt,financeAnalyses[mode].terms)]).filter(([,score])=>score);
 // An explicit request for the two measures may use both. A mere mention
 // of COGS alongside Purchase Ratio does not replace the requested ratio.
 const actual=modes.find(([mode])=>mode==='inventory_adjusted_cogs');
 if(actual&&actual[1]>4)return actual[0];
 const usesPurchaseBasis=/\b(?:purchase[- ]based|purchase[- ]basis|operating)\s+cogs\b/iu.test(prompt);
 return modes.find(([mode])=>mode==='purchase_ratio')?.[0]||(!usesPurchaseBasis?actual?.[0]:null);
};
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

async function stockInput(period,loadReport){
 try{
  const {status,...closing}=publishedClosing(await loadReport());
  return {...closing,status:{unavailable:'unpublished',partial:'incomplete',complete:'available'}[status]};
 }catch(error){
  if(!['business_read_unavailable','business_read_denied'].includes(error.code))throw error;
  return {period,status:'query_failed',amount:null,error:error.code};
 }
}

function formatMetricEvidence(e,prompt=''){
 if(!e.metric_evidence?.length)return null;
 const zh=/\p{Script=Han}/u.test(prompt),ms=!zh&&/\b(?:kos|belian|cawangan)\b/iu.test(prompt);
 const labels=zh?{
  purchase:'采购比率',actual:'库存调整后的实际销货成本',opening:'期初库存',closing:'期末库存',
  unavailable:'无法核实',missing:'缺少采购或营收记录',incomplete:'采购或营收覆盖不完整',incompatible:'需要正数营收及兼容数据',
  stock:{available:'已发布',unpublished:'未发布',incomplete:'估值不完整',query_failed:'未能读取'},
  authority:'该口径需要核对库存估值、适用采购和成本调整。目前没有经过验证的计算来源。',
 }:ms?{
  purchase:'Nisbah Belian',actual:'Kos Jualan Terlaras Stok',opening:'stok pembukaan',closing:'stok penutup',
  unavailable:'tidak dapat disahkan',missing:'rekod belian atau hasil tiada',incomplete:'liputan belian atau hasil tidak lengkap',incompatible:'memerlukan hasil positif dan asas yang serasi',
  stock:{available:'diterbitkan',unpublished:'belum diterbitkan',incomplete:'penilaian separa',query_failed:'semakan gagal'},
  authority:'Metrik ini memerlukan penyelarasan penilaian stok, belian layak dan pelarasan kos. Sumber pengiraan yang disahkan belum tersedia.',
 }:{
  purchase:'Purchase Ratio',actual:'Inventory-adjusted Actual COGS',opening:'opening stock',closing:'closing stock',
  unavailable:'unavailable',missing:'purchase or Revenue records are missing',incomplete:'purchase or Revenue coverage is incomplete',incompatible:'requires positive Revenue and compatible inputs',
  stock:{available:'published',unpublished:'unpublished',incomplete:'incomplete valuation',query_failed:'could not verify'},
  authority:'Actual COGS requires reconciled inventory valuation, eligible purchases and cost adjustments. FeedX has no verified calculation for that basis.',
 };
 const number=new Intl.NumberFormat('en-MY',{maximumFractionDigits:2});
 const cash=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});
 return e.metric_evidence.map(metric=>{
  const scope=e.report.outlet.name+' · '+reportMonth(metric);
  if(metric.metric==='purchase_ratio'){
   const value=metric.status==='available'?number.format(metric.value)+'% ('+metric.inputs.map(input=>cash.format(input.value)).join(' ÷ ')+')':labels.unavailable+' ('+labels[metric.status]+')';
   return scope+' · '+labels.purchase+' '+value+'.';
  }
  const stock=metric.inputs.slice(0,2).map((input,index)=>
   labels[index?'closing':'opening']+' '+reportMonth(input)+' '+labels.stock[input.status]+
   (input.valued_items!=null&&input.total_items!=null?' ('+input.valued_items+'/'+input.total_items+')':''));
  return scope+' · '+labels.actual+' '+labels.unavailable+'. '+stock.join(', ')+'. '+labels.authority;
 }).concat(e.metric_comparison_error?[zh?'比较月份未能核实。':ms?'Bulan perbandingan tidak dapat disahkan.':'The comparison month could not be verified.']:[]).join('\n');
}

export const reportRead=readContract({
 answerAmounts(e){
  if(e.annual_pnl)return [...Object.values(e.annual_pnl.totals),...(e.annual_pnl.rank?.outlets||[]).map(row=>row.ebitda)].filter(Number.isFinite);
  if(e.cost_trend)return e.cost_trend.months.flatMap(m=>[m.purchase_based_cogs,m.recorded_opex]).filter(Number.isFinite);
  if(e.closing_stock)return [e.closing_stock,e.comparison_closing_stock].filter(o=>o?.status==='complete').map(o=>o.amount);
  const amounts=[e.report,e.comparison_report,...e.by_outlet||[]].filter(row=>row?.financials).flatMap(report=>
   Object.values(report.financials).filter(value=>value.presence==='present').map(value=>value.amount));
  for(const [key,value] of Object.entries(e.analysis||{})){
   if(key==='ebitda_contributions_myr'&&value)amounts.push(...Object.values(value));
   else if(key.endsWith('_change_myr'))amounts.push(value);
  }
  return [...amounts,...(e.metric_evidence||[]).flatMap(metric=>metric.inputs.filter(input=>input.status==='available'&&Number.isFinite(input.value)).map(input=>input.value))];
 },
 analysisObservations(e){
  if(e.cost_trend)return e.cost_trend.months.flatMap(m=>[['purchase_based_cogs',financialMeasures.purchase_based_cogs],['recorded_opex',financialMeasures.opex]]
   .filter(([key])=>m[key]!==null).map(([key,metric])=>({metric,unit:'MYR',population:'reported outlet',grain:'month',period:m.period,outlet:e.cost_trend.outlet,value:m[key]})));
  return [e.report,e.comparison_report,...e.by_outlet||[]].filter(report=>report?.outlet?.id&&report.financials).flatMap(report=>
   Object.entries(financialMeasures).filter(([key])=>report.financials?.[key]?.presence==='present').map(([key,metric])=>({
    metric,unit:'MYR',population:'reported outlet',grain:'month',
    period:reportMonth(report),outlet:report.outlet,
    value:report.financials[key].amount,
   })));
 },
 reportContext(e,prompt,language){
  if(!e.report?.outlet?.id||e.comparison_report||e.requested_scope?.measure!=='financials')return null;
  const report=e.report,values=report.financials;
  if(report.financial_completeness!=='complete'||!Object.keys(financialMeasures).every(key=>
   values?.[key]?.presence==='present'&&Number.isFinite(values[key].amount)))return null;
  const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'});
  const revenue=values.revenue.amount,cost=values.purchase_based_cogs.amount,expenses=values.opex.amount,profit=values.net_profit.amount;
  if(Math.abs(revenue-cost-expenses-profit)>=.01)return {gap:true,text:'The reported financial components do not reconcile. Verify the source before drawing conclusions.'};
  const scope=report.outlet.name+' · '+reportMonth(report);
  if(language!=='en')return {text:this.formatEvidence(e,prompt)};
  const focus=expenses>cost?'operating expense entries against invoices and the period of recognition':
   'purchase entries against supplier records and month-end stock';
  const check=profit<0?'Check '+focus+' before attributing the loss.':'Compare equivalent closed periods before inferring a trend.';
  return {text:scope+' · Management EBITDA '+money.format(profit)+' on revenue of '+money.format(revenue)+
   ', after '+money.format(cost)+' in purchase-based costs and '+money.format(expenses)+' in recorded operating expenses. '+check};
 },
 // Require signed records on both sides of a reconciled, distinct driver.
 // The dispatcher only offers sources the current actor can actually use.
 supportingChecks(entries,all,prompt=''){
  let [fact]=this.comparisonHighlights(entries);
  if(!fact&&entries.length===1&&!entries[0].comparison_report&&/\b(?:trace|largest (?:cost|contribution)|main cost|cost drivers?|what explains|supporting (?:expense|cost))\b/iu.test(prompt)){
   const r=entries[0].report,f=r?.financials;
   if(r?.financial_completeness==='complete'&&['revenue','net_profit','opex','purchase_based_cogs'].every(k=>f?.[k]?.presence==='present'&&Number.isFinite(f[k].amount))){
    const cost=f.purchase_based_cogs.amount,expense=f.opex.amount;
    if(cost!==expense&&cost>=0&&expense>=0&&Math.abs(f.revenue.amount-cost-expense-f.net_profit.amount)<.01)
     fact={driver:expense>cost?'recorded_opex':'purchase_based_cogs',value:Math.max(cost,expense)};
   }
  }
  if(!fact||!fact.value)return [];
  const operation={revenue:'read_sales_records',purchase_based_cogs:'read_purchase_records',recorded_opex:'read_operating_expenses'}[fact.driver];
  return entries.filter(e=>e.report?.outlet?.id&&!e.comparison_report&&e.requested_scope?.measure==='financials').flatMap(({report})=>{
   const month=reportMonth(report)+'-01';
   const found=all.some(e=>{
    const args=e.requested_scope||{};
    return e.capability===operation&&(!e.query_outcome||e.query_outcome==='SUCCESS')&&!e.error&&
     (e.outlet?.id||e.resolved_scope?.outlet?.id||args.outlet_id)===report.outlet.id&&args.month===month&&
     !args.channel&&!args.supplier_name&&!e.truncated&&e.rows?.length&&
     (e.total_matching==null||e.total_matching===e.rows.length)&&e.rows.every(r=>r.amount!=null&&Number.isFinite(Number(r.amount)))&&
     (entries.length!==1||Math.abs(e.rows.reduce((n,row)=>n+Number(row.amount),0)-fact.value)<.01);
   });
   return found?[]:[{operation,outlet_name:report.outlet.name,month,requirement:'Unfiltered signed records for '+fact.driver+' for the same outlet and month'}];
  });
 },
 comparisonHighlights(entries){
  const reports=entries.filter(e=>e.report?.outlet?.id&&!e.comparison_report&&e.requested_scope?.measure==='financials').map(e=>e.report);
  if(reports.length!==2||reports[0].outlet.id===reports[1].outlet.id||
   reportMonth(reports[0])!==reportMonth(reports[1])||reports.some(r=>r.financial_completeness!=='complete'))return [];
  const [base,current]=reports;
  const result=compareOperationalReports(current,base);
  if(!result.ebitda_contributions_myr)return [];
  const drivers=Object.entries(result.ebitda_contributions_myr).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
  if(!drivers.every(([,amount])=>Number.isFinite(amount))||Math.abs(drivers[0][1])===Math.abs(drivers[1][1]))return [];
  const [key,value]=drivers[0];
  const label=key==='revenue'?'revenue':key==='recorded_opex'?'recorded operating expenses':'purchase-based costs';
  return [{driver:key,label:'Largest absolute contribution to the EBITDA gap · '+label,
   scope:base.outlet.name+' → '+current.outlet.name+' · '+reportMonth(base),value,unit:'MYR'}];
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
 label:'Operational financials',resourceNames:['Operational monthly financials','Outlet P&L','Outlet Profit and Loss','门店 P&L','门店的 P&L','門店 P&L','門店的 P&L','门店损益','門店損益','Penyata Untung Rugi Cawangan'],
 yearlyPeriods:true,transcriptionTerms:['Outlet P&L','EBITDA'],permission:'reports.view',scope:'Canonical Reporting authorized outlets, MYR',source:'/finance/overview',
 discoveryTerms:['profitability','profitable','earnings','profit','EBITDA','revenue','盈利','亏损','虧損','最赚钱','最賺錢','赚最多','賺最多','亏最多','虧最多','financial performance','financials'],
 discoveryPhrases:['monthly financials','operational financials','operational revenue','outlet profitability','compare profitability','profitability','outlet operating profit','margin gap','operational EBITDA','management EBITDA','management profit','inventory-adjusted COGS','closing stock','closing stock valuation','published closing stock','monthly revenue','operational cost trend','monthly purchase-based COGS and OPEX','trend kos operasi','运营成本趋势','營運成本趨勢','published closing stock value','month-end stock valuation','nilai stok penutup','月末库存估值','hasil bulanan','laporan kewangan bulanan','月度营收','月度營收','月度财务','月度財務'],
 queryIntent:prompt=>closingRequest(prompt)?'closing_stock':costTrendIntent(prompt),
 ownsMeasureList:ownsCostMeasureList,
 semanticModeForPrompt:prompt=>closingRequest(prompt)||costTrendIntent(prompt)?null:selectedMeasure(prompt),
 explicitMeasure:prompt=>selectedMeasure(prompt)||closingRequest(prompt)||costTrendIntent(prompt)||
  /\b(?:cogs|profitability|operational financials|revenue|ebitda|opex|purchase ratio)\b/iu.test(prompt),
 relativeComparison(args,prompt,scope){
  if(!['closing_stock','financials'].includes(args.measure)||!/closing stock|库存|庫存|stok penutup/iu.test(prompt)||
   !/(?:prior|previous)\s+and\s+current|opening\s+and\s+closing|上月.{0,5}本月/iu.test(prompt))return null;
  const previous=new Date(Date.UTC(scope.year,scope.month-2,1));
  return {year:previous.getUTCFullYear(),month:previous.getUTCMonth()+1};
 },
 boundArguments(args,_prompt,resolved){
  // Population review is never a valid mode for a resolved individual outlet.
  return resolved.outlet&&args.measure==='outlet_review'?{measure:'financials'}:{};
 },
 scopeTextArguments(args,prompt,intent){
  if(!args||typeof args!=='object'||Array.isArray(args))return args;
  const measure=closingRequest(prompt)?'closing_stock':Object.hasOwn(costWindows,intent)||intent==='closing_stock'?intent:costTrendIntent(prompt)||selectedMeasure(prompt);
  if(!measure&&!args.outlet_id&&!args.outlet_name&&(!args.measure||args.measure==='financials')&&
   /\b(?:which (?:outlets|branches)|outlet performance|outlet review|compare (?:all )?(?:outlets|branches)|across (?:all )?(?:outlets|branches)|company(?:'s)? (?:recent )?(?:business |financial )?performance|company[- ]wide performance|cawangan mana)\b|哪些门店|各门店/iu.test(prompt))
   return {...args,measure:'outlet_review'};
  return measure?{...args,measure}:args;
 },
 description:'Read canonical Outlet P&L (management EBITDA) for an outlet or authorized population. For year/YTD use yearly_financials or yearly_outlet_review with month:null. The monthly report also reads revenue, purchase-based costs and recorded operating expenses. A current month and an earlier comparison month at one outlet also return its Finance performance zone, cost movements and reconciled EBITDA driver contributions when supported. Driver arithmetic does not establish business causation. Set both compare_year and compare_month for a different period at one named outlet, or set both to null for a single report. Use a null outlet only for a single monthly report over the authorized Reporting scope. Preserve unavailable or incomplete values. This is purchase-based COGS. The published closing stock mode supplies separate inventory evidence; the inventory_adjusted_cogs mode checks prerequisites without manufacturing an unsupported Actual COGS value. No statutory or cash metrics.',
 properties:{outlet_id:{...uuid,nullable:true},year,month:{...month,nullable:true,description:'Calendar month. Use null with yearly_financials or yearly_outlet_review for canonical annual/YTD results.'},compare_year:{...year,nullable:true},compare_month:{...month,nullable:true},
  measure:{type:'string',enum:['financials','outlet_review',...yearlyModes,'closing_stock',...metricModes,...Object.keys(costWindows)],description:'For Outlet P&L by year or YTD, set month and comparisons to null. Use yearly_financials for totals and recorded-month coverage, or yearly_outlet_review with a null outlet for the authorized cross-outlet EBITDA ranking. Compare outlets only within identical month coverage. Use outlet_review with null outlet for cross-outlet performance, financials for one outlet or aggregate. Use cost_trend_6m or cost_trend_12m for one named outlet and consecutive calendar months ending at year/month. Returns purchase-based COGS and recorded OPEX in MYR; missing values and unclassified labour stay unavailable. Set both comparisons to null. Use closing_stock for published valuation and item coverage, purchase_ratio for recorded purchases divided by net Revenue, inventory_adjusted_cogs to verify same-outlet opening/closing publications and distinct purchase-based evidence, and financials for operational EBITDA.'}},
 normalizeArguments:args=>args&&typeof args==='object'&&!Array.isArray(args)
  ?{measure:'financials',compare_year:null,compare_month:null,...args}:args,
 check(args){
  if(yearlyModes.includes(args.measure)){
   if(args.month!==null||args.compare_year!==null||args.compare_month!==null)invalidArgument('yearly_report_requires_year_only','month');
   if(args.measure==='yearly_outlet_review'&&args.outlet_id)requireArgumentValues(args,{measure:'yearly_financials'});
   return;
  }
  if(args.month===null){
   if(args.measure==='financials')requireArgumentValues(args,{measure:'yearly_financials'});
   invalidArgument('monthly_report_requires_month','month');
  }
  if(args.measure==='outlet_review'&&(args.outlet_id||args.compare_year!==null||args.compare_month!==null))invalidArgument('single_month_population_required','measure');
  if(args.measure==='inventory_adjusted_cogs'&&!args.outlet_id)invalidArgument('metric_requires_outlet','outlet_id');
  if(args.measure==='inventory_adjusted_cogs'&&args.year===year.minimum&&args.month===1)invalidArgument('unsupported_value','year');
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
  if(yearlyModes.includes(a.measure))return readYearlyOutletReporting(caller,a,signal);
  async function read(y,m,readSignal=signal,outletId=a.outlet_id){
   let result;
   try{result=await caller.rpc(rpc,argsFor(outletId,y,m)).abortSignal(readSignal);}
   catch{
    readSignal?.throwIfAborted();
    throw new AssistantError('business_read_unavailable',503);
   }
   const {data,error}=result;
   readSignal?.throwIfAborted();
   if(error?.code==='42501')throw new AssistantError('business_read_denied',403);
   const outlet=data?.outlet;
   if(error||!outlet||outlet.id!==outletId||outlet.scope!==(outletId?'outlet':'all')||
    !Number.isSafeInteger(outlet.outlet_count)||outlet.outlet_count<1||(outletId&&outlet.outlet_count!==1)||
    data.period?.year!==y||data.period?.month!==m)throw new AssistantError('business_read_unavailable',503);
   return data;
  }
  if(Object.hasOwn(costWindows,a.measure))return {cost_trend:await readCostTrend(a,read,signal)};
  const report=await read(a.year,a.month);
  if(a.measure==='outlet_review')return reviewOutlets(caller,report,id=>read(a.year,a.month,signal,id),signal);
  if(a.measure==='closing_stock'){
   const closing_stock=publishedClosing(report);
   return {closing_stock,...(a.compare_year?{comparison_closing_stock:publishedClosing(await read(a.compare_year,a.compare_month))}:{})};
  }
  if(metricModes.includes(a.measure)){
   const secondary=a.compare_year?await read(a.compare_year,a.compare_month).catch(error=>{
    if(!['business_read_unavailable','business_read_denied'].includes(error.code))throw error;
    return {error:error.code};
   }):null;
   const metric_evidence=[];
   const reports=[report,secondary].filter(row=>row?.period);
   for(const current of reports){
    if(a.measure==='inventory_adjusted_cogs'){
     const previous=new Date(Date.UTC(current.period.year,current.period.month-2,1));
     const openingPeriod={year:previous.getUTCFullYear(),month:previous.getUTCMonth()+1};
     const [opening,closing]=await Promise.all([
      stockInput(openingPeriod,()=>reports.find(row=>row.period.year===openingPeriod.year&&row.period.month===openingPeriod.month)||read(openingPeriod.year,openingPeriod.month)),
      stockInput(current.period,()=>current),
     ]);
     metric_evidence.push(actualCogsEvidence(current,opening,closing));
    }
    metric_evidence.push(purchaseRatioEvidence(current));
   }
   return {report,...(secondary?.period?{comparison_report:secondary}:{}),
    ...(secondary?.error?{metric_comparison_error:secondary.error}:{}),metric_evidence};
  }
  if(!a.compare_year)return {report};
  const comparison_report=await read(a.compare_year,a.compare_month);
  const currentFollowsComparison = a.year*12+a.month > a.compare_year*12+a.compare_month;
  if(!currentFollowsComparison)return {report,comparison_report,analysis:null,
   analysis_limitation:'Finance performance analysis requires a comparison month before the current month.'};
  return {report,comparison_report,analysis:compareOperationalReports(report,comparison_report)};
 },
 fitEvidence(evidence,fits){
  if(evidence.outlet_coverage){
   for(const limit of [16,8,4,1]){
    if(limit>=evidence.by_outlet.length)continue;
    const smaller={...evidence,by_outlet:evidence.by_outlet.slice(0,limit),period_complete:false,
     outlet_coverage:{...evidence.outlet_coverage,shown:limit,truncated:true}};
    if(fits(smaller))return smaller;
   }
  }
  throw new AssistantError('business_result_limit',413);
 },
 project:(data,args)=>({...projectYearlyRanking(data,args),limitations:'Outlet P&L management EBITDA reflects purchase-based costs, not statutory net profit. For annual answers use recorded_months.management_ebitda to identify the months that support EBITDA. Revenue may be recorded in additional months. Preserve missing/partial source indicators. A comparison needs recorded values from both periods; missing data is not zero.'}),
 requiresQualification:(items,reply='')=>items.some(e=>e.annual_pnl||e.report?.financials?.net_profit)&&
  /\b(?:net profit|net income|statutory profit|untung bersih|keuntungan bersih)\b|净利润|淨利潤/iu.test(reply),
 // The provider still selects the read. Narrate the source's exact period
 // coverage on a direct single-outlet read to avoid conflating its measures.
 authoritativeVoiceSummary:e=>Boolean(e.annual_pnl?.outlet?.id)&&e.requested_scope?.measure==='yearly_financials',
 authoritativeSummary:(e,prompt)=>e.requested_scope?.measure==='financials'&&e.report?.financial_completeness==='complete'&&
  !e.comparison_report&&/\b(?:trace|largest (?:cost|contribution)|(?:operating|management) earnings|what explains)\b/iu.test(prompt),
 formatEvidence(e,prompt=''){
  if(e.annual_pnl)return formatYearlyOutletReporting(e,prompt);
  if(e.outlet_coverage)return reviewSummary(e,prompt);
  if(e.metric_evidence)return formatMetricEvidence(e,prompt);
  if(!e.report)return null;
  const zh=/\p{Script=Han}/u.test(prompt),ms=!zh&&/\b(?:kos|bulan|cawangan)\b/iu.test(prompt);
  const labels=zh?['营收','采购口径成本','已记录运营费用','管理口径 EBITDA']:
   ms?['Hasil','Kos berasaskan belian','Belanja operasi direkod','EBITDA pengurusan']:
   ['Revenue','Purchase-based cost','Recorded operating expenses','Management EBITDA'];
  const missing=zh?'无可用数据':ms?'tiada data':'unavailable';
  const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR',minimumFractionDigits:2});
  const needsClosing=/closing stock|opening stock|期末库存|期末庫存|stok penutup/iu.test(prompt);
  const cannotCompare=e.comparison_report&&[e.comparison_report,e.report].some(r=>r.financial_completeness!=='complete');
  const caveat=zh?'数据不足，无法核实增长或下滑。':ms?'Perubahan belum dapat disahkan.':'Incomplete periods cannot establish growth or decline.';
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
   if(!zh&&!ms&&this.authoritativeSummary(e,prompt)){
    const f=report.financials;
    if(f.opex.amount!==f.purchase_based_cogs.amount&&Math.abs(f.revenue.amount-f.opex.amount-f.purchase_based_cogs.amount-f.net_profit.amount)<.01)
     values.push('Larger recorded cost component · '+(f.opex.amount>f.purchase_based_cogs.amount?'operating expenses':'purchase-based cost')+'. Verify supporting entries before attributing a cause');
   }
   return report.outlet.name+' · '+reportMonth(report)+' — '+values.join(', ')+'.';
  }).join('\n')+(cannotCompare?' '+caveat:'');
 },
 format(e,prompt='',options={}){
  if(e.annual_pnl)return formatYearlyOutletReporting(e,prompt);
  if(e.outlet_coverage)return reviewSummary(e,prompt);
  if(e.metric_evidence)return formatMetricEvidence(e,prompt);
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
  entities:['operational report','Outlet P&L','outlet'],time:'Canonical calendar month or January–December reporting year. Annual/YTD metrics show their recorded Malaysia calendar months.',
  relationships:['Reporting aggregates the Restaurant sales, purchase and expense authorities within the reporting scope.'],
  metrics:{
   purchase_ratio:{field:'metric_evidence[].value',unit:'percent',definition:'Monthly recorded purchases as a share of net operational Revenue.',analysis:financeAnalyses.purchase_ratio},
   inventory_adjusted_cogs:{field:'metric_evidence[].value',unit:'MYR',definition:'Inventory-adjusted cost of goods sold for the month. The READ verifies inputs and reports availability.',analysis:financeAnalyses.inventory_adjusted_cogs},
   revenue:{field:'report.financials.revenue.amount',unit:'MYR',definition:'Recorded sales amount for the reporting scope and month.'},
   purchase_based_cogs:{field:'report.financials.purchase_based_cogs.amount',unit:'MYR',definition:'Purchase-based operational cost. This basis differs from statutory COGS.'},
   operating_expenses:{field:'report.financials.opex.amount',unit:'MYR',definition:'Reported monthly outlet operating expense when the scope has recorded inputs.'},
   published_closing_value:{field:'closing_stock.amount',unit:'MYR',definition:'Value of published month-end evidence for this scope. Partial covers only valued items; unavailable or wholly unvalued is never zero.',analysis:financeAnalyses.closing_stock},
   net_profit:{field:'report.financials.net_profit.amount',unit:'MYR',definition:'Operational management EBITDA, recorded as net_profit for compatibility: revenue less purchase-based costs and recorded operating expenses. Requires complete inputs.',analysis:financeAnalyses.profitability},
   revenue_growth:{field:'analysis.revenue_growth_percent',unit:'percent',definition:'Current revenue growth relative to complete positive earlier revenue at the same outlet.',analysis:financeAnalyses.revenue_growth},
   ebitda_margin:{field:'analysis.ebitda_margin_percent',unit:'percent',definition:'Operational EBITDA as a share of complete positive current revenue.',analysis:financeAnalyses.ebitda_margin},
   opex_change:{field:'analysis.recorded_opex_change_myr',unit:'MYR',definition:'Current minus comparison recorded operating expense when both amounts are complete.'},
   purchase_cost_change:{field:'analysis.purchase_based_cogs_change_myr',unit:'MYR',definition:'Current minus comparison posted purchase-based cost when both amounts are complete.'},
   annual_management_ebitda:{field:'annual_pnl.totals.management_ebitda',unit:'MYR',definition:'Outlet P&L management EBITDA summed only over months with all three financial inputs. Coverage is retained per metric.'},
   annual_outlet_ranking:{field:'annual_pnl.rank.cohorts',unit:'MYR',definition:'Highest and lowest management EBITDA within authorized outlets with identical recorded-month coverage. Missing outlets are excluded and counted.'},
   monthly_cost_history:{field:'cost_trend.months',unit:'MYR',definition:'Six or twelve consecutive months of operational purchase-based COGS and recorded OPEX ending at the selected month for one authorized outlet. Missing source figures remain gaps. Labour is not separately classified.'},
  }},queryKinds:['summary','rank','period_comparison'],authority:rpc+' and '+yearlyReportingRpc,fields:['annual_pnl','report','by_outlet','outlet_coverage','period_complete','comparison_report','closing_stock','comparison_closing_stock','analysis','analysis_limitation','cost_trend','metric_evidence','metric_comparison_error','limitations'],
  aggregates:'source_reported',pagination:'At most 24 authorized outlets for either ranking. Annual financials use canonical Outlet P&L recorded-month coverage. One or two explicit monthly reports, or a complete 6/12-month operational cost window for one outlet. Each measure keeps its own missing flags.',
  unavailable:'Source incompleteness stays unavailable. No audit, statutory or cash-balance authority.'},
});
