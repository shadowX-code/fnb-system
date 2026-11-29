import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import Modal from "../../../components/feedback/Modal.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { Field, inputClass } from "../components/FactoryBulkSelectionModal.jsx";
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatDateDisplay } from "../utils/factoryDates.js";
import { money } from "../utils/factoryFormatters.js";

const modes = {
  wholesale: { name: "Wholesale", percentage: "Discount (%)", fixed: "Purchase price (RM / pack)" },
  consignment: { name: "Consignment", percentage: "Discount (%)", fixed: "Settlement price (RM / pack)" },
  referral: { name: "Direct Referral", percentage: "Commission (%)", fixed: "Commission (RM / pack)" },
};
const modeEntries = Object.entries(modes);
const productLabel = (sku) => [sku.name, sku.code].filter(Boolean).join(" · ");
const named = (row) => ({ value: row.id, label: row.active === false ? `${row.name} (inactive)` : row.name, disabled: row.active === false });
const numberValue = (value) => value === "" ? null : Number(value);

function Section({ title, description, children }) {
  return <section className="card space-y-4 p-4 sm:p-5">
    <div>
      <h2 className="type-title font-bold text-text-primary">{title}</h2>
      {description && <p className="mt-1 type-body-sm text-text-secondary">{description}</p>}
    </div>
    {children}
  </section>;
}

function Select({ label, value, onChange, options, disabled }) {
  return <Field label={label}>
    <select className={inputClass()} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  </Field>;
}

function NumberField({ label, value, onChange, required = true, min = 0, max, step = 1 }) {
  return <Field label={label}>
    <input className={inputClass()} type="number" value={value ?? ""} onChange={(event) => onChange(numberValue(event.target.value))}
      required={required} min={min} max={max} step={step} />
  </Field>;
}

function RuleEditor({ mode, rule, onChange, inherits = false }) {
  const labels = modes[mode];
  const options = [["percentage", labels.percentage], ["fixed", labels.fixed]];
  const kind = rule?.kind || "";
  return <div className="min-w-0 space-y-2">
    <Select label={`${labels.name} rule`} value={kind}
      options={inherits ? [["", "Use programme default"], ...options] : options}
      onChange={(next) => onChange(next ? { kind: next, value: null } : undefined)} />
    {rule && <NumberField label={`${labels.name} ${labels[kind].toLowerCase()}`} value={rule.value}
      step={kind === "percentage" ? 0.0001 : 0.01} max={kind === "percentage" ? 100 : 9999999999.99}
      onChange={(value) => onChange({ ...rule, value })} />}
  </div>;
}

