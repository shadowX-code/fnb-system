import AgentshipAuditHistory from "../components/AgentshipAuditHistory.jsx";
import ProgrammeAgreements from "./ProgrammeAgreements.jsx";
import { displayAgentshipError } from "../utils/agentshipLabels.js";
import ProgrammeFulfilmentSettings from "./ProgrammeFulfilmentSettings.jsx";
import ProgrammePaymentSettings from "./ProgrammePaymentSettings.jsx";
import ProgrammeStorefrontSettings from "./ProgrammeStorefrontSettings.jsx";
import ProgrammeOnlinePayment from "./ProgrammeOnlinePayment.jsx";
import ProgrammeSalesPolicy from "./ProgrammeSalesPolicy.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import Modal from "../../../components/feedback/Modal.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import ProgrammeProducts from "./ProgrammeProducts.jsx";
import RankPreview from "./ProgrammePayoutPreview.jsx";
import { RankMatrix } from "./ProgrammeRanks.jsx";
import { factoryService } from "../../../services/factoryService.js";
import SelectField from "../../../components/forms/SelectField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatDateDisplay } from "../utils/factoryDates.js";

const settingsTabs = [
  { value: "general", label: "General" },
  { value: "sales", label: "Sales Policy" },
  { value: "products", label: "Products" },
  { value: "ranks", label: "Ranks" },
  { value: "operations", label: "Operations" },
];
const agreementsTab = { value: "agreements", label: "Agreements" };
const policyTabs = ["general", "sales", "products", "ranks"];
const named = (row) => ({ value: row.id, label: row.active === false ? `${row.name} (inactive)` : row.name, disabled: row.active === false });

function Select({ label, value, onChange, options, disabled, wrapValue }) {
  return <SelectField buttonClassName={wrapValue ? "admin-select-wrap" : ""} label={label} value={value} disabled={disabled} onChange={onChange}
    options={options.map(([value, label]) => ({ value, label }))} />;
}

function PolicyFields({ form, setForm, data, disabled, tab, edited, dateError, dateButton, clearDateError }) {
  const { settings } = form;
  const operators = form.operator_snapshot ? [named({ ...form.operator_snapshot, active: true })] : data.operators.map(named);
  const snapshots = new Map((form.product_snapshots || []).map((sku) => [sku.id, sku]));
  const skus = data.skus.map((sku) => ({ ...sku, ...snapshots.get(sku.id) }));
  function update(patch) {
    setForm((current) => ({ ...(current || form), settings: { ...(current || form).settings, ...patch } }));
  }
  return <>
    <div role="tabpanel" aria-label="General" data-settings-tab="general" hidden={tab !== "general"}>
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        <DashboardSection density="compact" title="Programme details">
          <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,12rem)]">
            <Field label="Programme name"><input className="control w-full" value={form.name} required maxLength={120}
              onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
            <Field label="Operating Legal Entity">
              <SearchableSelect value={form.legal_entity_id || ""} options={[{ value: "", label: "Select Legal Entity" }, ...operators]}
                ariaLabel="Operating Legal Entity" disabled={disabled} onChange={(id) => setForm({ ...form, legal_entity_id: id || null })} />
            </Field>
            <Field label="Effective from" helper="Malaysia business date. Required for publication." error={dateError && <span id="policy-date-error" role="alert">{dateError}</span>}>
              <FeedXDatePicker placeholder="Select effective date" value={form.effective_from || ""} disabled={disabled}
                buttonRef={dateButton} error={!!dateError} describedBy={dateError ? "policy-date-error" : undefined}
                onChange={(date) => { clearDateError(); setForm({ ...form, effective_from: date || null }); }} />
            </Field>
          </div>
        </DashboardSection>
      </fieldset>
    </div>
    <div role="tabpanel" aria-label="Sales Policy" data-settings-tab="sales" hidden={tab !== "sales"}>
      <ProgrammeSalesPolicy settings={settings} paymentPolicy={data.payment_method_policy} referralActive={form.agent_referral_active} disabled={disabled} update={update} />
    </div>
    <div role="tabpanel" aria-label="Products" data-settings-tab="products" hidden={tab !== "products"}>
      <ProgrammeProducts settings={settings} skus={skus} disabled={disabled} update={update} />
    </div>
    <div role="tabpanel" aria-label="Ranks" data-settings-tab="ranks" hidden={tab !== "ranks"} className="space-y-3">
      <RankMatrix settings={settings} disabled={disabled} update={update} />
      {tab === "ranks" && <RankPreview policyId={form.id} settings={settings} skus={skus} dirty={edited} />}
    </div>
  </>;
}

