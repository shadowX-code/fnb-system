import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {operations,createBusinessDispatcher} from './business.js';
import {marketingGapReads} from '../_shared/marketing/gapReads.js';import {factoryGapReads} from '../_shared/factory/gapReads.js';import {crewGapReads} from '../_shared/crew/gapReads.js';import {peopleGapReads} from '../_shared/people/gapReads.js';import {financeGapReads} from '../_shared/finance/gapReads.js';import {restaurantGapReads} from '../_shared/restaurant/gapReads.js';
const added=[...marketingGapReads,...factoryGapReads,...crewGapReads,...peopleGapReads,...financeGapReads,...restaurantGapReads];const id='10000000-0000-4000-8000-000000000001';
const args=o=>Object.fromEntries(Object.entries(o.properties).map(([k,s])=>[k,s.type==='number'?1:s.enum?s.enum[0]:k.includes('id')?id:s.nullable?null:k==='to'?'2026-11-02':'2026-11-01']));
test('all 24 new reads default denied, then independently require human authority',async()=>{assert.equal(added.length,24);for(const o of added){const a=args(o);await assert.rejects(createBusinessDispatcher({config:{},access:{permissions:{[o.permission]:true}}}).execute(o.id,a),{code:'capability_disconnected'});await assert.rejects(createBusinessDispatcher({config:{capability_connections:{[o.id]:true}},access:{permissions:{}}}).execute(o.id,a),{code:'business_read_denied'});}});
test('new contracts recheck permission at source and outlet denial prevents data access',async()=>{for(const o of added){let queried=false;const c={rpc:n=>({abortSignal:async()=>({data:false})}),from:()=>{queried=true;throw Error('data access');}};await assert.rejects(o.execute(c,args(o)),{code:'business_read_denied'});assert.equal(queried,false);if(o.outletScope){c.rpc=n=>({abortSignal:async()=>({data:n==='current_user_has_permission'})});await assert.rejects(o.execute(c,args(o)),{code:'business_read_denied'});assert.equal(queried,false);}}});
test('sensitive registers expose workflow evidence, never medical answers, contacts or audit bodies',async()=>{
 for(const name of ['read_factory_health_register']){const o=operations.find(o=>o.id===name);const p=o.project([{id,health_status:'SECRET',notes:'SECRET',metadata:{secret:'SECRET'},before_values:'SECRET',actor_email:'SECRET',symptoms:['SECRET'],created_at:'2026-11-17'}]);assert(!JSON.stringify(p).includes('SECRET'));assert.equal(p.rows[0].id,id);}
 const audit=operations.find(o=>o.id==='read_factory_audit_events');
 const q=new Proxy({},{get:(_,k)=>k==='abortSignal'?async()=>({count:1,data:[{id,event_label:'verified',actor_email:'SECRET',metadata:'SECRET',before_values:'SECRET'}]}):()=>q});
 const c={rpc:n=>n==='current_user_has_permission'?{abortSignal:async()=>({data:true})}:q};
 const event=await audit.execute(c,{from:'2026-11-01',to:'2026-11-03'});assert.equal(event.rows[0].id,id);assert(!JSON.stringify(event).includes('SECRET'));
 const p=operations.find(o=>o.id==='read_factory_hygiene_register').project([{employee_name:'SECRET',days:{'2026-11-01':{entry_id:id,state:'awaiting_verification',notes:'SECRET',overall_result:'SECRET'}}}]);assert.equal(p.rows[0].state,'awaiting_verification');assert(!JSON.stringify(p).includes('SECRET'));
});
test('Crew snapshot migration preserves one core and makes maintenance conditional',()=>{
 const sql=fs.readFileSync(new URL('../../migrations/20261117061932_native_assistant_gap_read_contracts.sql',import.meta.url),'utf8');
 for(const name of ['crew_tasks_admin_page','crew_admin_onboarding_progress','crew_performance_admin_data']){assert(sql.includes(name+'_read_core(false,'));assert(sql.includes(name+'_read_core(true,'));assert(sql.includes('revoke all on function public.'+name+'_read_core'));}
 assert(sql.includes('if p_refresh then perform public.crew_tasks_refresh_lifecycle'));assert(sql.includes('if p_refresh then perform public.crew_sync_onboarding_enrollments'));assert(sql.includes('if p_refresh then perform public.crew_refresh_performance'));assert(!/update\s+feedx_integrations.native_assistant_config/i.test(sql));
});
test('complete operational snapshot refuses a denied source and over-budget collections',async()=>{const o=operations.find(o=>o.id==='read_restaurant_data_health');let reads=0;const q=new Proxy({}, {get:(_,k)=>k==='abortSignal'?async()=>({data:[],count:5001}):()=>q});const c={rpc:(n,a)=>({abortSignal:async()=>({data:a?.permission_code!=='tax_settings.view'})}),from:()=>{reads++;return q;}};await assert.rejects(o.execute(c,args(o)),{code:'business_read_denied'});assert.equal(reads,0);c.rpc=()=>({abortSignal:async()=>({data:true})});await assert.rejects(o.execute(c,args(o)),{code:'business_result_limit'});});
test('exact-period Ads evidence does not substitute latest catalog or sync jobs',()=>{const o=operations.find(o=>o.id==='read_marketing_ads_evidence');const p=o.project({reports:[],catalogs:[{secret:'SECRET'}],jobs:[{secret:'SECRET'}]},{mode:'evidence',page:1,from:'2026-10-01',to:'2026-10-31'});assert.equal(p.returned_count,0);assert(!JSON.stringify(p).includes('SECRET'));});
test('missing monthly sales/purchases remain unavailable rather than zero operating evidence',()=>{const store={salesRecords:[],purchaseRecords:[],salesChannels:[]},filters={outletId:id,month:11,year:2026};for(const name of ['read_sales_comparison','read_purchase_comparison']){const d=operations.find(o=>o.id===name).project({store,filters});assert.equal(d.months.length,12);for(const m of d.months){if(name==='read_sales_comparison'){assert.equal(m.current.values,null);assert.equal(m.previous_year.values,null);}else assert.equal(m.values,null);}}});

