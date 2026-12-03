import { useState } from "react";
import AdminFormField from "../../components/forms/AdminFormField.jsx";
import AdminSettingsSection, { AdminDetailGrid, AdminSettingRow } from "../../components/layout/AdminSettingsSection.jsx";
import Badge from "../../components/ui/Badge.jsx";
import ConfirmDialog from "../../components/feedback/ConfirmDialog.jsx";
import { formatOperationalMoment } from "../../lib/dateTime.js";
import { paymentGatewayGroups, readPaymentIntegrationSettings, runPaymentProviderAction } from "../../services/paymentIntegrationService.js";

function PaymentMethods({ configured, canManage, busy, perform }) {
  const catalog = configured.method_catalog;
  const choices = catalog?.checkout ?? [];
  const [selected, setSelected] = useState(() => configured.checkout_gateway_codes ?? choices.map(item => item.code));
  const stale = configured.methods_discovered_at && Date.now() - Date.parse(configured.methods_discovered_at) >= 86400000;
  return <AdminSettingsSection title="Payment Methods" action={canManage &&
    <button className="btn-secondary" type="button" disabled={busy} onClick={() => void perform("methods")}>Refresh from Billplz</button>}>
    <AdminSettingRow label="Collection availability" helper={configured.methods_discovered_at && formatOperationalMoment(configured.methods_discovered_at)}>
      {catalog?.methods?.length ? <ul className="flex flex-wrap gap-2" aria-label="Billplz collection methods">
        {catalog.methods.map(method => <li key={method.code}><Badge tone={method.active ? "success" : "neutral"}>
          {method.name} · {method.active ? "Available" : "Inactive"}
        </Badge></li>)}
      </ul> : <span className="text-text-secondary">Awaiting discovery</span>}
    </AdminSettingRow>
    <AdminSettingRow label="Direct routing" helper="Billplz hosted checkout uses the collection’s own settings.">
      <Badge tone={catalog?.gateways_verified && !stale ? "success" : "warning"}>
        {stale ? "Refresh required" : catalog?.gateways_verified ? "Verified" : "Unverified"}
      </Badge>
    </AdminSettingRow>
    <div className="border-t border-border pt-3">
      <h3 className="type-body-sm font-semibold">Enabled gateway preferences</h3>
      {choices.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(paymentGatewayGroups).map(([key, label]) => {
          const options = choices.filter(option => option.group === key);
          return options.length > 0 && <fieldset key={key} className="grid content-start gap-1 pt-2" disabled={busy || stale || !canManage}>
            <legend className="pt-2 type-caption font-semibold text-text-secondary">{label}</legend>
            {options.map(option => <label className="flex min-h-8 items-center gap-2 type-body-sm" key={option.code}>
              <input className="admin-checkbox" type="checkbox" checked={selected.includes(option.code)}
                onChange={event => setSelected(current => event.target.checked ? [...current, option.code] : current.filter(code => code !== option.code))} />
              {option.label}
            </label>)}
          </fieldset>;
        })}
      </div> : <p className="mt-1 type-body-sm text-text-secondary">No active direct gateways were returned.</p>}
    </div>
    {canManage && choices.length > 0 && <button type="button" className="btn-primary" disabled={busy || stale}
      onClick={() => void perform("save_methods", { codes: selected.filter(code => choices.some(item => item.code === code)) })}>Save payment methods</button>}
  </AdminSettingsSection>;
}

export default function PaymentIntegrationSettings({ configured, canManage, onChange, onNotify }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const scope = { legal_entity_id: configured.id, revision: configured.revision ?? null };

  async function perform(action, input = {}) {
    setBusy(true);
    setError("");
    try {
      if (["test", "methods"].includes(action)) await runPaymentProviderAction(action, { ...scope, ...input });
      else await readPaymentIntegrationSettings(action, { ...scope, ...input });
      if (action === "save") setEditing(false);
      onChange();
      onNotify?.({ tone: "success", title: action === "test" ? "Billplz connection verified"
        : action === "methods" ? "Payment methods refreshed" : "Payment settings saved" });
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
    <AdminSettingsSection title="Provider Connection" status={<Badge tone={configured.verified_at ? "success" : "neutral"}>
      {configured.verified_at ? "Verified" : configured.integration_id ? "Unverified" : "Setup required"}
    </Badge>}>
      <AdminDetailGrid items={[
        ["Provider", "Billplz"], ["Environment", "Staging (Sandbox)"], ["Collection ID", configured.merchant_reference],
        ["Last verified", configured.verified_at && formatOperationalMoment(configured.verified_at)],
        ["Online checkout", configured.enabled ? "Enabled" : "Disabled"],
      ]} />
      {canManage && <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" type="button" disabled={busy || !configured.integration_id} onClick={() => void perform("test")}>Test connection</button>
        <button className="btn-secondary" type="button" disabled={busy || (!configured.enabled && (!configured.verified_at || !configured.active))}
          onClick={() => setConfirmation(configured.enabled ? "disable" : "enable")}>
          {configured.enabled ? "Disable online checkout" : "Enable online checkout"}
        </button>
      </div>}
    </AdminSettingsSection>
    <AdminSettingsSection title="Credentials" action={canManage && !editing &&
      <button type="button" className="btn-secondary" disabled={busy || !configured.active} onClick={() => setEditing(true)}>Edit</button>}>
      <AdminDetailGrid items={[["Sandbox API key", configured.integration_id ? "Configured" : "Not configured"],
        ["X Signature key", configured.integration_id ? "Configured" : "Not configured"]]} />
      {editing && <form className="space-y-3 border-t border-border pt-3" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        void perform("save", Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        <fieldset className="grid gap-3 md:grid-cols-3" disabled={busy}>
          <AdminFormField label="Collection ID" required><input className="control w-full" name="merchant_reference" required maxLength={64}
            defaultValue={configured.merchant_reference || ""} /></AdminFormField>
          <AdminFormField label="Sandbox API key" required><input className="control w-full" name="api_key" type="password"
            autoComplete="new-password" required minLength={16} maxLength={160} /></AdminFormField>
          <AdminFormField label="X Signature key" required><input className="control w-full" name="signing_key" type="password"
            autoComplete="new-password" required minLength={16} maxLength={160} /></AdminFormField>
        </fieldset>
        <p className="type-caption text-text-secondary">Saving credentials requires a new connection test before checkout can be enabled.</p>
        <div className="flex gap-2">
          <button type="submit" className="btn-primary" disabled={busy}>Save credentials</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
        </div>
      </form>}
    </AdminSettingsSection>
    {configured.integration_id && <PaymentMethods key={configured.revision + ":" + configured.methods_discovered_at}
      configured={configured} canManage={canManage} busy={busy} perform={perform} />}
    <ConfirmDialog request={confirmation && {
      title: confirmation === "enable" ? "Enable sandbox online checkout?" : "Disable online checkout?",
      message: confirmation === "enable" ? "New eligible orders for this Legal Entity will use the Billplz sandbox."
        : "Existing hosted bills remain reconcilable. New orders follow the available payment settings.",
      confirmLabel: confirmation === "enable" ? "Enable checkout" : "Disable checkout",
    }} onCancel={() => setConfirmation(null)} onConfirm={() => {
      const action = confirmation;
      setConfirmation(null);
      void perform(action);
    }} />
  </>;
}
