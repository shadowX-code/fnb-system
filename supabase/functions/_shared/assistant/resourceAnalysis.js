// These are scalar categories, never a list of allowed SQL identifiers. A
// source must already expose a category on its authorized record projection.
// Never infer measures from numeric column types or group by personal fields.
const categories=new Set(('status is_active type category category_name supplier_name channel_name channel platform content_type '+
 'employment_status employment_type workplace department certification_method document_type health_status qc_status verification_status '+
 'uom unit movement_type waste_type source_type audit_type stock_check_type entry_type shift shift_name frequency_type recurrence_type '+
 'menu_category customer_type location_type calibration_type result packaging_type product_family_name priority publication_state').split(' '));

export function resourceProfile(op){
 const c=op.moduleInterface;
 if(c?.kind!=='READ')return null;
 const filters=c.filters||{},kinds=c.query_kinds||[];
 const list=filters.mode?.enum?.includes('list')&&filters.page&&kinds.includes('list');
 const declared=c.exposure?.fields||[];
 const allowed=Array.isArray(op.groupDimensions)?new Set(op.groupDimensions):categories;
 const axes=list&&c.aggregates==='complete_filtered_scope'?[...new Set(declared.filter(field=>allowed.has(field)))]:[];
 const window=filters.from&&filters.to?'range':filters.month?.pattern?'month':filters.period?.pattern?'period':null;
 const measure=op.periodMeasure||(window&&c.aggregates==='complete_filtered_scope'&&list?'total_matching':null);
 return {axes,...op.yearlyPeriods?{calendar_scopes:['month','year','ytd']}:{},group_limit:op.groupWindow||20,period:window&&measure?{window,measure}:null,
  operations:[...new Set([...kinds,...axes.length?['group','rank']:[],...measure&&window?['period_comparison']:[],...op.knowledge?['retrieve_text']:[]])]};
}

export function requestedGrouping(op,value){
 if(value==null)return null;
 const profile=resourceProfile(op);
 if(!Array.isArray(value)||value.length<1||value.length>2||new Set(value).size!==value.length||
    value.some(k=>typeof k!=='string'||!profile?.axes.includes(k)))return false;
 return value;
}

export function groupRecords(rows,total,axes,limit){
 if(!Array.isArray(rows)||!Number.isSafeInteger(total)||total<0||total>limit||rows.length!==total)
  return {axes,status:'incomplete',matched:total,limit,reason:'Narrow the filters. Group totals require all matching records in one authorized read.'};
 const groups=new Map();
 for(const row of rows){
  const values=[];
  for(const k of axes){
   if(!Object.hasOwn(row,k)||row[k]!==null&&(!['boolean','number','string'].includes(typeof row[k])||
      typeof row[k]==='string'&&row[k].length>120))return {axes,status:'unavailable',reason:'This projection has no compatible scalar dimension.'};
   values.push(row[k]);
  }
  const key=JSON.stringify(values);
  if(!groups.has(key))groups.set(key,{values,count:0});
  groups.get(key).count++;
 }
 const ordered=[...groups.values()].sort((a,b)=>b.count-a.count||JSON.stringify(a.values).localeCompare(JSON.stringify(b.values)));
 let rank=0;
 const top=ordered.slice(0,10).map((g,i)=>{
  if(!i||g.count!==ordered[i-1].count)rank=i+1;
  return {...g,rank};
 });
 return {status:'verified',axes,measure:'matching_record_count',matched:total,groups:ordered.length,top,
  more_groups:ordered.length>top.length,tie_at_cutoff:ordered.length>10&&ordered[9].count===ordered[10].count,
  limitation:'Counts of matching records only. Null is unclassified. Counts do not measure value, quantity or impact.'};
}

// Include the selected categories even in a partial answer. Two differently
// filtered counts must never be presented as contradictory overall totals.
export function categoryFilters(args){
 return Object.entries(args||{}).filter(([key,v])=>(categories.has(key)||key==='recurrence')&&
  v!=null&&v!==''&&v!=='all'&&['string','boolean','number'].includes(typeof v))
  .map(([key,v])=>key.replaceAll('_',' ')+' = '+String(v).slice(0,120));
}

export function formatGroups(e){
 const g=e.grouping;
 if(!g)return null;
 const a=e.requested_scope||{};
 const label=[e.resolved_scope?.outlet?.name||e.outlet?.name,e.resolved_scope?.brand?.name,a.month,a.from,a.to,
  ...categoryFilters(a),g.axes.join(' × ').replaceAll('_',' ')].filter(Boolean).join(' · ');
 if(g.status!=='verified')return label+' — '+g.reason;
 return label+' — '+g.matched+' matching records. '+g.top.map(r=>r.values.map(v=>v??'Unclassified').join(' / ')+' · '+r.count).join(', ')+
  (g.more_groups?' (first 10 of '+g.groups+(g.tie_at_cutoff?', tied at cutoff':'')+')':'')+(g.interpretation?' '+g.interpretation:'');
}

// Compare exact populations only. Counts and independently defined measures
// cannot be mixed. Current snapshots never acquire a historical date by inference.
function point(e,op){
 const c=op.moduleInterface;
 if(!c||e.source!==c.source||e.version!==c.evidence_version||e.query_outcome!=='SUCCESS'||e.no_evidence||
   e.period_complete===false||e.aggregate_complete===false||e.error)return null;
 const profile=resourceProfile(op)?.period;
 if(!profile)return null;
 const a=e.requested_scope;
 if(!a)return null;
 const {window,measure}=profile;
 const date=window==='range'?a.from:a[window],end=window==='range'?a.to:date;
 if(!date||!end||end<date||![date,end].every(v=>typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v)))return null;
 if(window!=='range'&&!date.endsWith('-01'))return null;
 const value=measure==='total_matching'?e.aggregate_complete===true?e.total_matching:null:measure.split('.').reduce((v,k)=>v?.[k],e);
 if(!Number.isSafeInteger(value)||value<0)return null;
 if(!e.access_scope_proof)return null;
 const omitted=new Set(['page','page_size',...window==='range'?['from','to']:[window]]);
 const selector=Object.keys(a).sort().filter(k=>!omitted.has(k)).map(k=>[k,a[k]]);
 const key=JSON.stringify([e.capability,e.version,e.access_scope_proof,selector,e.outlet?.id,e.resolved_scope?.outlet?.id,e.resolved_scope?.brand?.id,measure]);
 return {key,date,end,window,value,measure};
}
export function periodDeltas(items,lookup){
 const points=[];
 items.forEach((e,index)=>{
  if(!e?.capability)return;
  const op=lookup(e.capability);
  if(op?.kind!=='READ')return;
  const p=point(e,op);
  if(p)points.push({...p,index:index+1});
 });
 const facts=points.filter(p=>!points.some(q=>q.key===p.key&&p.date===q.date&&p.end===q.end&&p.value!==q.value));
 const distinct=[...new Map(facts.map(p=>[JSON.stringify([p.key,p.date,p.end]),p])).values()];
 const result=[];
 for(const a of distinct)for(const b of distinct){
  if(a.key!==b.key||a.end>=b.date||Date.parse(a.end)-Date.parse(a.date)!==Date.parse(b.end)-Date.parse(b.date))continue;
  result.push({measure:a.measure,baseline:{evidence:a.index,from:a.date,to:a.end,value:a.value},
   observed:{evidence:b.index,from:b.date,to:b.end,value:b.value},window:a.window,difference:b.value-a.value});
  if(result.length===5)return result;
 }
 return result;
}
