import {recordPageRead} from '../assistant/recordPageRead.js';
export {recipeVersionRead} from './productRecipeRead.js';

export const productionRecordRead=recordPageRead({scope:'Factory shared register under current human permission and RLS.',
 id:'read_factory_production_records',module_id:'factory_production',permission:'factory_production.view',label:'Factory production records',
 analysisRelationships:{production_quality:{
  title:'Production quality and traceability',terms:['production quality','quality control','factory compliance','production problems','production issues','traceability','quality issues','batch quality','qc failures','wastage','kawalan kualiti','质量问题','生产异常'],
  definition:'Production reports recorded batch output, wastage and QC state. Completed processing and storage have separate evidence.',
  grain:'Production run × batch',dimensions:['batch','production_date','product','unit'],time_basis:'Production, manufacturing, completion and storage dates can differ.',basis:'recorded_production',
  dependencies:[
   {operation:'read_factory_processing_control',role:'QC requirement and verification coverage',join:'Match production ID and batch. Use completion dates. Missing evidence is not a pass.'},
   {operation:'read_factory_calibration',role:'Independent equipment requirements and performed checks',join:'Match the equipment and applicable date. QC status alone cannot establish calibration.'},
   {operation:'read_factory_storage_control',role:'Completed product storage',join:'Match production identity and batch. Storage does not establish remaining stock.'},
   {operation:'read_factory_job_summary',role:'Originating production job',join:'Match saved job ID and exact reference, never the current recipe alone.'},
   {operation:'read_factory_batch_lineage',role:'Material and receipt lineage',join:'Requires the exact finished batch balance identity.'},
  ],limitations:'Do not aggregate different units or infer failure from missing inspection data.',
 }},
 source:'/factory/production/records',table:'factory_productions',dateField:'production_date',
 fields:['id','job_order_id','product_name','batch_no','status','production_date','manufacturing_date','end_date','good_output_qty','wastage_qty','uom','qc_status','verification_status','completed_at','updated_at'],
 filters:{product_name:'product_name',batch:'batch_no',status:'status',qc_status:'qc_status'},
 description:'Filter production date, exact recorded product name, batch, status or QC status. Production date, manufacturing date and end date are distinct. Outputs and wastage retain row units. Mixed units cannot be summed. For the all-time Factory summary use Production Reports.'});
export const cleaningRequirementRead=recordPageRead({scope:'Factory shared register under current human permission and RLS.',
 id:'read_factory_equipment_cleaning_requirements',module_id:'factory_mesti_equipment_cleaning',permission:'factory_mesti_equipment_cleaning.view',
 label:'Factory equipment cleaning requirements',source:'/factory/mesti/cleaning-equipment',table:'factory_mesti_equipment_cleaning_requirements',
 fields:['id','task_name','status','version_no','effective_from','effective_until','cleaning_method','recurrence_type','updated_at'],
 filters:{name:'task_name',status:'status',recurrence:'recurrence_type'},
 filterValues:{status:['active','inactive'],recurrence:['daily','weekly']},
 groupLimitation:'A requirement cannot establish completed or missed cleaning. Check dated execution records against the applicable schedule.',
 description:'Filter by exact task name, status or recurrence type. Each row retains its effective dates and version. A configured requirement does not demonstrate performed cleaning or compliance.'});
