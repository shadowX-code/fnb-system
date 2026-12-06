import {AssistantError} from '../assistantError.js';
import {permitted,pick} from '../assistant/readContract.js';

const bomFields=['id','raw_material_id','quantity_used','uom','recipe_usage_uom','wastage_percent'];
const usageFields=['id','raw_material_id','standard_usage','actual_usage','variance_qty','uom','wastage_quantity'];
const limit=20;
const sopRead='read_factory_sop_versions',recipeRead='read_factory_recipe_versions',productionRead='read_factory_production_records';

async function rows(caller,table,fields,key,id,signal){
 const {data,error}=await caller.from(table).select(fields.join(',')).eq(key,id).order('id').limit(limit+1).abortSignal(signal);
 signal?.throwIfAborted();
 if(error?.code==='42501')throw new AssistantError('business_read_denied',403);
 if(error||!Array.isArray(data))throw new AssistantError('business_read_unavailable',503);
 return data;
}

function quantities(data,fields,source){
 return {source,status:!data.length?'missing':data.length>limit?'incomplete':'recorded',
  rows:data.slice(0,limit).map(row=>pick(row,fields)),has_more:data.length>limit};
}

async function optionalEvidence(load,signal,source){
 try{return await load();}
 catch(error){
  signal?.throwIfAborted();
  return {source,status:error.code==='business_read_denied'?'denied':'query_failed'};
 }
}

async function historicalRecipe(caller,job,signal,connectedRead){
 const source='/factory/master-data/production-sops';
 if(!job.production_sop_id||!job.sop_version)return {source,status:'unpinned'};
 if(!connectedRead?.(sopRead))return {source,status:'unavailable'};
 return optionalEvidence(async()=>{
  await permitted(caller,'factory_production_sop.view',signal);
  const [sop]=await rows(caller,'factory_production_sops',['id','version','status','recipe_id','recipe_version'],'id',job.production_sop_id,signal);
  if(!sop)return {source,status:'missing'};
  if(sop.id!==job.production_sop_id||sop.version!==job.sop_version||!['active','archived'].includes(sop.status))return {source,status:'incompatible'};
  if(!sop.recipe_id||!sop.recipe_version)return {source,status:'unpinned'};
  const recipeSource='/factory/master-data/product-recipes';
  if(!connectedRead?.(recipeRead))return {source:recipeSource,status:'unavailable'};
  return optionalEvidence(async()=>{
   await permitted(caller,'factory_product_recipes.view',signal);
   const [recipe]=await rows(caller,'factory_product_recipes',['id','recipe_code','version','status','yield_quantity','uom'],'id',sop.recipe_id,signal);
   if(!recipe)return {source:recipeSource,status:'missing'};
   if(recipe.id!==sop.recipe_id||recipe.version!==sop.recipe_version||!['active','archived'].includes(recipe.status))return {source:recipeSource,status:'incompatible'};
   const details=await rows(caller,'factory_product_recipe_items',['recipe_id',...bomFields],'recipe_id',recipe.id,signal);
   if(details.some(item=>item.recipe_id!==recipe.id))throw new AssistantError('business_read_unavailable',503);
   return {...quantities(details,bomFields,recipeSource),sop_id:sop.id,sop_version:sop.version,recipe};
  },signal,recipeSource);
 },signal,source);
}

async function recordedProductionUsage(caller,job,signal,connectedRead){
 const source='/factory/production/records';
 if(!job.completed_production_id)return {source,status:'no_linked_completed_production'};
 if(!connectedRead?.(productionRead))return {source,status:'unavailable'};
 return optionalEvidence(async()=>{
  await permitted(caller,'factory_production.view',signal);
  const [run]=await rows(caller,'factory_productions',['id','job_order_id','batch_no','status','completed_at'],'id',job.completed_production_id,signal);
  if(!run)return {source,status:'missing'};
  if(run.id!==job.completed_production_id||run.job_order_id!==job.id||!run.completed_at)return {source,status:'incompatible'};
  const usage=await rows(caller,'factory_production_material_usage',['production_id',...usageFields],'production_id',run.id,signal);
  if(usage.some(item=>item.production_id!==run.id))throw new AssistantError('business_read_unavailable',503);
  return {...quantities(usage,usageFields,source),production:run};
 },signal,source);
}

