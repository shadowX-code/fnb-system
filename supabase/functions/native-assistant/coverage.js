import {resourceProfile} from '../_shared/assistant/resourceAnalysis.js';
import {semanticTopics} from '../_shared/assistant/semanticDiscovery.js';
import rules from '../_shared/assistant/operationalGuidance.json' with {type:'json'};
import {assistantQuery} from './business.js';

// Configuration projection only. Chat and Voice never receive this inventory.
export async function governanceCoverage(capabilities,caller,signal){
 let traces=null;
 if(caller)try{
  const {data,error}=await caller.rpc('assistant_coverage_evidence',{}).abortSignal(signal);
  if(!error&&data&&typeof data==='object'&&!Array.isArray(data))traces=data;
 }catch(error){if(signal?.aborted)throw error;}
 const reads=capabilities.filter(c=>c.kind==='READ');
 const connected=new Set(reads.filter(c=>c.connection_enabled).map(c=>c.id));
 const known=new Set(rules.flatMap(rule=>rule.modules));
 const details=Object.fromEntries(reads.map(c=>{
  const op=assistantQuery(c.id),contract=op.moduleInterface,semantics=contract.semantics;
  const topics=semanticTopics(op).map(({title,definition,grain,time_basis,formula,limitations,dependencies})=>({
   title,definition,grain,time_basis,formula,limitations,
   dependencies:dependencies.map(({operation,role,join})=>({role,join,...connected.has(operation)?{operation}:{}})),
  }));
  return [c.id,{
   resource:resourceProfile(op),authority:op.knowledge?.authority||c.label,scope:contract.scope,
   time:semantics?.time,limitations:contract.unavailable,measured:Boolean(semantics),
   metrics:Object.values(semantics?.metrics||{}).map(({definition,unit})=>({definition,unit})),
   topics,guide:[c.module_id,...c.related_module_ids||[]].filter(id=>known.has(id)),
   trace:c.availability==='connected'&&c.knowledge?.availability!=='denied'?traces?.[c.id]||null:null,
  }];
 }));
 return {details,historyAvailable:traces!==null};
}
