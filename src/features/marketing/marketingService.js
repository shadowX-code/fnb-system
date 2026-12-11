import { supabase } from '../../lib/supabase';
import { throwSupabaseError } from '../../services/supabaseError.js';

async function rpc(name, args = {}, signal) {
  const query=supabase.rpc(name,args);
  const { data, error } = await (signal?query.abortSignal(signal):query);
  if(error?.code==='42501'&&name!=='marketing_access_fingerprint')window.dispatchEvent(new Event('marketing-access-changed'));
  throwSupabaseError(`marketing.${name}`, error);
  return data;
}
const metaBase = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/marketing-meta`;
async function meta(command, body) {
  const { data, error } = await supabase.functions.invoke(`marketing-meta/${command}`, { body });
  if (error) {
    let message = 'Meta connection could not be completed. Reload or reconnect and try again.';
    let code;
    if (error.context instanceof Response) { try { const value = await error.context.json(); message = value.error || message; code = value.code; } catch {} }
    throw Object.assign(new Error(message), { code });
  }
  return data;
}
export const marketingService = {
  whatsappConnections:(org,brand,signal)=>rpc('marketing_whatsapp_connections',{p_org:org,p_brand:brand||null},signal),
  scheduleWhatsAppCampaign:body=>meta('whatsapp/campaign-schedule',body),
  whatsappTemplates:body=>meta('whatsapp/templates',body),
  whatsappTemplateCatalog:body=>meta('whatsapp/template-catalog',body),
  submitWhatsAppTemplate:body=>meta('whatsapp/template-submit',body),
  whatsappReadiness:(organizationId,brandId)=>meta('whatsapp/readiness',{organizationId,brandId:brandId||null}),
  bindWhatsAppCloudTest:body=>meta('whatsapp/bind-cloud-test',body),
  beginWhatsApp:body=>meta('whatsapp/begin',body),
  completeWhatsApp:body=>meta('whatsapp/complete',body),
  aiFlows:(org,brand)=>rpc('marketing_ai_flow_drafts',{p_org:org,p_brand:brand}),
  aiFlowVersions:(org,brand,id)=>rpc('marketing_ai_flow_versions',{p_org:org,p_brand:brand,p_flow:id}),
  certifyAIFlow:(org,brand,id,version,inputs)=>rpc('marketing_ai_flow_certify',{
    p_org:org,p_brand:brand,p_flow:id,p_version:version,p_inputs:inputs,
  }),
  setAIFlowState:(org,brand,id,version,action)=>rpc('marketing_ai_flow_state',{
    p_org:org,p_brand:brand,p_flow:id,p_version:version,p_action:action,
  }),
  saveAIFlow:(org,brand,id,version,definition,request)=>rpc('marketing_ai_flow_save',{
    p_org:org,p_brand:brand,p_id:id,p_version:version,p_definition:definition,p_request:request,
  }),
  whatsappWorkflows:(org,brand,workflow=null)=>rpc('marketing_whatsapp_workflows',{p_org:org,p_brand:brand,p_workflow:workflow}),
  whatsappWorkflowCommand:({request,org,brand,workflow,revision,action,title,batch,wait,scenario})=>rpc('marketing_whatsapp_workflow_command',{
    p_request:request,p_org:org,p_brand:brand,p_workflow:workflow,p_revision:revision,p_action:action,
    p_title:title??null,p_batch:batch??null,p_wait:wait??null,p_scenario:scenario??null,
  }),
  verifyWhatsApp:body=>meta('whatsapp/verify',body),
  whatsappLocalCommand:(request,connection,generation,action)=>rpc('marketing_whatsapp_local_command',{p_request:request,p_connection:connection,p_generation:generation,p_action:action}),
  dashboardOperations:(org,brand,signal)=>rpc('marketing_dashboard_operations',{p_org:org,p_brand:brand||null},signal),
  socialPublications:(org,brand,from,to,signal)=>rpc('marketing_social_publications',{p_org:org,p_brand:brand||null,p_from:from||null,p_to:to||null},signal),
  plannerPublishing:(org,brand,from,to,linked)=>rpc('marketing_planner_publishing',{p_org:org,p_brand:brand||null,p_from:from,p_to:to,p_linked:linked}),
  socialPerformance:(org,brand,from,to,grain)=>rpc('marketing_social_performance',{p_org:org,p_brand:brand||null,p_from:from,p_to:to,p_grain:grain}),
  observedGrowth:(org,brand)=>rpc("marketing_social_observed_growth",{p_org:org,p_brand:brand||null}),
  async metaConfiguration() { const response = await fetch(`${metaBase}/configuration`, { cache: 'no-store' }); if (!response.ok) throw new Error('Meta configuration could not be checked.'); return response.json(); },
  integrations: (organizationId, brandId, surface = 'settings', page = 1) => rpc('marketing_integrations', { p_org: organizationId, p_brand: brandId || null, p_surface: surface, p_page: page }),
  pendingMeta: (organizationId, brandId) => rpc('marketing_meta_pending', { p_org: organizationId, p_brand: brandId }),
  authorizeMeta: (organizationId, brandId, connectionId = null, purpose = 'publishing') => meta('authorize', { organizationId, brandId, connectionId, purpose }),
  socialAccounts: (organizationId, brandId) => rpc('marketing_social_accounts', { p_org: organizationId, p_brand: brandId || null }),
  refreshMetaHealth: connectionId => meta('health', { connectionId }),
  subscriptionPlan: connectionId => meta('subscription-plan', { connectionId }),
  installMetaSubscriptions: (connectionId, requestId, expectedPlan) => meta('subscriptions', { connectionId, requestId, expectedPlan, approveSubscriptions: true }),
  bindMetaSelection: (sessionId, brandId, assets, approveSubscriptions) => meta('bind', { sessionId, brandId, assets, confirmOwnership: true, approveSubscriptions }),
  retryMetaSync: connectionId => meta('retry-sync', { connectionId }),
  diagnoseMeta: connectionId => meta('diagnose', { connectionId, readOnly: true }),
  disconnectMeta: connectionId => rpc('marketing_meta_disconnect', { p_connection: connectionId }),
  syncMeta: connectionId => rpc('marketing_meta_request_sync', { p_connection: connectionId }),
  execute: (requestId, content, connections) => rpc('marketing_authorize_execution', { p_request: requestId, p_content: content.id, p_revision: content.revision, p_connections: connections }),
  captionLibrary:(brand,kind,search='',page=1)=>rpc('marketing_caption_library',{p_brand:brand,p_kind:kind,p_search:search,p_page:page,p_size:20}),
  saveCaption:(request,brand,item,data)=>rpc('marketing_caption_save',{p_request:request,p_brand:brand,p_id:item?.id||null,p_revision:item?.revision||0,p_data:data}),
  contentManagement: ({ organizationId, brandId, from = null, to = null, search = '', channel = '', status = '', sort = 'date_desc', group = '', page = 1, pageSize = 20, view = 'list', showRemoved = false, showDeleted = false }) => rpc('marketing_content_management', {
    p_org: organizationId, p_brand: brandId || null, p_from: from, p_to: to, p_search: search, p_channel: channel, p_status: status, p_sort: sort, p_group: group, p_page: page, p_page_size: pageSize, p_view: view, p_show_removed: showRemoved, p_show_deleted: showDeleted,
  }),
  context: () => rpc('marketing_brand_context'),
  publicationAvailability: (request,connection,post,revision,command) => rpc('marketing_publication_availability_command',{p_request:request,p_connection:connection,p_post:post,p_expected_revision:revision,p_command:command}),
  detail: contentId => rpc('marketing_content_detail', { p_content: contentId }),
  read: ({ organizationId, brandId, section, from = null, to = null, page = 1, pageSize = 20 }) => rpc('marketing_read', {
    p_org: organizationId, p_brand: brandId || null, p_surface: section, p_from: from, p_to: to, p_page: page, p_page_size: pageSize,
  }),
  listing: ({ organizationId, brandId, kind, page, pageSize }) => rpc('marketing_listing', { p_org: organizationId, p_brand: brandId || null, p_kind: kind, p_page: page, p_page_size: pageSize }),
  setup: organizationId => rpc('marketing_setup_options', { p_org: organizationId }),
  teamAccess: (command, brandId, payload) => rpc('platform_team_access_command', { p_command: command, p_scope_brand: brandId || null, p_payload: payload }),
  teamBrandAccess: org => rpc('platform_team_brand_access', {p_org:org}),
  memberBrandAccess: (org,employee,brands,revision,request) => rpc('platform_member_brand_access', {p_org:org,p_employee:employee,p_brands:brands,p_expected_revision:revision,p_request:request}),
  accessFingerprint: () => rpc('marketing_access_fingerprint'),
  knowledgeCommand:(request,brand,command,entry,revision,data)=>rpc('marketing_knowledge_command',{p_request:request,p_brand:brand,p_command:command,p_entry:entry||null,p_revision:revision,p_data:data}),
  async uploadMenu(brand,file) {
    const entry=await rpc('marketing_knowledge_prepare_file',{p_brand:brand,p_filename:file.name,p_mime:file.type,p_size:file.size});
    const {error}=await supabase.storage.from(entry.bucket).upload(entry.object_path,file,{contentType:file.type,upsert:false});
    throwSupabaseError('marketing.menu_upload',error);return entry;
  },
  async knowledgeAI(requestId,brandId,kind,entryId=null,preview=null) {
    const {data,error}=await supabase.functions.invoke('marketing-inbox/knowledge',{body:{requestId,brandId,kind,entryId,preview}});
    if(error){let message='Knowledge AI unavailable. Check Brand AI consent and provider configuration; no confirmed knowledge was changed.';if(error.context instanceof Response){try{message=(await error.context.json()).error||message}catch{}}throw new Error(message)}return data;
  },
  async menuSource(entry) {
    const {data,error}=await supabase.storage.from('marketing-knowledge').createSignedUrl(entry.object_path,300);
    throwSupabaseError('marketing.menu_source',error);return data.signedUrl;
  },
  knowledgeProducts:({brandId,search='',category='',outlet='',page=1,size=20})=>rpc('marketing_knowledge_products',{p_brand:brandId,p_search:search,p_category:category,p_outlet:outlet||null,p_page:page,p_size:size}),
  productDescription:(request,brand,entry,revision,data)=>rpc('marketing_product_description_save',{p_request:request,p_brand:brand,p_outlet:entry.outlet_id,p_product_key:entry.product_key,p_revision:revision,p_source_hash:entry.source_hash,p_data:data}),
  knowledgeWorkspace: brandId => rpc('marketing_knowledge_workspace',{p_brand:brandId}),
  knowledge: (brandId, revision, profile) => rpc('marketing_save_knowledge', { p_brand: brandId, p_expected_revision: revision, p_profile: profile }),
  content: ({ requestId, command, organizationId, brandId, content, payload = {} }) => rpc('marketing_content_command', {
    p_request_id: requestId, p_command: command, p_org: organizationId, p_brand: brandId,
    p_content_id: content?.id || null, p_expected_revision: content?.revision || 0, p_payload: payload,
  }),
  async upload(organizationId, brandId, file) {
    const asset = await rpc('marketing_prepare_asset', { p_org: organizationId, p_brand: brandId, p_filename: file.name, p_mime: file.type, p_size: file.size });
    const { error } = await supabase.storage.from(asset.bucket).upload(asset.object_path, file, { contentType: file.type, upsert: false });
    throwSupabaseError('marketing.upload', error);
    return rpc('marketing_finalize_asset', { p_asset: asset.id });
  },
  async assetUrl(asset, {thumbnail=false}={}) {
    if (['retiring','retired'].includes(asset.state)) throw new Error('Publishing snapshot no longer stored. Source and approval evidence remain available.');
    const { data, error } = await supabase.storage.from('marketing-media').createSignedUrl(asset.object_path, 300, thumbnail?{transform:{width:360,height:240,resize:'contain',quality:70}}:undefined);
    throwSupabaseError('marketing.asset_url', error);
    return data.signedUrl;
  },
};
