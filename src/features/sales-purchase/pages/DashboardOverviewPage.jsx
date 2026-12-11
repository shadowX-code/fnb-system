import { useId, useMemo, useRef, useState } from "react";
import { Bell, ChartColumn, ChevronDown, ChevronRight, ClipboardCheck, FileText, Info, ShoppingCart, Users, Wrench, X } from "lucide-react";
import Card from "../../../components/ui/Card.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import FloatingLayer from "../../../components/ui/FloatingLayer.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import TrendChart from "../../../components/charts/TrendChart.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import MonthPickerField from "../../../components/forms/MonthPickerField.jsx";
import { getAccessibleOutlets, hasPermission } from "../../../utils/accessControl.js";
import { getPreviousPeriod, monthLabel, toCurrency, toPercent } from "../utils/analytics.js";
import { useDashboardEvidence } from "../hooks/useDashboardEvidence.js";
import {
  dashboardInputState, periodLabel, productSignalMinimums, projectDashboardFinance, projectDashboardOperations, projectProductSignals,
} from "../utils/dashboardReadModel.js";

const currentMonth = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit",
}).format(new Date());
const money = (value) => value == null ? "—" : toCurrency(value);
const detailedCurrency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const detailMoney = (value) => detailedCurrency.format(value);
const percent = (value) => value == null ? "—" : toPercent(value);
const signed = (value) => value == null ? "—" : `${value > 0 ? "+" : ""}${toPercent(value)}`;
const attentionPriority = { critical: 4, high: 3, medium: 2, low: 1 };
const issueTone = { Priority: "danger", Review: "warning" };
const chartModes = [
  { value: "amounts", label: "Sales and purchases" },
  { value: "ratio", label: "Purchase Ratio" },
  { value: "profit", label: "Gross Profit Est." },
];
const chartRanges = [{ value: "6", label: "6 months" }, { value: "12", label: "12 months" }];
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

