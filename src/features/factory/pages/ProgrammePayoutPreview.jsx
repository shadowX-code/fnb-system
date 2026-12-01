import { useEffect, useState } from "react";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import AdminSegmentedControl from "../../../components/forms/AdminSegmentedControl.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { money } from "../utils/factoryFormatters.js";
import { productLabel, salesModes } from "./ProgrammeProducts.jsx";

const channels = Object.entries(salesModes).map(([value, label]) => ({ value, label }));
const eligibility = {
  wholesale: "Assumes resale at the reference retail price after delivery and verified payment.",
  consignment: "Assumes approved consignment, confirmed sales at the reference price and completed settlement.",
  referral: "Assumes a delivered, paid customer order at the reference retail price.",
};
const unavailable = {
  commission_exceeds_retail: "Commission exceeds retail",
  disabled: "Channel disabled",
  rank_consignment_disabled: "No consignment limit",
  reference_price_required: "Reference price needed",
  incomplete_rule: "Complete pricing rule",
};

function RevenueSplit({ result }) {
  if (result?.proceeds == null || result?.earnings == null || !(result.retail > 0)) return "—";
  if (result.proceeds < 0 || result.earnings < 0) return "Outside 0–100%";
  const agent = 100 * result.earnings / result.retail;
  return <div className="ml-auto max-w-40 space-y-1">
    <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-slate-300">
      <span className="bg-primary-ink" style={{ width: `${agent}%` }} />
    </div>
    <span className="type-caption">{agent.toFixed(1)}% agent · {(100 - agent).toFixed(1)}% company</span>
  </div>;
}

function Comparison({ preview, ranks, channel, view, units }) {
  const metrics = [
    ["retail", "Reference retail price"], ["channel_amount", channel === "referral" ? "Agent commission" : "Agent price"],
    ...(channel === "referral" ? [] : [["margin", "Resale margin"]]),
    ["rate", "Rebate rate"], ["rebate", "Rebate amount"], ["earnings", "Total agent earnings"],
    ["payout", "Company payout"], ["proceeds", "Company net proceeds"], ["split", "Retail revenue split"],
  ];
  return <DataTable density="compact" columnSpacing="compact" minWidth={175 + 132 * ranks.length}
    getRowKey={([key]) => key} rows={metrics} columns={[
      { key: "metric", header: "Measure", sticky: true, width: 175, className: "font-semibold", render: ([, name]) => name },
      ...ranks.map((rank) => {
        const row = preview.ranks?.[rank.key];
        const result = row?.amounts?.[view];
        return { key: rank.key, align: "right", headerClassName: "break-words", className: "tabular-nums",
          header: <>{rank.name || "New rank"}{channel === "consignment" && row?.status === "priced" && units > rank.consignment_limit_packs && <small className="block normal-case tracking-normal">Above {rank.consignment_limit_packs}-unit stock limit</small>}{row?.status !== "priced" && <span className="block type-caption normal-case tracking-normal">{unavailable[row?.status] || "Unavailable"}</span>}</>,
          render: ([key]) => {
            if (!result) return "—";
            if (key === "split") return <RevenueSplit result={result} />;
            if (key === "rate") return row.rate == null ? "—" : `${row.rate}%`;
            return result[key] == null ? "—" : money(result[key]);
          } };
      }),
    ]} />;
}

export default function RankPreview({ policyId, settings, skus, dirty }) {
  const [selection, setSelection] = useState(""), [channel, setChannel] = useState("wholesale");
  const [quantity, setQuantity] = useState(String(settings.minimum_wholesale_packs || 1));
  const [view, setView] = useState("total"), [response, setResponse] = useState(null);
  const skuId = (settings.products.find((p) => p.sku_id === selection) || settings.products[0])?.sku_id;
  const units = Number(quantity);
  const valid = Number.isInteger(units) && units >= 1 && units <= 100000;

  useEffect(() => {
    if (!skuId || !valid) return;
    let current = true;
    const request = { policyId, skuId, channel, units, settings, dirty };
    const timer = setTimeout(async () => {
      try {
        const preview = await factoryService.readAgentPayoutPreview(policyId, skuId, channel, units, dirty ? settings : null);
        if (current) setResponse({ ...request, preview });
      } catch (error) { if (current) setResponse({ ...request, error: error.message }); }
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [skuId, policyId, channel, units, settings, dirty, valid]);

  const ready = valid && response?.policyId === policyId && response.skuId === skuId && response.channel === channel
    && response.units === units && response.settings === settings && response.dirty === dirty;
  const preview = ready && response.preview;
  return <DashboardSection title="Pricing & Payout Preview" className="min-w-0"
    subtitle="Compare hypothetical pricing ranks for one eligible sales line. Actual rewards depend on verified monthly activity."
    contentClassName="min-w-0 space-y-3">
    {!skuId ? <p>Enrol a product to preview its payout.</p> : <>
      <div className="grid max-w-3xl gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(9rem,1fr)]">
        <SelectField label="Product" buttonClassName="admin-select-wrap" value={skuId} onChange={setSelection}
          options={settings.products.map(({ sku_id }) => ({ value: sku_id, label: productLabel(skus.find((sku) => sku.id === sku_id)) || "Unavailable product" }))} />
        <Field label="Quantity (sale units)">
          <input type="number" className="control w-full" form="payout-preview-only" min={1} max={100000} step={1}
            aria-invalid={!valid} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
        </Field>
      </div>
      <AdminUnderlineTabs tabs={channels} value={channel} onChange={setChannel} ariaLabel="Preview sales channel" />
      <div role="tabpanel" aria-label={salesModes[channel]} className="space-y-3">
        {!valid ? <p role="status">Enter a whole quantity from 1 to 100,000.</p>
          : ready && response.error ? <p role="alert">{response.error}</p>
          : !preview ? <p role="status">Calculating preview…</p> : <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 type-body-sm">
                <strong>{preview.qualifying_packs ?? "—"} qualifying packs</strong>
                <p className="text-text-secondary">{!preview.rebate_eligible ? "Customer Referral is excluded from rebate."
                  : preview.basis === "transaction_tier" ? "Rebate uses the hypothetical transaction rank in each column."
                  : `With only this activity this month, the rebate uses ${preview.monthly_rank || "an incomplete rank"} across all columns.`}</p>
              </div>
              <AdminSegmentedControl label="Preview amounts" value={view} onChange={setView}
                options={[{ value: "unit", label: "Per unit" }, { value: "total", label: `Total · ${units.toLocaleString()} units` }]} />
            </div>
            {preview.reference_price == null && <p role="status">Enter a reference retail price to calculate the full revenue split.</p>}
            <Comparison ranks={settings.tiers} preview={preview} channel={channel} view={view} units={units} />
            <p className="type-caption text-text-secondary">{eligibility[channel]} {channel === "referral"
              ? "Company payout includes commission and any eligible rebate." : "The agent keeps the resale margin. The company pays the eligible rebate."} Agent Referral is excluded.
              {view === "unit" && " Per-unit amounts use the scenario rebate rate. Line totals round separately."}
              {channel === "wholesale" && units < settings.minimum_wholesale_packs && ` The minimum wholesale order is ${settings.minimum_wholesale_packs} units.`}
            </p>
          </>}
      </div>
    </>}
  </DashboardSection>;
}
