import { useState } from "react";
import Field from "../../../components/forms/AdminFormField.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import AdminSettingsSection, { AdminDetailGrid } from "../../../components/layout/AdminSettingsSection.jsx";
import Badge from "../../../components/ui/Badge.jsx";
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
  const saved = settings.data;
  const structured = Boolean(saved?.bank_name && saved.account_holder && saved.account_number);
  const configured = structured || Boolean(saved?.instructions?.trim());
  return <AdminSettingsSection title="Bank Transfer" status={saved &&
    <Badge tone={configured ? "success" : "neutral"}>{configured ? "Configured" : "Setup required"}</Badge>}
    action={manage && saved && <button type="button" className="btn-secondary btn-sm" aria-label="Edit payment instructions"
      onClick={() => { edit(saved); setError(""); }}>Edit</button>}>
    {settings.loading && <p role="status" className="type-body-sm">Loading payment settings…</p>}
    {settings.error && <p role="alert" className="type-body-sm">{settings.error} <button type="button" className="btn-secondary btn-sm"
      onClick={() => refresh(n => n + 1)}>Retry</button></p>}
    {saved && <AdminDetailGrid items={[
      ...fields.filter(([key]) => key !== "instructions" || saved.instructions).map(([key, label]) => [label, saved[key]?.trim() || null]),
      ["Verification method", "Manual evidence review"],
    ]} />}
    {draft && <Drawer width="md" title="Bank Transfer" description="Applies immediately to new orders and statements."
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
  </AdminSettingsSection>;
}
