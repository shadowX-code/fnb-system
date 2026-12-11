import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import Card from "../../../components/ui/Card.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import TrendChart from "../../../components/charts/TrendChart.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import MonthPickerField from "../../../components/forms/MonthPickerField.jsx";
import { getAccessibleOutlets, hasPermission } from "../../../utils/accessControl.js";
import { monthLabel, toCurrency, toPercent } from "../utils/analytics.js";
import { useDashboardEvidence } from "../hooks/useDashboardEvidence.js";
import {
  dashboardInputState, periodLabel, projectDashboardFinance, projectDashboardOperations, projectProductSignals,
} from "../utils/dashboardReadModel.js";

const currentMonth = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit",
}).format(new Date());
const money = (value) => value == null ? "—" : toCurrency(value);
const percent = (value) => value == null ? "—" : toPercent(value);
const signed = (value) => value == null ? "—" : `${value > 0 ? "+" : ""}${toPercent(value)}`;
const attentionPriority = { critical: 4, high: 3, medium: 2, low: 1 };
const issueTone = { Priority: "danger", Review: "warning" };
const chartModes = [
  { value: "amounts", label: "Sales and purchases" },
  { value: "ratio", label: "Purchase Ratio" },
  { value: "profit", label: "Gross Profit Est." },
];
const chartMetrics = {
  amounts: [
    { key: "netSales", name: "Net Sales", stroke: "var(--theme-primary-ink)", coverage: "salesCoverage" },
    { key: "totalPurchase", name: "Purchases", stroke: "var(--theme-info-ink, #2563eb)", coverage: "purchaseCoverage" },
  ],
  ratio: [{ key: "purchaseRatio", name: "Purchase Ratio", stroke: "var(--theme-primary-ink)", coverage: "matchedCoverage" }],
  profit: [{ key: "grossProfit", name: "Gross Profit Est.", stroke: "var(--theme-primary-ink)", coverage: "matchedCoverage" }],
};
const outletColumns = [
  {
    key: "outlet", header: "Outlet", mobileSpan: 2,
    render: (row) => <div className="min-w-0 break-words">
      <div className="font-semibold text-text-primary">{row.outlet.name}</div>
      {row.financeStatus && <div className="text-xs text-text-secondary">{row.financeStatus}</div>}
    </div>,
  },
  { key: "sales", header: "Net Sales", align: "right", render: (row) => money(row.netSales) },
  { key: "change", header: "vs prior month", align: "right", render: (row) => signed(row.salesChange) },
  { key: "ratio", header: "Purchase Ratio", align: "right", render: (row) => percent(row.cogsMargin) },
  { key: "roster", header: "Roster", render: (row) => row.staffing ?? "—" },
  { key: "status", header: "Status", mobileSpan: 2, render: (row) => <Badge tone={issueTone[row.status] ?? "neutral"}>{row.status}</Badge> },
];

function LinkAction({ actions, route, children }) {
  if (!actions.available(route)) return null;
  return <button type="button" className="btn-ghost text-sm" onClick={() => actions.open(route)}>{children}</button>;
}

function DashboardMetrics({ finance, count, salesState, purchasesState, loading, alertsReady, actions }) {
  const { totals, previous, salesChange, purchaseChange, alerts } = finance;
  const comparison = (change) => change === null ? undefined : `${signed(change)} vs ${periodLabel(previous)}`;
  const sourceHelper = (state, coverage, label) => state === "error" ? `${label} unavailable` : `${coverage}/${count} outlets recorded`;
  const matched = `${totals.matchedCoverage}/${count} outlets matched`;
  const metrics = [
    { label: "Monthly Net Sales", value: money(totals.netSales), helper: sourceHelper(salesState, totals.salesCoverage, "Sales"), delta: comparison(salesChange) },
    { label: "Monthly Purchases", value: money(totals.totalPurchase), helper: sourceHelper(purchasesState, totals.purchaseCoverage, "Purchases"), delta: comparison(purchaseChange) },
    { label: "Purchase Ratio", value: percent(totals.purchaseRatio), helper: matched },
    { label: "Gross Profit Est.", value: money(totals.grossProfit), helper: matched },
    {
      label: "Financial alerts", value: alertsReady && (totals.salesCoverage || totals.purchaseCoverage) ? alerts.length : "—",
      helper: alertsReady && alerts.length ? `${alerts.filter(({ priority }) => attentionPriority[priority] >= 3).length} high or critical` : "Selected month",
      onClick: actions.available("alerts") ? () => actions.open("alerts") : undefined,
    },
  ];
  return <div className="grid grid-cols-2 gap-2 md:gap-3 xl:grid-cols-5">
    {metrics.map((metric) => <MetricCard key={metric.label} {...metric} presentation="summary" size="compact" wrapLabel state={loading ? "loading" : "ready"} />)}
  </div>;
}