test('monthly Restaurant chat uses the owning read in both text transports and preserves its scope and missing amounts',async()=>{
 const {generateText}=await import('./provider.js');
 const fixture={id,name:'QA Demo — Reporting Posters',code:'POSTERS'};
 const other={id:'20000000-0000-4000-8000-000000000001',name:'Other Shop',code:'OTHER'};
 const row=(month,amount,extra={})=>({id:String(month)+String(amount),outlet_id:id,year:2026,month,amount,...extra});
 const tables={
  outlets:[fixture,other],sales_channels:[{id:'sales',type:'channel'},{id:'sst',type:'adjustment'}],
  sales_records:[row(5,50000,{channel_id:'sales'}),row(6,45000,{channel_id:'sales'}),
   row(7,22000,{channel_id:'sales'}),row(7,-2000,{channel_id:'sst'}),
   row(8,0,{channel_id:'sales'}),row(9,10000,{channel_id:'sales'}),row(7,999999,{outlet_id:other.id})],
  purchase_records:[row(6,12000),row(7,10000),row(8,0),row(9,0),row(7,999999,{outlet_id:other.id})],
 };
 const financeReads=[];
 let denied=false, deniedPermission=null;
 const caller={
  rpc:(name,args)=>({abortSignal:async()=>({data:name==='current_user_can_access_outlet'?
   !denied&&args.target_outlet_id===id:args.permission_code!==deniedPermission})}),
  from(table){
   if(['sales_records','purchase_records'].includes(table))financeReads.push(table);
   let rows=[...(tables[table]||[])];
   const q={
    select:()=>q,order:()=>q,limit:n=>{rows=rows.slice(0,n);return q;},
    eq:(key,value)=>{rows=rows.filter(row=>row[key]===value);return q;},
    gte:(key,value)=>{rows=rows.filter(row=>row[key]>=value);return q;},
    lte:(key,value)=>{rows=rows.filter(row=>row[key]<=value);return q;},
    range:(from,to)=>({abortSignal:async()=>({data:rows.slice(from,to+1),count:rows.length})}),
    abortSignal:async()=>({data:rows}),
   };
   return q;
  },
 };
 const connection={read_purchase_comparison:true,read_restaurant_alerts:true};
 const permissions=Object.fromEntries(operations.flatMap(op=>[op.permission,...(op.retainedPermissions||[])]).map(permission=>[permission,true]));
 const business=createBusinessDispatcher({caller,config:{enabled:true,capability_connections:connection},access:{permissions}});
 const evidence=[];
 const chat=(prompt,gateway)=>generateText({kind:'turn',prompt,model:'fixture'},'unused',{
  business,adaptive:true,gateway,onTool:(state,row)=>{if(state==='completed')evidence.push(row);},
  transport:async()=>{throw new Error('Explicit monthly figures should not need a model call');},
 });
 const figures=await chat('For QA Demo — Reporting Posters, show Net Sales, purchases and Purchase Ratio for July 2026 and May 2026.',{});
 assert.match(figures.reply,/RM\s*20,000.*RM\s*10,000.*50\.0%/u);
 assert.match(figures.reply,/RM\s*50,000.*No record.*Unavailable/u);
 assert.doesNotMatch(figures.reply,/999,999/u);
 const july=await chat('Restaurant Alerts for QA Demo — Reporting Posters, July 2026');
 assert.match(july.reply,/Sales Drop.*-55\.6%/u);
 assert.match(july.reply,/Purchase Ratio High.*50\.0%/u);
 const zero=await chat('Purchase Ratio for QA Demo — Reporting Posters, September 2026');
 assert.match(zero.reply,/RM\s*10,000.*RM\s*0.*0\.0%/u);
 const zeroSales=await chat('Restaurant Alerts for QA Demo — Reporting Posters, August 2026');
 assert.match(zeroSales.reply,/Sales Drop.*-100\.0%/u);
 assert.doesNotMatch(zeroSales.reply,/Purchase Ratio High/u);
 const missing=await chat('Restaurant Alerts for QA Demo — Reporting Posters, May 2026');
 assert.match(missing.reply,/No purchase record/);
 assert.match(missing.reply,/Prior.month sales comparison is unavailable/);
 assert.doesNotMatch(missing.reply,/Sales Drop/);
 assert.equal(evidence.filter(item=>item.capability==='read_restaurant_alerts').length,3);
 assert.ok(evidence.every(item=>item.resolved_scope.outlet.id===id));

 const existing=financeReads.length;
 connection.read_restaurant_alerts=false;
 const disconnected=await chat('Restaurant Alerts for QA Demo — Reporting Posters, July 2026');
 assert.match(disconnected.reply,/AI access for this query is disabled/);
 assert.equal(financeReads.length,existing);
 deniedPermission='tax_settings.view';
 const permission=await chat('Purchase Ratio for QA Demo — Reporting Posters, July 2026');
 assert.match(permission.reply,/access does not allow/);
 assert.equal(financeReads.length,existing);
 deniedPermission=null;
 denied=true;
 const deniedOutlet=await chat('Purchase Ratio for Other Shop, July 2026');
 assert.match(deniedOutlet.reply,/access does not allow/);
 assert.equal(financeReads.length,existing);
});
