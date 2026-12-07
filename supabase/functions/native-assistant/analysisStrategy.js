import {asksForAnalysis} from './businessQuery.js';
import {businessResultForAnswer} from '../_shared/assistant/answerComposition.js';

// These prefixes select presentation and effort only. They cannot select a
// provider, grant access, bypass admission or supply trusted business scope.
const prefix=/^(Quick|Standard|Deep|Business report|Continue investigation)\s*·\s*/iu;
export function objectiveText(value){
 return String(value||'').trim().replace(prefix,'')
  .replace(/^(?:(?:live )?(?:certification|test|question|case|prompt)\s+)?Q\d{1,3}[.):]\s+(?=[\p{L}])/iu,'').trim();
}
export function analysisStrategy(prompt,followUp=false){
 const explicit=prefix.exec(prompt.trim())?.[1].toLowerCase();
 if(explicit==='business report'||/\b(?:generate|prepare|create|write|produce)\b.{0,40}\breport\b|生成.{0,8}报告|sediakan laporan/iu.test(prompt))return 'report';
 if(explicit==='continue investigation')return 'deep';
 if(explicit)return explicit;
 if(/\b(?:cross[- ]domain|trac(?:e|ing)|reconcil\w*|what explains|largest (?:cost|contribution)|across (?:the )?(?:company|departments|outlets)|management review|supporting (?:records|evidence)|underlying|root causes?|alternative explanations?|company.{0,12}performance|risks?\b.+\band\b)\b|综合分析|跨部门|merentas/iu.test(prompt))return 'deep';
 if(asksForAnalysis(prompt)||/\b(?:group(?:ed)?\b.{0,90}\bby|rank(?:ing)?|break down|most common|highest|lowest|assess|compare|contrast|evaluat\w*|diagnos\w*|explain|risks?|issues?|exposure|anomal\w*|trends?|prioriti[sz]e|management attention|performance|shortages?|more profitable|breakdown|review|what evidence|could affect|kesan|risiko|prestasi|siasat|nilai prestasi)\b|评估|評估|调查|調查|排名|(?:赚|賺|亏|虧)最多|最(?:赚|賺)钱|最(?:赚|賺)錢|最高|最低|风险|風險|隐患|异常|趨勢|趋势|短缺/iu.test(prompt))return 'standard';
 return followUp&&/\b(?:that|those|these|further|more|other|them|it|same|instead|continue|earlier|again|deeper|verify|what about|how about|yang sama|teruskan)\b|再查|继续|繼續|刚才|上述/iu.test(prompt)?'standard':'quick';
}
export const depthLimits={
 quick:{output:700,workMs:18000},standard:{output:1050,workMs:23000},
 deep:{output:1150,workMs:29000},report:{output:1150,workMs:29000},
};

// Human-readable, lossless field names and enums. The dispatcher still
// validates against the full schema and returns precise correction hints.
export function signature({operation,parameters,description},detail=true){
 const fields=Object.entries(parameters.properties).map(([name,s])=>{
  const type=s.enum?.join('|')||s.items&&'array of '+(s.items.type||'values')||[s.type].flat().filter(t=>t!=='null').join('|');
  const hint=detail&&s.description&&(!s.enum||['mode','measure'].includes(name))?s.description.slice(0,120):'';
  return name+':'+type+(s.type?.includes('null')||s.nullable?'?':'')+(hint?' '+hint:'');
 });
 return {operation,fields:fields.join(', '),...(detail?{use:description?.slice(0,210)}:{})};
}
export function topicBrief({key,owner,requested_read,mode,basis,formula,limitations,dependencies=[]}){
 return {key,owner,mode,basis,requested_read,formula,limitations,
  dependencies:dependencies.map(({role,operation,mode,join})=>({role,join:join?.slice(0,72),operation:operation||'unavailable',mode}))};
}
export function compactResult(value,prompt){
 const result=businessResultForAnswer(value,prompt);
 if(!value?.capability||value.knowledge||value.no_evidence)return result;
 const {version,as_of,query_domain,query_outcome,pageable,source,related_read_operations,...facts}=result;
 if(facts.outlet_coverage&&facts.by_outlet?.length>5){
  return {...facts,by_outlet:facts.by_outlet.slice(0,5),sampled_outlets:true};
 }
 return facts;
}
export function observation(item,index,prompt){
 const facts=compactResult(item,prompt);
 // Only repeat a small sample on later decisions. Never reduce saved evidence.
 const {rows,...rest}=facts;
 return {...rest,evidence_id:index+1,...(Array.isArray(rows)?{rows:rows.slice(0,3),sampled:rows.length>3}:{})};
}