function NeedsAttention({ alerts, operations, actions, coverage, count, loading, financeIncomplete, compareCoverage, supplierIssues }) {
  const [expanded, setExpanded] = useState(false);
  const entries = alerts.map((alert) => ({
    key: alert.id, title: alert.title, detail: alert.description, suggestion: alert.suggested_action,
    priority: alert.priority, outlet: alert.outletName, route: "alerts",
  }));
  for (const operation of operations) {
    if (operation.count > 0 && operation.priority) entries.push({
      key: operation.key, title: operation.label, detail: operation.key === "roster" ? "Selected month" : "Current asset records",
      count: operation.count, priority: operation.priority, route: operation.route,
    });
  }
  if (supplierIssues > 0) entries.push({
    key: "suppliers", title: "Suppliers without a category", count: supplierIssues, priority: "low", route: "suppliers",
  });
  entries.sort((left, right) => attentionPriority[right.priority] - attentionPriority[left.priority]);
  return <Card title="Needs Attention"
    description={loading ? "Checking recorded inputs…" : `${coverage}/${count} outlets have both Sales and Purchases`}
    action={<LinkAction actions={actions} route="alerts">All alerts</LinkAction>}>
    {financeIncomplete && <div className="space-y-1 border-b border-border px-4 py-3 text-sm">
      <p className="text-text-secondary">{compareCoverage}</p>
      <div className="flex flex-wrap gap-2">
        <LinkAction actions={actions} route="sales-input">Sales Input</LinkAction>
        <LinkAction actions={actions} route="purchase-input">Purchase Input</LinkAction>
      </div>
    </div>}
    <ul className="divide-y divide-border">
      {entries.slice(0, expanded ? entries.length : 5).map((item) => <li key={item.key} className="space-y-1 px-4 py-2.5">
        <div className="flex items-start justify-between gap-2">
          {actions.available(item.route)
            ? <button type="button" className="rounded text-left text-sm font-semibold text-primary-ink hover:underline focus-visible:outline-primary" onClick={() => actions.open(item.route)}>{item.title}{item.count != null ? ` (${item.count})` : ""}</button>
            : <span className="text-sm font-semibold text-text-primary">{item.title}{item.count != null ? ` (${item.count})` : ""}</span>}
          {attentionPriority[item.priority] >= 3 && <Badge tone="danger">{item.priority === "critical" ? "Critical" : "High"}</Badge>}
        </div>
        {(item.outlet || item.detail) && <p className="text-xs text-text-secondary">{[item.outlet, item.detail].filter(Boolean).join(" · ")}</p>}
        {item.suggestion && <p className="text-xs text-text-secondary">{item.suggestion}</p>}
      </li>)}
    </ul>
    {!entries.length && <p className="px-4 py-3 text-sm text-text-secondary">{loading
      ? "Loading review items…" : financeIncomplete ? "No issues found in the available evidence." : "No review items in the recorded evidence."}</p>}
    {entries.length > 5 && <button type="button" className="btn-ghost m-2 text-sm" aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}>{expanded ? "Show fewer items" : `Show all ${entries.length} items`}</button>}
  </Card>;
}

function MonthlyTrend({ trends, mode, onMode, count }) {
  const metrics = chartMetrics[mode];
  const format = mode === "ratio" ? percent : money;
  const labels = trends.map((period) => monthLabel(period.month));
  return <Card title="Monthly Trend" description="Six calendar months · gaps indicate unavailable inputs"
    action={<SelectField ariaLabel="Trend metric" className="w-40 shrink-0 sm:w-48" value={mode} onChange={onMode} options={chartModes} />}>
    <div className="p-3 sm:p-4">
      <TrendChart preserveGaps yLabel={mode === "ratio" ? "%" : "RM"} yAxisType={mode === "ratio" ? "percent" : "currency"}
        labels={labels}
        series={metrics.map((item) => ({ ...item, data: trends.map((period) => period[item.key]), format }))}
        renderTooltip={({ index }) => {
          const period = trends[index];
          return <>
            <div className="font-semibold text-text-primary">{periodLabel(period)}</div>
            {metrics.map((item) => <div key={item.key} className="mt-1 text-text-secondary">
              {item.name} <strong className="text-text-primary">{format(period[item.key])}</strong>
              {period[item.key] != null && <span> · {period[item.coverage]}/{count} outlets</span>}
            </div>)}
          </>;
        }} />
    </div>
  </Card>;
}

