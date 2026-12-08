import {boundedPeriod,countedRows,date,invalidArgument,month,page,readContract,uuid} from './readContract.js';
import {exactName} from './entityResolution.js';

// A domain supplies the fixed table or table-valued RPC, fields, date and name-column mapping.
// The count and pages use exactly the same scoped query. No submitted value
// can choose the source table, requested columns or PostgREST operator.
export function recordPageRead({id,module_id,label,resourceNames,permission,source,scope,table,rpc,rpcArguments,fields,filters={},filterValues={},gatewayMeasures,summaryFromPage=false,groupLimitation,dateField,dateWindow=false,order=[{key:'id'}],calendarMonth=false,outletScope=false,description,analysisRelationships,boundArguments,formatEvidence,answerAmounts,project=data=>data}){
 const optionalName={type:'string',nullable:true,maxLength:120};
 const properties=Object.fromEntries(Object.keys(filters).map(key=>[key,{
  ...optionalName,...filterValues[key]?{enum:filterValues[key]}:{},
  description:'Leave null for all records. Set a value only for a requested or evidence-supported '+key.replaceAll('_',' ')+' filter; do not use a broad task term as a filter.',
 }]));
 if(dateField)Object.assign(properties,{from:{...date,nullable:true},to:{...date,nullable:true}});
 const defaults=Object.fromEntries(Object.keys(properties).map(key=>[key,null]));
 return readContract({id,module_id,label,resourceNames,source,scope,permission,outletScope,gatewayMeasures,groupWindow:500,groupLimitation,version:2,boundArguments,formatEvidence,answerAmounts,
  description:'Count or list '+label+'. '+description,
  properties:{page,mode:{type:'string',enum:['list','summary'],description:summaryFromPage?'Summary gives the matching count and the declared measures when all matching records fit the safe query window. Use list for recorded values and other row attributes.':'summary gives the count of matching entries. Use list for recorded values and other row attributes.'},...(outletScope?{outlet_id:uuid}:{}),...(calendarMonth?{month}:{}),...(dateWindow?{from:date,to:date}:{}),...properties},
  normalizeArguments:args=>args&&typeof args==='object'&&!Array.isArray(args)?{mode:'list',page:1,...defaults,...args}:args,
  check(args){
   if(dateWindow)boundedPeriod(args);
   if(args.mode==='summary'&&args.page!==1)invalidArgument('unsupported_value','page');
   if(dateField&&(!!args.from!==!!args.to||args.from&&args.from>args.to))invalidArgument('invalid_date_range','from');
   for(const key of Object.keys(filters))if(args[key]!==null&&!args[key].trim())invalidArgument('nonblank_text_or_null',key);
  },
  pageableModes:['list'],rpc,
  async load(caller,args,signal,_connectedRead,groupBy){
   let query;
   const summarize=summaryFromPage&&args.mode==='summary';
   const queryMode=summarize?'list':args.mode;
   if(rpc){
    query=caller.rpc(rpc,rpcArguments(args),{count:'exact'}).select(fields.join(','));
    if(queryMode==='summary')query=query.limit(1);
   }else query=caller.from(table).select(fields.join(','),{count:'exact',head:queryMode==='summary'});
   if(outletScope)query=query.eq('outlet_id',args.outlet_id);
   if(calendarMonth)query=query.eq('year',Number(args.month.slice(0,4))).eq('month',Number(args.month.slice(5,7)));
   if(dateField&&args.from)query=query.gte(dateField,args.from).lte(dateField,args.to);
   for(const [name,column] of Object.entries(filters))if(args[name])query=exactName(query,column,args[name].trim());
   for(const {key,descending,nullsFirst} of order)query=query.order(key,{ascending:!descending,...(nullsFirst===undefined?{}:{nullsFirst})});
   const result=await countedRows(query,{...args,mode:queryMode},fields,signal,groupBy);
   return {...result,returned_count:result.rows.length,complete:false};
  },
  project(data,args){
   const result=project(data,args);
   if(!summaryFromPage||args.mode!=='summary')return result;
   const {rows,pageable,...summary}=result;
   return {...summary,rows:[],returned_count:0,truncated:false};
  },
  interface:{authority:rpc??table,fields,queryKinds:['list','count','summary','filter'],aggregates:'complete_filtered_scope',
   pagination:'Exact count of matching records; stable pages of 20. Row quantities and amounts are not aggregate totals.',
   semantics:{entities:[label,...(outletScope?['outlet']:[])],time:calendarMonth?'Selected source calendar month.':
    dateWindow?'Requested source period in the canonical local calendar.':dateField?'Optional inclusive date range on the recorded '+dateField.replaceAll('_',' ')+'.':'Current register as recorded.',
    relationships:[scope],...(analysisRelationships?{analysis_relationships:analysisRelationships}:{}),metrics:{entry_count:{field:'total_matching',unit:'records',definition:'All matching '+label+' records before paging.'}}}},
 });
}
