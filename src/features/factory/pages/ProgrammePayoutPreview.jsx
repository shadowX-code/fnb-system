import { useEffect, useState } from "react";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import AdminSegmentedControl from "../../../components/forms/AdminSegmentedControl.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { money } from "../utils/factoryFormatters.js";
import { productLabel } from "./ProgrammeProducts.jsx";
import { affiliateCommission, salesModes } from "../utils/agentshipLabels.js";

const channels = Object.entries(salesModes).map(([value, label]) => ({ value, label }));
const eligibility = {
  dropshipping: "Assumes resale at the reference retail price after delivery and verified payment. Shipping is excluded from rebate.",
  wholesale: "Assumes resale at the reference retail price after delivery and verified payment.",
  consignment: "Assumes approved consignment, confirmed sales at the reference price and completed settlement.",
  referral: "Assumes a delivered, paid customer order at the reference retail price.",
};
const unavailable = {
  commission_exceeds_retail: "Commission exceeds retail",
  disabled: "Channel disabled",
  invalid_dropshipping_price: "Set an agent price above zero and at or below retail",
  rank_consignment_disabled: "No consignment limit",
  reference_price_required: "Reference price needed",
  incomplete_rule: "Complete pricing rule",
};

const rebateScenarios = [
  { value: "sales_volume", label: "By Sales Volume" },
  { value: "rank", label: "By Rank" },
];
const outcomeRows = new Set(["earnings", "payout", "proceeds"]);
const revenueColors = { agent: "bg-primary-ink", company: "bg-slate-400" };

function RevenueLegend() {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1 type-caption text-text-secondary" aria-label="Revenue split legend">
    <span className="inline-flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ${revenueColors.agent}`} aria-hidden="true" />Agent</span>
    <span className="inline-flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ${revenueColors.company}`} aria-hidden="true" />Company</span>
  </div>;
}

function RevenueSplit({ result }) {
  if (result?.proceeds == null || result?.earnings == null || !(result.retail > 0)) return "—";
  if (result.proceeds < 0 || result.earnings < 0) return "Outside 0–100%";
  const agent = 100 * result.earnings / result.retail;
  return <div className="ml-auto max-w-40 space-y-1">
    <div aria-hidden="true" className={`flex h-2 overflow-hidden rounded-full ${revenueColors.company}`}>
      <span className={revenueColors.agent} style={{ width: `${agent}%` }} />
    </div>
    <span className="type-caption">{agent.toFixed(1)}% agent · {(100 - agent).toFixed(1)}% company</span>
  </div>;
}

function Comparison({ preview, ranks, channel, view, units }) {
  const metrics = [
    ["retail", view === "total" ? "Reference retail value" : "Reference retail price"], ["channel_amount", channel === "referral" ? affiliateCommission : "Agent price"],
    ...(channel === "referral" ? [] : [["margin", "Resale margin"]]),
    ["rate", "Rebate rate"], ["rebate", "Rebate amount"], ["earnings", "Total agent earnings"],
    ["payout", "Company payout"], ["proceeds", "Company net proceeds"], ["split", "Retail revenue split"],
  ];
  return <DataTable density="compact" columnSpacing="compact" minWidth={175 + 132 * ranks.length}
    tableClassName="[&_.payout-outcome>td]:bg-primary-soft [&_.payout-outcome>td]:font-semibold [&_.payout-outcome>td]:text-text-primary"
    getRowProps={([key]) => ({ className: outcomeRows.has(key) ? "payout-outcome" : "" })}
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
  const [rebateScenario, setRebateScenario] = useState("sales_volume");
  const [view, setView] = useState("total"), [response, setResponse] = useState(null);
  const skuId = (settings.products.find((p) => p.sku_id === selection) || settings.products[0])?.sku_id;
  const units = Number(quantity);
  const valid = Number.isInteger(units) && units >= 1 && units <= 100000;

  useEffect(() => {
    if (!skuId || !valid) return;
    let current = true;
    const request = { policyId, skuId, channel, units, settings, dirty, rebateScenario };
    const timer = setTimeout(async () => {
      try {
        const preview = await factoryService.readAgentPayoutPreview(policyId, skuId, channel, units, dirty ? settings : null, rebateScenario);
        if (current) setResponse({ ...request, preview });
      } catch (error) { if (current) setResponse({ ...request, error: error.message }); }
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [skuId, policyId, channel, units, settings, dirty, valid, rebateScenario]);

  const ready = valid && response?.policyId === policyId && response.skuId === skuId && response.channel === channel
    && response.units === units && response.settings === settings && response.dirty === dirty && response.rebateScenario === rebateScenario;
  const preview = ready && response.preview;
  return <DashboardSection title="Pricing & Payout Preview" className="min-w-0"
    subtitle="Estimates for one sales line. Earned rebates depend on verified activity and the applicable policy."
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
      <AdminSegmentedControl label="Rebate scenario" value={rebateScenario} onChange={setRebateScenario} options={rebateScenarios} />
      <AdminUnderlineTabs tabs={channels.filter(({ value }) => value !== "dropshipping" || settings.dropshipping?.eligibility === "all_active")} value={channel} onChange={setChannel} ariaLabel="Preview sales channel" />
      <div role="tabpanel" aria-label={salesModes[channel]} className="space-y-3">
        {!valid ? <p role="status">Enter a whole quantity from 1 to 100,000.</p>
          : ready && response.error ? <p role="alert">{response.error}</p>
          : !preview ? <p role="status">Calculating preview…</p> : <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 type-body-sm">
                <strong>{rebateScenario === "rank" ? "Hypothetical rank entitlement" : `${preview.qualifying_packs ?? "—"} qualifying packs`}</strong>
                <p className="text-text-secondary">{!preview.rebate_eligible ? "This sales channel is excluded from rebate."
                  : rebateScenario === "rank" ? "Each column assumes its rank’s rebate qualification is satisfied. The quantity scales the amounts."
                  : preview.basis === "transaction_tier" ? "Rebate uses the hypothetical transaction rank in each column."
                  : `With only this activity this month, the rebate uses ${preview.monthly_rank || "an incomplete rank"} across all columns.`}</p>
              </div>
              <AdminSegmentedControl label="Preview amounts" value={view} onChange={setView}
                options={[{ value: "unit", label: "Per unit" }, { value: "total", label: `Total · ${units.toLocaleString()} units` }]} />
            </div>
            {preview.reference_price == null && <p role="status">Enter a reference retail price to calculate the full revenue split.</p>}
            <RevenueLegend />
            <Comparison ranks={settings.tiers} preview={preview} channel={channel} view={view} units={units} />
            <p className="type-caption text-text-secondary">{eligibility[channel]} {channel === "referral"
              ? "Company payout includes Affiliate Commission and any eligible rebate." : "The agent keeps the resale margin. The company pays the eligible rebate."} Agent Referral is excluded.
              {view === "unit" && " Per-unit amounts use the scenario rebate rate. Line totals round separately."}
              {channel === "dropshipping" && units < settings.dropshipping?.minimum_units && ` The minimum Dropshipping order is ${settings.dropshipping.minimum_units} retail units.`}
              {channel === "wholesale" && units < settings.minimum_wholesale_packs && ` The minimum wholesale order is ${settings.minimum_wholesale_packs} units.`}
            </p>
          </>}
      </div>
    </>}
  </DashboardSection>;
}
