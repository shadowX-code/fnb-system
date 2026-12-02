import { useEffect, useState } from "react";
import AdminFormField from "../../components/forms/AdminFormField.jsx";
import SelectField from "../../components/forms/SelectField.jsx";
import PageHeader from "../../components/layout/PageHeader.jsx";
import DashboardSection from "../../components/layout/DashboardSection.jsx";
import DataTable from "../../components/tables/DataTable.jsx";
import Badge from "../../components/ui/Badge.jsx";
import ConfirmDialog from "../../components/feedback/ConfirmDialog.jsx";
import { formatOperationalMoment } from "../../lib/dateTime.js";
import { supabase } from "../../lib/supabase";

const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const groups = { fpx: "FPX · Online banking", card: "Credit / Debit Card", e_wallet: "E-Wallet", duitnow_qr: "DuitNow QR", simulator: "Sandbox Simulator" };
const states = {
  creating: ["Creating bill", "neutral"], pending: ["Pending", "warning"], failed: ["Payment failed", "danger"],
  retryable: ["Could not create bill", "danger"], uncertain: ["Bill lookup required", "warning"],
  paid: ["Paid", "success"], closed: ["Closed", "neutral"], review: ["Payment exception", "danger"],
};
async function readSettings(action, data = {}) {
  const { data: result, error } = await supabase.rpc("feedx_payment_admin", { p_action: action, p_data: data });
  if (error) throw new Error(action === "save" && error.code !== "40001"
    ? "Check the sandbox keys and collection ID. A collection can belong to only one Legal Entity." : error.message);
  return result;
}
async function callProvider(action, body) {
  const { error } = await supabase.functions.invoke("payment-integrations/admin/" + action, { body });
  if (error) throw new Error("Billplz could not verify the connection or transaction. Check the sandbox collection and bill reference.");
}

function PaymentMethods({ configured, canManage, busy, perform }) {
  const catalog = configured.method_catalog;
  const choices = catalog?.checkout ?? [];
  const [selected, setSelected] = useState(() => configured.checkout_gateway_codes ?? choices.map(item => item.code));
  const stale = configured.methods_discovered_at && Date.now() - Date.parse(configured.methods_discovered_at) >= 86400000;
  return <DashboardSection density="compact" title="Payment Methods" action={canManage && configured.integration_id &&
    <button className="btn-secondary" type="button" disabled={busy} onClick={() => void perform("methods")}>Refresh from Billplz</button>}>
    <div className="space-y-3">
      <p className="text-sm text-text-secondary">Choose which active Billplz gateways to show in Public Shop for this Legal Entity. The hosted Billplz page uses the collection’s own settings.</p>
      {configured.methods_discovered_at && <p className="text-sm text-text-secondary">
        {stale ? "Discovery expired · " : "Checked "}{formatOperationalMoment(configured.methods_discovered_at)}
        {catalog?.gateways_verified === false && " · Direct gateway availability unverified"}
      </p>}
      {catalog?.methods?.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Billplz collection methods">
        {catalog.methods.map(method => <li key={method.code}><Badge tone={method.active ? "success" : "neutral"}>
          {method.name} · {method.active ? "Collection enabled" : "Collection disabled"}
        </Badge></li>)}
      </ul>}
      {!catalog && <p className="text-sm text-text-secondary">Refresh to see the methods provisioned for this Sandbox collection.</p>}
      {catalog && Object.entries(groups).map(([key, label]) => {
        const options = choices.filter(option => option.group === key);
        return <fieldset key={key} className="grid gap-2 border-t border-border py-2" disabled={busy || stale || !canManage}>
          <legend className="text-sm font-semibold">{label}</legend>
          {options.length ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{options.map(option =>
            <label key={option.code} className="flex min-h-8 items-center gap-2 text-sm">
              <input className="admin-checkbox" type="checkbox" checked={selected.includes(option.code)} onChange={event => {
                const enabled = event.target.checked;
                setSelected(current => enabled ? [...current, option.code] : current.filter(code => code !== option.code));
              }} />{option.label}
            </label>)}</div> : <p className="text-sm text-text-secondary">
              {catalog.gateways_verified ? "No active gateway for this collection." : "Gateway availability unverified."}
            </p>}
        </fieldset>;
      })}
      {canManage && choices.length > 0 && <button type="button" className="btn-primary" disabled={busy || stale}
        onClick={() => void perform("save_methods", { codes: selected.filter(code => choices.some(item => item.code === code)) })}>Save payment methods</button>}
    </div>
  </DashboardSection>;
}

