import {readContract,month} from '../assistant/readContract.js';
import {knowledgeQuery,knowledgeResult} from '../assistant/knowledge.js';
import {AssistantError} from '../assistantError.js';
const key=s=>String(s||'').normalize('NFKC').trim().toLowerCase();
const counts=['active_agents','consignment_exposure_packs','expiring_lots','expired_lots','overdue_statements'];
const current=[...counts,'outstanding_consignment','overdue_consignment'];
const monthly=['net_sales','completed_packs'];
const amount=v=>Number.isFinite(v)?new Intl.NumberFormat('en-MY',{style:'currency',currency:'MYR'}).format(v):'unknown';
async function read(request,signal){
 const {data,error}=await request.abortSignal(signal);
 if(error||!data)throw new AssistantError(error?.code==='42501'?'business_read_denied':'business_read_unavailable',error?.code==='42501'?403:503);
 return data;
}
export const agentshipOverviewRead=readContract({
 id:'read_factory_agentship_overview',module_id:'factory_agentship_overview',
 related_module_ids:['factory_agents','factory_agentship_orders','factory_agentship_consignment','factory_agentship_settlements'],
 permission:'factory_agents.view',label:'Agentship sales, consignment and settlement exposure',source:'/factory/agent-programme/overview',
 scope:'One authorized programme. Monthly net sales and completed packs are separate from the current operations snapshot.',
 discoveryTerms:['agentship','agent programme','consignment','agent sales','agent settlements','outstanding consignment','expiring lots'],
 description:'Read aggregate Agentship results for a Malaysia reporting month and current receivables, packs and expiry. Use the exact programme name or null only for a sole visible programme. Current expiry counts and issued balances come from this overview alone. No individual expiry dates, agent identities or payment details. Dispatch cannot verify money.',
 properties:{programme:{type:'string',nullable:true,maxLength:120},month},
 async load(caller,a,signal){
  const programme=await resolveProgramme(caller,a,signal);
  const report=await read(caller.rpc('factory_agentship_trade_admin',{p_programme:programme.id,p_action:'trade_overview',p_data:{month:a.month.slice(0,7)}}),signal);
  return {programme:programme.name,report};
 },
 project({programme,report:r},a){
  if(r.month!==a.month.slice(0,7)||typeof r.period_available!=='boolean'||!/^20\d\d-\d\d-\d\d$/.test(r.as_of))throw new AssistantError('business_read_unavailable',503);
  const fields=keys=>Object.fromEntries(keys.map(k=>[k,Number.isFinite(r[k])?r[k]:null]));
  return {programme,reporting_month:r.month,period_available:r.period_available,period_complete:r.period_available&&monthly.every(k=>Number.isFinite(r[k])),
   monthly:r.period_available?fields(monthly):null,current:{date:r.as_of,...fields(current)},
   limitations:'Current exposure does not establish the reporting month balance. No lot-to-order allocation, payment, rank or personal data.'};
 },
 authoritativeSummary:()=>true,
 formatEvidence(e){
  const c=e.current;
  if(!c)return;
  return [e.programme,e.reporting_month+(e.period_available?' · net product sales '+amount(e.monthly.net_sales)+' · completed packs '+(e.monthly.completed_packs??'unknown'):' · monthly results unavailable'),
   'As of '+c.date+' · active agents '+(c.active_agents??'unknown')+' · consignment packs '+(c.consignment_exposure_packs??'unknown'),
   'Outstanding '+amount(c.outstanding_consignment)+' · overdue '+amount(c.overdue_consignment)+' · overdue statements '+(c.overdue_statements??'unknown'),
   'Lots expiring within 30 days '+(c.expiring_lots??'unknown')+' · expired '+(c.expired_lots??'unknown'),
   (c.expiring_lots>0||c.expired_lots>0)&&c.outstanding_consignment===0&&c.overdue_consignment===0&&c.overdue_statements===0?
    'Check lot dates and custody first. No outstanding or overdue balance is recorded in this snapshot':
    'Check lot dates and custody separately',
   'The current snapshot cannot establish past exposure or link a lot to an order.'].join('. ');
 },
 interface:{authority:'factory_agentship_trade_admin (trade_overview)',queryKinds:['summary'],aggregates:'source_reported',
  unavailable:'No personal details, order lines, payout destinations, historical custody or settlement actions.',
  semantics:{entities:['agent programme','consignment'],time:'Malaysia reporting month and separately dated current exposure.',
   relationships:['Programme totals exclude individual details. Current packs at risk are distinct from monthly completed packs.'],
   metrics:{net_sales:{field:'monthly.net_sales',unit:'MYR',definition:'Programme product sales after returns, excluding shipping. Unavailable months remain unknown.'},
    completed_packs:{field:'monthly.completed_packs',unit:'packs',definition:'Completed sales packs after returns for the selected month.'},
    exposure:{field:'current.consignment_exposure_packs',unit:'packs',definition:'Current consignment exposure, independent of the selected month.'},
    outstanding:{field:'current.outstanding_consignment',unit:'MYR',definition:'Current issued consignment receivables including payment review.'}},
   analysis_relationships:{programme_exposure:{
    title:'Agentship sales and custody',terms:['agentship risk','consignment exposure','agent orders','agent sales','agentship sales','agent settlement'],
    definition:'Monthly product sales and present consignment exposure measure different populations. Expiry is a check, not proof of a loss.',
    grain:'Programme and reporting month or snapshot date',dimensions:['programme','month','as_of'],time_basis:'Monthly sales versus current custody.',basis:'agentship_overview',
    dependencies:[{operation:'read_factory_dispatch_summary',role:'Dispatch register',whenTerms:['dispatch','dispatches','fulfilment','fulfillment','delivery','shipment','warehouse','发货','penghantaran'],
     join:'For fulfilment only, verify dispatch and order references separately. Aggregate volumes cannot establish delivery or payment.'}],
    limitations:'No programme totals may be assigned to specific agents, lots, orders or payments.',
   }},
  }},
});

