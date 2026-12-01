import { useEffect, useState } from "react";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { FactoryTable } from "../components/FactoryDataDisplay.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { money } from "../utils/factoryFormatters.js";
import { productLabel, salesModes } from "./ProgrammeProducts.jsx";

function effectiveRule(settings, rank, mode) {
  const percent = rank.pricing_percent?.[mode];
  return rank.pricing_rules?.[mode] ?? (percent != null ? { kind: "percentage", value: percent } : settings.defaults[mode]);
}

export function RankMatrix({ settings, disabled, update }) {
  const [details, setDetails] = useState(null);
  const setRank = (key, patch) => update({ tiers: settings.tiers.map((rank) => rank.key === key ? { ...rank, ...patch } : rank) });
  function setRule(rank, mode, rule) {
    const pricing = { ...rank.pricing_rules }, legacy = { ...rank.pricing_percent };
    delete legacy[mode];
    if (rule) pricing[mode] = rule; else delete pricing[mode];
    setRank(rank.key, { pricing_percent: Object.keys(legacy).length ? legacy : undefined, pricing_rules: Object.keys(pricing).length ? pricing : undefined });
  }
  function numberCell(name, value, max, step, change, inactive = false) {
    return <input className="control w-full sm:min-w-16" aria-label={name} type="number" min={0} required max={max} step={step} value={value ?? ""}
      disabled={disabled || inactive} onChange={(event) => change(event.target.value === "" ? null : Number(event.target.value))} />;
  }
  const numericColumn = (key, label, max, step) => ({ key, label, render: (rank) =>
    numberCell(`${rank.name} ${label}`, rank[key] ?? (key === "agent_referral_percent" && !settings.agent_referral ? 0 : null), max, step,
      (value) => setRank(rank.key, { [key]: value }), key === "agent_referral_percent" && !settings.agent_referral) });
  return <DashboardSection title="Rank Policy Matrix" action={!disabled && <button type="button" className="btn-secondary" onClick={() => {
    const rank = { key: crypto.randomUUID(), name: "", minimum_packs: null, rebate_percent: 0, consignment_limit_packs: 0 };
    if (settings.agent_referral) rank.agent_referral_percent = 0;
    update({ tiers: [...settings.tiers, rank] });
  }}>Add Rank</button>}>
    <FactoryTable mobileLayout="stack" rows={settings.tiers} rowKey={(rank) => rank.key} columns={[
      { key: "name", label: "Rank", render: (rank) => <input className="control w-full sm:min-w-24" aria-label="Rank name" value={rank.name}
        required maxLength={80} disabled={disabled} onChange={(event) => setRank(rank.key, { name: event.target.value })} /> },
      numericColumn("minimum_packs", "Monthly target (packs)", 2147483647, 1),
      ...Object.entries(salesModes).map(([mode, name]) => ({ key: mode, label: mode === "referral" ? "Customer Referral (%)" : `${name} discount (%)`, render: (rank) => {
        const rule = effectiveRule(settings, rank, mode), fixed = rule.kind === "fixed";
        return <>{fixed && <small className="block">Fixed RM / unit</small>}{numberCell(`${rank.name} ${name} ${fixed ? "(RM)" : "(%)"}`, rule.value, fixed ? 9999999999.99 : 100,
          fixed ? ".01" : ".0001", (value) => setRule(rank, mode, { kind: rule.kind, value }))}</>;
      }})),
      numericColumn("agent_referral_percent", "Agent Referral (%)", 100, ".0001"), numericColumn("rebate_percent", "Rebate (%)", 100, ".0001"),
      numericColumn("consignment_limit_packs", "Consignment limit (packs)", 2147483647, 1),
      { key: "actions", label: "Actions", render: (rank) => <button type="button" className="btn-secondary" aria-expanded={details === rank.key}
        aria-label={`Rank details for ${rank.name || "new rank"}`} onClick={() => setDetails(details === rank.key ? null : rank.key)}>Details</button> },
    ]} renderAfterRow={(rank) => details === rank.key && <div className="space-y-3 p-3">
      <label className="admin-form-field"><span className="admin-form-field-label">{rank.name} benefits · one per line</span>
        <textarea className="control w-full" rows={2} disabled={disabled} maxLength={1127} value={rank.benefits?.join("\n") || ""}
          onChange={(event) => setRank(rank.key, { benefits: event.target.value.split("\n") })}
          onBlur={(event) => { const lines = event.target.value.split("\n").map((line) => line.trim()).filter(Boolean);
            if (lines.join("\n") !== event.target.value) setRank(rank.key, { benefits: lines }); }} /></label>
      <div className="grid gap-3 sm:grid-cols-3">{Object.entries(salesModes).map(([mode, name]) => <SelectField key={mode} label={name + " rule"} disabled={disabled}
        value={rank.pricing_rules?.[mode]?.kind ?? (rank.pricing_percent?.[mode] != null ? "percentage" : "")}
        options={[{ value: "", label: "Inherit default" }, { value: "percentage", label: "Percentage" }, { value: "fixed", label: "Fixed amount" }]}
        onChange={(kind) => setRule(rank, mode, kind ? { kind, value: effectiveRule(settings, rank, mode).kind === kind ? effectiveRule(settings, rank, mode).value : null } : null)} />)}</div>
      {!disabled && <button type="button" className="btn-secondary" disabled={settings.tiers.length <= 1}
        onClick={() => { update({ tiers: settings.tiers.filter((row) => row.key !== rank.key) }); setDetails(null); }}>Remove rank</button>}
    </div>} />
  </DashboardSection>;
}

const priceStates = { disabled: "Disabled", incomplete_rule: "Incomplete rule", reference_price_required: "Reference price needed" };
export function RankPreview({ policyId, settings, skus, dirty }) {
  const [selection, setSelection] = useState(""), [response, setResponse] = useState(null);
  const product = settings.products.find((row) => row.sku_id === selection) || settings.products[0];
  const skuId = product?.sku_id;
  useEffect(() => {
    if (!skuId) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const prices = await factoryService.readAgentRankPrices(policyId, skuId, dirty ? settings : null);
        if (active) setResponse({ skuId, settings, prices });
      } catch (cause) { if (active) setResponse({ skuId, settings, error: cause.message }); }
    }, dirty ? 200 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [policyId, skuId, settings, dirty]);
  const resolved = response?.settings === settings && response.skuId === skuId ? response : null;
  return <DashboardSection title="Product Pricing Preview" contentClassName="space-y-3">
    {skuId ? <><SelectField label="Preview product" className="max-w-md" value={skuId} onChange={setSelection}
      options={settings.products.map(({ sku_id }) => ({ value: sku_id, label: productLabel(skus.find((sku) => sku.id === sku_id)) || "Unavailable product" }))} />
      {resolved?.error ? <p role="alert">{resolved.error}</p> : <FactoryTable mobileLayout="stack" rows={settings.tiers} rowKey={(rank) => rank.key} columns={[
        { key: "name", label: "Rank" }, ...Object.entries(salesModes).map(([mode, label]) => ({ key: mode, label: label + (mode === "referral" ? " commission" : " price"),
          render: (rank) => { const price = resolved?.prices?.[rank.key]?.[mode]; return price?.status === "priced" ? money(price.unit_amount) : priceStates[price?.status] || (resolved ? "Unavailable" : "Calculating…"); } })),
      ]} />}</> : <p className="type-body-sm">Enrol a product to preview its prices.</p>}
  </DashboardSection>;
}