function PolicyFields({ form, setForm, data, disabled }) {
  const [skuToAdd, setSkuToAdd] = useState("");
  const { settings } = form;
  const productSnapshots = new Map((form.product_snapshots || []).map((sku) => [sku.id, sku]));
  const availableSkus = data.skus.filter((sku) => sku.active && !settings.products.some((item) => item.sku_id === sku.id));

  function updateSettings(patch) {
    setForm((current) => ({ ...(current || form), settings: { ...(current || form).settings, ...patch } }));
  }

  function updateProduct(id, patch) {
    updateSettings({ products: settings.products.map((item) => item.sku_id === id ? { ...item, ...patch } : item) });
  }

  function updateTier(key, patch) {
    updateSettings({ tiers: settings.tiers.map((tier) => tier.key === key ? { ...tier, ...patch } : tier) });
  }

  const operators = form.operator_snapshot ? [named({ ...form.operator_snapshot, active: true })] : data.operators.map(named);

  return <fieldset disabled={disabled} className="min-w-0 space-y-4">
    <Section title="Programme details">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Programme name"><input className={inputClass()} value={form.name} required maxLength={120}
          onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <Field label="Operating Legal Entity">
          <SearchableSelect value={form.legal_entity_id || ""} options={[{ value: "", label: "Select Legal Entity" }, ...operators]}
            ariaLabel="Operating Legal Entity" disabled={disabled} onChange={(id) => setForm({ ...form, legal_entity_id: id || null })} />
        </Field>
        <Field label="Effective from" helper="Malaysia business date">
          <FeedXDatePicker placeholder="Select effective date" value={form.effective_from || ""} disabled={disabled}
            onChange={(date) => setForm({ ...form, effective_from: date || null })} />
        </Field>
      </div>
    </Section>
    <Section title="Pricing defaults">
      <div className="grid gap-4 sm:grid-cols-3">
        {modeEntries.map(([mode]) => <RuleEditor key={mode} mode={mode} rule={settings.defaults[mode]}
          onChange={(rule) => updateSettings({ defaults: { ...settings.defaults, [mode]: rule } })} />)}
      </div>
    </Section>
    <Section title="Eligible products" description="Each SKU unit counts as one pack. Percentage rules use the reference price saved in this policy.">
      {settings.products.length === 0 && <p className="type-body-sm text-text-secondary">No products selected.</p>}
      {settings.products.map((item) => {
        const sku = productSnapshots.get(item.sku_id) || data.skus.find((row) => row.id === item.sku_id);
        return <div key={item.sku_id} className="space-y-3 rounded-xl border border-border p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="type-body-sm font-bold">{sku ? productLabel(sku) : "Unavailable product"} {sku?.active === false && "(inactive)"}</h3>
            {!disabled && <button className="btn-secondary" type="button" aria-label={`Remove ${sku?.name || "product"}`}
              onClick={() => updateSettings({ products: settings.products.filter((row) => row.sku_id !== item.sku_id) })}>Remove</button>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <NumberField label="Reference price (RM / pack)" value={item.reference_price} required={false} min={0.01} max={9999999999.99}
              step={0.01} onChange={(reference_price) => updateProduct(item.sku_id, { reference_price })} />
            {modeEntries.map(([mode]) => <RuleEditor key={mode} mode={mode} inherits rule={item.overrides[mode]}
              onChange={(rule) => {
                const overrides = { ...item.overrides };
                if (rule) overrides[mode] = rule;
                else delete overrides[mode];
                updateProduct(item.sku_id, { overrides });
              }} />)}
          </div>
        </div>;
      })}
      {!disabled && <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:max-w-sm">
          <Field label="Factory finished goods">
            <SearchableSelect value={skuToAdd} options={availableSkus.map((sku) => ({ value: sku.id, label: productLabel(sku) }))}
              ariaLabel="Factory finished goods" placeholder="Select a product" onChange={setSkuToAdd} />
          </Field>
        </div>
        <button className="btn-secondary" type="button" disabled={!skuToAdd} onClick={() => {
          updateSettings({ products: [...settings.products, { sku_id: skuToAdd, reference_price: null, overrides: {} }] });
          setSkuToAdd("");
        }}><Plus size={15} /> Add Product</button>
      </div>}
    </Section>
    <Section title="Order and settlement">
      <div className="grid gap-3 sm:grid-cols-3">
        <NumberField label="Minimum wholesale order (packs)" value={settings.minimum_wholesale_packs} min={1}
          onChange={(minimum_wholesale_packs) => updateSettings({ minimum_wholesale_packs })} />
        <Select label="Consignment eligibility" value={settings.consignment_eligibility}
          options={[["approved_only", "Approved agents only"], ["disabled", "Disabled"]]}
          onChange={(consignment_eligibility) => updateSettings({ consignment_eligibility })} />
        <Select label="Consignment settlement cycle" value={settings.settlement_cycle}
          options={[["weekly", "Weekly"], ["fortnightly", "Fortnightly"], ["monthly", "Monthly"]]}
          onChange={(settlement_cycle) => updateSettings({ settlement_cycle })} />
      </div>
    </Section>
    <Section title="Agent tiers" description="Rebates use eligible net product amounts after returns and cancellations, excluding shipping. Consignment limits are separate from agent approval.">
      {settings.tiers.map((tier) => <div key={tier.key} className="grid items-end gap-3 border-b border-border pb-3 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr_1fr_auto]">
        <Field label="Tier name"><input className={inputClass()} value={tier.name} maxLength={80} required
          onChange={(event) => updateTier(tier.key, { name: event.target.value })} /></Field>
        <NumberField label="Volume threshold (packs)" value={tier.minimum_packs} onChange={(minimum_packs) => updateTier(tier.key, { minimum_packs })} />
        <NumberField label="Rebate (%)" value={tier.rebate_percent} max={100} step={0.0001}
          onChange={(rebate_percent) => updateTier(tier.key, { rebate_percent })} />
        <NumberField label="Consignment limit (packs)" value={tier.consignment_limit_packs}
          onChange={(consignment_limit_packs) => updateTier(tier.key, { consignment_limit_packs })} />
        {!disabled && <button className="btn-secondary" type="button" disabled={settings.tiers.length === 1}
          aria-label={`Remove ${tier.name || "tier"}`}
          onClick={() => updateSettings({ tiers: settings.tiers.filter((row) => row.key !== tier.key) })}>Remove</button>}
      </div>)}
      {!disabled && <button className="btn-secondary" type="button" onClick={() => updateSettings({
        tiers: [...settings.tiers, { key: crypto.randomUUID(), name: "", minimum_packs: null, rebate_percent: 0, consignment_limit_packs: 0 }],
      })}><Plus size={15} /> Add Tier</button>}
      <label className="flex items-center gap-2 type-body-sm font-semibold">
        <input type="checkbox" checked={settings.referral_rebate} onChange={(event) => updateSettings({ referral_rebate: event.target.checked })} />
        Apply tier rebates to Direct Referral
      </label>
    </Section>
  </fieldset>;
}

function PricingPreview({ programme, data }) {
  const [date, setDate] = useState(data.today);
  const [skuId, setSkuId] = useState("");
  const [mode, setMode] = useState("wholesale");
  const [price, setPrice] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const skuIds = new Set(programme.policies.filter((policy) => policy.published_at).flatMap((policy) => policy.settings.products.map((item) => item.sku_id)));

  async function checkPrice(event) {
    event.preventDefault();
    setBusy(true);
    setPrice(null);
    setError("");
    try {
      setPrice(await factoryService.previewAgentProgrammePrice(programme.id, skuId, mode, date));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  function change(setValue) {
    return (value) => { setValue(value); setPrice(null); setError(""); };
  }

  return <Section title="Published price preview">
    <form onSubmit={checkPrice} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_auto]">
      <Field label="Product">
        <SearchableSelect value={skuId} options={data.skus.filter((sku) => skuIds.has(sku.id)).map((sku) => ({ value: sku.id, label: productLabel(sku) }))}
          ariaLabel="Preview product" placeholder="Select a product" disabled={busy} onChange={change(setSkuId)} />
      </Field>
      <Select label="Transaction mode" value={mode} onChange={change(setMode)} disabled={busy}
        options={modeEntries.map(([key, item]) => [key, item.name])} />
      <Field label="As of date"><FeedXDatePicker value={date} placeholder="Select preview date" disabled={busy} onChange={change(setDate)} /></Field>
      <button className="btn-secondary" type="submit" disabled={busy || !skuId || !date}>Check Price</button>
    </form>
    {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
    {price && <p role="status" className="type-body-sm text-text-secondary">
      <strong className="text-text-primary">{money(price.unit_amount)} per pack</strong>
      {" · "}{price.rule_source === "product_override" ? "Product override" : "Programme default"}
      {" · "}Version {price.policy_version} · effective {formatDateDisplay(price.effective_from)}
    </p>}
  </Section>;
}

function NewProgrammeModal({ onClose, onCreate, busy, error }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  return <Modal title="New Agent Programme" onClose={busy ? undefined : onClose} footer={
    <button className="btn-primary" type="submit" form="agent-programme-create" disabled={busy}>Create Draft</button>
  }>
    <form id="agent-programme-create" className="space-y-3" onSubmit={(event) => { event.preventDefault(); onCreate({ name, slug }); }}>
      {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
      <Field label="Programme name"><input className={inputClass()} value={name} required maxLength={120}
        onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="Programme code" helper="Use letters, numbers and hyphens. The code is permanent.">
        <input className={inputClass()} value={slug} required maxLength={60} pattern="[a-z][a-z0-9]*(?:-[a-z0-9]+)*"
          onChange={(event) => setSlug(event.target.value.toLowerCase())} />
      </Field>
    </form>
  </Modal>;
}

export default function FactoryAgentProgrammePage({ onConfirm }) {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agent_programme.manage");
  const [data, setData] = useState(null);
  const [programmeId, setProgrammeId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [edited, setEdited] = useState(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [refreshNeeded, setRefreshNeeded] = useState(false);

  const refresh = useCallback(async (selectedId) => {
    const next = await factoryService.readAgentProgrammeSettings();
    setData(next);
    if (selectedId) {
      setProgrammeId(next.programmes.find((item) => item.policies.some((policy) => policy.id === selectedId))?.id || "");
      setPolicyId(selectedId);
    }
    setEdited(null);
    setRefreshNeeded(false);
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
  const limited = busy || refreshNeeded;
  const editable = manage && policy && !policy.published_at;

  const policyState = (item) => {
    if (!item.published_at) return "Draft";
    if (item.effective_from > data.today) return "Scheduled";
    return item.id === currentPolicy?.id ? "Active" : "Superseded";
  };

  async function run(action, payload, isNew = false) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const resultId = await factoryService.saveAgentProgrammePolicy(action, isNew ? null : programme?.id, policy, payload);
      setCreating(false);
      setEdited(null);
      setRefreshNeeded(true);
      setStatus({ start: "Draft created.", save: "Draft saved.", publish: "Policy published." }[action]);
      await refresh(resultId);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    const request = { title: "Publish this policy?", message: `Version ${policy.version} takes effect ${formatDateDisplay(policy.effective_from)}. Publishing locks its settings.`, confirmLabel: "Publish Policy", tone: "warning" };
    const accepted = onConfirm ? await onConfirm(request) : window.confirm(request.message);
    if (accepted) await run("publish");
  }

  async function reload() {
    setBusy(true);
    setError("");
    try { await refresh(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <PageHeader section="Agentship" title="Programme Settings" description="Manage eligible products, pricing and policy versions."
      actions={manage && <button className="btn-secondary" type="button" disabled={limited || dirty}
        onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> New Programme</button>} />
    {error && !creating && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 type-body-sm">
      <span>{error}</span>
      <button className="btn-secondary" type="button" disabled={busy} onClick={reload}>Reload Settings</button>
    </div>}
    {status && <p role="status" className="type-body-sm font-semibold text-text-secondary">{status}</p>}
    {!data && !error && <p role="status" className="card p-4 type-body-sm">Loading programme settings…</p>}
    {data && !programme && <p className="card p-4 type-body-sm">No Agent Programmes yet.</p>}
    {programme && <>
      <Section title="Policy versions">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <Select label="Programme" value={programme.id} disabled={limited || dirty}
            options={data.programmes.map((item) => [item.id, item.policies[0]?.name || item.slug])}
            onChange={(id) => { setProgrammeId(id); setPolicyId(""); setEdited(null); setError(""); setStatus(""); }} />
          <Select label="Policy version" value={policy.id} disabled={limited || dirty}
            options={programme.policies.map((item) => [
              item.id, `Version ${item.version} · ${policyState(item)}${item.effective_from ? ` · ${formatDateDisplay(item.effective_from)}` : ""}`,
            ])}
            onChange={(id) => { setPolicyId(id); setEdited(null); setError(""); setStatus(""); }} />
          <div className="pb-2"><StatusBadge status={policyState(policy)} /></div>
        </div>
        {manage && !draft && <button className="btn-primary" disabled={limited} type="button" onClick={() => run("start")}>Start Next Draft</button>}
      </Section>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (editable && dirty && !limited) run("save", { name: form.name, legal_entity_id: form.legal_entity_id, effective_from: form.effective_from, settings: form.settings });
      }}>
        <PolicyFields key={policy.id} form={form} setForm={setEdited} data={data} disabled={!editable || limited} />
        {editable && <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty && <button type="button" className="btn-secondary" disabled={limited} onClick={() => setEdited(null)}>Discard Unsaved Changes</button>}
          <button type="submit" className="btn-primary" disabled={limited || !dirty}>Save Draft</button>
          <button type="button" className="btn-secondary" disabled={limited || dirty || !policy.effective_from || !policy.legal_entity_id || !policy.settings.products.length}
            onClick={publish}>Publish Policy</button>
        </div>}
      </form>
      {programme.policies.some((item) => item.published_at) && <PricingPreview key={programme.id} programme={programme} data={data} />}
    </>}
    {creating && <NewProgrammeModal busy={busy} error={error} onClose={() => { setCreating(false); setError(""); }}
      onCreate={(payload) => run("start", payload, true)} />}
  </div>;
}
