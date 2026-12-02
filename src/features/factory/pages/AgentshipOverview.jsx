import { useState } from "react";
import { ArrowUpRight, BarChart3, Boxes, Coins, PackageCheck, Users, Wallet } from "lucide-react";
import TrendChart from "../../../components/charts/TrendChart.jsx";
import AsyncDataSurface from "../../../components/feedback/AsyncDataSurface.jsx";
import MonthPickerField from "../../../components/forms/MonthPickerField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminAnalyticalSurface, { AdminAnalyticalReadiness } from "../../../components/layout/AdminAnalyticalSurface.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminSummaryGrid from "../../../components/ui/AdminSummaryGrid.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import useResource from "../hooks/useAgentshipResource.js";
import { salesModes } from "../utils/agentshipLabels.js";
import { factoryMonthLabel, formatFactoryDate, malaysiaBusinessMonthInput } from "../utils/factoryDates.js";

const modes = { ...salesModes, direct: "Direct Sales" };
const currency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const monthShort = new Intl.DateTimeFormat("en-MY", { month: "short", timeZone: "UTC" });
const money = value => value == null ? "—" : currency.format(value);
const count = value => value == null ? "—" : Number(value).toLocaleString("en-MY");
const zeroReward = { estimated: 0, approved: 0, paid: 0, reconciled: 0 };
const orderTasks = [
  ["order_review", "Review orders"], ["shipping_quote", "Quote shipping"], ["payment_review", "Review payment"],
  ["ready_dispatch", "Prepare shipment"], ["ready_collection", "Confirm collection"],
];
const stockTasks = [
  ["consignment_requests", "Review consignment requests", "consignment", { status: "submitted" }],
  ["consignment_sales", "Confirm consignment sales", "consignment", { queue: "sales" }],
  ["consignment_adjustments", "Review stock adjustments", "consignment", { queue: "adjustments" }],
  ["overdue_statements", "Follow up overdue statements", "settlements", { status: "overdue" }],
  ["reward_drafts", "Review reward drafts", "settlements", { family: "rewards", status: "draft" }],
];

function rewardTotals(reward, available) {
  if (!reward || !available) return { value: "—", helper: "No reward history for this period" };
  return {
    value: money(reward.approved),
    helper: `${money(reward.estimated)} estimated · ${money(reward.paid)} paid${Number(reward.reconciled) !== 0 ? ` · ${money(reward.reconciled)} reconciled` : ""}`,
  };
}

function PendingWork({ data, programme }) {
  const tasks = Object.entries(data.order_queues || {}).flatMap(([mode, queues]) =>
    orderTasks.map(([key, label]) => [mode + key, label, modes[mode], queues[key], "orders", { mode, queue: key }]));
  tasks.push(...stockTasks.map(([key, label, page, filters]) =>
    [key, label, page === "settlements" ? "Settlements" : "Consignment", data[key], page, filters]));
  const rows = tasks.filter(([, , , value]) => Number(value) > 0);
  return <AdminAnalyticalSurface title="Pending work" subtitle="Current cases across the programme">
    {rows.length ? <ul className="divide-y divide-border">{rows.map(([key, label, group, value, page, filters]) =>
      <li key={key}><a className="flex min-h-11 items-center justify-between gap-3 py-2 type-body-sm hover:text-primary-ink focus-visible:outline-primary"
        href={`/factory/agent-programme/${page}?` + new URLSearchParams({ programme, ...filters })}>
        <span><strong className="block">{label}</strong><span className="type-caption text-text-secondary">{group}</span></span>
        <span className="flex items-center gap-2 font-semibold tabular-nums">{count(value)} <ArrowUpRight size={15} aria-hidden /></span>
      </a></li>)}</ul> : <AdminAnalyticalReadiness title="No pending work" />}
  </AdminAnalyticalSurface>;
}

function SalesPerformance({ data }) {
  const trend = data.trend || [];
  return <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
    <AdminAnalyticalSurface title="Six-month sales trend" subtitle={`Net product sales through ${factoryMonthLabel(data.month)}`}>
      {trend.some(row => row.net_sales != null && Number(row.net_sales) !== 0) ? <TrendChart
        preserveGaps type="area" highlightIndex={trend.length - 1}
        labels={trend.map(row => monthShort.format(new Date(row.month + "-01T12:00:00Z")))}
        series={[{ name: "Net product sales", data: trend.map(row => row.net_sales == null ? null : Number(row.net_sales)),
          stroke: "var(--theme-primary)", area: true, areaOpacity: .12, format: money }]} />
        : <AdminAnalyticalReadiness title="No completed sales in this window">
          Sales appear here after verified payment and delivery, or consignment settlement.
        </AdminAnalyticalReadiness>}
    </AdminAnalyticalSurface>
    <AdminAnalyticalSurface title="Sales channel performance" subtitle={factoryMonthLabel(data.month)}>
      <FactoryDataSurface>
        <FactoryTable mobileLayout="stack" rowKey={row => row.mode} rows={data.channels || []}
          emptyTitle="Channel history unavailable" columns={[
            { key: "mode", label: "Sales Channel", render: row => modes[row.mode] },
            { key: "completed_packs", label: "Completed Packs", align: "right", render: row => count(row.completed_packs) },
            { key: "net_sales", label: "Net Product Sales", align: "right", render: row => money(row.net_sales) },
          ]} />
      </FactoryDataSurface>
    </AdminAnalyticalSurface>
  </div>;
}

