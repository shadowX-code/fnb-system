import ProgrammeAgreements from "./ProgrammeAgreements.jsx";
import ProgrammeFulfilmentSettings from "./ProgrammeFulfilmentSettings.jsx";
import ProgrammePaymentSettings from "./ProgrammePaymentSettings.jsx";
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
import ToggleField from "../../../components/forms/ToggleField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatDateDisplay } from "../utils/factoryDates.js";

const settingsTabs = ["General", "Products", "Ranks"].map((label) => ({ value: label.toLowerCase(), label }));
const named = (row) => ({ value: row.id, label: row.active === false ? `${row.name} (inactive)` : row.name, disabled: row.active === false });
const numberValue = (value) => value === "" ? null : Number(value);

function Select({ label, value, onChange, options, disabled, wrapValue }) {
  return <SelectField buttonClassName={wrapValue ? "admin-select-wrap" : ""} label={label} value={value} disabled={disabled} onChange={onChange}
    options={options.map(([value, label]) => ({ value, label }))} />;
}

function NumberField({ label, value, onChange, required = true, min = 0, max, step = 1, helper }) {
  return <Field label={label} helper={helper}>
    <input className="control w-full" type="number" value={value ?? ""} onChange={(event) => onChange(numberValue(event.target.value))}
      required={required} min={min} max={max} step={step} />
  </Field>;
}

