// Analytical metadata is owned by the registered READ, alongside its projection.
const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export function matchSemanticTopic(search,terms){
 const wording=normalize(search);
 return Math.max(0,...terms.map(term=>{
  const key=normalize(term);
  return (/\p{Script=Han}/u.test(key)?wording.includes(key):(' '+wording+' ').includes(' '+key+' '))?key.length:0;
 }));
}

export function semanticTopics(operation){
 const contract=operation.moduleInterface;
 return [
  ...Object.entries(contract?.semantics?.metrics||{}).flatMap(([key,metric])=>metric.analysis?
   [{key,kind:'metric',definition:metric.definition,unit:metric.unit||metric.unit_field,...metric.analysis}]:[]),
  ...Object.entries(contract?.semantics?.analysis_relationships||{}).map(([key,relationship])=>({key,kind:'relationship',...relationship})),
 ];
}

export function discoverSemanticTopics(operations,available,search,{includeSources=true}={}){
 const authorized=new Map(operations.filter(operation=>operation.kind==='READ'&&available.has(operation.id)).map(operation=>[operation.id,operation]));
 const scored=[...authorized.values()].flatMap(operation=>semanticTopics(operation).flatMap(({terms,dependencies,...topic})=>{
  const score=matchSemanticTopic(search,terms);
  return score?[{operation,topic,dependencies,score}]:[];
 }));
 return scored.sort((a,b)=>b.score-a.score).slice(0,3).map(({operation,topic,dependencies})=>({
  ...topic,owner:operation.id,...(topic.mode&&operation.semanticModeForPrompt?.(search)===topic.mode?{requested_read:true}:{}),authority:topic.authority||operation.moduleInterface.authority,
  ...(includeSources?{source:operation.moduleInterface.source}:{}),
  dependencies:dependencies.map(({operation:id,mode,...dependency})=>{
   const target=authorized.get(id);
   return {...dependency,available:Boolean(target),...(target?{operation:id,...(mode?{mode}:{}),...(includeSources?{source:target.moduleInterface.source}:{})}:{})};
  }),
 }));
}
