import {countedRows,invalidArgument,month,readContract} from '../assistant/readContract.js';
import {formatSupplierPurchases,formatSupplierRanking,loadSupplierPurchases,purchaseAnswerAmounts,purchaseOutlet,purchaseOutletFields,purchasePageSize,supplierFilter,supplierPurchaseIntent,supplierPurchaseMetrics,validatePurchaseScope} from './supplierPurchases.js';
import {sumAmount} from './analytics.js';
import {purchaseRecordLabels} from './purchaseRecordLabels.js';

const fields=['id','outlet_id','year','month','supplier_id','category_id','amount','updated_at'];
const exposed=[...fields,'supplier_name','category_name'];
const labels='supplier:suppliers(name,category),category:purchase_categories(name)';

export const purchaseInputRead=readContract({
 id:'read_purchase_records',module_id:'purchase-input',version:3,label:'Restaurant monthly purchase entries and supplier totals',
 permission:'purchase_input.view',source:'/restaurant/purchases/input',scope:'Entered purchase rows for one authorized Restaurant outlet and calendar month.',
 gatewayRequiresOutlet:true,
 gatewayMeasures:{entry_amount:{field:'amount',unit:'MYR',definition:'Signed recorded amount on one matching purchase entry.'}},
 discoveryTerms:['recorded purchases','supplier ranking','leading supplier','top supplier'],
 discoveryPhrases:['purchase input','purchase entries','recorded purchase amounts','采购录入','采购金额','rekod pembelian','本月供应商采购额','本月供應商採購額','pembelian pembekal bulan ini'],
 boundArguments(a,prompt){
  if(a.supplier_name?.trim())return {mode:'supplier_totals',sort:'id'};
  if(a.mode==='summary'&&/\b(?:recorded|compar(?:e|ed|ing)|amounts?|spend|spending|totals?)\b/iu.test(prompt)&&
     !/\b(?:count|number of|how many)\b/iu.test(prompt))return {mode:'supplier_totals',sort:'id'};
  if(a.mode==='summary'&&/\b(?:risk|risks|drivers?|costs?|amounts?|composition|spend|belanja|risiko)\b|成本|金额|风险/iu.test(prompt))return {mode:'list'};
  return a.mode==='list'?{}:{sort:'id'};
 },
 formatEvidence(evidence,prompt){
  if(evidence.requested_scope.mode==='supplier_totals')
   return formatSupplierPurchases(evidence,prompt,{evidenceOnly:true});
  if(Number.isFinite(evidence.recorded_total)){
   const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'}).format(evidence.recorded_total);
   return [evidence.outlet.name,evidence.requested_scope.month,'Recorded purchases '+money].join(' · ')+'.';
  }
  const [row]=evidence.rows||[];
  if(evidence.entry_count!==1||evidence.requested_scope.mode!=='list'||!row?.category_name||!row.supplier_name)return null;
  const amount=Number(row.amount);
  if(row.amount==null||!Number.isFinite(amount))return null;
  const scope=[evidence.resolved_scope?.outlet?.name,evidence.requested_scope.month.slice(0,7)].filter(Boolean).join(' · ');
  const money=new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'}).format(amount);
  return [scope,row.category_name,row.supplier_name,money].join(' · ')+'.';
 },
 answerAmounts:purchaseAnswerAmounts,format:formatSupplierPurchases,formatFollowUpAnswer:formatSupplierRanking,fixedPageSize:purchasePageSize,
 queryIntent:prompt=>supplierPurchaseIntent(prompt)==='supplier_month'?'monthly_supplier_purchases':null,
 narrowerOffer:{en:'I can check recorded supplier purchases for one outlet and month. Which month would you like?',zh:'我可以按门店查看一个月已记录的供应商采购额。您想查哪个月？',ms:'Saya boleh semak pembelian pembekal yang direkodkan untuk satu cawangan dan satu bulan. Bulan mana yang anda mahu semak?'},
 description:'Count or list Restaurant Purchase Input entries for an outlet and calendar month. Use amount_desc or amount_asc to rank individual entries before paging; id preserves the existing stable row order. Use supplier and category labels when recorded. For the total purchases per supplier or all suppliers for one month, use supplier_totals with optional recorded supplier_name. Amounts are MYR; these are recorded purchases, not payments or inventory-adjusted costs.',
 properties:{...supplierFilter,...purchaseOutletFields,month,mode:{type:'string',enum:['list','summary','supplier_totals'],description:'list for entries with category and supplier. supplier_totals for total MYR and ranked suppliers, with supplier_name null for all suppliers. summary counts entries only.'},sort:{type:'string',enum:['id','amount_desc','amount_asc']}},
 normalizeArguments:args=>args&&typeof args==='object'&&!Array.isArray(args)?{page:1,mode:'list',sort:'id',supplier_name:null,outlet_id:null,outlet_name:null,...args}:args,
 check(args){
  validatePurchaseScope(args);
  if(args.mode!=='supplier_totals'&&args.supplier_name)invalidArgument('unsupported_value','supplier_name');
  if(args.mode==='summary'&&args.page!==1)invalidArgument('unsupported_value','page');
  if(args.mode!=='list'&&args.sort!=='id')invalidArgument('unsupported_value','sort');
 },
 async load(caller,args,signal){
  const outlet=await purchaseOutlet(caller,args,signal);
  if(args.mode==='supplier_totals')return loadSupplierPurchases(caller,args,outlet,false,signal);
  const summary=args.mode==='summary';
  let query=caller.from('purchase_records').select(summary?'id':fields.join(',')+','+labels,{head:summary,count:'exact'})
   .eq('outlet_id',outlet.id).eq('year',Number(args.month.slice(0,4))).eq('month',Number(args.month.slice(5,7)));
  if(args.sort!=='id')query=query.order('amount',{ascending:args.sort==='amount_asc',nullsFirst:false});
  const result=await countedRows(query.order('id'),args,[...fields,'supplier','category'],signal);
  const rows=result.rows.map(({supplier,category,...row})=>({...row,...purchaseRecordLabels({supplier,category})}));
  const completeAmounts=args.mode==='list'&&args.page===1&&rows.length>0&&rows.length===result.total_matching&&
   rows.every(row=>row.amount!=null&&Number.isFinite(Number(row.amount)));
  return {...result,outlet,rows,entry_count:result.total_matching,returned_count:rows.length,complete:false,
   ...(completeAmounts?{recorded_total:Math.round(sumAmount(rows)*100)/100}:{})};
 },
 project:data=>data,
 interface:{authority:'Restaurant Purchase Input monthly records and the Admin purchase-record display labels',
  fields:[...exposed,'category_breakdown','category_count','category_truncated','recorded_total','monthly_totals','missing_months','entry_count'],queryKinds:['count','summary','list','rank','group','filter'],aggregates:'complete_filtered_scope',
  pagination:'The source count is exact; at most 20 entries per page. Entry ranking applies across the requested month. Supplier mode returns ten groups per page and exact totals before pagination from a complete snapshot of up to 1,000 entries.',
  unsupported:['Payments, statutory expenses and unentered purchases are outside the source. Unavailable labels stay blank.'],
  semantics:{entities:['monthly purchase entry','supplier','purchase category'],time:'Selected recorded year and month.',
   relationships:['A purchase row can reference a supplier and category visible under the same authorized Purchase Input read.'],
   analysis_relationships:{monthly_purchases:{
    title:'Monthly recorded purchases and supplier spend',terms:['purchase drivers','purchasing costs','procurement spend','purchasing trends','purchase mix','vendor spend','purchase breakdown','purchase categories','purchase details','monthly purchase performance','monthly purchases','purchasing performance','purchase cost drivers','supplier spend'],
    definition:'The recorded monthly purchases can be grouped by supplier and compared with operational Revenue through the Finance READ.',
    grain:'Outlet × calendar month × supplier or category',dimensions:['outlet','calendar_month','supplier','category','currency'],
    time_basis:'Selected recorded calendar month',basis:'recorded_purchase_inputs',
    dependencies:[{role:'Recorded monthly category and supplier amounts',operation:'read_purchase_comparison',mode:'supplier_year',join:'Same outlet and calendar year, monthly coverage includes only recorded months.'},{role:'Purchase Ratio and operational Revenue',operation:'read_operational_financials',mode:'purchase_ratio',join:'Match authorized outlet, month and MYR.'}],
    limitations:'Spend concentration describes the recorded mix. Evidence of prices, volume or operating events is needed to establish a driver beyond that arithmetic.',
   }},
   metrics:{...supplierPurchaseMetrics,
    entry_count:{field:'entry_count',unit:'entries',definition:'Number of recorded purchase entries in the selected period and supplier scope.'},
    entry_amount:{field:'rows[].amount',unit:'MYR',definition:'Recorded amount on one purchase entry. This does not establish a supplier total or payment.'},
   }},
 },
});