function NewProgrammeModal({ onClose, onCreate, busy, error }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  return <Modal title="New Agent Programme" onClose={busy ? undefined : onClose} footer={
    <button className="btn-primary" type="submit" form="agent-programme-create" disabled={busy}>Create Draft</button>
  }>
    <form id="agent-programme-create" className="space-y-3" onSubmit={(event) => { event.preventDefault(); onCreate({ name, slug }); }}>
      {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
      <Field label="Programme name"><input className="control w-full" value={name} required maxLength={120}
        onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="Programme code" helper="Use letters, numbers and hyphens. The code is permanent.">
        <input className="control w-full" value={slug} required maxLength={60} pattern="[a-z][a-z0-9]*(?:-[a-z0-9]+)*"
          onChange={(event) => setSlug(event.target.value.toLowerCase())} />
      </Field>
    </form>
  </Modal>;
}

export default function FactoryAgentProgrammePage() {
  const {can}=useFactoryPermissions();
  if (!can("factory_agent_programme.view") && can("factory_agents.view")) return <div className="space-y-4">
    <PageHeader section="Agentship" title="Programme Settings" />
    <AdminUnderlineTabs tabs={[agreementsTab]} value="agreements" ariaLabel="Programme settings" onChange={()=>{}} />
    <ProgrammeAgreements manage={can("factory_agent_programme.publish")} />
  </div>;
  return <PolicySettings />;
}

function PolicySettings() {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agent_programme.manage");
  const canViewAgreements = can("factory_agents.view");
  const canViewPaymentIntegrations = can("payment_integrations.view");
  const canPublish = can("factory_agent_programme.publish");
  const [data, setData] = useState(null);
  const [programmeId, setProgrammeId] = useState(() => new URLSearchParams(window.location.search).get("programme") || "");
  const [policyId, setPolicyId] = useState("");
  const [edited, setEdited] = useState(null);
  const [tab, setTab] = useState(() => new URLSearchParams(window.location.search).get("section") === "operations" ? "operations" : "general");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [recovery, setRecovery] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [dateError, setDateError] = useState("");
  const dateControl = useRef(null);
  const header = useRef(null);
  const dateButton = useCallback((node) => { dateControl.current = node; }, []);

  const refresh = useCallback(async (selectedId) => {
    const next = await factoryService.readAgentProgrammeSettings();
    setData(next);
    if (selectedId) {
      setProgrammeId(next.programmes.find((item) => item.policies.some((policy) => policy.id === selectedId))?.id || "");
      setPolicyId(selectedId);
    }
    setEdited(null);
    setRecovery(null);
    setDateError("");
  }, []);

  useEffect(() => {
    refresh().catch((cause) => setError(displayAgentshipError(cause.message)));
  }, [refresh]);

  const programme = data?.programmes.find((item) => item.id === programmeId) || data?.programmes[0];
  const currentPolicy = programme?.policies.find((item) => item.published_at && item.effective_from <= data.today);
  const draft = programme?.policies.find((item) => !item.published_at);
  const policy = programme?.policies.find((item) => item.id === policyId) || draft || currentPolicy || programme?.policies[0];
  const form = edited || policy;
  const dirty = !!edited && JSON.stringify(edited) !== JSON.stringify(policy);
  const limited = busy || !!recovery;
  const editable = manage && policy && !policy.published_at;
  const publishable = canPublish && policy && !policy.published_at;
  const onPolicyTab = policyTabs.includes(tab);
  const operationsPolicy = currentPolicy || policy;
  const operationsEntity = operationsPolicy?.legal_entity_id;

  const policyState = (item) => {
    if (!item.published_at) return "Draft";
    if (item.effective_from > data.today) return "Scheduled";
    return item.id === currentPolicy?.id ? "Active" : "Superseded";
  };

  // Wait for General to be visible and the busy fieldset to be enabled before moving focus.
  useEffect(() => {
    if (busy || creating || (!dateError && !error)) return;
    header.current?.scrollIntoView?.({ block: "start" });
    if (dateError) dateControl.current?.focus();
  }, [dateError, error, busy, creating]);

  async function run(action, payload, isNew = false) {
    setBusy(true);
    setError("");
    setDateError("");
    setStatus("");
    setConfirming(false);
    try {
      const resultId = await factoryService.saveAgentProgrammePolicy(action, isNew ? null : programme?.id, policy, payload);
      if (action === "validate_publication") {
        setConfirming(true);
        return;
      }
      setCreating(false);
      setEdited(null);
      setRecovery({ id: resultId });
      setStatus({ start: "Draft created.", save: "Draft saved.", publish: "Policy published." }[action]);
      await refresh(resultId);
    } catch (cause) {
      if (cause.details === "effective_from") {
        setTab("general");
        setDateError(cause.cause?.message || cause.message);
      } else if (cause.details === "policy_conflict") {
        setRecovery({ id: policy?.id, conflict: true });
        setError(displayAgentshipError(cause.cause?.message || cause.message));
      } else {
        setError(displayAgentshipError(cause.message));
      }
    } finally {
      setBusy(false);
    }
  }

  async function recover() {
    setBusy(true);
    setError("");
    try { await refresh(recovery?.id); }
    catch (cause) { setError(displayAgentshipError(cause.message)); }
    finally { setBusy(false); }
  }

  return <div className="min-w-0 space-y-4">
    <div ref={header} className={(dateError || error) && !creating ? "sticky top-0 z-20 bg-surface py-1" : undefined}><PageHeader section="Agentship" title="Programme Settings"
      actions={manage && <button className="btn-secondary" type="button" disabled={limited || dirty || !data}
        onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> New Programme</button>} /></div>
    {error && !creating && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 type-body-sm">
      <span>{error}</span>
      {(recovery || !data) && <button className="btn-secondary" type="button" disabled={busy} onClick={recover}>
        {recovery?.conflict ? (dirty ? "Discard edits and load latest" : "Load latest version") : "Retry"}
      </button>}
    </div>}
    {status && <p role="status" className="type-body-sm font-semibold text-text-secondary">{status}</p>}
    {!data && !error && <p role="status" className="card p-4 type-body-sm">Loading programme settings…</p>}
    {data && !programme && <p className="card p-4 type-body-sm">No Agent Programmes yet.</p>}
    {programme && <>
      <section aria-label="Policy versions" className="grid items-end gap-3 sm:grid-cols-[minmax(0,22rem)_minmax(0,22rem)_auto]">
        <Select wrapValue label="Programme" value={programme.id} disabled={limited || dirty}
          options={data.programmes.map((item) => [item.id, item.policies[0]?.name || item.slug])}
          onChange={(id) => { setProgrammeId(id); setPolicyId(""); setEdited(null); setDateError(""); setError(""); setStatus(""); }} />
        {policy && onPolicyTab && <Select wrapValue label="Policy version" value={policy.id} disabled={limited || dirty}
          options={programme.policies.map((item) => [
            item.id, `Version ${item.version} · ${policyState(item)}${item.effective_from ? ` · ${formatDateDisplay(item.effective_from)}` : ""}`,
          ])}
          onChange={(id) => { setPolicyId(id); setEdited(null); setDateError(""); setError(""); setStatus(""); }} />}
        {onPolicyTab && manage && policy && !draft && <button className="btn-secondary justify-self-start" disabled={limited} type="button"
          onClick={() => run("start")}>Start Next Draft</button>}
      </section>
      <AdminUnderlineTabs tabs={canViewAgreements ? [...settingsTabs, agreementsTab] : settingsTabs}
        value={tab} onChange={setTab} ariaLabel="Programme settings" />
      {!policy && onPolicyTab && <p role="status">No policy version is available for this programme.</p>}
      {policy && <form id="programme-policy" hidden={!onPolicyTab} className="min-w-0" onInvalidCapture={(event) => {
        const control = event.target;
        if (control !== event.currentTarget.querySelector("input:invalid, select:invalid, textarea:invalid")) return;
        const disclosure = control.closest("details");
        if (disclosure) disclosure.open = true;
        const section = control.closest("[data-settings-tab]")?.dataset.settingsTab;
        if (section && section !== tab) {
          event.preventDefault();
          setTab(section);
          requestAnimationFrame(() => { control.focus(); control.reportValidity(); });
        }
      }} onSubmit={(event) => {
        event.preventDefault();
        if (editable && dirty && !limited) run("save", { name: form.name, legal_entity_id: form.legal_entity_id, effective_from: form.effective_from, settings: form.settings });
      }}>
        <PolicyFields key={policy.id} form={form} setForm={setEdited} data={data} disabled={!editable || limited}
          tab={tab} edited={dirty} dateError={dateError} dateButton={dateButton} clearDateError={() => setDateError("")} />
      </form>}
      {onPolicyTab && (editable || publishable) && <footer aria-label="Policy actions"
        className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 pb-[env(safe-area-inset-bottom)]">
        <span role="status" className="type-body-sm text-text-secondary">{dirty ? "Unsaved changes" : "No unsaved changes"}</span>
        <div className="flex flex-wrap items-center gap-2">
          {dirty && <button type="button" className="btn-secondary" disabled={limited} onClick={() => setEdited(null)}>Discard changes</button>}
          {editable && <button type="submit" form="programme-policy" className="btn-primary" disabled={limited || !dirty}>Save Draft</button>}
          {publishable && <button type="button" className="btn-secondary" disabled={limited || dirty}
            onClick={() => run("validate_publication")}>Publish Policy</button>}
        </div>
      </footer>}
      {tab === "operations" && <div role="tabpanel" aria-label="Operations" className="space-y-3">
        <ProgrammeFulfilmentSettings key={`delivery-${programme.id}`} programme={programme.id} manage={manage} />
        <ProgrammePaymentSettings key={`payment-${programme.id}`} programme={programme.id}
          manage={canViewPaymentIntegrations && can("payment_integrations.manage")} />
        <ProgrammeOnlinePayment entity={operationsEntity} canView={canViewPaymentIntegrations}
          entityName={data.operators.find(operator => operator.id === operationsEntity)?.name} />
        <ProgrammeStorefrontSettings key={programme.id} programme={programme.id} manage={canViewAgreements && can("factory_agents.manage")} />
      </div>}
      <AgentshipAuditHistory programme={programme.id} record={onPolicyTab ? policy?.id : null} kind="programme" refresh={policy?.revision} label="Programme audit history" />
      {tab === "agreements" && canViewAgreements && <div role="tabpanel" aria-label="Agreements">
        <ProgrammeAgreements key={programme.id} programme={programme.id} manage={canPublish} />
      </div>}
    </>}
    {confirming && publishable && <Modal title="Publish Policy" onClose={() => setConfirming(false)} footer={<>
      <button type="button" className="btn-secondary" onClick={() => setConfirming(false)}>Cancel</button>
      <button type="button" className="btn-primary" onClick={() => run("publish")}>Publish Policy</button>
    </>}>
      <p>Publish {policy.name} version {policy.version} with an effective date of {formatDateDisplay(policy.effective_from)}?
        {" "}Publication locks this version.</p>
    </Modal>}
    {creating && <NewProgrammeModal busy={busy} error={error} onClose={() => { setCreating(false); setError(""); }}
      onCreate={(payload) => run("start", payload, true)} />}
  </div>;
}
