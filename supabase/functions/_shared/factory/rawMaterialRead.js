import {materialBalanceAnalysis} from './productionSemantics.js';
import {readContract, page} from '../assistant/readContract.js';
import {AssistantError} from '../assistantError.js';
import {loadStockCatalogue, rawMaterialStockStatus, stockPage, stockQueryFields, stockSku, stockUnit, validateRecordedStockUnit, validateStockQuery} from './stockCatalogue.js';

const stockFields='id,material_code,name,name_en,name_cn,name_bm,category,uom,current_balance,min_stock_level,status,updated_at';
const {sku,uom}=stockQueryFields;

export const rawMaterialRead=readContract({
 id:'read_factory_raw_catalogue',populationSummary:true,populationFilters:['sku','uom'],
 voiceVocabulary:['material_code','name','name_en','name_cn','name_bm'],
 populationArguments(a,text){
  if(a.sku||/\b(?:SKU|named|called|material code|search)\b/iu.test(text))return;
  return {mode:'summary',page:1,sort:'name',query:a.query&&text.toLowerCase().includes(a.query.toLowerCase())?a.query:'',
   status:/\barchived\b/iu.test(text)?a.status:'active',availability:/\b(?:low|out of stock)\b/iu.test(text)?a.availability:'all'};
 },
 module_id:'factory_raw_inventory',label:'Raw Material Inventory stock and rankings',
 discoveryPhrases:['raw materials','raw material inventory','raw material stock','raw material shortages','factory inventory issue'],
 discoveryFamily:'factory_stock_catalogue',
 permission:'factory_raw_inventory.view',source:'/factory/raw-materials/inventory',version:2,
 scope:'Factory shared raw-material catalogue under current human permission and row visibility.',
 description:'Read Raw Material Inventory (RM): current stock, search, exact SKU detail and complete filtered counts. For highest or lowest stock use list and balance sort in one recorded unit. No costs, site stock, historical stock, reserved stock or ATP.',
 properties:{...stockQueryFields,page:{...page,type:'integer',description:'Use 1 except in list mode.'},query:{type:'string',maxLength:80,description:'Name or code search. Use an empty string for exact SKU detail.'},
  sku:{...sku,type:'string',nullable:true,description:'Exact material code alone in detail mode. Use null for name search.'},uom:{...uom,type:'string',nullable:true},
  status:{type:'string',enum:['all','active','archived']},availability:{type:'string',enum:['all','low','out_of_stock']}},
 followUpArguments(e,text){
  // Re-read one verified identity only. Never substitute a list hit, a new code or a different domain.
  if(!/\b(?:same|that|this) (?:raw )?(?:material|item|sku)\b/iu.test(text)||/\b(?:[a-z]+\d[\w.-]*|\d+|other|instead|different|except|another|compare|versus)\b/iu.test(text))return;
  const a=e.requested_scope;
  if(a.mode!=='detail'||!a.sku||e.rows?.length!==1||stockSku(e.rows[0].material_code)!==stockSku(a.sku))return;
  return {mode:'detail',sku:a.sku,query:'',page:1,sort:'name'};
 },
 boundArguments(a,prompt){
  const codes=[...new Set(Array.from(prompt.matchAll(/\bSKU\s*[:#-]?\s*([\p{L}\d][\p{L}\d._-]*[\p{L}\d]|\d)\b/giu),m=>stockSku(m[1])))];
  // Identify a code only when the same mixed letter/number token is
  // explicitly labelled as a raw material, never infer it from a job number.
  if(!codes.length){
   const candidate=prompt.match(/\braw material\s+([a-z]{1,5}\d{1,5})\b/iu)?.[1];
   if(candidate&&[a.sku,a.query].some(value=>value&&stockSku(value).split(' ')[0]===stockSku(candidate)))
    return {mode:'detail',sku:stockSku(candidate),page:1,sort:'name',query:'',availability:'all'};
  }
  const code=codes.length===1&&/\d/u.test(codes[0])?codes[0]:null;
  if(code&&(!a.sku||stockSku(a.sku)===code)){
   const query=stockSku(a.query);
   return {mode:'detail',sku:code,page:1,sort:'name',query:query===code?'':a.query};
  }
  if(a.mode==='detail'&&a.sku)return {sort:'name',page:1};
  if(a.mode==='summary'&&!a.sku)return {sort:'name',page:1};
  return {};
 },
 normalizeArguments(a){
  if(!a||typeof a!=='object'||Array.isArray(a))return a;
  // Null from an optional model field and an omitted search both mean no text filter.
  return {mode:a.sku?'detail':'list',page:1,sku:null,status:'all',availability:'all',sort:'name',uom:null,...a,query:a.query??''};
 },
 reviewSignal(e){
  const a=e.requested_scope;
  if(!a||a.query||a.uom||a.sku||a.status==='archived'||a.availability&&a.availability!=='all')return;
  if(![e.low_stock_count,e.out_of_stock_count].every(n=>Number.isSafeInteger(n)&&n>=0))return;
  if(e.out_of_stock_count||e.low_stock_count)return {exception:true,
   text:'Check '+(a.status==='active'?'active':'visible')+' materials flagged out of stock ('+e.out_of_stock_count+') or low ('+e.low_stock_count+'). Confirm active SKUs, receipts and pinned job requirements before changing production.'};
 },
 formatEvidence(evidence,prompt=''){
  if(evidence.mode==='summary'||evidence.mode==='list'){
   const a=evidence.requested_scope||{};
   if(![evidence.total_scoped_materials,evidence.low_stock_count,evidence.out_of_stock_count].every(Number.isSafeInteger))return null;
   return [a.status,a.query,a.uom,evidence.total_scoped_materials+' materials before availability filtering',
    evidence.low_stock_count+' low stock',evidence.out_of_stock_count+' out of stock',
    a.availability&&a.availability!=='all'&&evidence.total_matching+' matching '+a.availability.replaceAll('_',' '),
    'Master balances alone cannot establish a production delay.'].filter(Boolean).join(' · ');
  }
  if(evidence.mode!=='detail'||evidence.rows.length!==1)return null;
  const [row]=evidence.rows;
  const name=(row.name_en||row.name)+' · '+row.material_code;
  const format=value=>Number.isFinite(value)&&row.uom?value+' '+row.uom:null;
  const balance=format(row.current_balance),minimum=format(row.min_stock_level);
  if(/\p{Script=Han}/u.test(prompt))return name+' · 当前记录库存 '+(balance||'未核实')+' · 最低库存 '+(minimum||'未核实')+'。';
  if(/\b(?:stok|bahan mentah)\b/iu.test(prompt))return name+' · baki direkod '+(balance||'tidak tersedia')+' · paras minimum '+(minimum||'tidak tersedia')+'.';
  return name+' · recorded balance '+(balance||'unavailable')+' · recorded minimum '+(minimum||'unavailable')+'.';
 },
 check:validateStockQuery,
 query:caller=>({abortSignal:async signal=>({data:await loadStockCatalogue(caller,{
  entity:'raw_materials',table:'factory_raw_materials',fields:stockFields,
 },signal)})}),
 interface:{semantics:{
  entities:['raw material','material SKU'],time:'Current raw-material master balances.',
  relationships:['Each material has a recorded stock unit and its own minimum.'],
  metrics:{
   material_count:{field:'total_matching',unit:'materials',definition:'Material records matching all requested filters.'},
   recorded_balance:{field:'rows[].current_balance',unit_field:'rows[].uom',definition:'Current master balance of one material. Compare only within the same unit.',analysis:materialBalanceAnalysis},
   low_stock_count:{field:'low_stock_count',unit:'materials',definition:'Positive balance at or below a positive minimum. Zero or negative is out of stock.'},
  }},queryKinds:['summary','count','list','search','detail','filter','rank'],authority:'factory_get_master_id_snapshot + factory_raw_materials',
  fields:stockFields.split(','),aggregates:'complete_filtered_scope',pagination:'Complete identity-checked catalogue (up to 1000 records), paginated at 20 after filtering and ranking.',
  unavailable:'Snapshot drift fails the read. Mixed units need an explicit stock unit. No inventory cost, location, historical stock or ATP authority.'},
 project(data,a){
  validateRecordedStockUnit(a,data);
  const matchesQuery=r=>{
   const values=[r.material_code,r.name,r.name_en,r.name_cn,r.name_bm].filter(Boolean);
   const text=a.query.normalize('NFKC').trim().toLowerCase();
   if(!text)return true;
   const fields=values.map(v=>String(v).normalize('NFKC').trim().toLowerCase());
   return fields.some(field=>field.includes(text))||fields.slice(1).some(name=>[fields[0]+' '+name,name+' '+fields[0]].includes(text));
  };
  const scoped=data.filter(r=>(a.status==='all'||r.status===a.status)&&(a.uom===null||stockUnit(r.uom)===stockUnit(a.uom))
   &&(a.sku===null||stockSku(r.material_code)===stockSku(a.sku))
   &&matchesQuery(r))
   .map(r=>({...r,stock_status:r.current_balance===null?'Unknown':rawMaterialStockStatus(r.current_balance,r.min_stock_level)}));
  const matching=scoped.filter(r=>a.availability==='all'||r.stock_status===(a.availability==='low'?'Low Stock':'Out of Stock'));
  if(a.mode==='detail'&&matching.length>1)throw new AssistantError('inventory_detail_ambiguous',409);
  const page=stockPage(matching,a,'name');
  return {...page,...(a.mode==='detail'&&!matching.length?{match_status:'not_found'}:{}),returned:page.rows.length,mode:a.mode,page:a.page,page_size:20,
   total_scoped_materials:scoped.length,low_stock_count:scoped.filter(r=>r.stock_status==='Low Stock').length,
   out_of_stock_count:scoped.filter(r=>r.stock_status==='Out of Stock').length,
   unknown_minimum_count:scoped.filter(r=>r.min_stock_level===null||r.min_stock_level<=0).length,
   limitations:'Raw Material Inventory counts active masters when status=active. Low means positive balance at or below the recorded positive minimum; zero or negative is out of stock. Missing balances are unknown. No cross-unit ranking, valuation or per-location attribution.'};
 },
});
