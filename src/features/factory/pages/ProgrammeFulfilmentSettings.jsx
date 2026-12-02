import { useState } from "react";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { money } from "../utils/factoryFormatters.js";
import useResource from "../hooks/useAgentshipResource.js";

const rules = [
  { value: "disabled", label: "Unavailable" },
  { value: "free", label: "Free delivery" },
  { value: "fixed", label: "Fixed delivery fee" },
  { value: "manual", label: "Manual quotation" },
];

export default function ProgrammeFulfilmentSettings({ programme, manage }) {
  const [refresh, reload] = useState(0);
  const read = useResource(() => factoryService.agentFulfilmentSettings(programme), JSON.stringify([programme, refresh]));
  const [draft, edit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (key, value) => edit(previous => ({ ...previous, [key]: value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { revision, pickup_enabled, pickup_name, pickup_address, pickup_hours, pickup_contact, pickup_instructions,
        delivery_rule, fixed_fee } = draft;
      await factoryService.agentFulfilmentSettings(programme, { revision, pickup_enabled, pickup_name, pickup_address, pickup_hours, pickup_contact, pickup_instructions,
        delivery_rule: delivery_rule === "disabled" ? null : delivery_rule, fixed_fee: delivery_rule === "fixed" ? Number(fixed_fee) : null });
      edit(null);
      reload(n => n + 1);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  return <DashboardSection density="compact" title="Delivery & Pickup Settings">
    {read.loading && <p role="status">Loading delivery and pickup settings…</p>}
    {read.error && <div role="alert">{read.error} <button className="btn-secondary" onClick={() => reload(n => n + 1)}>Reload</button></div>}
    {read.data && <div className="flex flex-wrap items-start justify-between gap-3">
      <dl className="grid gap-2 sm:grid-cols-2 sm:gap-6">
        <div><dt className="type-caption text-text-secondary">Delivery</dt><dd className="type-body-sm">
          {rules.find(rule => rule.value === read.data.delivery_rule)?.label || "Unavailable"}
          {read.data.delivery_rule === "fixed" && " · " + money(read.data.fixed_fee)}</dd></div>
        <div><dt className="type-caption text-text-secondary">Self Pickup</dt><dd className="type-body-sm">{read.data.pickup_enabled ? read.data.pickup_name : "Unavailable"}</dd></div>
      </dl>
      {manage && <button className="btn-secondary" onClick={() => { edit({ ...read.data, pickup_enabled: Boolean(read.data.pickup_enabled), delivery_rule: read.data.delivery_rule || "disabled" }); setError(""); }}>Edit delivery and pickup settings</button>}
    </div>}
    {draft && <Drawer width="md" title="Delivery & Pickup Settings" description="Changes apply to new wholesale orders and consignment requests."
      onClose={busy ? undefined : () => edit(null)} footer={<button type="submit" form="programme-fulfilment" className="btn-primary" disabled={busy}>Save</button>}>
      <form className="space-y-4" id="programme-fulfilment" onSubmit={save}><fieldset disabled={busy} className="space-y-3">
        <SelectField label="Delivery fee rule" options={rules} value={draft.delivery_rule} onChange={value => update("delivery_rule", value)} />
        {draft.delivery_rule === "fixed" && <Field label="Delivery fee (RM)"><input className="control w-full" type="number"
          min="0.01" max="999999" step="0.01" required value={draft.fixed_fee ?? ""} onChange={event => update("fixed_fee", event.target.value)} /></Field>}
        {draft.delivery_rule === "manual" && <p className="type-caption text-text-secondary">Confirm the delivery fee in each transaction before collecting payment or dispatching stock.</p>}
        <label className="flex min-h-10 items-center gap-2 type-body-sm font-semibold">
          <input type="checkbox" checked={draft.pickup_enabled} onChange={event => update("pickup_enabled", event.target.checked)} />
          Enable Self Pickup
        </label>
        {draft.pickup_enabled && <>
          <Field label="Pickup point name"><input className="control w-full" required maxLength={160} value={draft.pickup_name || ""}
            onChange={event => update("pickup_name", event.target.value)} /></Field>
          <Field label="Full collection address"><textarea className="control w-full" required maxLength={500} rows={3} value={draft.pickup_address || ""}
            onChange={event => update("pickup_address", event.target.value)} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">{[["pickup_hours", "Collection hours", 200], ["pickup_contact", "Collection contact", 160]].map(([key, label, max]) =>
            <Field key={key} label={label}><input className="control w-full" required maxLength={max}
              value={draft[key] || ""} onChange={event => update(key, event.target.value)} /></Field>)}</div>
          <Field label="Pickup instructions (optional)"><textarea className="control w-full" maxLength={500} rows={2} value={draft.pickup_instructions || ""}
            onChange={event => update("pickup_instructions", event.target.value)} /></Field>
        </>}
        {error && <div role="alert" className="space-y-2 text-danger"><p>{error}</p>
          {error.includes("changed") && <button className="btn-secondary" type="button" onClick={() => { edit(null); reload(n => n + 1); }}>Reload latest settings</button>}</div>}
      </fieldset></form>
    </Drawer>}
  </DashboardSection>;
}
