// Per conversational turn, shared by the SDK tool adapter and the Text model loop.
// This carries no authority. Every allowed retry still executes the canonical dispatcher.
function invocation(tool,args){
 if(tool!=='run_business_query')return {operation:tool,args};
 let inner;
 try{inner=JSON.parse(args?.arguments_json);}catch{}
 return {operation:args?.operation,args:inner};
}
export function createQueryRecovery({modelDriven=false}={}){
 const translations=new Map();
 const rejected=new Map();
 const failedSearches=new Set();
 const completed=new Set();
 const key=(id,args)=>JSON.stringify([id,Object.entries(args||{}).sort(([a],[b])=>a.localeCompare(b))]);
 return {
  pending(operation){return translations.get(operation)?.remaining===true;},
  before(tool,params){
   if(!modelDriven&&tool==='find_business_queries'&&(failedSearches.size>=2||failedSearches.has(key(tool,params))))
    return {operation:tool,error:'discovery_unresolved',query_outcome:'UNSUPPORTED',no_evidence:true,not_business_evidence:true,
     instruction:'The current source could not be verified. No records were checked. Ask a clarification or report the unresolved discovery.'};
   const {operation,args}=invocation(tool,params);
   if(!operation||!args)return null;
   const previous=rejected.get(key(operation,args));
   if(previous)return previous;
   if(modelDriven&&completed.has(key(operation,args)))return {
    already_read:true,query_outcome:'UNSUPPORTED',no_evidence:true,not_business_evidence:true,
    instruction:'Use the earlier result or change the arguments to investigate a different scope.',
   };
   if(modelDriven)return null;
   const translation=translations.get(operation);
   if(!translation)return null;
   const permitted=translation.remaining&&translation.choices.has(args.query)&&
    ['outlet_id','outlet_name'].every(k=>!args[k]||translation.scope[k].includes(args[k]));
   translation.remaining=false;
   if(permitted)return null;
   return {operation,error:'entity_ambiguous',query_outcome:'AMBIGUOUS',no_evidence:true,not_business_evidence:true,
    instruction:'Ask the user to clarify the item at this outlet. No further translation attempt is available in this turn.'};
  },
  after(tool,params,result){
   if(tool==='find_business_queries'&&result?.next_step?.kind==='refine_search')failedSearches.add(key(tool,params));
   const {operation,args}=invocation(tool,params);
   if(!operation||!args||!result)return;
   if(modelDriven&&!result.already_read)completed.add(key(operation,args));
   if(result.query_outcome==='UNAUTHORIZED'){
    rejected.set(key(operation,args),{operation,error:result.error||'business_read_denied',query_outcome:'UNAUTHORIZED',
     no_evidence:true,not_business_evidence:true,instruction:'This request is denied. Report the limitation and do not repeat this read.'});
   }
   if(result.error==='tool_arguments_invalid'&&result.validation)
    rejected.set(key(operation,args),result);
   if(result.resolution_required==='cross_language_name'&&Array.isArray(result.candidates)&&!translations.has(operation)){
    const choices=new Set(result.candidates.slice(0,20).flatMap(c=>[c.name,c.code]).filter(value=>typeof value==='string'&&value.length>0));
    translations.set(operation,{choices,scope:{outlet_id:[args.outlet_id,result.outlet?.id],
     outlet_name:[args.outlet_name,result.outlet?.name,result.outlet?.code]},remaining:true});
   }else if(result.query_outcome==='SUCCESS')translations.delete(operation);
  },
 };
}

// The same normalized request identifies a direct call and its discovery wrapper.
export function toolRequestKey(tool,args){
 const decoded=invocation(tool,args);
 const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
 return JSON.stringify([decoded.operation||tool,ordered(decoded.args??args)]);
}

// Discovery only advances an investigation when it exposes a new source.
export function toolProgressKeys(tool,args,result){
 if(result?.discovery_only)return (result.operations||[]).flatMap(row=>row.operation?[JSON.stringify(['source',row.operation])]:[]);
 if(!result||result.error||result.already_read||result.no_evidence||result.not_business_evidence)return [];
 return [result.capability&&result.requested_scope?
  toolRequestKey(result.capability,result.requested_scope):toolRequestKey(tool,args)];
}