async function resolveProgramme(caller,a,signal){
  const directory=await read(caller.rpc('factory_agents_admin_read',{p_programme:null,p_view:'agents',p_page:1,p_search:'',p_customer_search:null}),signal);
  if(!Array.isArray(directory.programmes))throw new AssistantError('business_read_unavailable',503);
  const matches=directory.programmes.filter(p=>p.id&&p.name&&(a.programme===null||key(p.name)===key(a.programme)));
  if(matches.length!==1)throw new AssistantError(!matches.length?'entity_unresolved':'entity_scope_required',409);
  const programme=matches[0];
  return programme;
}

export const programmeAgreementRead=readContract({
 id:'read_factory_programme_agreement',module_id:'factory_agent_programme',permission:'factory_agents.view',
 label:'Current published Factory programme agreement',source:'/factory/agent-programme/settings',
 scope:'One visible programme. Only the currently applicable common agreement, never an individual contract.',
 discoveryPhrases:['agent agreement','agentship terms','programme agreement'],
 description:'Find current published agent agreement terms by exact programme name and topic. Null programme requires one visible programme. Excludes payouts, drafts and individual agreements.',
 properties:{programme:{type:'string',nullable:true,maxLength:120},query:knowledgeQuery},
 knowledge:{type:'managed_knowledge',owner:'Factory',authority:'Programme Agreements',publication:'Current common version selected by Factory at read time.'},
 async load(caller,a,signal){
  const programme=await resolveProgramme(caller,a,signal);
  const result=await read(caller.rpc('factory_agents_admin_read',{p_programme:programme.id,p_view:'agreements',p_page:1,p_search:'',p_customer_search:null}),signal);
  if(result.programme_id!==programme.id||!Array.isArray(result.agreements))throw new AssistantError('business_read_unavailable',503);
  const version=result.current_agreement_version;
  if(version===null)return {programme:programme.name,documents:[]};
  const rows=result.agreements.filter(row=>row.version===version&&row.published_at&&row.agent_id==null);
  const [row]=rows;
  if(!Number.isSafeInteger(version)||rows.length!==1||!row.id||!row.title||typeof row.terms!=='string'||!row.terms.trim())
   throw new AssistantError('business_read_unavailable',503);
  return {programme:programme.name,documents:[{document_id:row.id,version,title:row.title,state:'published',
   sections:row.terms.split(/\n\s*\n/u).map((text,i)=>({title:'Terms '+(i+1),text}))}]};
 },
 project({programme,documents},a){
  return knowledgeResult(a.query,documents,{scope:{programme},...documents.length?{}:{status:'no_current_version'}});
 },
 interface:{authority:'factory_agents_admin_read · current_agreement_version',queryKinds:['search','detail'],
  unavailable:'Only the current common agreement is available. No proof of acceptance, historical applicability or earned amounts.'},
});
