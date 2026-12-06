import {outletDirectory,readBrandContext} from '../_shared/assistant/entityResolution.js';

export const evidenceItems=evidence=>Array.isArray(evidence?.items)?evidence.items:evidence?.capability?[evidence]:[];

export function createEvidenceAccess({caller,access,lookup,loadConfig,signal}){
 let directories,proof;
 const scopeDirectory=()=>directories??=Promise.all([
  outletDirectory(caller,signal),
  readBrandContext(caller,signal).catch(error=>{
   if(error.code==='business_read_denied')return {brands:[],organizations:[]};
   throw error;
  }),
 ]);
 const fingerprint=()=>proof??=scopeDirectory().then(async([outlets,{brands,organizations}])=>{
  const identities=JSON.stringify([
   Object.keys(access.permissions||{}).filter(key=>access.permissions[key]).sort(),
   outlets.map(o=>[o.id,o.is_active!==false]).sort(),
   brands.map(b=>[b.id,b.organization_id,b.is_active!==false,[...(b.outlet_ids||[])].sort()]).sort(),
   organizations.map(o=>o.id).sort(),
  ]);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identities));
  return [...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
 }).catch(()=>null);
 const currentPolicy=async()=>{try{return await loadConfig();}catch{return null;}};
 async function currentAccess(entry,settings){
  const operation=lookup(entry.capability);
  if(!operation||!settings)return false;
  if(operation.kind==='GUIDANCE')return settings.enabled===true&&access.admin===true&&
   (entry.knowledge?.citations||[]).every(c=>{
    if(!c.read_owner)return entry.knowledge?.scope?.type!=='documented_workflow'&&c.document_id==='native-assistant-user-guide';
    const owner=lookup(c.read_owner);
    return owner?.kind==='READ'&&settings.capability_connections?.[owner.id]===true&&owner.authorized(access)&&
     [...owner.retainedPermissions||[],...owner.knowledge?.additional_permissions||[]].every(p=>access.permissions?.[p]===true);
   });
  if(settings.capability_connections?.[operation.id]!==true||!operation.authorized(access)||
   [...(operation.retainedPermissions||[]),...(operation.knowledge?.additional_permissions||[])].some(permission=>access.permissions?.[permission]!==true))return false;
  if(entry.related_read_operations?.some(id=>{
   const dependency=lookup(id);
   return dependency?.kind!=='READ'||settings.capability_connections?.[id]!==true||!dependency.authorized(access)||
    [...dependency.retainedPermissions||[],...dependency.knowledge?.additional_permissions||[]].some(permission=>access.permissions?.[permission]!==true);
  }))return false;
  if(operation.kind==='ACTION')return settings.ai_action_authorizations?.[operation.id]===true&&entry.confirmation_required===true;
  const [outlets,{brands,organizations}]=await scopeDirectory();
  const scope=entry.resolved_scope||{};
  const args=entry.requested_scope||{};
  const props=operation.tool.parameters.properties;
  const outlet=scope.outlet||entry.outlet||entry.report?.outlet||entry.closing_stock?.outlet||entry.cost_trend?.outlet;
  const byOutlet=Array.isArray(entry.by_outlet)?entry.by_outlet.map(row=>row.outlet?.id):[];
  const outletIds=[scope.outlet_id||outlet?.id||args.outlet_id||entry.knowledge?.scope?.outlet_id,...byOutlet].filter(Boolean);
  const brandId=scope.brand?.id||args.brand_id||entry.knowledge?.scope?.brand_id;
  const orgId=scope.organization_id||args.organization_id||entry.knowledge?.scope?.organization_id;
  if(outletIds.some(id=>!outlets.some(row=>row.id===id))||
   brandId&&!brands.some(row=>row.id===brandId&&(!orgId||row.organization_id===orgId))||
   orgId&&!organizations.some(row=>row.id===orgId))return false;
  if(entry.access_scope_proof)return entry.access_scope_proof===await fingerprint();
  // Legacy named reads can be checked against their exact current domain scope.
  // An old implicit aggregate offers no way to prove its historical population.
  if(props.outlet_id)return outletIds.length===1&&!byOutlet.length&&args.outlet_scope!=='each_outlet';
  if(props.brand_id)return Boolean(brandId&&orgId);
  if(props.organization_id)return Boolean(orgId);
  return operation.moduleInterface.source.startsWith('/factory/');
 }
 async function redact(turn,settings){
  if(!turn?.evidence)return turn;
  const entries=evidenceItems(turn.evidence);
  const policy=entries.length?(settings===undefined?await currentPolicy():settings):null;
  const allowed=await Promise.all(entries.map(entry=>currentAccess(entry,policy).catch(()=>false)));
  if(allowed.every(Boolean))return turn;
  return {...turn,reply:null,evidence:null,scope_withheld:true};
 }
 return {fingerprint,redact,async history(snapshot){
  const turns=snapshot.turns||[];
  const settings=turns.some(turn=>evidenceItems(turn.evidence).length)?await currentPolicy():null;
  return {...snapshot,turns:await Promise.all(turns.map(turn=>redact(turn,settings)))};
 }};
}
