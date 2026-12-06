const balance={role:'Current material balance and minimum',operation:'read_factory_raw_catalogue',mode:'detail',join:'Resolve the material SKU and canonical material ID. Align the recorded material unit.'};
const movements={role:'Posted raw-material events',operation:'read_factory_raw_movements',mode:'list',join:'Match material ID or SKU, batch and recorded business date. Use movement reference type and ID to identify the originating record.'};
const receipts={role:'Completed receiving line evidence',operation:'read_factory_raw_control_evidence',mode:'list',join:'Match material ID, receipt number and batch where both sources expose them. Align received date, item and UOM before comparing quantities.'};
const jobs={role:'Job order status and planned date',operation:'read_factory_job_summary',mode:'list',join:'Match job number or product SKU. Planned dates differ from manufacture or movement dates.'};
const exposure={role:'Open jobs and recorded ingredient exposure',operation:'read_factory_job_summary',mode:'open_materials',join:'Match current ingredient code on the pinned version. Check planned dates and missing pins. No outstanding quantities.'};
const pinned={role:'Job-specific pinned BOM and completed production usage',operation:'read_factory_job_summary',mode:'material_evidence',join:'Verify the exact job reference, saved SOP identity/version and its immutable recipe version. Match the recorded production by job ID and material usage by material ID and unit.'};
const bom={role:'Saved product recipe versions',operation:'read_factory_recipe_versions',mode:'list',join:'Use the product identity and the exact recipe version pinned by the job when exposed. Current recipe does not establish historical job requirements.'};
const pipeline={role:'Dated production pipeline',operation:'read_factory_operational_pipeline',join:'Use operational date and job identity; sum neither bounded stage rows nor quantities across units.'};
const lineage={role:'Finished-good batch raw material usage and receipt lineage',operation:'read_factory_batch_lineage',join:'Requires the verified finished-good batch balance ID; match usage by material, batch and receiving reference.'};
const empty='A filtered empty movement result establishes only zero matching posted events; receiving, draft work, availability and demand require their own evidence.';

// A snapshot and a register share no reservation, demand or quality-hold
// identity. Their co-occurrence cannot establish an affected job.
export function unlinkedProductionEvidence(items){
 return items.some(item=>item.capability===pipeline.operation)&&
  items.some(item=>[balance.operation,bom.operation,movements.operation].includes(item.capability));
}

export const materialBalanceAnalysis={
 title:'Factory current material balance',terms:['ingredient availability','ingredient shortages','ingredient shortage','ingredient supply','stock constraints','material availability','shortfall','factory shortage','raw ingredients','raw materials','raw material','material stock','short of','factory supplies','factory inventory issue','factory inventory','factory stock','raw material inventory','material shortage','raw material shortages','low raw stock','why are we low on','why are we short on','why did stock drop','原料短缺','bahan mentah tidak mencukupi'],
 formula:'Current recorded master balance in its stock unit; low stock is a positive balance at or below a positive recorded minimum.',
 grain:'One raw material master',dimensions:['material_sku','unit'],time_basis:'Current master snapshot',
 basis:'recorded_master_balance',dependencies:[movements,receipts,exposure,bom,pipeline,lineage],
 limitations:'No location balance, historical stock, available-to-promise or cause is established by a master balance. '+empty,
};

export const rawMovementRelationship={
 title:'Factory stock, posted movements and receiving',terms:['receipt history','raw receiving','posted usage','material movements','raw material movements','posted receipts','receiving and stock','stock history','stock movements','raw material receipts','factory receiving','factory warehouse ledger','原料出入库'],
 definition:'A posted movement records one event for one item. Receiving has a separate source with completed document/line evidence.',
 grain:'Movement event or receipt × material × batch',dimensions:['material_sku','batch','business_reference','recorded_date','unit'],
 time_basis:'Posted movement date versus recorded receiving date; compare only aligned dates.',basis:'posted_warehouse_events',
 dependencies:[movements,balance,receipts,lineage],limitations:empty,
};
export const jobRecipeRelationship={
 title:'Factory production jobs and versioned BOM',terms:['next run','next production run','planned production','production schedule','upcoming production','production impact','manufacturing jobs','production risk','production order','production constraints','production job','production jobs','job order','job orders','factory production','bom','bill of materials','recipe usage','production demand','工单配方','生产工单'],
 definition:'A job references a product and can pin a particular recipe version. A completed production or batch usage record is separate from a plan or current standard.',
 grain:'Job × finished-good SKU × pinned BOM version; actual usage by batch and material',
 dimensions:['job_reference','finished_good_sku','recipe_version','batch','material_sku','unit'],
 time_basis:'Job planned date, actual manufacture date, and recipe version are separate coordinates.',basis:'production_job_and_recipe_authorities',
 dependencies:[exposure,jobs,pinned,bom,pipeline,lineage,movements],
 limitations:'An exact job can expose historical ingredients only through an authorized, matching published SOP and recipe version. Completion usage has separate source authority. Without a verified pin, do not attribute usage or forecast demand from the current BOM.',
};
