import {agentshipOverviewRead,programmeAgreementRead} from './agentshipOverviewRead.js';
import {dispatchRegisterRead,jobRegisterRead,productChecksRead,rawChecksRead} from './registerSummaryRead.js';
import {calibrationRead} from './calibrationRead.js';
import {collectionRead} from '../assistant/collectionRead.js';
import {recordPageRead} from '../assistant/recordPageRead.js';
import {factoryProductMovementRead} from './movementReads.js';
import {readContract,date,month,page,rpcPageEvidence,rowsEvidence,pick,boundedPeriod} from '../assistant/readContract.js';
// Existing human RPCs: invoker summaries retain database RLS. No due-job release/materialization.
const period={from:date,to:date};
const optionalText={type:'string',nullable:true,maxLength:100};
const countedPage={queryKinds:['count','list','filter'],aggregates:'source_reported',pagination:'Exact filtered count before source pages of 20.'};
const reportedSummary={queryKinds:['summary','count'],aggregates:'source_reported',pagination:'Uses only named Factory summary fields; no record list or arbitrary regrouping.'};
const summary=(id,module,label,listing,keys)=>readContract({id,module_id:module,label,permission:module+'.view',source:'/factory',scope:'Factory shared catalogue under current human permission; all-time summary',description:label+'. Existing Factory summary; all-time unless date specified. Never infer individual records from counts.',properties:{},interface:reportedSummary,rpc:'factory_listing_summary',arguments:()=>({p_listing:listing,p_filters:{}}),project:d=>({summary:pick(d,keys)})});
export const factoryPlatformReads=[
 readContract({id:'read_factory_waste_disposal',module_id:'factory_mesti_waste_disposal',label:'Waste disposal evidence',permission:'factory_mesti_waste_disposal.view',source:'/factory',scope:'Requested month; first five requirement locations; recorded counts and verification state',description:'Read canonical monthly waste disposal evidence. Missing sessions remain missing, not verified. No submission, verification or employee names.',properties:{month},rpc:'factory_mesti_waste_disposal_monthly',range:6,arguments:a=>({p_month:a.month}),project:d=>({...rowsEvidence(d,['logical_requirement_id','location_id','location_name','frequency'],5),rows:d.slice(0,5).map(r=>({...pick(r,['logical_requirement_id','location_id','location_name','frequency']),days:Object.fromEntries(Object.entries(r.days||{}).map(([day,v])=>[day,pick(v,['required_count','completed_count','session_status','submitted_at','verified_at'])]))}))})}),
 collectionRead({id:'read_factory_raw_control_standards',module_id:'factory_mesti_raw_material_control',label:'Raw material acceptance standards',permission:'factory_raw_receiving.view',source:'/factory',scope:'Active Factory raw materials; current acceptance standards',description:'Read canonical current acceptance procedures and control methods. Current standards are not historical receiving evidence.',properties:{},rpc:'factory_mesti_raw_material_control_standards',arguments:()=>({}),
  records:d=>d,fields:['raw_material_id','item','material_code','acceptance_procedure','control_methods'],
  filters:{code:['material_code'],item:['item']},sortBy:[{key:'material_code'},{key:'raw_material_id'}],
  metric:{unit:'raw material standards',definition:'One current standard per matching active raw material.',time:'Current source register.'},
 }),
 collectionRead({id:'read_factory_raw_control_evidence',module_id:'factory_mesti_raw_material_control',label:'Raw material receiving controls',permission:'factory_raw_receiving.view',source:'/factory',scope:'Completed Factory receipts within requested dates; pinned acceptance evidence',description:'Read completed receiving records with captured acceptance/control snapshots and verification state. No staff names, mutation or gateway identity.',properties:{from:date,to:date},check:boundedPeriod,rpc:'factory_mesti_raw_material_control_receiving_report',arguments:a=>({p_date_from:a.from,p_date_to:a.to}),
  formatEvidence(evidence,prompt=''){
   const [row]=evidence.rows||[];
   if(!row?.received_date||!row.material_code)return null;
   const count=evidence.total_matching;
   const sample=[row.material_code,row.receiving_no,row.received_date].filter(Boolean).join(' · ');
   if(/\p{Script=Han}/u.test(prompt))return count+' 条匹配的已完成收货明细。记录示例 '+sample+'。';
   if(/\b(?:stok|bahan mentah)\b/iu.test(prompt))return count+' baris penerimaan selesai sepadan. Rekod '+sample+'.';
   return count+' completed receipt '+(count===1?'line matches.':'lines match.')+' Recorded entry '+sample+'.';
  },
  records:d=>d,fields:['id','batch_id','receiving_no','received_date','raw_material_id','item_name','material_code','received_qty','uom','status','verification_status','acceptance_procedure_snapshot','control_methods_snapshot','verified_at'],
  filters:{code:['material_code'],item:['item_name'],receipt:['receiving_no'],verification_status:['verification_status']},sortBy:[{key:'received_date',descending:true},{key:'id'}],
  metric:{unit:'receipt lines',definition:'Completed receiving lines with their pinned controls in the requested date range.',time:'The requested reporting dates.'},
 }),
 readContract({id:'read_factory_label_configuration',module_id:'factory_label_management',label:'Label configuration status',permission:'factory_finished_goods.view',source:'/factory',scope:'Factory product label configuration metadata; bounded page',description:'Read product label template/version and configuration status. Does not print, publish, enqueue or expose printer credentials.',properties:{page,search:{type:'string',maxLength:100}},normalizeArguments:a=>({search:'',...a}),interface:countedPage,version:2,rpc:'factory_label_management',arguments:a=>({p_section:'products',p_page:a.page,p_search:a.search}),project:(d,a)=>rpcPageEvidence(d.rows,d.total,a.page,['id','product_code','product_name','variant_name','status','config_version','template_name','template_version','configuration_status'])}),
 recordPageRead({
  id:'read_factory_storage_control',module_id:'factory_mesti_finished_product_storage_control',label:'Finished product storage evidence',
  permission:'factory_mesti_cleaning.view',source:'/factory',scope:'Factory completed production storage under current human authority within the selected dates.',
  rpc:'factory_mesti_finished_product_storage_control',rpcArguments:a=>({p_date_from:a.from,p_date_to:a.to}),dateWindow:true,
  fields:['id','production_id','completion_date','finished_good_name','packaging_sku_code','completed_qty','completed_uom','storage_location_name','batch_no','manufacturing_date','expiry_date'],
  filters:{sku:'packaging_sku_code',batch:'batch_no',product:'finished_good_name',location:'storage_location_name'},
  order:[{key:'completion_date',descending:true},{key:'id'}],
  description:'Each entry records completed production storage. Use the recorded unit. This register does not describe stock remaining today.',
 }),
 collectionRead({id:'read_factory_processing_control',module_id:'factory_mesti_food_processing_control',label:'Food processing QC evidence',permission:'factory_production.view',source:'/factory',scope:'Factory completed production QC, requested dates',description:'Read recorded QC requirement/evidence counts and canonical summary. Missing evidence is not a pass; no completion or verification.',properties:{from:date,to:date},check:boundedPeriod,rpc:'factory_mesti_food_processing_control',arguments:a=>({p_date_from:a.from,p_date_to:a.to}),
  records:d=>d,fields:['id','production_id','batch_no','product_name','completion_date','qc_status','verification_status','qc_required_count','qc_evidence_count','qc_requirement_status','qc_summary'],
  filters:{product:['product_name'],batch:['batch_no'],qc_status:['qc_status'],verification_status:['verification_status']},sortBy:[{key:'completion_date',descending:true},{key:'id'}],
  metric:{unit:'production QC entries',definition:'Matching completed production QC records. Missing evidence is not a pass.',time:'The requested reporting dates.'},
 }),
 collectionRead({id:'read_factory_feedback_campaigns',module_id:'factory_product_feedback',label:'Product feedback campaign status',permission:'factory_product_feedback.view',source:'/factory',scope:'Factory feedback campaign metadata; no responses or public tokens',description:'Read product feedback campaign status and response counts. No customer answers, contacts or invitation tokens.',properties:{},rpc:'factory_product_feedback_admin_data',arguments:()=>({p_campaign_id:null}),
  records:d=>d.campaigns,fields:['id','name','status','event_label','starts_on','ends_on','response_count','finished_good_id'],
  filters:{name:['name'],status:['status']},sortBy:[{key:'starts_on',descending:true},{key:'id'}],
  metric:{unit:'feedback campaigns',definition:'Recorded campaigns under the Factory feedback authority; this is not the number of respondents.',time:'Current source register.'},
 }),
 readContract({id:'read_factory_transfers',module_id:'factory_internal_transfer',label:'Internal transfer records',permission:'factory_internal_transfer.view',source:'/factory',scope:'Factory shared warehouse; requested dates and page',description:'Read existing transfer status and locations. Does not complete a transfer or move stock.',properties:{...period,page},interface:{...countedPage,queryKinds:['count','list']},version:2,check:boundedPeriod,rpc:'factory_internal_transfer_admin_data',arguments:a=>({p_filters:{dateFrom:a.from,dateTo:a.to},p_page:a.page,p_page_size:20}),project:(d,a)=>rpcPageEvidence(d.rows,d.total_count,a.page,['id','transfer_no','inventory_type','transfer_date','status','created_at','completed_at','from_location','to_location'])}),
 readContract({id:'read_factory_cash',module_id:'factory_petty_cash',label:'Petty cash ledger',permission:'factory_petty_cash.view',source:'/factory',scope:'Factory cash ledger; rows filtered by dates; summary is current balance and current month',description:'Read canonical petty cash amounts and balances. No receipts, personal details, draft creation or posting.',properties:{...period,page,transaction_type:optionalText},normalizeArguments:a=>({transaction_type:null,...a}),interface:countedPage,version:2,check:boundedPeriod,rpc:'factory_petty_cash_admin_data',arguments:a=>({p_filters:{dateFrom:a.from,dateTo:a.to,type:a.transaction_type},p_page:a.page,p_page_size:20}),project:(d,a)=>({...rpcPageEvidence(d.rows,d.total_count,a.page,['id','reference_no','transaction_date','transaction_type','amount','status','category_name','balance_after']),summary_scope:'Current posted ledger and current calendar month, independent of selected dates and row filters.',summary:pick(d.summary,['current_balance','cash_in_month','expenses_month','transactions_month'])})}),
 jobRegisterRead,
 summary('read_factory_production_summary','factory_production_reports','Production history totals','production-history',['completed_runs','good_output','wastage_qty','output_groups','high_variance','production_batches','raw_material_lots','traceability_gaps']),
 dispatchRegisterRead,
 rawChecksRead,
 productChecksRead,
 readContract({id:'read_factory_receiving_summary',discoveryTerms:['receiving','receipt totals','factory receipts','raw receiving','收货汇总'],module_id:'factory_raw_receiving',label:'Raw receiving totals',permission:'factory_raw_receiving.view',source:'/factory',scope:'Factory receiving; requested inclusive dates',description:'Read receiving document, item and quantity counts for up to 31 days. Quantity is the source numeric sum across receipt lines; the summary has no common unit. Never label it kilograms or any single unit.',properties:{...period,supplier_name:optionalText},normalizeArguments:a=>({supplier_name:null,...a}),interface:reportedSummary,version:2,check:boundedPeriod,rpc:'factory_listing_summary',arguments:a=>({p_listing:'receiving-history',p_filters:{dateFrom:a.from,dateTo:a.to,supplier:a.supplier_name}}),project:d=>({summary:pick(d,['documents','items','total_qty']),quantity_scope:'Source sum of line quantities without a verified common unit.'})}),
 calibrationRead,
 factoryProductMovementRead,agentshipOverviewRead,programmeAgreementRead,
];
