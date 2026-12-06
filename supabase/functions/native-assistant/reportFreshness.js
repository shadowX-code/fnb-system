import {evidenceItems} from './retainedEvidence.js';

// Only discard retrieval metadata. Source revisions, underlying event timestamps,
// coverage, argument values, row order, and missing vs zero remain significant.
function stable(value){
 if(Array.isArray(value))return value.map(stable);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
 return value;
}
function snapshot(item){
 const {as_of,access_scope_proof,resolved_scope,investigation,...source}=item;
 return JSON.stringify(stable(source));
}
export async function reportFreshness(turn,business,signal){
 const unknown={status:'unknown'};
 if(turn?.state!=='completed'||turn.scope_withheld||!/^(?:Business report|Continue investigation)\s*·/iu.test(turn.prompt||''))return unknown;
 const items=evidenceItems(turn.evidence);
 if(!items.length||items.length>5)return unknown;
 try{
  for(const saved of items){
   if(!saved.requested_scope||!saved.source||saved.knowledge||saved.error||!saved.access_scope_proof)return unknown;
   const current=await business.execute(saved.capability,saved.requested_scope,signal,{adaptive:true,withOutcome:true});
   if(current.no_evidence||current.error||!current.access_scope_proof||current.access_scope_proof!==saved.access_scope_proof)return unknown;
   if(snapshot(saved)!==snapshot(current))return {status:'changed'};
  }
  return {status:'unchanged'};
 }catch{return unknown;}
}

// Resolve export gates from the live permission catalog, including nested reads.
// The browser supplies only a saved turn identity, never a source or permission.
export async function reportExportAllowed(turn,caller,lookup,signal){
 const items=evidenceItems(turn?.evidence);
 if(turn?.state!=='completed'||turn.scope_withheld||!items.length||
  !/^(?:Business report|Continue investigation)\s*·/iu.test(turn.prompt||''))return false;
 try{
  const candidates=new Set();
  for(const item of items){
   for(const id of [item.capability,...item.related_read_operations||[]]){
    const op=lookup(id);
    if(op.kind!=='READ')return false;
    for(const permission of [op.permission,...op.retainedPermissions||[],...op.knowledge?.additional_permissions||[]]){
     candidates.add(permission.split('.')[0]+'.export');
    }
   }
  }
  const catalog=await caller.from('permissions').select('code').in('code',[...candidates]).abortSignal(signal);
  if(catalog.error||!Array.isArray(catalog.data))return false;
  const codes=[...new Set(['reports.export',...catalog.data.map(row=>row.code)])];
  const grants=await caller.rpc('native_assistant_permissions',{p_codes:codes}).abortSignal(signal);
  return !grants.error&&codes.every(code=>grants.data?.[code]===true);
 }catch{return false;}
}
