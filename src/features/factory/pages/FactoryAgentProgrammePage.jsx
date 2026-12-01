import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import Modal from "../../../components/feedback/Modal.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import { factoryService } from "../../../services/factoryService.js";
import SelectField from "../../../components/forms/SelectField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import { FactoryTable } from "../components/FactoryDataDisplay.jsx";
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatDateDisplay } from "../utils/factoryDates.js";
import { money } from "../utils/factoryFormatters.js";

const modes = {
  wholesale: { name: "Wholesale", percentage: "Discount (%)", fixed: "Purchase price (RM / pack)" },
  consignment: { name: "Consignment", percentage: "Discount (%)", fixed: "Settlement price (RM / pack)" },
  referral: { name: "Customer Referral", percentage: "Commission (%)", fixed: "Commission (RM / pack)" },
};
const modeEntries = Object.entries(modes);
const settingsTabs = [
  { value: "general", label: "General" },
  { value: "pricing", label: "Pricing & Products" },
  { value: "tiers", label: "Ranks & Rebate" },
  { value: "orders", label: "Order & Settlement" },
];
const priceLabels = { wholesale: "Wholesale Price", consignment: "Consignment Price", referral: "Referral Commission" };
const priceStates = { disabled: "Disabled", incomplete_rule: "Complete pricing rule", reference_price_required: "Reference price needed" };
const productLabel = (sku) => [sku.name, sku.code].filter(Boolean).join(" · ");
const named = (row) => ({ value: row.id, label: row.active === false ? `${row.name} (inactive)` : row.name, disabled: row.active === false });
const numberValue = (value) => value === "" ? null : Number(value);

function Select({ label, value, onChange, options, disabled }) {
  return <SelectField label={label} value={value} disabled={disabled} onChange={onChange}
    options={options.map(([value, label]) => ({ value, label }))} />;
}

