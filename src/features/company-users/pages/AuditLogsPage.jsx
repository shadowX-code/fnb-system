import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import AuditDetailsDrawer, { auditLabel } from "../../../components/audit/AuditDetailsDrawer.jsx";
import EmptyState from "../../../components/feedback/EmptyState.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { getAuditActionLabel, getAuditModuleLabel } from "../../../../config/auditLog.ts";
import { auditLogService } from "../../../services/auditLogService.js";
import { TRANSACTIONAL_EMAIL_ENVIRONMENT } from "../../../services/transactionalEmailService.js";

const scopes = [{ value:"system",label:"System" },{ value:"business",label:"Business" },{ value:"all",label:"All" }];
const name = (value, label) => label(value) === value ? auditLabel(value) : label(value);
const pageSize = 100;

export default function AuditLogsPage({ auth, ui, store }) {
  const [scope,setScope] = useState("system");
  const [search,setSearch] = useState("");
  const [page,setPage] = useState(0);
  const [refresh,setRefresh] = useState(0);
  const [result,setResult] = useState(null);
  const [error,setError] = useState(false);
  const [selected,setSelected] = useState(null);

  useEffect(() => {
    let current = true;
    setError(false);
    setResult(null);
    const timeout = setTimeout(() => {
      auditLogService.listAuditLogs({ scope,search,offset:page*pageSize })
        .then(rows => { if (current) setResult(rows); })
        .catch(() => { if (current) setError(true); });
    }, 180);
    return () => { current=false; clearTimeout(timeout); };
  }, [scope,search,page,refresh]);

  const open = row => {
    const outlet = store?.outlets?.find(item => item.id === row.outletId)?.name;
    setSelected({ ...row,title:name(row.action,getAuditActionLabel),moduleLabel:name(row.module,getAuditModuleLabel),
      description:row.metadata, facts:{ Role:row.actorRole || null, Outlet:outlet || (row.outlet === "-" ? null : row.outlet),
        Network:row.ip === "-" ? null : row.ip, Device:row.device === "-" ? null : row.device } });
  };
  const rows = result?.slice(0,pageSize) ?? [];
  return <div className="space-y-4">
    <PageHeader section="System" title="Audit Logs" description="Investigate system, security, access and business events."
      actions={<div className="flex flex-wrap gap-2">
        {TRANSACTIONAL_EMAIL_ENVIRONMENT && <a className="btn-secondary" href="/system/transactional-email">Transactional Email</a>}
        {auth?.hasPermission?.("audit_logs.export") && <button className="btn-secondary" type="button" disabled={!rows.length}
          onClick={() => ui.notify({ title:"Audit export prepared",message:`${rows.length} audit rows included.` })}>Export</button>}
      </div>} />
    <DashboardSection density="compact" title="Activity">
      <AdminFilterToolbar compact className="mb-3" ariaLabel="Audit filters" search={<AdminSearchField label="Search audit activity"
        value={search} onChange={value=>{setSearch(value);setPage(0);}} placeholder="Action, actor or reference" />}
        secondaryActions={<button className="btn-secondary" type="button" onClick={()=>setRefresh(value=>value+1)}>Refresh</button>}>
        <SelectField label="Event scope" options={scopes} value={scope} onChange={value=>{setScope(value);setPage(0);}} />
      </AdminFilterToolbar>
      {error && <p role="alert" className="type-body-sm">Audit activity is unavailable. Refresh to try again.</p>}
      {!error && !result && <p role="status" className="type-body-sm">Loading audit activity…</p>}
      {result && (rows.length ? <DataTable density="compact" minWidth={735} rows={rows} getRowKey={row=>row.id} columns={[
        { key:"action",header:"Event",render:row=><div><div className="font-semibold">{name(row.action,getAuditActionLabel)}</div>
          <div className="text-xs text-text-secondary">{name(row.module,getAuditModuleLabel)}</div></div> },
        { key:"target",header:"Record" },{ key:"actor",header:"Actor" },
        { key:"timestamp",header:"Time",render:row=>formatOperationalMoment(row.timestamp) },
        { key:"view",header:"Actions",render:row=><button className="btn-secondary" type="button" onClick={()=>open(row)}>View</button> },
      ]} /> : <EmptyState icon={ShieldCheck} title="No matching audit events" description="Change the event scope or search." />)}
      {(page>0 || result?.length>pageSize) && <div className="mt-3 flex items-center justify-end gap-3">
        <button className="btn-secondary" type="button" disabled={!page || !result} onClick={()=>setPage(value=>value-1)}>Previous</button>
        <span className="type-body-sm">Page {page+1}</span>
        <button className="btn-secondary" type="button" disabled={!result || result.length<=pageSize} onClick={()=>setPage(value=>value+1)}>Next</button>
      </div>}
    </DashboardSection>
    <AuditDetailsDrawer event={selected} onClose={()=>setSelected(null)} />
  </div>;
}
