import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles } from 'lucide-react';
import { EMPLOYEE_ACCESS_STATE } from '../../constants/employeeAccessStates.js';
import { ASSISTANT_STAGING_ALLOWED } from './assistantEnvironment.js';

const AssistantReports = lazy(()=>import('./AssistantReports.jsx'));

// Modules pass a visible, editable question only. No rows, precomputed figures or authority travel with it.
export default function AnalyzeWithAI({ auth, objective='', label='Analyze with AI', disabled=false, onOpenThread }) {
  const [open,setOpen] = useState(null);
  const userId = auth?.user?.id;
  if (!ASSISTANT_STAGING_ALLOWED || !userId || !auth.session || auth.loading || auth.contextLoading || auth.passwordRecovery) return null;
  const {profile} = auth;
  if (profile?.is_active === false || (profile?.access_state && profile.access_state !== EMPLOYEE_ACCESS_STATE.ACTIVE)) return null;
  const identity = JSON.stringify([userId,profile?.role_id,auth.permissions,profile?.role_outlet_ids,profile?.outlet_access_type,profile?.role?.outlet_access_type]);
  return <>
    <button type="button" className="btn-secondary" disabled={disabled} onClick={()=>setOpen(identity)}>
      <Sparkles size={16} aria-hidden="true"/> {label}
    </button>
    {open === identity && createPortal(<Suspense fallback={<p role="status">Opening reports…</p>}>
      <AssistantReports key={identity} userId={userId} allowExport={auth.hasPermission?.("reports.export") === true} objective={objective} onClose={()=>setOpen(null)} onOpenThread={onOpenThread}/>
    </Suspense>,document.body)}
  </>;
}