function StockAndRanks({ data }) {
  const stock = [
    ["Stock exposure", count(data.consignment_exposure_packs) + (data.consignment_exposure_packs == null ? "" : " packs")],
    ["Overdue receivables", money(data.overdue_consignment)],
    ["Lots expiring within 30 days", count(data.expiring_lots)],
    ["Expired lots", count(data.expired_lots)],
  ];
  return <div className="grid min-w-0 gap-4 lg:grid-cols-2 2xl:grid-cols-1">
    <AdminAnalyticalSurface title="Agent rank distribution" subtitle="Current rank of active agents">
      {data.ranks?.length ? <ul className="space-y-2.5">{data.ranks.map(row => <li key={row.key} className="space-y-1">
        <div className="flex justify-between gap-3 type-body-sm"><span>{row.name}</span><strong>{count(row.agents)}</strong></div>
        <progress className="admin-progress w-full" value={row.agents} max={Math.max(1, Number(data.active_agents))}
          aria-label={row.name + " active agents"} />
      </li>)}</ul> : <AdminAnalyticalReadiness title={data.ranks ? "No active agents" : "No effective rank policy"} />}
    </AdminAnalyticalSurface>
    <AdminAnalyticalSurface title="Consignment exposure" subtitle="Current stock commitments, expiry and receivables">
      <dl className="divide-y divide-border">{stock.map(([label, value]) => <div key={label}
        className="flex justify-between gap-4 py-2.5 type-body-sm">
        <dt>{label}</dt><dd className="whitespace-nowrap font-semibold tabular-nums">{value}</dd>
      </div>)}</dl>
    </AdminAnalyticalSurface>
  </div>;
}

export default function AgentshipOverview() {
  const params = new URLSearchParams(window.location.search);
  const [programmeChoice, setProgramme] = useState(params.get("programme") || "");
  const currentMonth = malaysiaBusinessMonthInput();
  const requestedMonth = params.get("month") || "";
  const [month, setMonth] = useState(/^2\d{3}-(0[1-9]|1[0-2])$/.test(requestedMonth) && requestedMonth <= currentMonth ? requestedMonth : currentMonth);
  const [retry, setRetry] = useState(0);
  const directory = useResource(() => factoryService.readFactoryAgents({ view: "agents" }), retry);
  const programmes = directory.data?.programmes || [];
  const programme = programmes.find(option => option.id === programmeChoice)?.id || directory.data?.programme_id || programmes[0]?.id;
  const report = useResource(() => factoryService.factoryAgentshipTrade(programme, "trade_overview", { month }),
    programme ? JSON.stringify([programme, month, retry]) : null);
  const data = report.data;
  const periodLabel = factoryMonthLabel(data?.month || month);
  const isAvailable = data?.period_available || data?.rewards && Object.values(data.rewards).some(reward => Object.values(reward).some(Number));
  return <div className="space-y-4">
    <PageHeader section="Agentship" title="Overview" description="Monthly sales performance, current stock exposure and work awaiting action." />
    <AdminFilterToolbar compact presentation="surface" filters={<>
      <SelectField label="Programme" value={programme || ""} options={programmes.map(option => ({ value: option.id, label: option.name }))}
        onChange={setProgramme} disabled={!programmes.length} />
      <MonthPickerField label="Reporting month" value={month} maxMonth={currentMonth} onChange={setMonth} />
    </>} />
    <AsyncDataSurface loading={directory.loading || report.loading} error={directory.error || report.error}
      errorTitle="Unable to load the programme overview" onRetry={() => setRetry(retry + 1)}
      isEmpty={!programme && !directory.loading} emptyTitle="No programmes available">
      {data && <>
        <section className="space-y-2" aria-label={`Results for ${periodLabel}`}>
          <div><h2 className="type-section-title font-bold">{periodLabel} performance</h2>
            <p className="type-caption text-text-secondary">Malaysia reporting month. Reward cards show approved amounts awaiting payout. Estimates use qualified sales before adjustments.</p></div>
          <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Monthly performance" items={[
            { label: "Net product sales", icon: BarChart3, emphasis: true, value: money(data.net_sales), helper: "After returns, excluding shipping" },
            { label: "Completed packs", icon: PackageCheck, value: count(data.completed_packs), helper: "Sales packs after returns" },
            { label: "Affiliate Commission", icon: Wallet, ...rewardTotals(data.rewards?.commission || zeroReward, isAvailable), helperClassName: "whitespace-normal" },
            { label: "Monthly Rebate", icon: Coins, ...rewardTotals(data.rewards?.rebate || zeroReward, isAvailable), helperClassName: "whitespace-normal" },
          ].map(metric => ({ ...metric, wrapLabel: true }))} />
        </section>
        <SalesPerformance data={data} />
        <section className="space-y-2" aria-label="Current operations">
          <div><h2 className="type-section-title font-bold">Current operations</h2>
            <p className="type-caption text-text-secondary">As of {formatFactoryDate(data.as_of)} in Malaysia, regardless of reporting month.</p></div>
          <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Current balances" items={[
            { label: "Active agents", icon: Users, value: count(data.active_agents), wrapLabel: true },
            { label: "Outstanding consignment", icon: Boxes, value: money(data.outstanding_consignment),
              helper: "Issued receivables, including payment review", helperClassName: "whitespace-normal", wrapLabel: true },
          ]} />
        </section>
        <div className="grid min-w-0 items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <PendingWork data={data} programme={programme} />
          <StockAndRanks data={data} />
        </div>
      </>}
    </AsyncDataSurface>
  </div>;
}
