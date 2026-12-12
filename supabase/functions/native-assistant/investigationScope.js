import {AssistantError} from '../_shared/assistantError.js';
import {entityKey,joinSpelledLetters,namedOutlets,outletDirectory,readBrandContext,resolveOutlet,matchBusinessEntity} from '../_shared/assistant/entityResolution.js';
import {uuid} from '../_shared/assistant/readContract.js';
import {malaysiaPeriod} from '../_shared/restaurant/assistantBusinessPeriod.js';
import {correctedOutletWording,outcomeFor} from './businessQuery.js';

const reference=/\b(?:same|that|those|there|these|them|it|continue|earlier|how about|previous|follow[- ]?up|you (?:found|reported|mentioned)|dig (?:deeper|into)|drill (?:down|into)|break (?:it|that) down|what (?:drove|about)|compar\w* (?:with|against|to)|go (?:deeper|further)|yang sama|tadi)\b|继续|繼續|刚才|剛才|上述|同一|这个|這個|那个|那個|那家|你(?:查|看|找)不到/iu;
export const isScopeFollowUp=prompt=>reference.test(prompt||'');
const populationPhrase=/\b(?:(?:company|business|organisation|organization|enterprise)[- ]wide|across (?:all |the |our )?(?:business|company|departments|organisation|organization|teams|functions)|(?:entire|whole) (?:business|company|organisation|organization))\b|全公司/iu;
export const companyScope=prompt=>populationPhrase.test(prompt);
const allOutlets=/\b(?:all|every|across)\s+(?:authorized\s+|my\s+|the\s+)*(?:outlets|branches)\b|(?:所有|全[部體体])(?:获授权|獲授權)?(?:门店|門店|分店)|semua cawangan/iu;
const relative=/\b(?:this|current|last|previous) (?:calendar )?(?:month|year)\b|\bbulan (?:ini|lepas)\b|\btahun (?:ini|lepas)\b|本月|上[个個]?月|[这這][个個]?月|[这這][个個]?年|今年|去年|本年|上年/giu;
const monthNames='january|januari|jan|february|februari|feb|march|mac|mar|april|apr|may|mei|june|jun|july|julai|jul|august|ogos|aug|september|sept|sep|october|oktober|oct|november|nov|december|disember|dec';
const months=Object.fromEntries(['jan januari','feb februari','mar mac','apr','may mei','jun','jul','aug ogo','sep','oct okt','nov','dec dis'].flatMap((names,i)=>names.split(' ').map(name=>[name,i+1])));
const dateParts=(year,month,day)=>[year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
const period=(year,month)=>month?{year,month,from:dateParts(year,month,1),to:dateParts(year,month,new Date(Date.UTC(year,month,0)).getUTCDate())}:{year,from:dateParts(year,1,1),to:dateParts(year,12,31)};
const unique=(items,key)=>[...new Map(items.map(item=>[key(item),item])).values()];
const scopeChange=/\b(?:switch to|change (?:the |my )?(?:outlet|brand|organization|period)|i meant|instead|different (?:outlet|brand|month|period))\b|更正|改[为為]|换成|換成|maksud saya/iu;
export const isScopeCorrection=prompt=>{
 const text=String(prompt||'').trim();
 return scopeChange.test(text)||correctedOutletWording(text)!==text||
  (text.length<=180&&/^\s*[a-z][\s\p{Pd},.][a-z][\s\p{Pd},.]/iu.test(text)&&joinSpelledLetters(text)!==text);
};
const whole=(utterance,value)=>Boolean(value&&(' '+entityKey(utterance)+' ').includes(' '+entityKey(value)+' '));
const unsupportedWindow=/\b(?:q[1-4]|quarter|weeks?)\b|季度|suku/iu;
const ytd=/\b(?:year[- ]to[- ]date|ytd)\b|年初至今|setakat tahun ini/iu;
const compoundCheck=/\b(?:and|also|then)\s+(?=(?:what|how|which|is|are|can|could|does|do)\b)|另外|以及|并且|並且/iu;
const comparison=/\b(?:compar\w*|versus|vs|between|prior\s+and|current\s+and|bandingkan)\b|对比|對比|比较|比較/iu;

// Convert date wording to business calendar coordinates. A lone month name
// uses an anchored year only when that year came from a verified read.
// Convert explicit month-first calendar windows to the existing ISO validation
// contract. Only the opt-in Text runner uses this input normalization.
export function normalizeCalendarWindow(text,now=new Date()){
 // A year qualifying named months is not itself the requested time window.
 const namedMonth='(?:'+monthNames+')';
 const monthList=namedMonth+'(?:\\s*(?:,|and|versus|vs\\.?|dan)\\s*'+namedMonth+')*';
 const qualified=new RegExp('\\b('+monthList+')\\s+(?:of\\s+)?(this|current|previous|last) year\\b','giu');
 text=text.replace(qualified,(_,list,relativeYear)=>{
  const year=malaysiaPeriod(/^(?:last|previous)$/iu.test(relativeYear)?'previous_year':'year',now).year;
  return list.replace(new RegExp('\\b'+namedMonth+'\\b','giu'),month=>month+' '+year);
 });
 const range=new RegExp('\\b('+monthNames+')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|through|until|[-–—])\\s*(?:('+monthNames+')\\.?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(20\\d{2})\\b','giu');
 return text.replace(range,(original,first,firstDay,last,lastDay,year)=>{
  const a=months[first.toLowerCase().slice(0,3)],b=months[(last||first).toLowerCase().slice(0,3)];
  const from=dateParts(+year,a,+firstDay),to=dateParts(+year,b,+lastDay);
  if(+firstDay<1||+lastDay<1||from>period(+year,a).to||to>period(+year,b).to||to<from)return original;
  return from+' through '+to;
 });
}

function explicitPeriods(text,anchor,now){
 const candidates=[];
 const add=(index,value)=>candidates.push({index,...value});
 const full=/\b(20\d\d)-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?\b|\b(20\d\d)\s*年\s*(1[0-2]|0?[1-9])\s*月/gu;
 const named=new RegExp('\\b('+monthNames+')\\.?\\s+(20\\d\\d)\\b','giu');
 for(const m of text.matchAll(full)){
  const year=Number(m[1]||m[4]),month=Number(m[2]||m[5]),value=period(year,month);
  add(m.index,m[3]?{...value,date:dateParts(year,month,Number(m[3]))}:value);
 }
 for(const m of text.matchAll(named)){
  const year=Number(m[2]),month=months[m[1].toLowerCase().slice(0,3)],value=period(year,month);
  const days=text.slice(0,m.index).match(/\b(?:(\d{1,2})(?:st|nd|rd|th)?\s*(?:to|through|until|[-–—])\s*)?(\d{1,2})(?:st|nd|rd|th)?\s*$/iu);
  if(!days){add(m.index,value);continue;}
  // A shared month suffix can qualify two ranges. Keep the pairs
  // intact rather than silently applying the last pair to every read.
  const earlier=days[1]&&text.slice(0,m.index-days[0].length).match(/\b(\d{1,2})\s*(?:to|through|until|[-–—])\s*(\d{1,2})\s*(?:and|vs\.?|versus|,|dan)\s*$/iu);
  for(const day of [...earlier?[earlier[1],earlier[2]]:[],days[1],days[2]].filter(Boolean)){
   const date=dateParts(year,month,Number(day));
   if(date<value.from||date>value.to)throw new AssistantError('period_scope_required',409);
   add(m.index,{...value,date});
  }
 }
 for(const m of text.matchAll(relative)){
  const year=/year|tahun|年/iu.test(m[0]),prior=/last|previous|lepas|上|去/iu.test(m[0]);
  const window=malaysiaPeriod(year?(prior?'previous_year':'year'):(prior?'previous_month':'month'),now);
  add(m.index,{...window,...year?{}:{month:Number(window.from.slice(5,7))}});
 }
 if(!candidates.length)for(const m of text.matchAll(/\b20\d\d\b/gu))add(m.index,period(Number(m[0])));
 if(anchor?.year){
  const namedOnly=new RegExp('\\b('+monthNames+')\\b(?!\\.?\\s+20\\d\\d)','giu');
  for(const m of text.matchAll(namedOnly))if(m[0].toLowerCase()!=='may'||/\bin\s*$/iu.test(text.slice(0,m.index)))
   add(m.index,period(anchor.year,months[m[1].toLowerCase().slice(0,3)]));
 }
 return unique(candidates.sort((a,b)=>a.index-b.index),row=>row.date||row.from).map(({index,...scope})=>scope);
}

function evidencePeriod(evidence){
 const s={...evidence.requested_scope,...evidence.resolved_scope};
 if(s.period?.from&&s.period?.to)return s.period;
 const raw=evidence.report?.period||evidence.closing_stock?.period||s;
 if(Number.isInteger(raw.year)&&Number.isInteger(raw.month))return period(raw.year,raw.month);
 if(typeof raw.month==='string'&&/^20\d\d-\d\d-01$/u.test(raw.month)){
  const year=Number(raw.month.slice(0,4));
  const yearWide=raw.mode?.endsWith('_year');
  return period(year,yearWide?null:Number(raw.month.slice(5,7)));
 }
 if(raw.from&&raw.to)return {from:raw.from,to:raw.to,year:Number(raw.from.slice(0,4))};
 if(Number.isInteger(raw.year))return period(raw.year);
 return null;
}

export function scopeConflict(field,expected){
 throw new AssistantError('scope_conflict',409,{scope_conflict:{field,expected}});
}

function requestPeriod(args,operation){
 if(operation.calendarMonthArgument&&args[operation.calendarMonthArgument])
  return evidencePeriod({requested_scope:{month:args[operation.calendarMonthArgument]}});
 return evidencePeriod({requested_scope:args});
}

function assertPeriod(proposed,expected){
 if(proposed&&expected&&(proposed.from!==expected.from||proposed.to!==expected.to))
  scopeConflict('period',{from:expected.from,to:expected.to});
}

function referencedMonth(prompt,evidence,base){
 if(!base||base.month||!base.year||!Array.isArray(evidence.monthly_totals)||
  !/\b(?:same|that|highest[- ]cost|highest|largest|top|you found)\b.{0,24}\bmonth\b|\bmonth\b.{0,24}\byou found\b|那[个個]?月|最高.{0,8}月/iu.test(prompt))return base;
 if(evidence.aggregate_complete!==true)return null;
 const months=evidence.monthly_totals.filter(row=>Number.isInteger(row.month)&&Number.isFinite(row.amount));
 if(months.length===1)return period(base.year,months[0].month);
 if(/\b(?:highest|largest|top)\b|最高/iu.test(prompt)){
  const highest=months.filter(row=>row.amount===Math.max(...months.map(r=>r.amount)));
  if(highest.length===1)return period(base.year,highest[0].month);
 }
 return null;
}

function previousScope(history,prompt,followContext=false){
 const turns=(history?.turns||[]).slice(-8);
 for(let i=turns.length-1;i>=0;i--){
  const turn=turns[i];
  if(turn.scope_withheld||turn.evidence?.investigation?.scope_blocked)return null;
  if(scopeChange.test(turn.prompt||'')&&(turn.state!=='completed'||turn.tool_state==='failed'||!turn.evidence))return null;
  const entries=(turn.evidence?.items||[turn.evidence]).filter(e=>e?.capability&&e.requested_scope&&
   !e.no_evidence&&!e.not_business_evidence&&!e.error&&['SUCCESS','MISSING_DATA','NO_MATCH'].includes(outcomeFor(e)));
  if(!entries.length)continue;
  const outlet=unique(entries.flatMap(e=>{
   const row=e.resolved_scope?.outlet||e.outlet||e.report?.outlet||e.closing_stock?.outlet||e.cost_trend?.outlet;
   return row?.id?[row]:[];
  }),row=>row.id);
  const brands=unique(entries.flatMap(e=>{
   const s=e.resolved_scope||e.requested_scope;
   const row=s.brand||e.knowledge?.scope||s;
   const id=row.brand_id||row.id;
   const org=row.organization_id||s.organization_id;
   return id&&org?[{id,organization_id:org}]:[];
  }),row=>row.id);
  const organizations=unique(entries.flatMap(e=>{
   const id=e.resolved_scope?.organization_id||e.requested_scope.organization_id||e.knowledge?.scope?.organization_id;
   return id?[{id}]:[];
  }),row=>row.id);
  let periods=unique(entries.flatMap(e=>{
   const value=referencedMonth(prompt,e,evidencePeriod(e));return value?[value]:[];
  }),row=>row.from+'|'+row.to);
  // An annual series plus its one evidenced drill-down is one focus,
  // not a comparison between independent periods. Do not collapse two months.
  if(periods.length===2&&outlet.length===1&&followContext&&
    !/\b(?:year|annual|annually|tahun)\b|全年|年度/iu.test(prompt)){
   const month=periods.find(p=>p.month);
   const annual=periods.find(p=>!p.month&&p.year&&p.from===dateParts(p.year,1,1)&&p.to===dateParts(p.year,12,31));
   const sameOutlet=e=>(e.resolved_scope?.outlet||e.outlet||e.report?.outlet)?.id===outlet[0].id;
   const successful=entries.filter(e=>sameOutlet(e)&&outcomeFor(e)==='SUCCESS');
   if(month&&annual&&month.year===annual.year&&month.from>=annual.from&&month.to<=annual.to&&
    successful.some(e=>evidencePeriod(e)?.from===month.from&&evidencePeriod(e)?.to===month.to)&&
    successful.some(e=>evidencePeriod(e)?.from===annual.from&&evidencePeriod(e)?.to===annual.to&&
     e.aggregate_complete===true&&e.monthly_totals?.some(row=>row.month===month.month&&Number.isFinite(row.amount))))
    periods=[month];
  }
  // An intervening current-state read has no reporting window of its own.
  // Carry a prior window only through a continuous same-outlet follow-up.
  if(followContext&&i>0&&!periods.length&&!entries.some(evidencePeriod)&&outlet.length===1&&
    !brands.length&&!organizations.length&&isScopeFollowUp(turn.prompt)&&!scopeChange.test(turn.prompt)&&
    !unsupportedWindow.test(turn.prompt)&&!ytd.test(turn.prompt)&&!explicitPeriods(turn.prompt,null,new Date()).length){
   const prior=previousScope({turns:turns.slice(0,i)},prompt,true);
   if(prior?.periods.length===1&&prior.outlets.length===1&&prior.outlets[0].id===outlet[0].id&&
    !prior.brands.length&&!prior.organizations.length)periods=prior.periods;
  }
  const owner=unique(entries,row=>row.capability);
  const measures=unique(entries.flatMap(e=>{
   const metric=e.resolved_scope?.measure||e.requested_scope?.measure;
   return metric?[{metric}]:[];
  }),row=>row.metric);
  const single=entries.length===1&&outcomeFor(entries[0])==='SUCCESS'?entries[0]:null;
  return {single,outlets:outlet,brands,organizations,periods,owner:owner.length===1?owner[0].capability:null,
   measure:measures.length===1&&owner.length===1?measures[0].metric:null,periodUnresolved:!periods.length&&entries.some(evidencePeriod)};
 }
 return null;
}

// A drill-down may narrow to a month that the current source actually
// returned for the resolved outlet. It may never expand the requested period.
function verifiedDrilldown(args,scope,evidence,outletId){
 const candidate=typeof args.month==='string'&&/^20\d\d-(?:0[1-9]|1[0-2])-01$/u.test(args.month)
  ?period(Number(args.month.slice(0,4)),Number(args.month.slice(5,7)))
  :Number.isInteger(args.year)&&Number.isInteger(args.month)&&args.month>=1&&args.month<=12?period(args.year,args.month):null;
 if(!candidate||candidate.from<scope.from||candidate.to>scope.to)return null;
 const source=evidence.some(item=>{
  const outlet=item.resolved_scope?.outlet?.id||item.outlet?.id||item.report?.outlet?.id;
  const window=evidencePeriod(item);
  if((outletId&&outlet!==outletId)||outcomeFor(item)!=='SUCCESS'||window?.year!==candidate.year)return false;
  if(window.month===candidate.month&&item.report?.financials)
   return Object.values(item.report.financials).some(value=>value.presence==='present');
  return item.aggregate_complete===true&&item.monthly_totals?.some(row=>row.month===candidate.month&&Number.isFinite(row.amount));
 });
 return source?candidate:null;
}

function namedBrands(rows,text){
 return rows.filter(row=>whole(text,row.name)||whole(text,row.code)||whole(text,row.id));
}
const supports=(properties,key)=>Object.hasOwn(properties,key);
const needsPeriod=(props,args)=>['from','to','year','month'].some(key=>props[key]&&
 (!Array.isArray(props[key].type)||!props[key].type.includes('null')||args[key]!=null));

// A turn only proposes scope. The operation must still pass its own current
// human authorization and source validation on every read.
export function createInvestigationScope(prompt,{history,caller,signal,now=new Date()}){
 const wording=correctedOutletWording(prompt);
 const follow=isScopeFollowUp(wording);
 const freshPopulation=/\b(?:rank|compare|group|review)\s+(?:all|our|the company.s)\b/iu.test(wording)&&
  !/\b(?:same|that|this|previous|earlier|selected)\s+(?:company|brand|outlet|branch|location|workplace|period|month|team|department)\b/iu.test(wording);
 // "Rank them" often refers to risks in this sentence. Keep an earlier
 // time window only when the company review itself refers to that window.
 const populationReview=companyScope(wording)&&!/\b(?:(?:same|that|previous|earlier) (?:month|period|year|quarter|week|window)|continue|as before|follow[- ]?up)\b/iu.test(wording);
 let saved,outlets,brands;
 const correction=isScopeCorrection(prompt);
 const sameEntity=/\b(?:same|that) (?:outlet|branch|brand|organization)\b|同一(?:家|门店|門店|品牌)|cawangan yang sama/iu.test(prompt);
 const prior=()=>saved??=Promise.resolve(history?.()).then(snapshot=>{
  if(populationReview||correction&&!sameEntity)return null;
  const previous=previousScope(snapshot,wording,follow);
  return correction&&previous?{...previous,periods:[],single:null,measure:null}:previous;
 });
 const priorRequestedPeriods=async()=>{
  const preceding=(await history?.())?.turns?.at(-1);
  return preceding?.scope_withheld||!preceding?.prompt?[]:explicitPeriods(preceding.prompt,null,now);
 };
 const singleRequestScope=()=>!comparison.test(wording)&&!compoundCheck.test(wording)&&explicitPeriods(wording,null,now).length<=1;
 const outletRows=()=>outlets??=outletDirectory(caller,signal);
 const brandContext=()=>brands??=readBrandContext(caller,signal,{organizationNames:true});
 async function checkDirectoryIdentity(operation,args,text,currentEvidence){
  if(!operation.directoryIdentity||operation.id==='read_outlet_directory')return;
  for(const field of ['name','code']){
   const value=args[field];
   if(typeof value!=='string'||!value.trim())continue;
   const cue=field==='name'?['named','called','name is','bernama']:['code','code is','kod'];
   if(cue.some(prefix=>whole(text,prefix+' '+value))&&
    !['outlet','branch','cawangan'].some(entity=>cue.some(prefix=>whole(text,entity+' '+prefix+' '+value))))continue;
   const recent=currentEvidence.flatMap(item=>item.resolved_scope?.outlet?[item.resolved_scope.outlet]:[]);
   const remembered=recent.length?recent:(await prior())?.outlets||[];
   const directory=whole(text,value)?await outletRows().catch(error=>{
    if(['business_read_denied','business_read_unavailable','entity_scope_required'].includes(error.code))return [];
    throw error;
   }):[];
   if([...remembered,...directory].some(outlet=>[outlet.name,outlet.code].some(name=>entityKey(name)===entityKey(value))))
    scopeConflict(field,{[field]:null});
  }
 }
 function canonicalOutletArguments(result,directory){
  if(typeof result.outlet_id!=='string'||new RegExp(uuid.pattern).test(result.outlet_id))return;
  const matches=directory.filter(outlet=>entityKey(outlet.code)===entityKey(joinSpelledLetters(result.outlet_id)));
  if(matches.length===1)result.outlet_id=matches[0].id;
 }
 // A resource may declare the same month and brand population as its owning workspace.
 async function bindWorkspace(args,text){
  const directory=await brandContext();
  const retained=(follow||sameEntity)&&!correction?await prior():null;
  const named=namedBrands(directory.brands,text);
  const supplied=typeof args.brand_name==='string'?args.brand_name.trim():null;
  if(args.brand_name!=null&&(!supplied||supplied.length>120))throw new AssistantError('tool_arguments_invalid',400);
  const exactBrands=supplied?directory.brands.filter(row=>
   [row.name,row.code].some(value=>entityKey(value)===entityKey(supplied))):[];
  if(exactBrands.length>1&&!args.brand_id)throw new AssistantError('entity_ambiguous',409);
  const brandByName=exactBrands.find(row=>row.id===args.brand_id)||exactBrands[0]||
   (supplied&&whole(text,supplied)?matchBusinessEntity(directory.brands,supplied):null);
  const proposed=directory.brands.find(row=>row.id===args.brand_id)||brandByName;
  if(args.brand_id&&!directory.brands.some(row=>row.id===args.brand_id))throw new AssistantError('business_read_denied',403);
  if(supplied&&!brandByName){
   if(named.length===1)scopeConflict('brand',{brand_name:named[0].name});
   throw new AssistantError('entity_unresolved',409);
  }
  if(args.brand_id&&brandByName&&args.brand_id!==brandByName.id)scopeConflict('brand',{brand_name:brandByName.name});
  const allBrands=/\b(?:all|every) (?:authorized |authorised )?brands\b|所有品牌|全部品牌|semua jenama/iu.test(text);
  if(allBrands&&proposed)scopeConflict('brand',{brand_id:null});
  const brand=allBrands?null:named.length===1?named[0]:proposed||
   (retained?.brands.length===1?directory.brands.find(row=>row.id===retained.brands[0].id):null);
  if(proposed&&named.length&&!named.some(row=>row.id===proposed.id))scopeConflict('brand',{brand_name:named[0].name});
  if(named.length>1&&!proposed&&!allBrands)throw new AssistantError('entity_ambiguous',409);
  const organizations=directory.organizations.filter(row=>whole(text,row.id)||whole(text,row.name));
  if(args.organization_id&&!directory.organizations.some(row=>row.id===args.organization_id))throw new AssistantError('business_read_denied',403);
  if(organizations.length>1)throw new AssistantError('entity_ambiguous',409);
  const orgId=organizations[0]?.id||brand?.organization_id||args.organization_id||
   (retained?.organizations.length===1?retained.organizations[0].id:null)||directory.organizations[0]?.id;
  const organization=directory.organizations.find(row=>row.id===orgId);
  if(!organization)throw new AssistantError('entity_scope_required',409);
  if(brand&&brand.organization_id!==organization.id||args.organization_id&&args.organization_id!==organization.id)
   scopeConflict('organization',{organization_name:organization.name});
  const priorWindow=retained?.periods.length===1?retained.periods[0]:null;
  const windows=explicitPeriods(text,priorWindow,now);
  const fallback=malaysiaPeriod('month',now);
  if(unsupportedWindow.test(text)||ytd.test(text)||windows.some(value=>!value.month||value.date&&value.date!==value.from))throw new AssistantError('period_scope_required',409);
  const window=windows.length===1?windows[0]:windows.length>1?windows.find(value=>value.from===args.month):
   priorWindow?.month&&/\b(?:same|that|previous|earlier) (?:month|period)\b|同一[个月份]|那[个月份]/iu.test(text)?priorWindow:
   period(fallback.year,Number(fallback.from.slice(5,7)));
  if(!window)throw new AssistantError('period_scope_required',409);
  if(args.month&&args.month!==window.from)scopeConflict('period',{from:window.from,to:window.to});
  const {brand_name,...result}=args;
  return {args:{...result,organization_id:organization.id,brand_id:brand?.id??null,month:window.from},
   resolved:{organization_id:organization.id,organization_name:organization.name,period:window,
    ...(brand?{brand:{id:brand.id,name:brand.name,organization_id:organization.id}}:{brand_population:'authorized_brands'})}};
 }
 const describe=async()=>{
  const scope=await prior();
  if(!scope)return null;
  const {outlets,brands,organizations,periods,owner,measure}=scope;
  return {outlets:outlets.map(({name,code})=>({name,code})),brands:brands.length,organizations:organizations.length,
   periods:periods.map(({from,to})=>({from,to})),owner,measure};
 };
 return {
  describe,
  requestedPeriods:()=>explicitPeriods(wording,null,now),
  // Exact source reads can bind only the outlet named in this turn and whole
  // calendar months. They never borrow an outlet or period from history.
  async namedMonthlyScope(){
   if(allOutlets.test(wording)||unsupportedWindow.test(wording)||ytd.test(wording)||
      /\b(?:between|since|through|until|from .{1,40} to)\b/iu.test(wording))return null;
   const windows=explicitPeriods(wording,null,now);
   if(windows.length<1||windows.length>2||windows.some(window=>!window.month||window.date&&window.date!==window.from))return null;
   const directory=await outletRows();
   const named=namedOutlets(directory,wording);
   if(named.length!==1)throw new AssistantError('entity_scope_required',409);
   return {outlet:named[0],windows};
  },
  // Voice keeps model filters. Resolve aliases only to the same canonical
  // identity, and reject contradictions with explicitly stated scope.
  async validate(operation,args,{currentEvidence=[]}={}){
   if(operation.workspaceMonthScope)return bindWorkspace(args,wording);
   const result={...args},resolved={};
   const fields=operation.tool.parameters.properties;
   await checkDirectoryIdentity(operation,result,wording,currentEvidence);
   if(operation.id==='read_outlet_directory'&&(args.name||args.code)){
    const [named,other]=namedOutlets(await outletRows(),wording);
    if(named&&!other&&(args.name&&entityKey(joinSpelledLetters(args.name))!==entityKey(named.name)||
      args.code&&entityKey(joinSpelledLetters(args.code))!==entityKey(named.code)))
     scopeConflict('outlet',{outlet_name:named.name,outlet_code:named.code});
   }
   if(fields.outlet_id&&(args.outlet_id||args.outlet_name)){
    const directory=await outletRows();
    canonicalOutletArguments(result,directory);
    const named=namedOutlets(directory,wording);
    const priorOutlets=!named.length&&sameEntity&&!correction?(await prior())?.outlets||[]:[];
    const expected=named.length?named:priorOutlets.filter(row=>directory.some(value=>value.id===row.id));
    const expectedName=expected.length===1?{outlet_name:expected[0].name,outlet_code:expected[0].code}:{};
    // A guessed ID must not turn an authorized named scope into an access denial.
    if(expected.length===1&&result.outlet_id&&result.outlet_id!==expected[0].id)
     scopeConflict('outlet',expectedName);
    let outlet;
    try{outlet=await resolveOutlet(caller,result,signal);}
    catch(error){
     if(expected.length===1&&['entity_ambiguous','entity_unresolved'].includes(error.code))scopeConflict('outlet',expectedName);
     throw error;
    }
    if(!outlet&&expected.length===1)scopeConflict('outlet',expectedName);
    if(!outlet)throw new AssistantError('entity_unresolved',409);
    if(result.outlet_id&&result.outlet_id!==outlet.id||expected.length&&!expected.some(row=>row.id===outlet.id))
     scopeConflict('outlet',expectedName);
    result.outlet_id=outlet.id;
    if(supports(fields,'outlet_name'))result.outlet_name=null;
    else delete result.outlet_name;
    resolved.outlet=outlet;
   }
   if(fields.outlet_id&&!supports(fields,'outlet_name')&&result.outlet_name===null)delete result.outlet_name;
   if(fields.brand_id||fields.organization_id){
    const directory=await brandContext();
    const brands=namedBrands(directory.brands,wording);
    const organization=directory.organizations.find(row=>whole(wording,row.id)||whole(wording,row.name));
    if(brands.length===1&&args.brand_id&&args.brand_id!==brands[0].id)
     scopeConflict('brand',{brand_name:brands[0].name});
    if(organization&&args.organization_id&&args.organization_id!==organization.id)
     scopeConflict('organization',{organization_name:organization.name});
   }
   const proposed=requestPeriod(result,operation);
   const originalPeriods=correction?await priorRequestedPeriods():[];
   let expected=explicitPeriods(wording,originalPeriods.length===1?originalPeriods[0]:null,now);
   if(!expected.length&&operation.yearlyPeriods&&ytd.test(wording))expected=[malaysiaPeriod('year',now)];
   if(!expected.length)expected=originalPeriods;
   if(proposed&&operation.yearlyPeriods&&expected.length>1&&!expected.some(window=>window.from===proposed.from&&window.to===proposed.to))
    throw new AssistantError('period_scope_required',409);
   if(proposed&&expected.length===1&&!expected[0].date)assertPeriod(proposed,expected[0]);
   if(proposed&&expected.length===2&&expected.every(row=>row.date)&&fields.from&&fields.to)
    assertPeriod(proposed,{from:expected[0].date,to:expected[1].date});
   if(proposed)resolved.period=proposed;
   if(result.measure!=null)resolved.measure=result.measure;
   return {args:result,resolved};
  },
  // Required single-month contracts cannot establish a year. Offer them
  // again after a result supplies an authorized month for a drill-down.
  permitsInitialRead(operation){
   const windows=explicitPeriods(wording,null,now);
   const fields=operation.tool.parameters.properties;
   if(windows.length!==1||windows[0].month||!fields.month)return true;
   return Boolean(operation.annualMode||fields.year&&fields.month.type.includes('null'));
  },
  singleRequestScope,
  async singleWorkspaceScope(){
   return singleRequestScope()&&namedBrands((await brandContext()).brands,wording).length<=1;
  },
  async comparisonOutlets(){
   if(!/\b(?:both|each) (?:of (?:the |these )?)?(?:named |these |the )?(?:outlets|branches)\b|\bfor each outlet\b|两个门店|兩個門店|kedua-dua cawangan/iu.test(wording))
    return [];
   const named=namedOutlets(await outletRows().catch(error=>{
    if(['business_read_denied','business_read_unavailable','entity_scope_required'].includes(error.code))return [];
    throw error;
   }),wording);
   return named.length>=2&&named.length<=12?named:[];
  },
  async missingOutlets(evidence){
   if(!outlets||!evidence.length)return [];
   const requested=namedOutlets(await outlets,wording);
   if(requested.length<2)return [];
   const covered=new Set(evidence.flatMap(item=>[
    item.resolved_scope?.outlet?.id,item.report?.outlet?.id,item.outlet?.id,
    ...(item.by_outlet||[]).map(row=>row.outlet?.id),
   ]).filter(Boolean));
   return covered.size?requested.filter(row=>!covered.has(row.id)).map(row=>row.name):[];
  },
  async bind(operation,args,text=wording,{preset=false,hasPlan=false,currentEvidence=[],adaptive=false}={}){
   if(operation.workspaceMonthScope&&!preset)return bindWorkspace(args,text);
   const properties=operation.tool.parameters.properties;
   const result={...args};
   if(!preset)await checkDirectoryIdentity(operation,result,text,currentEvidence);
   const current=currentEvidence.length?previousScope({turns:[{evidence:{items:currentEvidence}}]},text):null;
   const retained=follow?await prior():null;
   const scope=adaptive&&current?.periods.length===1&&(current?.outlets.length===1||!properties.outlet_id)?current:
    current?.owner&&!retained?current:retained;
   if(adaptive&&!preset&&operation.bindNamedScope){
    const binding=await operation.bindNamedScope(caller,text,signal);
    for(const [field,value] of Object.entries(binding||{})){
     if(result[field]!=null&&result[field]!==value)scopeConflict(field,{});
    }
    Object.assign(result,binding);
   }
   if(adaptive&&!preset&&operation.populationSummary&&(populationReview||freshPopulation||!follow&&/\b(?:group(?:ed)? by|rank|most common)\b/iu.test(text)&&!scopeChange.test(text))){
    // An unrelated prior topic or an invented filter cannot narrow a population review.
    for(const key of operation.populationFilters||[])if(!whole(text.replace(populationPhrase,' '),String(result[key]||'').replaceAll('_',' ')))result[key]=null;
    if(!explicitPeriods(text,null,now).length&&properties.from?.type.includes('null')&&properties.to?.type.includes('null')){
     result.from=null;result.to=null;
    }
    if((populationReview||freshPopulation)&&operation.populationArguments)Object.assign(result,operation.populationArguments(result,text));
   }
   const onePeriod=scope?.periods.length===1?scope.periods[0]:null;
   let resolved={};
   if(properties.outlet_id&&!preset){
    const directory=await outletRows();
    canonicalOutletArguments(result,directory);
    const named=namedOutlets(directory,text);
    const priorOutlets=scope?.outlets.filter(prev=>directory.some(row=>row.id===prev.id))||[];
    const proposedName=entityKey(joinSpelledLetters(result.outlet_name));
    const proposed=directory.find(row=>proposedName?
     [row.name,row.code].some(value=>entityKey(value)===proposedName):row.id===result.outlet_id);
    if(correction&&result.outlet_name&&!proposed&&!named.length)throw new AssistantError('entity_scope_required',409);
    const chosen=named.length===1?named[0]:named.find(row=>row.id===proposed?.id)||
     (!named.length&&proposed&&whole(text,proposed.id)?proposed:null);
    if(!proposed&&result.outlet_name&&whole(text,result.outlet_name)&&named.length)
     throw new AssistantError('entity_unresolved',409);
    const sameOutlet=/\b(?:same|that|this) (?:outlet|branch)\b|同一家|同一门店|同一門店|cawangan yang sama/iu.test(text);
    const changed=!sameOutlet&&(scopeChange.test(text)||correctedOutletWording(prompt)!==String(prompt||'').trim())||
     result.outlet_name&&whole(text,result.outlet_name)||result.outlet_id&&whole(text,result.outlet_id);
    const optionalPopulation=adaptive&&operation.populationSummary&&!named.length&&properties.outlet_id.type.includes('null')&&
     (freshPopulation||!follow&&!result.outlet_name&&!result.outlet_id&&!retained?.outlets.length);
    const population=optionalPopulation||allOutlets.test(text)||adaptive&&companyScope(text)||adaptive&&/\b(?:which (?:outlets|branches)|outlet performance|company[- ]wide|the company|our company|whole business|entire business|all locations|all sites)\b|全公司|所有分店|(?:哪(?:一)?[个個家間间]|哪些)(?:门店|門店|分店)/iu.test(text);
    if(population&&!named.length&&proposed&&adaptive&&result.measure!=='outlet_review'&&
     currentEvidence.some(item=>item.by_outlet?.some(row=>row.outlet?.id===proposed.id&&row.status==='complete'))){
     result.outlet_id=proposed.id;
     if(supports(properties,'outlet_name'))result.outlet_name=null;
     else delete result.outlet_name;
     resolved.outlet=proposed;
    }else if(population&&!named.length){
     if(!properties.outlet_id.type.includes('null'))throw new AssistantError('entity_scope_required',409);
     result.outlet_id=null;
     if(supports(properties,'outlet_name'))result.outlet_name=null;
     else delete result.outlet_name;
     if(supports(properties,'outlet_scope')){result.outlet_scope='each_outlet';result.outlet_names=[];}
    }else if(!named.length&&!changed&&retained?.outlets.length>1&&follow&&proposed&&retained.outlets.some(o=>o.id===proposed.id)){
     result.outlet_id=proposed.id;
     if(supports(properties,'outlet_name'))result.outlet_name=null;
     else delete result.outlet_name;
     resolved.outlet=proposed;
    }else if(chosen||!named.length&&!changed&&priorOutlets.length===1){
     const outlet=chosen||priorOutlets[0];
     if((result.outlet_id&&result.outlet_id!==outlet.id)||(proposed&&proposed.id!==outlet.id))
      scopeConflict('outlet',{outlet_name:outlet.name});
     result.outlet_id=outlet.id;
     if(supports(properties,'outlet_name'))result.outlet_name=null;
     else delete result.outlet_name;
     resolved.outlet=outlet;
    }else if(named.length||scope?.outlets.length&&!allOutlets.test(text)){
     throw new AssistantError('entity_scope_required',409);
    }else if(result.outlet_id||result.outlet_name){
     // An exact current utterance name still goes through the owning resolver.
     if(correction&&!proposed)throw new AssistantError('entity_scope_required',409);
     if(!result.outlet_name||!whole(text,result.outlet_name))throw new AssistantError('entity_unresolved',409);
    }else if(!allOutlets.test(text)&&!(hasPlan&&result.outlet_scope==='each_outlet')&&operation.kind==='READ'){
     throw new AssistantError('entity_scope_required',409);
    }
   }
   if((properties.brand_id||properties.organization_id)&&!preset){
    const directory=await brandContext();
    const named=namedBrands(directory.brands,text);
    const explicitOrg=directory.organizations.find(row=>whole(text,row.id)||whole(text,row.name));
    const matchingBrand=named.find(row=>row.id===result.brand_id)||named.find(row=>entityKey(row.name)===entityKey(result.brand_name));
    const explicitBrand=result.brand_name&&whole(text,result.brand_name)||result.brand_id&&whole(text,result.brand_id);
    const brand=named.length===1?named[0]:matchingBrand||
     (!named.length&&!explicitOrg&&!explicitBrand&&!scopeChange.test(text)&&scope?.brands.length===1?directory.brands.find(row=>row.id===scope.brands[0].id):null);
    if(properties.brand_id){
     if(!brand||explicitOrg&&brand.organization_id!==explicitOrg.id)throw new AssistantError(named.length>1?'entity_ambiguous':'entity_unresolved',409);
     if(result.brand_id&&result.brand_id!==brand.id)scopeConflict('brand',{brand_name:brand.name});
     result.brand_id=brand.id;
     if(supports(properties,'brand_name'))result.brand_name=null;
     else delete result.brand_name;
     resolved.brand={id:brand.id,name:brand.name,organization_id:brand.organization_id};
    }
    if(properties.organization_id){
     const organization=explicitOrg?.id||brand?.organization_id||
      (!scopeChange.test(text)&&scope?.organizations.length===1&&directory.organizations.some(row=>row.id===scope.organizations[0].id)?scope.organizations[0].id:null);
     if(!organization)throw new AssistantError('entity_scope_required',409);
     if(result.organization_id&&result.organization_id!==organization)scopeConflict('organization',{});
     result.organization_id=organization;
     resolved.organization_id=organization;
    }
   }
   const originalPeriods=correction&&!preset?await priorRequestedPeriods():[];
   const userWindow=originalPeriods.length===1?originalPeriods[0]:null;
   const explicit=!preset?explicitPeriods(text,onePeriod||userWindow,now):[];
   // Dates on an independently identified document or its linked postings
   // must not be borrowed from an unrelated earlier period.
   const referenced=adaptive&&!explicit.length&&!follow&&(operation.independentReference?.(result,text)||
    currentEvidence.some(e=>e.requested_scope?.reference&&whole(text,e.requested_scope.reference)&&
     !e.resolved_scope?.period&&e.requested_scope.reference===result.reference));
   if(referenced&&properties.from?.type.includes('null')&&properties.to?.type.includes('null')){
    result.from=null;result.to=null;
   }
   if(adaptive&&properties.operational_date&&!preset){
    const exact=explicit.filter(value=>value.date);
    const today=!explicit.length&&!unsupportedWindow.test(text)&&!ytd.test(text)&&/\b(?:today|current|upcoming|next (?:production )?run|hari ini|semasa)\b|今天|当前|即将/iu.test(text)?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(now):null;
    const date=exact.length===1?exact[0].date:today;
    if(!date)throw new AssistantError('period_scope_required',409);
    result.operational_date=date;
    resolved.period={from:date,to:date,year:Number(date.slice(0,4))};
   }
   if(adaptive&&!preset&&operation.calendarMonthArgument){
    const months=explicit.length?explicit:follow&&onePeriod?[onePeriod]:[];
    if(months.length!==1||!months[0].month||months[0].date)throw new AssistantError('period_scope_required',409);
    result[operation.calendarMonthArgument]=months[0].from;
    resolved.period=months[0];
   }
   if(adaptive&&!preset&&properties.effective_on&&explicit.some(p=>p.date)){
    if(explicit.length!==1)throw new AssistantError('period_scope_required',409);
    result.effective_on=explicit[0].date;
   }
   if(!preset&&operation.acceptsPeriod?.(result)!==false&&(needsPeriod(properties,result)||explicit.length&&['year','month','from','to'].some(key=>properties[key])||
    properties.from&&properties.to&&follow&&onePeriod)){
    if((unsupportedWindow.test(text)||!operation.yearlyPeriods&&ytd.test(text))&&!explicit.some(row=>row.date))throw new AssistantError('period_scope_required',409);
    const explicitMonths=explicit.filter(row=>row.month);
    let dateRange=explicit.filter(row=>row.date);
    if(adaptive&&dateRange.length===4&&explicit.length===4&&properties.from&&properties.to&&comparison.test(text)){
     const pairs=[dateRange.slice(0,2),dateRange.slice(2)];
     const selectedRange=pairs.find(([start,end])=>start.date===result.from&&end.date===result.to);
     if(!selectedRange||pairs.some(([start,end])=>start.date>end.date))throw new AssistantError('period_scope_required',409);
     dateRange=selectedRange;
    }
    const monthly=properties.month&&(properties.month.type==='number'||Array.isArray(properties.month.type)&&properties.month.type.includes('number'));
    const inferredCurrentYear=!follow&&!explicit.length&&result.mode?.endsWith('_year')&&
     /\b(?:current|latest|most recent|monthly|by month|each month)\b|按月|逐月|bulanan/iu.test(text);
    const recent=adaptive&&!explicit.length&&!follow&&/\b(?:recent|recently|most recent)\b|近期|最近|terkini/iu.test(text);
    const latest=recent?malaysiaPeriod('previous_month',now):null;
    const available=explicit.length?explicit:operation.yearlyPeriods&&ytd.test(text)?[malaysiaPeriod('year',now)]:correction?originalPeriods:latest?[{...latest,month:Number(latest.from.slice(5,7)),basis:'last completed calendar month'}]:inferredCurrentYear?[malaysiaPeriod('year',now)]:scope?.periods||[];
    let selected=available.length===1?available[0]:null;
    if(adaptive&&explicitMonths.length===2&&!dateRange.length&&!properties.compare_month){
     selected=explicitMonths.find(p=>result.month===p.from||result.month===p.month&&result.year===p.year||
      result.from===p.from&&result.to===p.to)||null;
    }
    if(operation.yearlyPeriods&&available.length>1&&available.every(window=>!window.month))selected=available.find(window=>window.year===result.year)||null;
    if(adaptive&&selected&&!selected.month&&!operation.yearlyPeriods&&properties.month&&!String(result.mode||'').endsWith('_year'))
     selected=verifiedDrilldown(result,selected,currentEvidence,result.outlet_id)||selected;
    if(dateRange.length>2||dateRange.length&&(!properties.from||!properties.to)&&dateRange.length>1)
     throw new AssistantError('period_scope_required',409);
    if(properties.from&&properties.to&&dateRange.length&&dateRange.length<=2){
     if(dateRange.length===1&&/\b(?:from|since|until|through|before|after)\s+20\d\d-/iu.test(text))
      throw new AssistantError('period_scope_required',409);
     result.from=dateRange[0].date;
     result.to=dateRange.at(-1).date;
     resolved.period={from:result.from,to:result.to,year:Number(result.from.slice(0,4))};
    }else if(monthly&&explicitMonths.length===2&&properties.compare_month){
     const [before,after]=explicitMonths.toSorted((a,b)=>a.from.localeCompare(b.from));
     result.year=after.year;result.month=after.month;result.compare_year=before.year;result.compare_month=before.month;
     resolved={...resolved,period:after,comparison_period:before};
    }else if(available.length>1&&!selected){
     throw new AssistantError('period_scope_required',409);
    }else if(selected){
     if(properties.year)result.year=selected.year;
     if(monthly){
      if(!selected.month&&!operation.yearlyPeriods)throw new AssistantError('period_scope_required',409);
      result.month=selected.month??null;
      if(properties.compare_month){
       const comparison=operation.relativeComparison?.(result,text,selected);
       result.compare_month=comparison?.month??null;
       result.compare_year=comparison?.year??null;
       if(comparison)resolved.comparison_period=period(comparison.year,comparison.month);
      }
     }else if(properties.month){
      if(!selected.month&&operation.annualMode&&adaptive)result.mode=operation.annualMode;
      const annualField=!selected.month&&properties.year&&properties.month.type.includes('null');
      if(!selected.month&&!annualField&&(!operation.annualMode||result.mode!==operation.annualMode))
       throw new AssistantError('period_scope_required',409);
      if(selected.month&&!comparison.test(text)&&result.mode?.endsWith('_year')&&properties.mode?.enum?.includes('supplier_month'))
       scopeConflict('period',{from:selected.from,to:selected.to});
      result.month=annualField?null:selected.month?selected.from:dateParts(selected.year,1,1);
     }
     if(properties.from&&properties.to){result.from=selected.from;result.to=selected.to;}
     resolved.period=selected;
    }else if(follow||scope?.periodUnresolved||/\b(?:recent|latest|most recent)\b/iu.test(text)){
     if(follow||result.from||result.to||result.year||result.month)throw new AssistantError('period_scope_required',409);
    }else if(adaptive||properties.outlet_id||properties.brand_id){
     // Date coordinates invented by the provider are not business context.
     throw new AssistantError('period_scope_required',409);
    }
   }
   if(!preset&&resolved.period&&resolved.period.from&&resolved.period.to&&
    // Four dates allow intentional reads of each individually requested window.
    explicit.length<=2)assertPeriod(requestPeriod(args,operation),resolved.period);
   if(!preset&&scope?.owner===operation.id&&scope.measure&&properties.measure&&result.measure==null&&
    !operation.explicitMeasure?.(text))result.measure=scope.measure;
   if(adaptive&&!preset&&follow&&!scopeChange.test(text)&&scope?.single?.capability===operation.id&&operation.followUpArguments)
    Object.assign(result,operation.followUpArguments(scope.single,text));
   if(adaptive&&!preset&&operation.boundArguments)Object.assign(result,operation.boundArguments(result,text,resolved));
   if(properties.measure&&result.measure!=null)resolved.measure=result.measure;
   return {args:result,resolved};
  },
 };
}