function PolicyFields({ form, setForm, data, disabled, tab, edited, dateError, dateButton, clearDateError }) {
  const { settings } = form;
  const operators = form.operator_snapshot ? [named({ ...form.operator_snapshot, active: true })] : data.operators.map(named);
  const snapshots = new Map((form.product_snapshots || []).map((sku) => [sku.id, sku]));
  const skus = data.skus.map((sku) => ({ ...sku, ...snapshots.get(sku.id) }));
  const dropshipping = settings.dropshipping;
  const updateDropshipping = (patch) => update({ dropshipping: { ...dropshipping, ...patch } });
  function update(patch) {
    setForm((current) => ({ ...(current || form), settings: { ...(current || form).settings, ...patch } }));
  }
  return <>
    <div role="tabpanel" aria-label="General" data-settings-tab="general" hidden={tab !== "general"}>
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        <DashboardSection contentClassName="space-y-3" title="Programme details">
          <div className="grid gap-3 sm:grid-cols-3">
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
        <div className="grid items-start gap-3 md:grid-cols-2">
          <DashboardSection title="Wholesale" contentClassName="grid gap-3 sm:grid-cols-2">
            <NumberField label="Minimum wholesale order (sale units)" value={settings.minimum_wholesale_packs} min={1}
              onChange={(minimum_wholesale_packs) => update({ minimum_wholesale_packs })} />
            <NumberField label="Payment deadline (hours)" value={settings.wholesale_payment_deadline_hours === undefined ? 24 : settings.wholesale_payment_deadline_hours}
              min={1} max={168} helper="Starts when payment opens. A rejected slip starts a new window."
              onChange={(wholesale_payment_deadline_hours) => update({ wholesale_payment_deadline_hours })} />
          </DashboardSection>
          <DashboardSection title="Consignment" contentClassName="grid gap-3 sm:grid-cols-2">
            <Select label="Consignment eligibility" disabled={disabled} value={settings.consignment_eligibility}
              options={[["approved_only", "Approved agents only"], ["disabled", "Disabled"]]}
              onChange={(consignment_eligibility) => update({ consignment_eligibility })} />
            <Select label="Settlement cycle" disabled={disabled} value={settings.settlement_cycle}
              options={[["weekly", "Weekly"], ["fortnightly", "Fortnightly"], ["monthly", "Monthly"]]}
              onChange={(settlement_cycle) => update({ settlement_cycle })} />
          </DashboardSection>
          <DashboardSection title="Dropshipping" contentClassName="space-y-3">
            {!dropshipping ? <>
              <p className="type-body-sm">Dropshipping is disabled in this policy.</p>
              {!disabled && <button className="btn-secondary" type="button" onClick={() => update({
                defaults: { ...settings.defaults, dropshipping: { kind: "percentage", value: 15 } },
                dropshipping: { eligibility: "all_active", minimum_units: 1, payment_deadline_hours: 24, rank_qualification: true, rebate: true },
              })}>Add proposed terms</button>}
            </> : <>
              <Select label="Eligibility" disabled={disabled} value={dropshipping.eligibility}
                options={[["all_active", "All active agents"], ["disabled", "Disabled"]]}
                onChange={(eligibility) => updateDropshipping({ eligibility })} />
              <div className="grid gap-3 sm:grid-cols-2">
                <NumberField label="Minimum order (retail units)" min={1} max={100000} value={dropshipping.minimum_units}
                  onChange={(minimum_units) => updateDropshipping({ minimum_units })} />
                <NumberField label="Payment deadline (hours)" min={1} max={168} value={dropshipping.payment_deadline_hours}
                  onChange={(payment_deadline_hours) => updateDropshipping({ payment_deadline_hours })} />
              </div>
              <ToggleField label="Count towards rank" disabled={disabled} checked={dropshipping.rank_qualification}
                onChange={(rank_qualification) => updateDropshipping({ rank_qualification })} />
              <ToggleField label="Eligible for Monthly Rebate" disabled={disabled} checked={dropshipping.rebate}
                helper="Uses verified agent product payments after delivery, net of returns and excluding shipping."
                onChange={(rebate) => updateDropshipping({ rebate })} />
            </>}
          </DashboardSection>
          <DashboardSection title="Customer Referral" contentClassName="space-y-3">
            <ToggleField label="Count referral sales towards rank" disabled={disabled}
              checked={settings.referral_rank_qualification ?? settings.referral_rebate}
              helper="Counts qualifying packs after verified payment and delivery. Rebate eligibility is configured separately."
              onChange={(referral_rank_qualification) => update({ referral_rank_qualification })} />
            <NumberField label="Payment deadline (hours)" value={settings.referral_payment_deadline_hours ?? 24}
              min={1} max={168} helper="Starts when the guest order is confirmed for payment."
              onChange={(referral_payment_deadline_hours) => update({ referral_payment_deadline_hours })} />
          </DashboardSection>
          <DashboardSection title="Rebate Policy" contentClassName="space-y-3">
            <dl className="divide-y divide-border type-body-sm">
              <div className="grid grid-cols-[7rem_1fr] gap-2 pb-2"><dt className="font-semibold">Wholesale</dt><dd>Eligible after delivery and verified payment.</dd></div>
              <div className="grid grid-cols-[7rem_1fr] gap-2 py-2"><dt className="font-semibold">Consignment</dt><dd>{settings.consignment_eligibility === "disabled"
                ? "Channel disabled." : "Eligible after a confirmed sale and settlement."}</dd></div>
            </dl>
            <ToggleField label="Customer Referral rebate" disabled={disabled} checked={settings.referral_rebate}
              helper={settings.referral_rebate ? "Included for delivered, paid referral orders." : "Excluded. Customer Referral commission still applies."}
              onChange={(referral_rebate) => update({ referral_rebate })} />
            <p className="type-caption text-text-secondary">Rebates use eligible net product amounts after returns and cancellations. Shipping is excluded.</p>
            <Select label="Monthly rebate rank calculation" disabled={disabled} value={settings.rebate_tier_basis || "monthly_volume"}
              options={[["monthly_volume", "Qualifying rank volume in the month"], ["transaction_tier", "Rank recorded on each transaction"]]}
              onChange={(rebate_tier_basis) => update({ rebate_tier_basis })} />
            <p className="type-caption text-text-secondary">Monthly rank progress counts eligible sale units multiplied by each product’s qualifying packs per unit. A zero mapping adds no rank volume.</p>
          </DashboardSection>
          <DashboardSection title="Agent Referral" contentClassName="space-y-3">
            <p className="type-body-sm">{form.agent_referral_active ? "Compliance clearance recorded" : "Inactive pending compliance clearance"}</p>
            {settings.agent_referral && <NumberField label="Monthly personal sales qualification (qualifying packs)" min={1}
              value={settings.agent_referral.minimum_personal_packs} onChange={(minimum_personal_packs) => update({
                agent_referral: { ...settings.agent_referral, minimum_personal_packs },
              })} />}
            {settings.agent_referral?.wholesale_sell_through && <p className="type-caption text-text-secondary">Wholesale purchases qualify only through verified retail sales.</p>}
          </DashboardSection>
        </div>
      </fieldset>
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
    <AdminUnderlineTabs tabs={[{label:"Agreements",value:"agreements"}]} value="agreements" ariaLabel="Programme settings" onChange={()=>{}} />
    <ProgrammeAgreements manage={can("factory_agents.manage")} />
  </div>;
  return <PolicySettings />;
}