// A material code is a current label joined by immutable identity. Never
// reconstruct a historical ingredient from a similarly named current recipe.
async function labelMaterials(caller,groups,signal,connectedRead){
 const raw='read_factory_raw_catalogue';
 const lines=groups.flatMap(group=>group.rows||[]);
 const ids=[...new Set(lines.map(line=>line.raw_material_id).filter(Boolean))];
 if(!ids.length||!connectedRead?.(raw))return false;
 const labels=await optionalEvidence(async()=>{
  await permitted(caller,'factory_raw_inventory.view',signal);
  const {data,error}=await caller.from('factory_raw_materials').select('id,material_code,name,name_en').in('id',ids).abortSignal(signal);
  if(error||!Array.isArray(data)||data.some(row=>!ids.includes(row.id)))return null;
  return new Map(data.map(row=>[row.id,row]));
 },signal,'/factory/raw-materials/inventory');
 if(!(labels instanceof Map)||!labels.size)return false;
 for(const line of lines){
  const material=labels.get(line.raw_material_id);
  if(material)Object.assign(line,{material_code:material.material_code,material_name:material.name_en||material.name||null});
 }
 return true;
}

export async function loadJobMaterialEvidence(caller,page,signal,connectedRead){
 if(page.total_matching!==1)return {match_status:page.total_matching?'ambiguous':'not_found'};
 const [job]=page.rows;
 const [pinned_bom,production_usage]=await Promise.all([historicalRecipe(caller,job,signal,connectedRead),recordedProductionUsage(caller,job,signal,connectedRead)]);
 const related_read_operations=[...(pinned_bom.recipe?[sopRead,recipeRead]:[]),...(production_usage.production?[productionRead]:[])];
 if(await labelMaterials(caller,[pinned_bom,production_usage],signal,connectedRead))related_read_operations.push('read_factory_raw_catalogue');
 return {job,pinned_bom,production_usage,related_read_operations,limitations:'Material labels, if available, are current names for the saved material IDs. Recipe quantities describe the saved recipe yield in recorded units. They do not establish outstanding demand. Completed production records report saved standard and actual usage separately. Missing or inaccessible evidence does not establish zero use.'};
}

export function formatJobMaterialEvidence(evidence,prompt='') {
 if(!evidence.job)return null;
 const {job,pinned_bom:bom,production_usage:usage}=evidence;
 const states={recorded:'recorded',missing:'missing',incomplete:'incomplete',denied:'unavailable under current access',
  query_failed:'read failed',unavailable:'source unavailable',incompatible:'incompatible saved version or reference',unpinned:'no saved version',
  no_linked_completed_production:'no linked completed production'};
 const label=job.job_order_no+' · '+job.product_name;
 const parts=['Pinned BOM '+states[bom.status],'production usage '+states[usage.status]];
 if(bom.recipe)parts[0]+=' ('+bom.recipe.recipe_code+' · '+bom.recipe.version+')';
 for(const row of (bom.rows||[]).slice(0,3)){
  if(row.material_code&&row.quantity_used!=null&&row.uom)parts.push('BOM '+row.material_code+' '+(row.material_name||'')+' '+row.quantity_used+' '+row.uom);
 }
 for(const row of (usage.rows||[]).slice(0,3)){
  if(row.material_code&&row.uom&&row.standard_usage!=null&&row.actual_usage!=null)parts.push(row.material_code+' standard '+row.standard_usage+' '+row.uom+', actual '+row.actual_usage+' '+row.uom);
 }
 const codes=[...prompt.matchAll(/\b(?=[a-z0-9]*\d)[a-z]{1,5}\d{1,5}\b/giu)].map(m=>m[0].toUpperCase());
 if(codes.length===1&&[bom,usage].every(group=>group.status==='recorded'&&!group.has_more&&group.rows?.length&&group.rows.every(r=>r.material_code&&r.material_code.toUpperCase()!==codes[0])))
  parts.push(codes[0]+' is not listed in the checked BOM or recorded usage for this job');
 if([bom,usage].some(group=>group.rows?.length>3))parts.push('showing up to three lines per source');
 return label+' · '+parts.join(', ')+'. '+evidence.limitations;
}
