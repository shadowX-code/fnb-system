// Analytical metadata is owned by the registered READ, alongside its projection.
const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export function matchSemanticTopic(search,terms){
 const wording=normalize(search);
 return Math.max(0,...terms.map(term=>{
  const key=normalize(term);
  return (/\p{Script=Han}/u.test(key)?wording.includes(key):(' '+wording+' ').includes(' '+key+' '))?key.length:0;
 }));
}

// Search may offer a paraphrased relationship when all distinctive owner
// terms occur out of order. This weak signal never binds arguments, selects
// an authoritative measure or grants a read.
const weakWords=new Set('a an the for by in and with was our are or of on where what why is did to how this'.split(' '));
const concepts=text=>normalize(text).split(' ').filter(word=>word.length>2&&!weakWords.has(word))
 .map(word=>word.length>4&&word.endsWith('s')?word.slice(0,-1):word);
function topicRelevance(search,terms){
 const exact=matchSemanticTopic(search,terms);
 if(exact)return exact;
 const words=new Set(concepts(search));
 // Combinations across phrases (e.g. an entity and a synonym for the
 // observation) are suggestions only. A single generic word is insufficient.
 const overlap=new Set(terms.flatMap(concepts).filter(key=>words.has(key)));
 if(overlap.size>=2)return 1;
 return terms.some(term=>{
  const keys=concepts(term);
  return keys.length>=2&&keys.every(key=>words.has(key));
 })?1:0;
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
 // Exact operation lookup is for schema recovery, not topic expansion.
 if(/^(?:read|prepare)_[a-z0-9_]+$/i.test(search.trim()))return [];
 const authorized=new Map(operations.filter(operation=>operation.kind==='READ'&&available.has(operation.id)).map(operation=>[operation.id,operation]));
 const scored=[...authorized.values()].flatMap(operation=>semanticTopics(operation).flatMap(({terms,dependencies,...topic})=>{
  const score=topicRelevance(search,terms);
  return score?[{operation,topic,dependencies,score}]:[];
 }));
 return scored.sort((a,b)=>b.score-a.score).slice(0,3).map(({operation,topic,dependencies})=>({
  ...topic,owner:operation.id,...(topic.mode&&operation.semanticModeForPrompt?.(search)===topic.mode?{requested_read:true}:{}),authority:topic.authority||operation.moduleInterface.authority,
  ...(includeSources?{source:operation.moduleInterface.source}:{}),
  // Optional relationships are useful only for the stated evidence purpose.
  // Always retain mandatory sources, including unavailable prerequisites.
  dependencies:dependencies.filter(d=>!d.whenTerms||matchSemanticTopic(search,d.whenTerms))
   .map(({operation:id,mode,whenTerms,...dependency})=>{
   const target=authorized.get(id);
   return {...dependency,available:Boolean(target),...(target?{operation:id,...(mode?{mode}:{}),...(includeSources?{source:target.moduleInterface.source}:{})}:{})};
  }),
 }));
}
