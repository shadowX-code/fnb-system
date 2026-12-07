import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import {assistantCall} from './nativeAssistantService.js';
import {useAssistantSettingsQuery} from './useAssistantSettingsQuery.js';
import { Download, FileText, Sparkles } from 'lucide-react';
import { EMPLOYEE_ACCESS_STATE } from '../../constants/employeeAccessStates.js';
import { ASSISTANT_STAGING_ALLOWED } from './assistantEnvironment.js';

const AssistantReports = lazy(()=>import('./AssistantReports.jsx'));

// Modules pass a visible, editable question only. No rows, precomputed figures or authority travel with it.
export default function AnalyzeWithAI({ auth, objective='', label='Analyze with AI', disabled=false, onOpenThread, moduleId, resourceId, context, exportMode=false }) {

  const userId = auth?.user?.id;
  if (!ASSISTANT_STAGING_ALLOWED || !userId || !auth.session || auth.loading || auth.contextLoading || auth.passwordRecovery) return null;
  const {profile} = auth;
  if (profile?.is_active === false || (profile?.access_state && profile.access_state !== EMPLOYEE_ACCESS_STATE.ACTIVE)) return null;
  const identity = JSON.stringify([userId,profile?.role_id,auth.permissions,profile?.role_outlet_ids,profile?.outlet_access_type,profile?.role?.outlet_access_type]);
  const props={userId,identity,auth,objective,label,disabled,onOpenThread,moduleId,resourceId,context,exportMode};
  return moduleId||resourceId ? <AuthorizedEntry key={identity} {...props}/> : <Entry {...props}/>;
}

const readStatus=signal=>assistantCall('status',{},signal);
function AuthorizedEntry(props){
  const {data,error}=useAssistantSettingsQuery(props.identity,readStatus);
  if(error||!data?.runtime?.ready||!data.runtime.capabilities?.some(c=>
    c.kind==='READ'&&c.availability==='connected'&&c.knowledge?.availability!=='denied'&&
    (props.resourceId?c.id===props.resourceId:[c.module_id,...c.related_module_ids||[]].includes(props.moduleId))))return null;
  return <Entry {...props}/>;
}

function Entry({userId,identity,auth,objective,label,disabled,onOpenThread,context,exportMode}){
  const [open,setOpen]=useState(null);
  const Icon=exportMode?Download:label==='Reports'?FileText:Sparkles;
  return <>
    <button type="button" className="btn-secondary" disabled={disabled} onClick={()=>setOpen({identity,context,objective})}>
      <Icon size={16} aria-hidden="true"/> {label}
    </button>
    {open?.identity === identity && createPortal(<Suspense fallback={<p role="status">Opening reports…</p>}>
      <AssistantReports exportMode={exportMode} context={open.context} key={identity} userId={userId} allowExport={auth.hasPermission?.("reports.export") === true} objective={open.objective} onClose={()=>setOpen(null)} onOpenThread={onOpenThread}/>
    </Suspense>,document.body)}
  </>;
}