export default function PaymentIntegrationsPage() {
  const [list, setList] = useState(null);
  const [entity, setEntity] = useState("");
  const [scoped, setScoped] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [selected, setSelected] = useState(null);
  const configured = scoped?.entities?.[0];
  const canManage = list?.can_manage;
  const scope = { legal_entity_id: entity, revision: configured?.revision ?? null };

  useEffect(() => {
    let current = true;
    readSettings("list").then(result => { if (current) setList(result); })
      .catch(cause => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!entity) return undefined;
    let current = true;
    readSettings("list", { legal_entity_id: entity }).then(result => { if (current) setScoped(result); })
      .catch(cause => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, [entity]);

  async function perform(action, input = {}, form) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (["test", "reconcile", "methods"].includes(action)) await callProvider(action, { ...scope, ...input });
      else await readSettings(action, { ...scope, ...input });
      form?.reset();
      const updated = await readSettings("list", { legal_entity_id: entity });
      setScoped(updated);
      setSelected(row => row ? updated.transactions.find(item => item.id === row.id) ?? null : null);
      setNotice(action === "test" ? "Billplz sandbox collection verified." : action === "reconcile" ? "Reconciliation completed." : action === "methods" ? "Billplz payment methods refreshed." : "Settings saved.");
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-4">
    <PageHeader section="Settings" title="Payment Integrations"
      description="Manage sandbox payment providers by Legal Entity." metadata={<Badge tone="neutral">Staging</Badge>} />
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="text-sm text-text-secondary">{notice}</p>}
    {list && <div className="max-w-lg"><SelectField label="Legal Entity" value={entity} disabled={busy}
      options={[{ value: "", label: "Select a Legal Entity", disabled: true }, ...list.entities.map(e => ({ value: e.id, label: e.name }))]}
      onChange={value => { setScoped(null); setSelected(null); setNotice(""); setError(""); setEntity(value); }} /></div>}
    {entity && !scoped && !error && <p role="status">Loading payment settings…</p>}
    {configured && <>
      <DashboardSection density="compact" title="Billplz" action={<Badge tone={configured.enabled ? "success" : "neutral"}>
        {configured.enabled ? "Checkout enabled" : configured.verified_at ? "Connection verified" : configured.integration_id ? "Connection unverified" : "Setup required"}
      </Badge>}>
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            {configured.merchant_reference ? "Sandbox collection " + configured.merchant_reference : "Set up a Billplz sandbox collection to accept online payments."}
            {configured.verified_at && " · Verified " + formatOperationalMoment(configured.verified_at)}
          </p>
          {canManage && <>
            <form key={entity + ":" + configured.revision} className="space-y-3" autoComplete="off" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget;
              void perform("save", Object.fromEntries(new FormData(form)), form);
            }}>
              <fieldset className="grid gap-3 md:grid-cols-3" disabled={busy || !configured.active}>
                <AdminFormField label="Collection ID" required><input className="control" name="merchant_reference" required maxLength={64} defaultValue={configured.merchant_reference || ""} /></AdminFormField>
                <AdminFormField label="Sandbox API key" required><input className="control" name="api_key" type="password" autoComplete="off" required minLength={16} maxLength={160} /></AdminFormField>
                <AdminFormField label="X Signature key" required><input className="control" name="signing_key" type="password" autoComplete="off" required minLength={16} maxLength={160} /></AdminFormField>
              </fieldset>
              <div className="flex flex-wrap gap-2">
                <button className="btn-secondary" type="submit" disabled={busy || !configured.active}>Save credentials</button>
                <button className="btn-secondary" type="button" disabled={busy || !configured.integration_id} onClick={() => void perform("test")}>Test connection</button>
                <button className="btn-primary" type="button" disabled={busy || (!configured.enabled && (!configured.verified_at || !configured.active))}
                  onClick={() => setConfirmation(configured.enabled ? "disable" : "enable")}>
                  {configured.enabled ? "Disable online checkout" : "Enable online checkout"}
                </button>
              </div>
            </form>
            <p className="text-xs text-text-secondary">Saving credentials returns the connection to setup. Previously issued bills can still be reconciled.</p>
          </>}
        </div>
      </DashboardSection>
      {configured.integration_id && <PaymentMethods key={entity + ":" + configured.revision + ":" + configured.methods_discovered_at}
        configured={configured} canManage={canManage} busy={busy} perform={perform} />}
      <DashboardSection density="compact" title="Recent transactions">
        {scoped.transactions.length ? <DataTable rows={scoped.transactions} getRowKey={row => row.id} density="compact" minWidth={650} columns={[
          { key: "order_number", header: "Order" },
          { key: "provider_id", header: "Bill", render: row => row.provider_id || "Unlinked" },
          { key: "amount_minor", header: "Amount", align: "right", render: row => money.format(row.amount_minor / 100) },
          { key: "state", header: "Status", render: row => <Badge tone={states[row.state][1]}>{states[row.state][0]}</Badge> },
          { key: "created_at", header: "Created", render: row => formatOperationalMoment(row.created_at) },
          ...(canManage ? [{ key: "actions", header: "Actions", render: row =>
            <button className="btn-secondary" type="button" disabled={busy} onClick={() => setSelected(row)}>Inspect</button> }] : []),
        ]} /> : <p className="text-sm text-text-secondary">No online payment attempts for this Legal Entity.</p>}
        {selected && <form key={selected.id} className="mt-3 grid gap-3 rounded-lg border border-border p-3" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void perform("reconcile", { attempt_id: selected.id, provider_id: fields.get("provider_id"), close: fields.has("close") });
        }}>
          <div><strong>{selected.order_number}</strong><p className="break-all text-xs text-text-secondary">FeedX payment reference {selected.id}</p></div>
          {selected.state === "review" && <p role="status" className="text-sm">Billplz reported money received. Match the receipt to the order in the merchant dashboard before handling it as a payment exception.</p>}
          <AdminFormField label="Billplz bill ID" required><input className="control" name="provider_id" required defaultValue={selected.provider_id || ""} maxLength={80} /></AdminFormField>
          {["pending", "failed", "uncertain"].includes(selected.state) && <label className="flex items-center gap-2 text-sm"><input name="close" type="checkbox" className="admin-checkbox" /> Close the bill if unpaid</label>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={busy} type="submit">Reconcile</button>
            {selected.state === "uncertain" && <button className="btn-secondary" disabled={busy} type="button" onClick={() => setConfirmation("confirm_no_bill")}>Confirm no bill exists</button>}
            <button className="btn-ghost" type="button" disabled={busy} onClick={() => setSelected(null)}>Close</button>
          </div>
        </form>}
      </DashboardSection>
    </>}
    <ConfirmDialog request={confirmation ? {
      title: confirmation === "enable" ? "Enable sandbox online checkout?" : confirmation === "disable" ? "Disable online checkout?" : "Confirm no Billplz bill exists?",
      message: confirmation === "enable" ? "New eligible retail orders for this Legal Entity will use the Billplz sandbox."
        : confirmation === "disable" ? "Existing hosted bills remain reconcilable. New orders follow the existing payment settings."
        : "Search the merchant dashboard for this exact FeedX payment reference before confirming. This closes the payment attempt and allows unpaid stock to expire.",
      confirmLabel: confirmation === "enable" ? "Enable checkout" : confirmation === "disable" ? "Disable checkout" : "Confirm no bill",
    } : null}
      onCancel={() => setConfirmation(null)} onConfirm={() => {
        const action = confirmation;
        setConfirmation(null);
        void perform(action, action === "confirm_no_bill" ? { attempt_id: selected.id, confirmed_reference: selected.id } : {});
      }} />
  </div>;
}
