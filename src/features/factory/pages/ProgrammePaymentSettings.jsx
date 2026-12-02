import { useState } from "react";
import Field from "../../../components/forms/AdminFormField.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import { factoryService } from "../../../services/factoryService.js";
import useResource from "../hooks/useAgentshipResource.js";

const fields = [["bank_name", "Bank", 120], ["account_holder", "Account holder", 160], ["account_number", "Account number", 50], ["instructions", "Additional instructions", 2000]];

export default function ProgrammePaymentSettings({ programme, manage }) {
  const [revision, refresh] = useState(0);
  const settings = useResource(() => factoryService.agentPaymentSettings(programme), JSON.stringify([programme, revision]));
  const [draft, edit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await factoryService.agentPaymentSettings(programme, draft);
      edit(null);
      refresh((n) => n + 1);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <DashboardSection density="compact" title="Payment Instructions">
    {settings.loading && <p role="status">Loading payment settings…</p>}
    {settings.error && <p role="alert">{settings.error} <button className="btn-secondary" onClick={() => refresh((n) => n + 1)}>Reload</button></p>}
    {settings.data && <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="min-w-0 whitespace-pre-line break-words type-body-sm">{fields.map(([key]) => settings.data[key]).filter(Boolean).join("\n") || "No payment instructions configured."}</p>
      {manage && <button className="btn-secondary" onClick={() => { edit(settings.data); setError(""); }}>Edit payment instructions</button>}
    </div>}
    {draft && <Drawer width="md" title="Payment instructions" description="Applies immediately to new orders and statements."
      onClose={busy ? undefined : () => edit(null)} footer={<button type="submit" form="agent-bank-settings" className="btn-primary" disabled={busy}>Save</button>}>
      <form id="agent-bank-settings" onSubmit={save} className="space-y-3">
        {fields.map(([key, label, maxLength]) => <Field label={label} key={key}>{key === "instructions"
          ? <textarea className="control w-full" value={draft[key] || ""} maxLength={maxLength} disabled={busy} required={!draft.bank_name}
            onChange={(e) => edit({ ...draft, [key]: e.target.value })} />
          : <input className="control w-full" maxLength={maxLength} disabled={busy} value={draft[key] || ""}
            required={Boolean(draft.bank_name || draft.account_holder || draft.account_number)} onChange={(e) => edit({ ...draft, [key]: e.target.value })} />}</Field>)}
        {error && <p role="alert" className="text-danger">{error}</p>}
      </form>
    </Drawer>}
  </DashboardSection>;
}