function PolicySettings() {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agent_programme.manage");
  const [data, setData] = useState(null);
  const [programmeId, setProgrammeId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [edited, setEdited] = useState(null);
  const [tab, setTab] = useState("general");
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
    refresh().catch((cause) => setError(cause.message));
  }, [refresh]);

  const programme = data?.programmes.find((item) => item.id === programmeId) || data?.programmes[0];
  const currentPolicy = programme?.policies.find((item) => item.published_at && item.effective_from <= data.today);
  const draft = programme?.policies.find((item) => !item.published_at);
  const policy = programme?.policies.find((item) => item.id === policyId) || draft || currentPolicy || programme?.policies[0];
  const form = edited || policy;
  const dirty = !!edited && JSON.stringify(edited) !== JSON.stringify(policy);
  const limited = busy || !!recovery;
  const editable = manage && policy && !policy.published_at;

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
        setError(cause.cause?.message || cause.message);
      } else {
        setError(cause.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function recover() {
    setBusy(true);
    setError("");
    try { await refresh(recovery?.id); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <div ref={header} className={(dateError || error) && !creating ? "sticky top-0 z-20 bg-surface py-1" : undefined}><PageHeader section="Agentship" title="Programme Settings" description="Manage eligible products, pricing and policy versions."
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
      <section aria-label="Policy versions" className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Select wrapValue label="Programme" value={programme.id} disabled={limited || dirty}
            options={data.programmes.map((item) => [item.id, item.policies[0]?.name || item.slug])}
            onChange={(id) => { setProgrammeId(id); setPolicyId(""); setEdited(null); setDateError(""); setError(""); setStatus(""); }} />
          {policy && tab!=="agreements" && <Select wrapValue label="Policy version" value={policy.id} disabled={limited || dirty}
            options={programme.policies.map((item) => [
              item.id, `Version ${item.version} · ${policyState(item)}${item.effective_from ? ` · ${formatDateDisplay(item.effective_from)}` : ""}`,
            ])}
            onChange={(id) => { setPolicyId(id); setEdited(null); setDateError(""); setError(""); setStatus(""); }} />}
        {tab!=="agreements" && manage && policy && !draft && <button className="btn-secondary" disabled={limited} type="button" onClick={() => run("start")}>Start Next Draft</button>}
      </section>
      {!policy && <p role="status">No policy version is available for this programme.</p>}
      {policy && <>
      <AdminUnderlineTabs tabs={can("factory_agents.view") ? [...settingsTabs,{label:"Agreements",value:"agreements"}] : settingsTabs} value={tab} onChange={setTab} ariaLabel="Programme settings" />
      {tab==="agreements" && <ProgrammeAgreements key={programme.id} programme={programme.id} manage={can("factory_agents.manage")} />}
      <form hidden={tab==="agreements"} className="space-y-4" onInvalidCapture={(event) => {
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
        {editable && <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-2 rounded-control border border-border bg-surface p-2 shadow-sm">
          {dirty && <button type="button" className="btn-secondary" disabled={limited} onClick={() => setEdited(null)}>Discard changes</button>}
          <button type="submit" className="btn-primary" disabled={limited || !dirty}>Save Draft</button>
          <button type="button" className="btn-secondary" disabled={limited || dirty}
            onClick={() => run("validate_publication")}>Publish Policy</button>
        </div>}
      </form>
      {tab === "general" && <>
        <ProgrammeFulfilmentSettings key={programme.id} programme={programme.id} manage={manage} />
        <ProgrammePaymentSettings key={programme.id} programme={programme.id} manage={manage} />
      </>}
      </>}
    </>}
    {confirming && <Modal title="Publish Policy" onClose={() => setConfirming(false)} footer={<>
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
