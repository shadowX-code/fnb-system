import {supabase} from '../../lib/supabase';
import {throwSupabaseError} from '../../services/supabaseError.js';
async function rpc(name,args){const {data,error}=await supabase.rpc(name,args);throwSupabaseError(`marketing.${name}`,error);return data;}
const view=(org,month,brand,section,task=null)=>rpc('marketing_planner_view',{
 p_org:org,p_month:month,p_brand:brand||null,p_view:section,p_task:task,
});
export const plannerService={
 read:(org,month,brand=null)=>view(org,month,brand,'board'),
 async task(org,month,brand,id){return (await view(org,month,brand,'task',id)).tasks[0]||null;},
 async history(org,month,brand,id){return (await view(org,month,brand,'history',id)).history;},
 async attachments(org,month,brand,id){return (await view(org,month,brand,'preview',id)).assets;},
 async section(org,month,brand,section){return (await view(org,month,brand,section))[section];},
 command:({requestId,org,brand,action,id=null,revision=0,payload={}})=>rpc('marketing_planner_command',{p_request:requestId,p_org:org,p_brand:brand||null,p_action:action,p_id:id,p_revision:revision,p_payload:payload}),
 order:(requestId,org,month,tasks)=>rpc('marketing_planner_order',{p_request:requestId,p_org:org,p_month:month,p_tasks:tasks.map(t=>({id:t.id,revision:t.revision}))}),
};
