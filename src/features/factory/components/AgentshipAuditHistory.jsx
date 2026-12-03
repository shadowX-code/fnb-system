import { useEffect, useState } from "react";
import AuditDetailsDrawer, { auditLabel } from "../../../components/audit/AuditDetailsDrawer.jsx";
import { AdminEvidenceDisclosure } from "../../../components/layout/AdminAnalyticalSurface.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { auditLogService } from "../../../services/auditLogService.js";

const eventName = action => auditLabel(action.replace(/^factory_(agentship_|agents_|agent_programme_)?/,"").replace("customer_referral","affiliate"));

export default function AgentshipAuditHistory({ programme, kind, record, refresh, label = "Audit history" }) {
  const [open,setOpen] = useState(false);
  const [rows,setRows] = useState(null);
  const [error,setError] = useState(false);
  const [event,setEvent] = useState(null);

  useEffect(() => {
    if (!open || !programme || (!record && kind !== "programme")) return;
    let current=true;
    setRows(null);
    setError(false);
    auditLogService.listAgentshipHistory(programme,kind,record)
      .then(data=>{if(current)setRows(data);}).catch(()=>{if(current)setError(true);});
    return ()=>{current=false;};
  }, [open,programme,kind,record,refresh]);

  function inspect(row) {
    const { from, to, ...details } = row.evidence ?? {};
    const transitioned = from != null && to != null && from !== to;
    setEvent({ ...row, title:eventName(row.action), moduleLabel:"Agentship", description:row.metadata,
      ...(transitioned ? { before:{ Status:from },after:{ Status:to },facts:details } : { after:row.evidence }) });
  }

  return <section>
    <AdminEvidenceDisclosure label={label} variant="accordion" open={open} onToggle={setOpen}>
      {open && error && <p role="alert" className="type-body-sm">Audit history is unavailable.</p>}
      {open && !error && !rows && <p role="status" className="type-body-sm">Loading history…</p>}
      {rows?.length === 0 && <p className="type-body-sm text-text-secondary">No audit events for this record.</p>}
      {!!rows?.length && <ul className="divide-y divide-border">{rows.map(row=><li key={row.id}>
        <button className="flex w-full flex-wrap items-center justify-between gap-1 py-2 text-left type-body-sm hover:underline" type="button"
          onClick={()=>inspect(row)}>
          <span>{eventName(row.action)}</span><span className="type-caption text-text-secondary">{formatOperationalMoment(row.timestamp)}</span>
        </button>
      </li>)}</ul>}
    </AdminEvidenceDisclosure>
    <AuditDetailsDrawer event={event} onClose={()=>setEvent(null)} />
  </section>;
}
