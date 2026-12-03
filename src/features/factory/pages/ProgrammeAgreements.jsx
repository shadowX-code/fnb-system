import { useEffect, useState } from "react";
import Modal from "../../../components/feedback/Modal.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import { formatDateDisplay } from "../utils/factoryDates.js";
import { factoryService } from "../../../services/factoryService.js";
const newAgreement = { title:"", terms:"", effective_from:"" };
const errorClass = "type-body-sm font-semibold text-danger";
export function AgreementModal({ individual, onClose, onSave, busy, error }) {
  const [form, setForm] = useState(newAgreement);
  return <Modal title={individual ? "Issue individual agreement" : "Publish Agent Agreement"} description="The effective date and agreement terms are recorded with each acceptance."
    size="lg" onClose={busy ? undefined : onClose} footer={
      <><button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="factory-agent-agreement" type="submit" disabled={busy || !form.effective_from}>Publish</button></>
    }>
    <form id="factory-agent-agreement" className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSave(individual ? "issue_agreement" : "publish_agreement", individual || null, form); }}>
      <Field label="Agreement title">
        <input className="control w-full" required maxLength={120} value={form.title} disabled={busy} onChange={(event) => setForm({ ...form, title: event.target.value })} />
      </Field>
      <Field label="Effective from"><FeedXDatePicker placeholder="Select agreement effective date" required disabled={busy}
        value={form.effective_from} onChange={(effective_from) => setForm({ ...form, effective_from })} /></Field>
      <Field label="Agreement terms" helper="Use Affiliate Sales for customer orders and Agent Referral for agent invitations.">
        <textarea className="control w-full" required maxLength={16000} rows={10} value={form.terms} disabled={busy}
          onChange={(event) => setForm({ ...form, terms: event.target.value })} />
      </Field>
      {error && <p role="alert" className={errorClass}>{error}</p>}
    </form>
  </Modal>;
}


export default function ProgrammeAgreements({ programme, manage }) {
  const [selected,setSelected] = useState(null);
  const [data,setData] = useState(null);
  const [error,setError] = useState("");
  const [creating,setCreating] = useState(false);
  const [busy,setBusy] = useState(false);
  const [viewing,setViewing] = useState(null);
  const [refresh,setRefresh] = useState(0);
  const id=programme || selected;
  useEffect(() => {
    let active=true;
    setData(null); setError("");
    factoryService.readFactoryAgents({ programme:id, view:"agreements" }).then(
      result => { if(active) setData(result); }, cause => { if(active) setError(cause.message); });
    return () => { active=false; };
  }, [id,refresh]);
  async function publish(action, record, form) {
    setBusy(true); setError("");
    try {
      await factoryService.updateFactoryAgent(data.programme_id,action,record,form);
      setCreating(false); setRefresh(value=>value+1);
    } catch(cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const loading=!data && !error;
  return <section className="space-y-3" aria-label="Agreement versions">
    <div className="flex flex-wrap items-end justify-between gap-3">
      {!programme && <SelectField label="Programme" value={data?.programme_id || id || ""} onChange={setSelected}
        options={(data?.programmes || []).map(item=>({value:item.id,label:item.name}))} />}
      {manage && data?.programme_id && <button type="button" className="btn-secondary" onClick={()=>setCreating(true)}>New Agreement Version</button>}
    </div>
    {error && !creating && <p role="alert">{error} <button className="btn-secondary" onClick={()=>setRefresh(value=>value+1)}>Retry</button></p>}
    <FactoryDataSurface><FactoryTable mobileLayout="stack" loading={loading} rows={data?.agreements || []} emptyTitle="No agreement versions" emptyDescription={null}
        columns={[
          { key: "title", label: "Agreement" },
          { key: "version", label: "Version" },
          { key: "effective_from", label: "Effective from", render: (row) => formatDateDisplay(row.effective_from) },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.version === data?.current_agreement_version
            ? "Active" : row.effective_from > data?.today ? "Scheduled" : "Superseded"} /> },
          { key: "actions", label: "Actions", align: "right", render: (row) => <FactoryRowActions onView={() => setViewing(row)} /> },
        ]} /></FactoryDataSurface>
    {viewing && <Modal title={viewing.title} description={`Version ${viewing.version} · ${formatDateDisplay(viewing.effective_from)}`} onClose={()=>setViewing(null)}>
      <p className="whitespace-pre-wrap break-words">{viewing.terms}</p></Modal>}
    {creating && <AgreementModal busy={busy} error={error} onClose={()=>{ setCreating(false); setError(""); }} onSave={publish} />}
  </section>;
}