function NumberField({ label, value, onChange, required = true, min = 0, max, step = 1 }) {
  return <Field label={label}>
    <input className="control w-full" type="number" value={value ?? ""} onChange={(event) => onChange(numberValue(event.target.value))}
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

function ResolvedPrices({ prices, loading }) {
  return <dl className="grid gap-3 border-t border-border pt-3 sm:grid-cols-3">
    {modeEntries.map(([mode]) => {
      const price = prices?.[mode];
      return <div key={mode}>
        <dt className="type-caption text-text-secondary">{priceLabels[mode]}</dt>
        <dd className="type-body-sm font-semibold" aria-live="polite">
          {price?.status === "priced" ? `${money(price.unit_amount)} / pack`
            : loading ? "Calculating…" : priceStates[price?.status] || "Price unavailable"}
        </dd>
        {price && <dd className="type-caption text-text-secondary">{price.rule_source === "product_override" ? "Product override" : price.rule_source === "rank_override" ? "Rank override" : "Programme default"}</dd>}
      </div>;
    })}
  </dl>;
}

function PolicyFields({ form, setForm, data, disabled, tab, idamans, edited }) {
  const [skuToAdd, setSkuToAdd] = useState("");
  const { settings } = form;
  const productSnapshots = new Map((form.product_snapshots || []).map((sku) => [sku.id, sku]));
  const [priceResult, setPriceResult] = useState(null);
  const availableSkus = data.skus.filter((sku) => sku.active && (!idamans || sku.idamans_retail_pack)
    && !settings.products.some((item) => item.sku_id === sku.id));
  const hasProducts = settings.products.length > 0;
  const previewDraft = edited ? settings : null;

  useEffect(() => {
    if (tab !== "pricing" || !hasProducts) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      factoryService.readAgentProgrammePrices(form.id, previewDraft).then(
        (prices) => { if (!cancelled) setPriceResult({ id: form.id, settings, prices }); },
        (cause) => { if (!cancelled) setPriceResult({ id: form.id, settings, error: cause.message }); },
      );
    }, previewDraft ? 220 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [form.id, tab, previewDraft, hasProducts, settings]);

  const resolved = priceResult?.id === form.id && priceResult.settings === settings ? priceResult : null;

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
    <div role="tabpanel" aria-label="General" data-settings-tab="general" hidden={tab !== "general"}>
      <DashboardSection contentClassName="space-y-3" title="Programme details">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Programme name"><input className="control w-full" value={form.name} required maxLength={120}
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
      </DashboardSection>
    </div>
    <div role="tabpanel" aria-label="Pricing & Products" data-settings-tab="pricing" hidden={tab !== "pricing"} className="space-y-4">
      <DashboardSection contentClassName="space-y-3" title="Pricing defaults">
        <div className="grid gap-4 sm:grid-cols-3">
          {modeEntries.map(([mode]) => <RuleEditor key={mode} mode={mode} rule={settings.defaults[mode]}
            onChange={(rule) => updateSettings({ defaults: { ...settings.defaults, [mode]: rule } })} />)}
        </div>
      </DashboardSection>
      <DashboardSection contentClassName="space-y-3" title="Eligible products" subtitle={idamans
        ? "One programme pack is one 120g retail pack containing six 20g sachets. Confirm the composition before publication."
        : "One SKU unit counts as one programme pack. Percentage rules use the policy reference price."}>
        {resolved?.error && <p className="type-body-sm text-danger" role="alert">{resolved.error}</p>}
        {settings.products.length === 0 && <p className="type-body-sm text-text-secondary">No products selected.</p>}
        {settings.products.map((item) => {
          const sku = productSnapshots.get(item.sku_id) || data.skus.find((row) => row.id === item.sku_id);
          return <div key={item.sku_id} className="space-y-3 border-t border-border py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="type-body-sm font-bold">{sku ? productLabel(sku) : "Unavailable product"} {sku?.active === false && "(inactive)"}</h3>
              {!disabled && <button className="btn-secondary" type="button" aria-label={`Remove ${sku?.name || "product"}`}
                onClick={() => updateSettings({ products: settings.products.filter((row) => row.sku_id !== item.sku_id) })}>Remove</button>}
            </div>
            <div className="max-w-xs">
              <NumberField label="Reference price (RM / pack)" value={item.reference_price} required={false} min={0.01} max={9999999999.99}
                step={0.01} onChange={(reference_price) => updateProduct(item.sku_id, { reference_price })} />
            </div>
            {!resolved?.error && <ResolvedPrices loading={!resolved} prices={resolved?.prices?.[item.sku_id]} />}
            <details>
              <summary className="cursor-pointer type-body-sm font-semibold text-primary-ink">Product pricing overrides ({Object.keys(item.overrides).length})</summary>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
              {modeEntries.map(([mode]) => <RuleEditor key={mode} mode={mode} inherits rule={item.overrides[mode]}
                onChange={(rule) => {
                  const overrides = { ...item.overrides };
                  if (rule) overrides[mode] = rule;
                  else delete overrides[mode];
                  updateProduct(item.sku_id, { overrides });
                }} />)}
              </div>
            </details>
            {idamans && <label className="flex items-center gap-2 type-body-sm font-semibold">
              <input type="checkbox" checked={item.retail_pack_confirmed === true}
                disabled={!sku?.idamans_retail_pack || disabled}
                onChange={(event) => updateProduct(item.sku_id, { retail_pack_confirmed: event.target.checked })} />
              Confirm this SKU contains six 20g sachets per pack
            </label>}
          </div>;
        })}
        {!disabled && idamans && availableSkus.length === 0 && settings.products.length === 0 &&
          <p className="type-body-sm text-text-secondary">No active 120g retail-pack SKU is available in Factory Finished Goods.</p>}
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
      </DashboardSection>
    </div>
    <div role="tabpanel" aria-label="Ranks & Rebate" data-settings-tab="tiers" hidden={tab !== "tiers"}>
      <DashboardSection contentClassName="space-y-3" title="Agent ranks" subtitle="Rebates use eligible net product amounts after returns and cancellations, excluding shipping. Consignment limits are separate from agent approval.">
        <FactoryTable mobileLayout="stack" rows={settings.tiers} rowKey={(tier) => tier.key} emptyTitle="No agent ranks" columns={[
          { key: "name", label: "Rank name", className: "sm:min-w-28", render: (tier) =>
            <input className="control w-full" aria-label="Rank name" value={tier.name} maxLength={80} required
              onChange={(event) => updateTier(tier.key, { name: event.target.value })} /> },
          ...[
            { key: "minimum_packs", label: "Volume threshold (packs)", step: 1, max: 2147483647 },
            ...(settings.agent_referral ? [{ key: "agent_referral_percent", label: "Agent Referral (%)", step: 0.0001, max: 100 }] : []),
            { key: "rebate_percent", label: "Rebate (%)", step: 0.0001, max: 100 },
            { key: "consignment_limit_packs", label: "Consignment limit (packs)", step: 1, max: 2147483647 },
          ].map((column) => ({ ...column, render: (tier) =>
            <input className="control w-full" type="number" aria-label={`${tier.name || "New rank"} ${column.label.toLowerCase()}`}
              value={tier[column.key] ?? ""} required min={0} max={column.max} step={column.step}
              onChange={(event) => updateTier(tier.key, { [column.key]: numberValue(event.target.value) })} /> })),
          { key: "benefits", label: "Benefits", render: (tier) => <textarea className="control w-full" rows={2} maxLength={1127}
            aria-label={`${tier.name || "New rank"} benefits`} placeholder="One benefit per line" value={tier.benefits?.join("\n") || ""}
            onChange={(event) => updateTier(tier.key, { benefits: event.target.value.split("\n") })}
            onBlur={(event) => {
              const benefits = event.target.value.split("\n").map((value) => value.trim()).filter(Boolean);
              if (benefits.join("\n") !== event.target.value) updateTier(tier.key, { benefits });
            }} /> },
          ...(!disabled ? [{ key: "actions", label: "Actions", align: "right", render: (tier) =>
            <button className="btn-secondary" type="button" disabled={settings.tiers.length === 1}
              aria-label={`Remove ${tier.name || "rank"}`}
              onClick={() => updateSettings({ tiers: settings.tiers.filter((row) => row.key !== tier.key) })}>Remove</button> }] : []),
        ]} />
        {!disabled && <button className="btn-secondary" type="button" onClick={() => updateSettings({
          tiers: [...settings.tiers, { key: crypto.randomUUID(), name: "", minimum_packs: null, ...(settings.agent_referral && { agent_referral_percent: 0 }), rebate_percent: 0, consignment_limit_packs: 0 }],
        })}><Plus size={15} /> Add Rank</button>}
        {settings.agent_referral && <>
          <Field label="Monthly personal sales qualification (packs)"><input className="control w-full" type="number" min="1" step="1"
            value={settings.agent_referral.minimum_personal_packs ?? ""} onChange={(e) => updateSettings({agent_referral: {...settings.agent_referral, minimum_personal_packs: numberValue(e.target.value)}})} /></Field>
          {settings.agent_referral.wholesale_sell_through && <p className="type-body-sm">Wholesale qualification requires reviewed retail receipts within paid, delivered stock. Refunds reduce eligible volume.</p>}
          <p className="type-body-sm text-text-secondary">Agent Referral requires verified personal sales. Activation requires owner clearance for evidence, transaction basis and compliance.</p>
          <details><summary className="cursor-pointer font-semibold">Rank pricing overrides</summary>
            <p className="type-body-sm">Leave blank to use programme pricing. Product overrides take priority.</p>
            <FactoryTable mobileLayout="stack" rows={settings.tiers} rowKey={t => t.key} columns={[
              { key: "name", label: "Rank", render: t => t.name },
              ...[["wholesale","Wholesale discount"],["consignment","Consignment discount"],["referral","Customer commission"]].map(([mode,title]) => ({
                key:mode,label:title+" (%)",render:t => <input className="control w-full" aria-label={t.name+" "+title} type="number" min="0" max="100" step="0.0001"
                  placeholder="Default" value={t.pricing_percent?.[mode] ?? ""} onChange={e => {
                    const pricing = {...t.pricing_percent};
                    if(e.target.value==="") delete pricing[mode]; else pricing[mode]=numberValue(e.target.value);
                    updateTier(t.key,{pricing_percent:pricing});
                  }} />
              }))
            ]} /></details>
        </>}
        <Select label="Monthly rebate rank calculation" value={settings.rebate_tier_basis || "monthly_volume"}
          options={[["monthly_volume", "Eligible volume in the month"], ["transaction_tier", "Rank recorded on each transaction"]]}
          onChange={(rebate_tier_basis) => updateSettings({ rebate_tier_basis })} />
        <label className="flex items-center gap-2 type-body-sm font-semibold">
          <input type="checkbox" checked={settings.referral_rebate} onChange={(event) => updateSettings({ referral_rebate: event.target.checked })} />
          Apply rank rebates to Customer Referral
        </label>
      </DashboardSection>
    </div>
    <div role="tabpanel" aria-label="Order & Settlement" data-settings-tab="orders" hidden={tab !== "orders"}>
      <DashboardSection contentClassName="space-y-3" title="Order and settlement">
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
      </DashboardSection>
    </div>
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

  return <DashboardSection contentClassName="space-y-3" title="Published price preview">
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
      {" · "}{price.rule_source === "product_override" ? "Product override" : price.rule_source === "rank_override" ? "Rank override" : "Programme default"}
      {" · "}Version {price.policy_version} · effective {formatDateDisplay(price.effective_from)}
    </p>}
  </DashboardSection>;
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

export default function FactoryAgentProgrammePage({ onConfirm }) {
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
      <AdminFilterToolbar compact presentation="inline" ariaLabel="Policy versions" filters={<>
          <Select label="Programme" value={programme.id} disabled={limited || dirty}
            options={data.programmes.map((item) => [item.id, item.policies[0]?.name || item.slug])}
            onChange={(id) => { setProgrammeId(id); setPolicyId(""); setEdited(null); setError(""); setStatus(""); }} />
          {policy && <Select label="Policy version" value={policy.id} disabled={limited || dirty}
            options={programme.policies.map((item) => [
              item.id, `Version ${item.version} · ${policyState(item)}${item.effective_from ? ` · ${formatDateDisplay(item.effective_from)}` : ""}`,
            ])}
            onChange={(id) => { setPolicyId(id); setEdited(null); setError(""); setStatus(""); }} />}
        </>} secondaryActions={manage && policy && !draft && <button className="btn-secondary" disabled={limited} type="button" onClick={() => run("start")}>Start Next Draft</button>} />
      {!policy && <p role="status">No policy version is available for this programme.</p>}
      {policy && <>
      <AdminUnderlineTabs tabs={settingsTabs} value={tab} onChange={setTab} ariaLabel="Programme settings" />
      <form className="space-y-4" onInvalidCapture={(event) => {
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
          tab={tab} idamans={programme.slug === "idamans"} edited={dirty} />
        {editable && <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-2 rounded-control border border-border bg-surface p-2 shadow-sm">
          {dirty && <button type="button" className="btn-secondary" disabled={limited} onClick={() => setEdited(null)}>Discard changes</button>}
          <button type="submit" className="btn-primary" disabled={limited || !dirty}>Save Draft</button>
          <button type="button" className="btn-secondary" disabled={limited || dirty || !policy.effective_from || !policy.legal_entity_id || !policy.settings.products.length}
            onClick={publish}>Publish Policy</button>
        </div>}
      </form>
      {tab === "pricing" && programme.policies.some((item) => item.published_at) && <PricingPreview key={programme.id} programme={programme} data={data} />}
      </>}
    </>}
    {creating && <NewProgrammeModal busy={busy} error={error} onClose={() => { setCreating(false); setError(""); }}
      onCreate={(payload) => run("start", payload, true)} />}
  </div>;
}