function OperationalSnapshot({ evidence, operations, loadedRosters, outletCount, actions }) {
  const label = (source) => source.state === "loading" ? "Loading" : source.state === "error" ? "Unavailable" : "—";
  return <Card title="Operational Snapshot" description="Assets today · roster for the selected month">
    <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border px-4 py-2 text-xs text-text-secondary">
      {evidence.assets.state !== "ready" && <span>Asset records {evidence.assets.state === "loading" ? "loading" : "unavailable"}</span>}
      <span>Roster coverage {loadedRosters}/{outletCount}</span>
    </div>
    <dl className="grid gap-x-5 px-4 sm:grid-cols-2 lg:grid-cols-3">
      {operations.map((item) => <div key={item.key} className="flex items-center justify-between gap-3 border-b border-border py-2.5 text-sm last:border-b-0">
        <dt className="min-w-0 text-text-secondary">{actions.available(item.route)
          ? <button className="rounded text-left hover:underline focus-visible:outline-primary" type="button" onClick={() => actions.open(item.route)}>{item.label}</button>
          : item.label}</dt>
        <dd className="flex shrink-0 items-center gap-1 font-semibold tabular-nums text-text-primary">
          {item.count ?? label(item.key === "roster" ? evidence.roster : evidence.assets)}
          {actions.available(item.route) && <ChevronRight aria-hidden="true" size={14} className="text-text-muted" />}
        </dd>
      </div>)}
    </dl>
  </Card>;
}

function ProductSignals({ evidence, count, actions }) {
  const products = evidence.data && projectProductSignals(evidence.data, count);
  return <Card title="Product Signals" description={products?.coverage ?? "Monthly POS product reports"}
    action={<LinkAction actions={actions} route="product_analytics">Product Analytics</LinkAction>}>
    {evidence.state === "loading" && <p className="px-4 py-3 text-sm text-text-secondary" role="status">Loading complete product signals…</p>}
    {evidence.state === "error" && <p className="px-4 py-3 text-sm text-text-secondary" role="alert">Product signals are unavailable. Reload to retry.</p>}
    {evidence.state === "unavailable" && <p className="px-4 py-3 text-sm text-text-secondary">Product reports are unavailable for this view.</p>}
    {products && !products.reported && <p className="px-4 py-3 text-sm text-text-secondary">No completed product reports for this month.</p>}
    {products?.reported > 0 && <dl className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {[
        { label: "Top seller", item: products.top },
        { label: "Fastest growing", item: products.growing, growth: true },
        { label: "Low sales or quantity", item: products.attention },
      ].map(({ label, item, growth }) => <div key={label} className="min-w-0 space-y-1 px-4 py-3">
        <dt className="text-xs text-text-secondary">{label}</dt>
        <dd className="break-words text-sm font-semibold text-text-primary">{item?.product ?? (growth ? "No comparable growth" : "No product flagged")}</dd>
        {item && <dd className="text-xs text-text-secondary">{growth
          ? `${signed(item.change)} vs prior month · ${products.comparisonCoverage}`
          : `${money(item.nett_sales)} · ${item.quantity} sold`}</dd>}
      </div>)}
    </dl>}
  </Card>;
}

