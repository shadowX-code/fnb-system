import test from 'node:test';
import assert from 'node:assert/strict';
import {createDataGateway,gatewayModelResult} from './dataGateway.js';
import {salesInputRead} from '../_shared/restaurant/operationalRecordReads.js';
import {reportRead} from '../_shared/finance/reportRead.js';
import {createBusinessDispatcher,queryTool} from './business.js';
import {generateText} from './provider.js';

const outlet={id:'96b39786-ae76-499c-a93a-9ba2374acbd3',name:'Example Branch',code:'EX'};
const rows=[{status:'open',channel_name:'Counter',amount:40},{status:'open',channel_name:'Delivery',amount:-10},{status:'closed',channel_name:'Counter',amount:120}];
const evidence={capability:salesInputRead.id,source:salesInputRead.source,version:salesInputRead.version,
 query_outcome:'SUCCESS',total_matching:3,aggregate_complete:true,rows,truncated:false,requested_scope:{mode:'list'}};
const invoke=(gateway,dataset,{filters,...query})=>gateway.execute('query_dataset',{dataset,...query,
 ...(filters?{filters:Object.entries(filters).map(([field,value])=>({field,value}))}:{})});
function fixture({rowsApi=evidence}={}){
 let connected=true,reads=0;
 const caller={from:()=>({select(){return this;},order(){return this;},limit(){return this;},abortSignal:async()=>({data:[outlet]})})};
 const gateway=createDataGateway({operations:[salesInputRead,reportRead],queryTool,caller,
  currentCapabilities:async()=>[{id:salesInputRead.id,availability:connected?'connected':'disabled'},{id:reportRead.id,availability:'denied'}],
  business:{async execute(id,args,signal,options){
   reads++;
   assert.equal(id,salesInputRead.id);
   assert.equal(args.outlet_id,outlet.id);
   assert.equal(options.gateway,true);
   return rowsApi;
  }}});
 return {gateway,reads:()=>reads,revoke:()=>{connected=false;}};
}
test('gateway discovers and describes only currently authorized resources and rechecks before execution',async()=>{
 const {gateway,reads,revoke}=fixture();
 const discovery=await gateway.execute('discover_datasets',{workspace:null,search:'sales',page:1});
 assert.deepEqual(discovery.operations.map(r=>r.dataset),[salesInputRead.id]);
 assert.equal(discovery.description.dataset,salesInputRead.id);
 assert.equal((await gateway.execute('describe_dataset',{dataset:reportRead.id})).error,'business_read_denied');
 const description=await gateway.execute('describe_dataset',{dataset:salesInputRead.label});
 assert(description.aggregate_measures.signed_sales_amount);
 assert(!description.filters.outlet_id);
 revoke();
 assert.equal((await invoke(gateway,salesInputRead.id,{filters:{month:'2026-01-01'}})).error,'capability_disconnected');
 assert.equal(reads(),0);
});
test('gateway bounds dimensions, uses canonical singleton scope, and preserves the complete source evidence',async()=>{
 const {gateway,reads}=fixture();
 assert.equal((await invoke(gateway,salesInputRead.id,{sql:'select * from employees'})).error,'tool_arguments_invalid');
 assert.equal((await invoke(gateway,salesInputRead.id,{filters:{outlet_id:outlet.id}})).error,'tool_arguments_invalid');
 assert.equal((await invoke(gateway,salesInputRead.id,{where:[{field:'private_notes',op:'eq',value:'a'}]})).error,'tool_arguments_invalid');
 assert.equal(reads(),0);
 const result=await invoke(gateway,salesInputRead.id,{scope:{brand:null,organization:null,outlet:null},filters:{month:'2026-01-01'},
  where:[{field:'amount',op:'gte',value:0}],sort:{field:'amount',direction:'desc'},
  group_by:['channel_name'],aggregate:{function:'sum',measure:'signed_sales_amount'},limit:1});
 assert.equal(reads(),1);
 assert.equal(result.gateway_view.aggregate.value,160);
 assert.equal(result.gateway_view.grouping.top[0].aggregate.value,160);
 assert.equal(result.gateway_view.rows[0].amount,120);
 assert.equal(result.rows.length,3);
 assert.equal(gatewayModelResult(result).rows,undefined);
});
test('gateway never derives totals from an incomplete source page',async()=>{
 const {gateway}=fixture({rowsApi:{...evidence,total_matching:20,truncated:true}});
 const result=await invoke(gateway,salesInputRead.id,{filters:{month:'2026-01-01'},aggregate:{function:'sum',measure:'signed_sales_amount'}});
 assert.equal(result.gateway_view.status,'incomplete');
 assert.equal(result.gateway_view.aggregate,undefined);
});
test('Text offers only the three native gateway tools in the experiment and lets the model pick its source',async()=>{
 const business=createBusinessDispatcher({config:{capability_connections:{}},access:{}});
 const calls=[];
 const result=await generateText({kind:'turn',model:'gpt-4o-mini',prompt:'What are the latest job records?'},'test-key',{
  business,gateway:business.gateway,adaptive:true,
  transport:async(_url,{body})=>{
   calls.push(JSON.parse(body));
   return Response.json({status:'completed',usage:{input_tokens:20,output_tokens:9},output:calls.length===1
    ?[{type:'function_call',name:'discover_datasets',call_id:'one',arguments:JSON.stringify({workspace:null,search:'job records',page:1})}]
    :[{type:'message',content:[{type:'output_text',text:'No connected data source was available.'}]}]});
  },
 });
 assert.deepEqual(calls[0].tools.map(t=>t.name),['discover_datasets','describe_dataset','query_dataset']);
 assert.equal(calls[0].tool_choice,'auto');
 assert.equal(result.input_tokens,40);
 assert.match(result.reply,/verify/);
});