function DashboardAction({ actions, route, icon: Icon, children }) {
  if (!actions.available(route)) return null;
  return <button type="button" className="btn-secondary h-8 shrink-0 self-center whitespace-nowrap px-2.5 text-xs"
    onClick={() => actions.open(route)}><Icon size={14} aria-hidden="true" />{children}</button>;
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
    action={<DashboardAction actions={actions} route="alerts" icon={Bell}>All alerts</DashboardAction>}>
    {financeIncomplete && <div className="space-y-2 border-b border-border px-4 py-3 text-sm">
      <p className="text-text-secondary">{compareCoverage}</p>
      {(actions.available("sales-input") || actions.available("purchase-input")) && <div className="flex flex-wrap gap-2">
        <DashboardAction actions={actions} route="sales-input" icon={FileText}>Sales Input</DashboardAction>
        <DashboardAction actions={actions} route="purchase-input" icon={ShoppingCart}>Purchase Input</DashboardAction>
      </div>}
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
    {entries.length > 5 && <div className="border-t border-border px-4 py-2">
      <button type="button" className="btn-secondary h-8 px-2.5 text-xs" aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Show fewer items" : `Show all ${entries.length} items`}
        <ChevronDown size={14} aria-hidden="true" className={expanded ? "rotate-180" : ""} />
      </button>
    </div>}
  </Card>;
}

function MonthlyTrend({ trends, count }) {
  const [mode, setMode] = useState("amounts");
  const [range, setRange] = useState("6");
  const visible = trends.slice(-Number(range));
  const labels = visible.map(periodLabel);
  const isRatio = mode === "ratio";
  return <Card title="Monthly Trend" description="Gaps indicate unavailable values.">
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <p className="text-sm text-text-secondary">{labels[0]} – {labels.at(-1)}</p>
        <div className="grid w-full grid-cols-[minmax(0,1fr)_7.5rem] gap-2 sm:w-auto sm:grid-cols-[12rem_8.5rem]">
          <SelectField ariaLabel="Trend metric" buttonClassName="admin-select-wrap" value={mode} onChange={setMode} options={chartModes} />
          <SelectField ariaLabel="Trend range" buttonClassName="admin-select-wrap" value={range} onChange={setRange} options={chartRanges} />
        </div>
      </div>
      <TrendChart key={`${mode}:${range}:${labels.at(-1)}`} preserveGaps heightClassName="h-56 sm:h-64 xl:h-72"
        yLabel={isRatio ? "%" : "RM"} yAxisType={isRatio ? "percent" : "currency"}
        labels={labels} axisLabels={visible.map(({ month, year }) => `${monthLabel(month)} ’${String(year).slice(-2)}`)}
        series={chartMetrics[mode].map((item) => ({ ...item,
          data: visible.map((period) => period[item.key]),
          details: visible.map((period) => `${period[item.coverage]}/${count} outlets ${item.coverage === "matchedCoverage" ? "matched" : "recorded"}`),
          format: isRatio ? percent : detailMoney,
        }))} />
    </div>
  </Card>;
}

function OperationalSnapshot({ evidence, operations, loadedRosters, outletCount, actions, period }) {
  const sourceLabel = (source) => source.state === "loading" ? "Loading" : source.state === "ready" ? "" : "Unavailable";
  const assetStatus = ["Current asset records", sourceLabel(evidence.assets)].filter(Boolean).join(" · ");
  const rosterStatus = [period, evidence.roster.state === "ready"
    ? `${loadedRosters}/${outletCount} outlets checked` : sourceLabel(evidence.roster)].join(" · ");
  const groups = [
    { id: "maintenance", title: "Maintenance", icon: Wrench, status: assetStatus },
    { id: "assets", title: "Assets & Inspection", icon: ClipboardCheck, status: assetStatus },
    { id: "workforce", title: "Workforce", icon: Users, status: rosterStatus },
  ];
  return <Card title="Operational Snapshot">
    <div className="grid md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(13rem,0.75fr)]">
      {groups.map(({ id, title, icon: Icon, status }) => <section key={id} aria-label={title}
        className={`min-w-0 px-4 py-3 ${id === "assets" ? "border-t border-border md:border-l md:border-t-0"
          : id === "workforce" ? "border-t border-border md:col-span-2 xl:col-span-1 xl:border-l xl:border-t-0" : ""}`}>
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
          <Icon size={15} aria-hidden="true" className="shrink-0 text-text-muted" />{title}
        </h3>
        <p className="mt-1 text-xs text-text-secondary">{status}</p>
        <dl className="mt-1 divide-y divide-border">
          {operations.filter(({ group }) => group === id).map((item) => {
            const canOpen = actions.available(item.route);
            return <div key={item.key} className="flex min-h-8 items-center justify-between gap-3 py-1.5 text-sm">
              <dt className="min-w-0 text-text-secondary">{canOpen
                ? <button className="rounded text-left hover:underline focus-visible:outline-primary" type="button" onClick={() => actions.open(item.route)}>{item.label}</button>
                : item.label}</dt>
              <dd className="flex shrink-0 items-center gap-1.5 font-semibold tabular-nums text-text-primary">
                {item.priority && item.count > 0
                  ? <Badge tone={item.priority === "high" ? "danger" : "warning"}>{item.count}</Badge>
                  : item.count ?? "—"}
                {canOpen && <ChevronRight aria-hidden="true" size={14} className="text-text-muted" />}
              </dd>
            </div>;
          })}
        </dl>
      </section>)}
    </div>
  </Card>;
}

function ProductRankingInfo() {
  const trigger = useRef(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  const priorMinimum = money(productSignalMinimums.netSales);
  return <>
    <button ref={trigger} type="button" className="icon-btn shrink-0" aria-label="How Product Signals are ranked"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen((value) => !value)}><Info size={15} aria-hidden="true" /></button>
    <FloatingLayer open={open} onOpenChange={close} anchorRef={trigger} width={340} estimatedHeight={230} focusOnOpen>
      <div role="dialog" id={id} aria-labelledby={`${id}-title`} className="p-2">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 id={`${id}-title`} className="text-sm font-semibold text-text-primary">How Product Signals are ranked</h3>
          <button type="button" className="icon-btn shrink-0" aria-label="Close ranking information"
            onClick={close}><X size={14} aria-hidden="true" /></button>
        </div>
        <ul className="space-y-2 text-xs leading-relaxed text-text-secondary">
          <li><strong className="text-text-primary">Top seller</strong> requires positive net sales and units sold in the selected month.</li>
          <li><strong className="text-text-primary">Largest sales gain</strong> is ranked by ringgit increase. The prior month requires at least {priorMinimum} and {productSignalMinimums.quantity} units.</li>
          <li><strong className="text-text-primary">Persistently low sales</strong> requires positive net sales and units sold, with sales or units below those thresholds in both months.</li>
          <li>Comparisons use the same product at outlets with records for both months.</li>
        </ul>
      </div>
    </FloatingLayer>
  </>;
}

function ProductSignals({ evidence, count, actions, month, year }) {
  const products = evidence.data && projectProductSignals(evidence.data, count);
  const closingPeriod = periodLabel({ month, year });
  const priorPeriod = periodLabel(getPreviousPeriod(month, year));
  const signalRows = products?.reported ? [
    { label: "Top seller by net sales", item: products.top, empty: "No product with positive net sales and units sold." },
    { label: "Largest sales gain", item: products.growth, empty: products.comparableOutlets
      ? "No sales gain with an eligible prior baseline." : "No outlets reported both months." },
    { label: "Persistently low sales", item: products.review, empty: products.comparableOutlets
      ? "No eligible low-sales product in both months." : "Requires two months of comparable sales.", tone: "text-amber-700 dark:text-amber-300" },
  ] : [];
  return <Card title="Product Signals" description={products ? `${closingPeriod} · ${products.coverage}` : "Monthly POS product reports"}
    action={<DashboardAction actions={actions} route="product_analytics" icon={ChartColumn}>Product Analytics</DashboardAction>}>
    {evidence.state === "loading" && <p className="px-4 py-3 text-sm text-text-secondary" role="status">Loading complete product signals…</p>}
    {evidence.state === "error" && <p className="px-4 py-3 text-sm text-text-secondary" role="alert">Product signals are unavailable. Reload to retry.</p>}
    {evidence.state === "unavailable" && <p className="px-4 py-3 text-sm text-text-secondary">Product reports are unavailable for this view.</p>}
    {products && !products.reported && <p className="px-4 py-3 text-sm text-text-secondary">No completed product reports for this month.</p>}
    {signalRows.length > 0 && <>
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-1.5">
        <p className="text-xs text-text-secondary">Compared with {priorPeriod} · {products.comparisonCoverage}</p>
        <ProductRankingInfo />
      </div>
      <dl className="grid divide-y divide-border xl:grid-cols-3 xl:divide-x xl:divide-y-0">
        {signalRows.map(({ label, item, empty, tone }) => <div key={label} className="min-w-0 px-4 py-3">
          <dt className={`text-xs font-semibold ${item && tone ? tone : "text-text-secondary"}`}>{label}</dt>
          {item ? <>
            <dd className="mt-1.5 break-words text-sm font-semibold leading-snug text-text-primary">{item.product}</dd>
            {item.category && <dd className="mt-0.5 break-words text-xs leading-snug text-text-secondary">{item.category}</dd>}
            {item.gain != null && <dd className="mt-2 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
              +{detailMoney(item.gain)}
            </dd>}
            <dd className="mt-2 grid grid-cols-2 gap-3 border-t border-border pt-2">
              <div className="min-w-0">
                <p className="text-xs text-text-secondary">Current</p>
                <p className={`break-words font-semibold tabular-nums text-text-primary ${item.gain == null ? "text-base" : "text-sm"}`}>{detailMoney(item.nett_sales)}</p>
                <p className="text-xs text-text-secondary">{item.quantity.toLocaleString()} sold</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-text-secondary">Prior</p>
                {item.prior ? <>
                  <p className="break-words text-sm font-medium tabular-nums text-text-primary">{detailMoney(item.prior.nett_sales)}</p>
                  <p className="text-xs text-text-secondary">{item.prior.quantity.toLocaleString()} sold</p>
                </> : <p className="text-xs text-text-secondary">No comparable amount</p>}
              </div>
            </dd>
            <dd className="mt-2 text-xs text-text-secondary">{item.outlets}/{count} outlets {item.prior ? "matched for this product" : "recorded this product"}</dd>
          </> : <dd className="mt-1.5 text-sm text-text-secondary">{empty}</dd>}
        </div>)}
      </dl>
      {products.zeroRevenue > 0 && <p className="border-t border-border px-4 py-2 text-xs text-text-secondary">
        {products.zeroRevenue} {products.zeroRevenue === 1 ? "product had" : "products had"} units sold and zero net sales.
      </p>}
    </>}
  </Card>;
}

export default function DashboardOverviewPage({ store, auth, ui, masterDataStatus }) {
  const [period, setPeriod] = useState(currentMonth);
  const [selectedOutlet, setOutlet] = useState("all");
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
      <MonthlyTrend trends={finance.trend} count={count} />
      <OperationalSnapshot evidence={evidence} operations={operations} loadedRosters={loadedRosters} outletCount={count} actions={actions} period={periodLabel({ month, year })} />
      <ProductSignals evidence={evidence.products} count={count} actions={actions} month={month} year={year} />
    </>}
  </div>;
}
