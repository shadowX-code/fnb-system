import { useState } from "react";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { FactoryTable } from "../components/FactoryDataDisplay.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import { createPortal } from "react-dom";
import { salesModes } from "../utils/agentshipLabels.js";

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
  const selected = settings.tiers.find((rank) => rank.key === details);
  return <DashboardSection className="min-w-0" title="Rank Policy Matrix" subtitle="Shaded unit selectors inherit programme defaults." action={!disabled && <button type="button" className="btn-secondary" onClick={() => {
    const rank = { key: crypto.randomUUID(), name: "", minimum_packs: null, rebate_percent: 0, consignment_limit_packs: 0 };
    if (settings.agent_referral) rank.agent_referral_percent = 0;
    update({ tiers: [...settings.tiers, rank] });
  }}>Add Rank</button>}>
    <FactoryTable mobileLayout="stack" rows={settings.tiers} rowKey={(rank) => rank.key} columns={[
      { key: "name", label: "Rank", render: (rank) => <input className="control w-full sm:min-w-24" aria-label="Rank name" value={rank.name}
        required maxLength={80} disabled={disabled} onChange={(event) => setRank(rank.key, { name: event.target.value })} /> },
      numericColumn("minimum_packs", "Monthly target (packs)", 2147483647, 1),
      ...Object.entries(salesModes).filter(([mode]) => settings.defaults[mode]).map(([mode, name]) => ({ key: mode, label: name, render: (rank) => {
        const rule = effectiveRule(settings, rank, mode);
        const fixed = rule.kind === "fixed";
        const kind = rank.pricing_rules?.[mode]?.kind ?? (rank.pricing_percent?.[mode] != null ? "percentage" : "");
        const defaultUnit = settings.defaults[mode].kind === "fixed" ? "RM" : "%";
        return <div className="admin-number-unit" data-inherited={kind === ""}>
          {numberCell(`${rank.name} ${name} ${fixed ? "(RM)" : "(%)"}`, rule.value, fixed ? 9999999999.99 : 100,
            fixed ? ".01" : ".0001", (value) => setRule(rank, mode, { kind: rule.kind, value }))}
          <SelectField ariaLabel={`${rank.name} ${name} pricing mode`} value={kind} disabled={disabled} options={[
            { value: "", label: `Default (${defaultUnit})`, selectedLabel: defaultUnit },
            { value: "percentage", label: mode === "referral" ? "Commission (%)" : "Discount (%)", selectedLabel: "%" },
            { value: "fixed", label: mode === "referral" ? "Commission (RM)" : "Price (RM)", selectedLabel: "RM" },
          ]} onChange={(next) => {
            if (next === kind) return;
            setRule(rank, mode, next ? { kind: next, value: next === rule.kind ? rule.value : null } : null);
          }} />
        </div>;
      }})),
      numericColumn("agent_referral_percent", "Agent Referral (%)", 100, ".0001"), numericColumn("rebate_percent", "Rebate (%)", 100, ".0001"),
      numericColumn("consignment_limit_packs", "Consignment limit (packs)", 2147483647, 1),
      { key: "actions", label: "Actions", render: (rank) => <button type="button" className="btn-secondary" aria-expanded={details === rank.key}
        aria-label={`Rank details for ${rank.name || "new rank"}`} onClick={() => setDetails(details === rank.key ? null : rank.key)}>Details</button> },
    ]} />
    {selected && createPortal(<Drawer title="Rank Details" eyebrow={selected.name || "New rank"} width="sm" onClose={() => setDetails(null)}
      footer={<>
        {!disabled && <button type="button" className="btn-secondary mr-auto" disabled={settings.tiers.length <= 1} onClick={() => {
          update({ tiers: settings.tiers.filter((rank) => rank.key !== selected.key) }); setDetails(null);
        }}>Remove rank</button>}
        <button type="button" className="btn-primary" onClick={() => setDetails(null)}>Done</button>
      </>}>
      <Field label="Additional Benefits (Optional)" helper="One benefit per line. Agents see these in their policy comparison.">
        <textarea className="control w-full" rows={5} disabled={disabled} maxLength={1127} value={selected.benefits?.join("\n") || ""}
          onChange={(event) => setRank(selected.key, { benefits: event.target.value.split("\n") })}
          onBlur={(event) => {
            const benefits = event.target.value.split("\n").map((line) => line.trim()).filter(Boolean);
            if (benefits.join("\n") !== event.target.value) setRank(selected.key, { benefits });
          }} />
      </Field>
    </Drawer>, document.body)}
  </DashboardSection>;
}