export default function DashboardOverviewPage({ store, auth, ui, masterDataStatus }) {
  const [period, setPeriod] = useState(currentMonth);
  const [selectedOutlet, setOutlet] = useState("all");
  const [mode, setMode] = useState("amounts");
  const [year, month] = period.split("-").map(Number);
  const outletState = dashboardInputState(masterDataStatus, "outlets");
  const accessibleOutlets = useMemo(() => outletState === "ready" ? getAccessibleOutlets(auth, store.outlets)
    .filter((outlet) => outlet.is_active !== false && (!outlet.status || outlet.status === "active")) : [], [outletState, auth, store.outlets]);
  const outletOptions = [{ value: "all", label: "All Outlets" },
    ...accessibleOutlets.map(({ id, name }) => ({ value: id, label: name }))];
  const outletId = outletOptions.some(({ value }) => value === selectedOutlet) ? selectedOutlet : "all";
  const outlets = useMemo(() => accessibleOutlets.filter(({ id }) => outletId === "all" || id === outletId),
    [accessibleOutlets, outletId]);
  const open = (route) => ui?.navigate?.(route);
  const actions = {
    open,
    available: (route) => hasPermission(auth, `${({
      "sales-input": "sales_input", "purchase-input": "purchase_input",
    })[route] ?? route}.view`),
  };
  const evidence = useDashboardEvidence({
    outletIds: outlets.map(({ id }) => id).sort(), year, month, actor: auth?.user?.id,
    assets: actions.available("asset_tracking"), products: actions.available("product_analytics"),
    roster: ["view", "manage", "publish"].some((permission) => hasPermission(auth, `crew_roster.${permission}`)),
  });
  const salesState = dashboardInputState(masterDataStatus, "salesRecords", "salesChannels");
  const purchasesState = dashboardInputState(masterDataStatus, "purchaseRecords");
  const alertsReady = salesState === "ready" && purchasesState === "ready";
  const finance = useMemo(() => projectDashboardFinance({
    outlets, store, year, month,
    salesReady: salesState === "ready", purchasesReady: purchasesState === "ready", alertsReady,
  }), [outlets, store, year, month, salesState, purchasesState, alertsReady]);
  const { rows, operations, loadedRosters } = projectDashboardOperations(finance.outletRows, evidence);
  const alerts = finance.alerts.map((alert) => ({ ...alert, outletName: outlets.find(({ id }) => id === alert.outlet_id)?.name }));
  const count = outlets.length;
  const incomplete = !alertsReady || finance.totals.matchedCoverage < count;
  const supplierIssues = actions.available("suppliers") && dashboardInputState(masterDataStatus, "suppliers") === "ready"
    ? store.suppliers.filter((supplier) => !(supplier.recordedCategory ?? Boolean(supplier.default_category_id || supplier.category)) &&
      (outletId === "all" || supplier.outletIds?.includes(outletId))).length : 0;
  const assetPending = [evidence.assets, evidence.roster].some(({ state }) => state === "loading");
  const loading = outletState === "loading" || salesState === "loading" || purchasesState === "loading";

  return <div className="mx-auto max-w-[1500px] space-y-4">
    <PageHeader title="Restaurant Dashboard" />
    <AdminFilterToolbar compact presentation="inline" ariaLabel="Dashboard filters"
      outlet={<SelectField label="Outlet" searchable="auto" disabled={outletState !== "ready"} options={outletOptions} value={outletId} onChange={setOutlet} />}
      period={<MonthPickerField label="Month" value={period} onChange={setPeriod} maxMonth={currentMonth()} />} />
    <DashboardMetrics finance={finance} count={count} salesState={salesState} purchasesState={purchasesState}
      loading={loading} alertsReady={alertsReady} actions={actions} />
    {!count ? <Card title="Outlet Performance">
      <p className="px-4 py-3 text-sm text-text-secondary" role={outletState === "error" ? "alert" : "status"}>
        {outletState === "loading" ? "Loading authorized outlets…" : outletState === "error" ? "Unable to load authorized outlets. Reload to retry." : "No accessible outlets."}
      </p>
    </Card> : <>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Card title="Outlet Performance" description={periodLabel({ year, month })}>
          {alertsReady ? <DataTable columns={outletColumns} rows={rows} getRowKey={(row) => row.outlet.id}
            minWidth={0} density="compact" mobileLayout="two-line" />
            : <p className="px-4 py-3 text-sm text-text-secondary" role={loading ? "status" : "alert"}>
              {loading ? "Loading monthly inputs…" : "Some monthly inputs are unavailable. Reload to retry."}
            </p>}
        </Card>
        <NeedsAttention key={`${period}:${outletId}`} alerts={alerts} operations={operations} actions={actions}
          count={count} coverage={finance.totals.matchedCoverage} loading={loading || assetPending} financeIncomplete={incomplete}
          supplierIssues={supplierIssues}
          compareCoverage={alertsReady ? "Some outlets are missing monthly sales or purchases." : "Financial alerts are unavailable until both records load."} />
      </div>
      <MonthlyTrend trends={finance.trend} mode={mode} onMode={setMode} count={count} />
      <OperationalSnapshot evidence={evidence} operations={operations} loadedRosters={loadedRosters} outletCount={count} actions={actions} />
      <ProductSignals evidence={evidence.products} count={count} actions={actions} />
    </>}
  </div>;
}
