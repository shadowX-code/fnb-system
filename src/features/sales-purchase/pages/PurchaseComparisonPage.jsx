import AnalyzeWithAI from '../../ai-assistant/AnalyzeWithAI.jsx';
import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Printer,
  Search,
  ShieldAlert,
  Trophy,
  Wallet,
  Users,
} from "lucide-react";
import Badge from "../../../components/ui/Badge.jsx";
import Card from "../../../components/ui/Card.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import FilterBar from "../../../components/forms/FilterBar.jsx";
import { FieldLabel, OutletSelector, YearSelector } from "../../../components/forms/Selectors.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import TrendChart from "../../../components/charts/TrendChart.jsx";
import usePeriodFilters from "../hooks/usePeriodFilters.js";
import { getCogsStatus, monthLabel, toCurrency, toPercent } from "../utils/analytics.js";
import { buildPurchaseComparison, comparisonModes, purchasePeriodLabel } from "../utils/purchaseComparison.js";
import { readPurchaseComparison } from "../../../services/purchaseComparisonService.js";
import { resolveAdminLocation } from "../../../app/routeOwnership.js";

const statusTone = {
  normal: "success",
  warning: "warning",
  danger: "danger",
  empty: "neutral",
};

const densityClasses = {
  tableText: "text-[13px]",
  header: "px-2.5 py-2",
  cell: "px-2.5 py-2",
  first: "px-3 py-2",
};

const currency = (value) => value == null ? "—" : toCurrency(value);
const percent = (value) => value == null ? "Unavailable" : toPercent(value);
const signedPercent = (value) => value == null ? "Unavailable" : `${value < 0 ? "−" : value > 0 ? "+" : ""}${toPercent(Math.abs(value))}`;

function baselineLabel(baseline) {
  return `${baseline.period} · ${baseline.recorded}/${baseline.expected} months recorded`;
}

function coverageLabel(report) {
  return `${report.period} · ${report.purchaseCoverage}/${report.months.length} displayed months have purchases`;
}

function InsightPanel({ report, highestRiskMonth, compareWith, insightNotes, onInsightClick }) {
  const { warningCells, topSuppliers, biggestIncrease, stableSupplier, categoryTrend } = report;
  const [showAllInsights, setShowAllInsights] = useState(false);

  const toneClass = {
    danger: "border-rose-200 bg-rose-50/70 text-rose-900",
    warning: "border-amber-200 bg-amber-50/70 text-amber-900",
    info: "border-blue-200 bg-blue-50/70 text-blue-900",
    success: "border-emerald-200 bg-emerald-50/70 text-emerald-900",
  };
  const badgeClass = {
    danger: "bg-rose-100 text-rose-700",
    warning: "bg-amber-100 text-amber-700",
    info: "bg-blue-100 text-blue-700",
    success: "bg-emerald-100 text-emerald-700",
  };
  const priorityRank = { danger: 4, warning: 3, info: 2, success: 1 };
  const sortedNotes = [...insightNotes].sort((a, b) => (priorityRank[b.tone] ?? 0) - (priorityRank[a.tone] ?? 0));
  const visibleNotes = showAllInsights ? sortedNotes : sortedNotes.slice(0, 3);

  return (
    <aside className="card overflow-hidden">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-bold text-text-primary">Comparison Insights</h2>
        <p className="mt-1 text-xs text-text-secondary">Purchase Ratio shows recorded purchases as a share of Net Sales. Inventory adjustments are excluded.</p>
      </div>
      <div className="space-y-2 p-2.5">
        <div className="space-y-2">
          {visibleNotes.map((note) => (
            <button
              key={note.title}
              className={`block w-full rounded-xl border p-2.5 text-left text-[13px] leading-tight transition hover:ring-2 hover:ring-primary/10 ${toneClass[note.tone] ?? toneClass.info}`}
              type="button"
              onClick={() => onInsightClick?.(note)}
            >
              <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${badgeClass[note.tone] ?? badgeClass.info}`}>
                {note.tone === "danger" ? "high" : note.tone}
              </span>
              <div className="mt-1.5 text-[14px] font-bold leading-4">{note.title}</div>
              {note.metric ? <div className="mt-1 text-[12px] font-bold">{note.metric}</div> : null}
              <p className="mt-1 text-xs leading-4 opacity-85">{note.description}</p>
              {note.action ? <p className="mt-1 text-xs font-semibold opacity-90">{note.action}</p> : null}
            </button>
          ))}
          {sortedNotes.length > 3 ? (
            <button className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs font-bold text-text-secondary transition hover:bg-slate-50" type="button" onClick={() => setShowAllInsights((value) => !value)}>
              {showAllInsights ? "Show top 3 insights" : `View all insights (${sortedNotes.length})`}
            </button>
          ) : null}
        </div>

        <div className="rounded-xl bg-slate-50 p-2.5">
          <div className="text-xs font-semibold text-text-secondary">Highest Purchase Ratio Month</div>
          <div className="mt-1.5 text-[14px] font-bold text-text-primary">{highestRiskMonth ? purchasePeriodLabel(highestRiskMonth) : "—"}</div>
          <div className="mt-1 text-xs text-text-secondary">
            {highestRiskMonth ? `${toPercent(highestRiskMonth.ratio)} Purchase Ratio, ${toCurrency(highestRiskMonth.totalPurchase)} purchase` : "Purchase Ratio unavailable"}
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 p-2.5">
          <div className="text-xs font-semibold text-text-secondary">Biggest Increase Supplier</div>
          <div className="mt-1.5 text-[14px] font-bold text-text-primary">{biggestIncrease?.row.name ?? "—"}</div>
          <div className="mt-1 text-xs text-text-secondary">
            {report.period} · {compareWith}
          </div>
          <div className="mt-1 text-xs text-text-secondary">
            {biggestIncrease
              ? `${signedPercent(biggestIncrease.analysis.change)} in ${purchasePeriodLabel(biggestIncrease.period)} vs ${currency(biggestIncrease.analysis.baseline.amount)} · ${baselineLabel(biggestIncrease.analysis.baseline)}`
              : "No comparable increase recorded"}
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 p-2.5">
          <div className="text-xs font-semibold text-text-secondary">Most Stable Supplier</div>
          <div className="mt-1.5 text-[14px] font-bold text-text-primary">{stableSupplier?.name ?? "-"}</div>
          <div className="mt-1 text-xs text-text-secondary">{coverageLabel(report)}</div>
          <div className="mt-1 text-xs text-text-secondary">
            {stableSupplier ? "Lowest relative variation across recorded purchase months" : "Insufficient shared purchase history"}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-text-secondary">Top 5 Purchase Suppliers</div>
          <div className="mb-2 text-xs text-text-secondary">{coverageLabel(report)}</div>
          {!topSuppliers.length && <p className="text-xs text-text-secondary">No positive supplier spend recorded.</p>}
          <div className="space-y-2">
            {topSuppliers.map((supplier, index) => (
              <div key={supplier.id} className="rounded-xl border border-border bg-white p-2.5">
                <div className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="font-semibold text-text-primary">{index + 1}. {supplier.name}</span>
                  <span className="font-bold">{toCurrency(supplier.total)}</span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full bg-primary" style={{ width: `${supplier.total / topSuppliers[0].total * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-text-secondary">Category Cost Trend</div>
          <div className="mb-2 text-xs text-text-secondary">{coverageLabel(report)}</div>
          {!categoryTrend.length ? <p className="text-xs text-text-secondary">No positive category spend recorded.</p> : <TrendChart
            type="bar"
            yLabel="RM"
            labels={categoryTrend.map((item) => item.name)}
            series={[
              {
                name: "Category Total",
                data: categoryTrend.map((item) => item.total),
                color: "bg-primary",
                format: toCurrency,
              },
            ]}
          />}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-text-secondary">
            <span>Suspicious Items</span>
            <span>{warningCells.length}</span>
          </div>
          <div className="space-y-2">
            {warningCells.slice(0, 5).map((item) => (
              <div key={`${item.row.id}-${item.period.month}`} className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[13px]">
                <div className="font-semibold text-amber-900">{item.row.name}</div>
                <div className="mt-1 text-xs text-amber-800">
                  {purchasePeriodLabel(item.period)} · {signedPercent(item.analysis.change)} vs {currency(item.analysis.baseline.amount)}
                  <div>{baselineLabel(item.analysis.baseline)} · Net Sales change {signedPercent(item.analysis.salesChange)}</div>
                </div>
              </div>
            ))}
            {!warningCells.length ? (
              <div className="rounded-xl border border-dashed border-border p-3 text-[13px] text-text-secondary">No suspicious purchase cells found.</div>
            ) : null}
          </div>
        </div>
      </div>
    </aside>
  );
}

export default function PurchaseComparisonPage({ store, ui, auth }) {
  const filters = usePeriodFilters(store);
  const [viewMode, setViewMode] = useState("Supplier");
  const [compareWith, setCompareWith] = useState(comparisonModes[2]);
  const [query, setQuery] = useState(() => {
    const route = resolveAdminLocation(window.location);
    return route?.routeId === "purchase-comparison" ? route.query.supplier ?? "" : "";
  });
  const [abnormalOnly, setAbnormalOnly] = useState(false);
  const [showInactiveSuppliers, setShowInactiveSuppliers] = useState(false);
  const [supplierSort, setSupplierSort] = useState("amount");
  const [expandedCategories, setExpandedCategories] = useState(() => new Set());
  const [expandedSuppliers, setExpandedSuppliers] = useState(() => new Set());
  const [selectedCell, setSelectedCell] = useState(null);
  const [highlightedMonth, setHighlightedMonth] = useState(null);
  const [highlightedRowId, setHighlightedRowId] = useState(null);
  const [read, setRead] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const { outletId, year } = filters;
  const reportOutlet = store.outlets.find((outlet) => outlet.id === outletId)?.name;
  const readKey = reportOutlet ? JSON.stringify([outletId, year, attempt]) : null;
  const currentRead = read?.key === readKey ? read : null;
  const report = useMemo(() => currentRead?.data ? buildPurchaseComparison(currentRead.data, compareWith) : null, [currentRead, compareWith]);
  const outletYears = read?.data?.outletId === outletId ? read.data.years : [];
  const yearOptions = outletYears.includes(year) ? outletYears : [...outletYears, year, year - 1];

  useEffect(() => {
    if (!readKey) return undefined;
    let ignore = false;
    setRead(null);
    readPurchaseComparison(outletId, year).then(
      (data) => { if (!ignore) setRead({ key: readKey, data }); },
      (error) => { if (!ignore) setRead({ key: readKey, error: error.message }); },
    );
    return () => { ignore = true; };
  }, [outletId, readKey, year]);

  const visibleMonths = report?.months ?? [];
  const currentMonth = report?.currentMonth;
  const highestRiskMonth = visibleMonths.filter((period) => period.ratio !== null)
    .sort((a, b) => b.ratio - a.ratio)[0];
  const rows = viewMode === "Supplier" ? (report?.supplierRows ?? []) : (report?.categoryRows ?? []).flatMap((category) => {
    const isExpanded = viewMode === "Full" || expandedCategories.has(category.id);
    return [
      { ...category, isExpanded },
      ...(isExpanded ? category.suppliers : []),
    ];
  });

  const search = query.trim().toLowerCase();
  const displayRows = rows.filter((row) => (
    (!search || row.name.toLowerCase().includes(search) || row.categoryName.toLowerCase().includes(search) ||
      row.suppliers?.some((supplier) => supplier.name.toLowerCase().includes(search))) &&
    (!abnormalOnly || row.hasWarning) &&
    (row.recorded || showInactiveSuppliers)
  ));
  if (viewMode === "Supplier") {
    displayRows.sort((a, b) => {
      if (supplierSort === "supplier") return a.name.localeCompare(b.name);
      if (supplierSort === "share") return (b.sharePercent ?? -Infinity) - (a.sharePercent ?? -Infinity);
      if (supplierSort === "status" && a.hasWarning !== b.hasWarning) return Number(b.hasWarning) - Number(a.hasWarning);
      return (b.currentAmount ?? -Infinity) - (a.currentAmount ?? -Infinity);
    });
  }

  const top3Share = report?.top3Share ?? null;
  const periodRatio = report?.periodRatio ?? null;
  const matchedCoverage = report ? `${report.matchedCount}/${visibleMonths.length} displayed months matched` : "";
  const spike = visibleMonths.find(({ analysis }) => analysis.change > 20 && analysis.salesChange !== null);
  const supplierSpike = report?.warningCells[0];
  const insightNotes = [
    top3Share !== null && {
      title: `Top 3 suppliers account for ${toPercent(top3Share)} of total purchase`,
      description: purchasePeriodLabel(visibleMonths.at(-1)),
      action: top3Share > 60 ? "Review backup suppliers and purchasing dependency." : null,
      month: currentMonth,
      tone: top3Share > 75 ? "danger" : top3Share > 60 ? "warning" : "info",
    },
    highestRiskMonth && {
      title: `${purchasePeriodLabel(highestRiskMonth)} has the highest Purchase Ratio at ${toPercent(highestRiskMonth.ratio)}`,
      description: `${currency(highestRiskMonth.totalPurchase)} purchase against ${currency(highestRiskMonth.netSales)} Net Sales.`,
      action: highestRiskMonth.ratio > 40 ? "Review supplier invoices and wastage." : null,
      month: highestRiskMonth.month,
      tone: highestRiskMonth.ratio > 40 ? "danger" : "info",
    },
    spike && {
      title: `Purchase increased ${toPercent(spike.analysis.change)} and Net Sales changed ${signedPercent(spike.analysis.salesChange)}`,
      description: `${purchasePeriodLabel(spike)} vs ${currency(spike.analysis.baseline.amount)} · ${baselineLabel(spike.analysis.baseline)}`,
      action: "Check receiving records, invoice timing and stock-up activity.",
      month: spike.month,
      tone: spike.analysis.salesChange < 5 ? "danger" : "info",
    },
    supplierSpike && {
      title: `${supplierSpike.row.name} shows unusual supplier spike`,
      description: `${purchasePeriodLabel(supplierSpike.period)} · ${currency(supplierSpike.analysis.amount)} vs ${currency(supplierSpike.analysis.baseline.amount)}`,
      metric: `${signedPercent(supplierSpike.analysis.change)} · ${baselineLabel(supplierSpike.analysis.baseline)}`,
      action: "Validate quantity, unit price and delivery timing.",
      month: supplierSpike.period.month,
      rowId: supplierSpike.row.id,
      tone: supplierSpike.analysis.status,
    },
  ].filter(Boolean);

  function rowStatus(row) {
    if (row.hasWarning) return { label: "Review", tone: "warning" };
    if (!row.recorded) return { label: "No Data", tone: "neutral" };
    if (!row.compared) return { label: "Comparison unavailable", tone: "neutral" };
    return { label: "Normal", tone: "success" };
  }

  function cellTooltip(row, cell) {
    return [
      `${row.name} · ${purchasePeriodLabel(cell.period)}`,
      `Purchase ${currency(cell.analysis.amount)}`,
      `${compareWith} ${currency(cell.analysis.baseline.amount)} · ${baselineLabel(cell.analysis.baseline)}`,
      `Purchase change ${signedPercent(cell.analysis.change)}`,
    ].join("\n");
  }

  function openDetail(row, cell) {
    setSelectedCell({ readKey, compareWith, row, cell });
  }

  function toggleCategory(categoryId) {
    setExpandedCategories((current) => {
      const next = new Set(current);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  }

  function expandAllCategories() {
    setExpandedCategories(new Set(rows.filter((row) => row.type === "category").map((row) => row.id)));
  }

  function collapseAllCategories() {
    setExpandedCategories(new Set());
  }

  function focusMonth(month) {
    if (!month) return;
    setHighlightedMonth(month);
    window.setTimeout(() => {
      document.querySelector(`[data-month-col="${month}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }, 0);
  }

  function focusSupplierView() {
    setViewMode("Supplier");
    setSupplierSort("amount");
    setHighlightedMonth(currentMonth);
  }

  function toggleSupplier(rowId) {
    setExpandedSuppliers((current) => {
      const next = new Set(current);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }

  function focusInsight(note) {
    focusMonth(note.month);
    if (note.rowId) {
      setViewMode("Supplier");
      setHighlightedRowId(note.rowId);
    }
  }

  const summaryRows = report ? [
    {
      id: "summary-net-sales", label: "Net Sales", helper: "Calculated from Sales Input",
      toneClass: "bg-blue-50/80", stickyClass: "bg-blue-50",
      total: report.totalSales, average: report.averageSales,
      status: { label: "Sales Base", tone: "info" },
      renderCell: (period) => period.netSales === null ? "Sales missing" : currency(period.netSales),
    },
    {
      id: "summary-total-purchase", label: "Total Purchase", helper: "All supplier purchase records",
      toneClass: "bg-slate-50/90", stickyClass: "bg-slate-50",
      total: report.totalPurchase, average: report.averagePurchase,
      status: { label: "Auto Sum", tone: "neutral" },
      renderCell: (period) => period.totalPurchase === null ? "Purchase missing" : currency(period.totalPurchase),
    },
    {
      id: "summary-cogs", label: "Purchase Ratio", helper: `Total Purchase / Net Sales · ${matchedCoverage}`,
      toneClass: "bg-amber-50/50", stickyClass: "bg-amber-50",
      total: periodRatio, average: null,
      status: getCogsStatus(periodRatio),
      renderCell: (period) => period.ratio === null ? "—" : (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-current/20 bg-white/70 px-2 py-1 text-xs font-bold">
          {toPercent(period.ratio)}
          <Badge tone={getCogsStatus(period.ratio).tone}>{getCogsStatus(period.ratio).label}</Badge>
        </span>
      ),
    },
    {
      id: "summary-gross-profit", label: "Gross Profit Est.", helper: `Net Sales − Total Purchase · ${matchedCoverage}`,
      toneClass: "bg-emerald-50/60", stickyClass: "bg-emerald-50",
      total: report.grossProfit, average: report.grossProfit === null ? null : report.grossProfit / report.matchedCount,
      status: { label: "Estimate", tone: report.matchedCount ? "success" : "neutral" },
      renderCell: (period) => currency(period.grossProfit),
    },
  ] : [];
  const detail = report && selectedCell?.readKey === readKey && selectedCell.compareWith === compareWith
    ? selectedCell : null;

  const analysis = <AnalyzeWithAI auth={auth} moduleId="purchase-comparison"
    context={{Source:"Purchase Comparison",Outlet:reportOutlet,Period:String(filters.year),Comparison:compareWith}} disabled={!visibleMonths.length}
    objective={`Review recorded monthly purchase trends and investigate the main supplier and category cost drivers. Use ${compareWith.toLowerCase()} where the baseline is available. Flag missing periods and recommend next checks.`} />;

  return (
    <div className="space-y-4">
      <PageHeader
        section="Purchases"
        title="Purchase Comparison"
        description="Compare monthly supplier spending, category cost and abnormal purchase trends."
        actions={
          <>
          {analysis}
          <button className="btn-secondary" type="button" onClick={() => window.print()} disabled={!visibleMonths.length}>
            <Printer size={16} /> Print
          </button>
          </>
        }
      />

      <FilterBar compact className="py-2">
        <OutletSelector outlets={store.outlets.filter((outlet) => outlet.status === "active")} value={filters.outletId} onChange={filters.setOutletId} auth={auth} />
        <YearSelector value={filters.year} onChange={filters.setYear} years={yearOptions} />
        <FieldLabel label="View Mode">
          <SelectField value={viewMode} options={["Category", "Supplier", "Full"].map((item) => ({ value: item, label: item }))} onChange={setViewMode} />
        </FieldLabel>
        <FieldLabel label="Compare With">
          <SelectField value={compareWith} options={comparisonModes.map((item) => ({ value: item, label: item }))} onChange={setCompareWith} />
        </FieldLabel>
        <FieldLabel label="Search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" size={15} />
            <input
              className="control h-9 w-full pl-9"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search supplier or category…"
            />
          </div>
        </FieldLabel>
        <FieldLabel label="Inactive">
          <button className={`h-9 rounded-control border px-3 text-xs font-bold transition ${showInactiveSuppliers ? "border-primary bg-primary/5 text-primary" : "border-border bg-white text-text-secondary hover:text-text-primary"}`} type="button" onClick={() => setShowInactiveSuppliers((value) => !value)}>
            {showInactiveSuppliers ? "Showing inactive" : "Hide inactive"}
          </button>
        </FieldLabel>
        {viewMode === "Supplier" ? (
          <FieldLabel label="Sort">
            <SelectField
              value={supplierSort}
              options={[
                { value: "amount", label: "Sort by amount" },
                { value: "share", label: "Sort by % of purchase" },
                { value: "supplier", label: "Sort by supplier name" },
                { value: "status", label: "Sort by abnormal status" },
              ]}
              onChange={setSupplierSort}
            />
          </FieldLabel>
        ) : null}
        <FieldLabel label="Abnormal">
          <button className={`h-9 rounded-control border px-3 text-xs font-bold transition ${abnormalOnly ? "border-amber-300 bg-amber-50 text-amber-700" : "border-border bg-white text-text-secondary hover:text-text-primary"}`} type="button" onClick={() => setAbnormalOnly((value) => !value)}>
            {abnormalOnly ? "Abnormal only" : "All"}
          </button>
        </FieldLabel>
      </FilterBar>

      {!report || !visibleMonths.length ? (
        <Card title="Monthly Purchase Comparison">
          <div className="px-4 py-8 text-center text-sm text-text-secondary" role={currentRead?.error ? "alert" : "status"}>
            {currentRead?.error ? (
              <>
                <p>Unable to load purchase comparison data.</p>
                <button className="btn-secondary mt-3" type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
              </>
            ) : !readKey ? "Select an accessible outlet." : !report ? "Loading purchase comparison…" :
              `No purchase or sales records were found for this outlet in ${year}.`}
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <MetricCard icon={ShieldAlert} label="Period Purchase Ratio" value={percent(periodRatio)}
              helper={`${matchedCoverage} · Target 35%`} tone={getCogsStatus(periodRatio).tone} />
            <MetricCard icon={Trophy} label="Highest Risk Month" value={highestRiskMonth ? purchasePeriodLabel(highestRiskMonth) : "—"}
              helper={highestRiskMonth ? `${toPercent(highestRiskMonth.ratio)} Purchase Ratio` : "Purchase Ratio unavailable"}
              tone={highestRiskMonth?.ratio > 40 ? "danger" : "neutral"}
              title="Highlight highest Purchase Ratio month" onClick={() => focusMonth(highestRiskMonth?.month)} />
            <MetricCard icon={Users} label="Top 3 Supplier Share" value={percent(top3Share)}
              helper={`${purchasePeriodLabel(visibleMonths.at(-1))} · ${top3Share === null ? "Requires three suppliers with recorded spend" : "Click to inspect suppliers"}`}
              tone={top3Share > 75 ? "danger" : top3Share > 60 ? "warning" : "neutral"}
              onClick={top3Share === null ? undefined : focusSupplierView} />
            <MetricCard icon={Wallet} label="Purchase / Net Sales" value={currency(report.totalPurchase)}
              helper={`${currency(report.totalSales)} Net Sales · ${coverageLabel(report)}`} />
          </div>

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_292px]">
            <Card
              title="Monthly Purchase Comparison"
              description={`Compared with ${compareWith.toLowerCase()} · ${coverageLabel(report)}`}
              action={
                viewMode === "Category" ? (
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <button className="text-text-secondary transition hover:text-primary" type="button" onClick={expandAllCategories}>Expand all</button>
                    <span className="text-border">|</span>
                    <button className="text-text-secondary transition hover:text-primary" type="button" onClick={collapseAllCategories}>Collapse all</button>
                  </div>
                ) : null
              }
            >
              <div className="overflow-x-auto">
                <table className={`w-full border-collapse ${densityClasses.tableText}`} style={{ minWidth: Math.max(760, 420 + visibleMonths.length * 104) }}>
                  <thead className="sticky top-0 z-40 border-b border-slate-300 bg-slate-100 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-slate-700 shadow-[0_1px_0_rgba(15,23,42,0.06)]">
                    <tr>
                      <th className={`sticky left-0 z-50 min-w-[250px] bg-slate-50 text-left ${densityClasses.first}`}>{viewMode === "Supplier" ? "Supplier / Category" : "Category / Supplier"}</th>
                      {visibleMonths.map((month) => (
                        <th
                          key={month.month}
                          data-month-col={month.month}
                          className={`${densityClasses.header} text-right ${month.month === currentMonth ? "bg-primary/10 text-primary" : ""} ${highlightedMonth === month.month ? "bg-primary/15 ring-1 ring-inset ring-primary/20" : ""}`}
                        >
                          {monthLabel(month.month)}
                        </th>
                      ))}
                      <th className={`${densityClasses.header} text-right`}>Total</th>
                      <th className={`${densityClasses.header} text-right`}>Avg</th>
                      <th className={`${densityClasses.header} text-right`}>vs {compareWith}</th>
                      <th className={`${densityClasses.header} text-left`}>Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-white">
                    {summaryRows.map((row, rowIndex) => (
                      <tr key={row.id} className={`font-bold ${row.toneClass}`}>
                        <td className={`sticky left-0 z-30 ${densityClasses.first} ${row.stickyClass}`} style={{ top: 32 + rowIndex * 42 }}>
                          <div>
                            <div className="flex items-center gap-1.5 text-[14px] font-bold text-text-primary">
                              {row.id === "summary-net-sales" ? <Wallet size={13} className="text-blue-600" /> : null}
                              {row.label}
                            </div>
                            <div className="text-xs font-medium text-text-secondary">{row.helper}</div>
                          </div>
                        </td>
                        {visibleMonths.map((month) => {
                          const cogsStatus = row.id === "summary-cogs" ? getCogsStatus(month.ratio) : null;
                          return (
                            <td
                              key={`${row.id}-${month.month}`}
                              className={`sticky z-20 ${densityClasses.cell} text-right ${month.month === currentMonth ? "bg-primary/10" : ""} ${highlightedMonth === month.month ? "bg-primary/15 ring-1 ring-inset ring-primary/20" : ""} ${
                                row.id === "summary-cogs" && cogsStatus?.tone === "danger"
                                  ? "bg-rose-50"
                                  : row.id === "summary-cogs" && cogsStatus?.tone === "warning"
                                    ? "bg-amber-50"
                                    : ""
                              }`}
                              style={{ top: 32 + rowIndex * 42 }}
                            >
                              {row.id === "summary-total-purchase" ? (
                                <button
                                  className="rounded-lg text-right focus:outline-none focus:ring-2 focus:ring-primary/20"
                                  type="button"
                                  title={cellTooltip({ name: row.label }, { period: month, analysis: month.analysis })}
                                  onClick={() => openDetail({ name: row.label, type: "total" }, { period: month, analysis: month.analysis })}
                                >
                                  {row.renderCell(month)}
                                </button>
                              ) : row.id === "summary-cogs" && month.ratio !== null ? (
                                <button type="button" className="rounded-lg focus:ring-2 focus:ring-primary/20"
                                  title="Purchase Ratio = Total Purchase / Net Sales × 100"
                                  onClick={() => ui?.notify({
                                    title: "Purchase Ratio calculation",
                                    message: `${currency(month.totalPurchase)} / ${currency(month.netSales)} × 100 = ${percent(month.ratio)}`,
                                  })}>
                                  {row.renderCell(month)}
                                </button>
                              ) : row.renderCell(month)}
                            </td>
                          );
                        })}
                        <td className={`sticky z-20 ${densityClasses.cell} text-right`} style={{ top: 32 + rowIndex * 42 }}>
                          {row.id === "summary-cogs" ? percent(row.total) : currency(row.total)}
                        </td>
                        <td className={`sticky z-20 ${densityClasses.cell} text-right`} style={{ top: 32 + rowIndex * 42 }}>
                          {currency(row.average)}
                        </td>
                        <td className={`sticky z-20 ${densityClasses.cell} text-right text-text-muted`} style={{ top: 32 + rowIndex * 42 }}>-</td>
                        <td className={`sticky z-20 ${densityClasses.cell}`} style={{ top: 32 + rowIndex * 42 }}>
                          <Badge tone={row.status.tone}>{row.status.label}</Badge>
                        </td>
                      </tr>
                    ))}
                    {!displayRows.length ? (
                      <tr>
                        <td colSpan={visibleMonths.length + 5} className="px-3 py-8 text-center text-sm text-text-secondary">
                          No rows match the current view, search, or abnormal-only filter.
                        </td>
                      </tr>
                    ) : null}
                    {displayRows.map((row) => {
                      const status = rowStatus(row);
                      const rowClass = row.type === "category" ? "bg-slate-50/90 font-semibold" :
                        "cursor-pointer bg-white text-[13px] hover:bg-primary/5";
                      const rowHighlighted = highlightedRowId === row.id;
                      const abnormalRowClass = row.hasWarning ? "bg-amber-50/40" : "";
                      return (
                        <Fragment key={row.id}>
                        <tr
                          className={`${rowClass} ${abnormalRowClass} ${rowHighlighted ? "ring-2 ring-inset ring-primary/20" : ""}`}
                          onClick={() => {
                            if (row.type === "supplier") toggleSupplier(row.id);
                          }}
                        >
                          <td className={`sticky left-0 z-10 ${densityClasses.first} ${row.type === "category" ? "bg-slate-50" : "bg-white"}`}>
                            <div className={row.type === "supplier" ? "pl-8" : ""}>
                              {row.type === "category" ? (
                                <button
                                  className={`flex w-full items-center gap-2 text-left ${viewMode === "Full" ? "cursor-default" : "hover:text-primary"}`}
                                  type="button"
                                  onClick={() => {
                                    if (viewMode === "Category") toggleCategory(row.id);
                                  }}
                                >
                                  {viewMode === "Category" ? (
                                    row.isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />
                                  ) : (
                                    <ChevronDown size={16} className="text-text-muted" />
                                  )}
                                  <span>
                                    <span className="text-[14px] font-bold text-text-primary">{row.name}</span>
                                    <span className="ml-2 text-xs font-semibold text-text-secondary">Subtotal</span>
                                  </span>
                                </button>
                              ) : (
                                <div className={`text-[14px] font-medium ${row.type === "supplier" && row.currentAmount === null ? "text-text-muted" : "text-text-primary"}`}>{row.name}</div>
                              )}
                              {row.type === "supplier" ? <div className="text-xs text-text-secondary">{row.categoryName}</div> : null}
                              {row.type === "category" ? (
                                <div className="mt-1 text-xs font-medium text-text-secondary">
                                  {row.suppliers.filter((supplier) => supplier.recorded).length} suppliers
                                </div>
                              ) : null}
                            </div>
                          </td>
                          {row.cells.map((cell) => (
                            <td key={cell.period.month} className={`${densityClasses.cell} text-right ${cell.period.month === currentMonth ? "bg-primary/5" : ""} ${highlightedMonth === cell.period.month ? "bg-primary/10 ring-1 ring-inset ring-primary/20" : ""}`}>
                              {cell.analysis.amount !== null ? (
                                <button
                                  className={`rounded-lg px-2 py-1 text-right font-semibold transition hover:ring-2 hover:ring-primary/20 ${cell.analysis.className ?? ""}`}
                                  type="button"
                                  title={cellTooltip(row, cell)}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openDetail(row, cell);
                                  }}
                                >
                                  <span className="block">{toCurrency(cell.analysis.amount)}</span>
                                  {row.type === "supplier" ? (
                                    <span className="mt-0.5 block text-[11px] font-medium text-text-secondary">
                                      {cell.sharePercent === null ? "-" : toPercent(cell.sharePercent)}
                                    </span>
                                  ) : null}
                                  {row.type === "supplier" && cell.period.month === currentMonth && cell.sharePercent >= 25 ? (
                                    <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      cell.sharePercent >= 40 ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700"
                                    }`}>
                                      {cell.sharePercent >= 40 ? "Critical Dependency" : "High Dependency"}
                                    </span>
                                  ) : null}
                                </button>
                              ) : (
                                <span className={showInactiveSuppliers && row.type === "supplier" ? "text-slate-400" : "text-text-muted"}>-</span>
                              )}
                            </td>
                          ))}
                          <td className={`${densityClasses.cell} text-right font-bold`}>{currency(row.total)}</td>
                          <td className={`${densityClasses.cell} text-right font-semibold text-text-secondary`}>{currency(row.average)}</td>
                          <td className={`${densityClasses.cell} text-right`}>
                            <span className="block font-semibold">{signedPercent(row.periodChange)}</span>
                            <span className="block text-xs text-text-secondary">
                              {row.compared}/{row.recorded} recorded months · {currency(row.baselineTotal)} baseline
                            </span>
                          </td>
                          <td className={densityClasses.cell}>
                            <Badge tone={status.tone}>{status.label}</Badge>
                          </td>
                        </tr>
                        {row.type === "supplier" && expandedSuppliers.has(row.id) ? (
                          <tr className="bg-slate-50/70">
                            <td className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-xs font-bold text-text-secondary">
                              Supplier detail
                            </td>
                            <td colSpan={visibleMonths.length + 4} className="px-3 py-2">
                              <div className="grid gap-2 text-xs md:grid-cols-4">
                                <div className="rounded-lg border border-border bg-white px-3 py-2">
                                  <div className="font-semibold text-text-secondary">Current month</div>
                                  <div className="mt-1 font-bold text-text-primary">{currency(row.currentAmount)}</div>
                                </div>
                                <div className="rounded-lg border border-border bg-white px-3 py-2">
                                  <div className="font-semibold text-text-secondary">{compareWith}</div>
                                  <div className="mt-1 font-bold text-text-primary">{currency(row.cells.at(-1)?.analysis.baseline.amount)}</div>
                                  <div className="mt-1">{baselineLabel(row.cells.at(-1).analysis.baseline)}</div>
                                </div>
                                <div className="rounded-lg border border-border bg-white px-3 py-2">
                                  <div className="font-semibold text-text-secondary">% of purchase</div>
                                  <div className="mt-1 font-bold text-text-primary">{row.sharePercent === null ? "-" : toPercent(row.sharePercent)}</div>
                                </div>
                                <div className="rounded-lg border border-border bg-white px-3 py-2">
                                  <div className="font-semibold text-text-secondary">Suggested action</div>
                                  <div className="mt-1 text-text-secondary">Check invoice quantity, price and receiving timing.</div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <InsightPanel report={report} highestRiskMonth={highestRiskMonth} compareWith={compareWith}
              insightNotes={insightNotes} onInsightClick={focusInsight} />
          </div>
        </>
      )}

      {detail ? (
        <Modal
          title={detail.row.name}
          description={`${purchasePeriodLabel(detail.cell.period)} purchase detail`}
          onClose={() => setSelectedCell(null)}
          footer={<button className="btn-primary" type="button" onClick={() => setSelectedCell(null)}>Done</button>}
        >
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              ["Current month amount", detail.cell.analysis.amount === null ? "Purchase missing" : currency(detail.cell.analysis.amount)],
              [compareWith, currency(detail.cell.analysis.baseline.amount), baselineLabel(detail.cell.analysis.baseline)],
              ["Purchase Change", signedPercent(detail.cell.analysis.change)],
              ["Net Sales", detail.cell.analysis.currentNetSales === null ? "Sales missing" : currency(detail.cell.analysis.currentNetSales)],
              ["Net Sales Change", signedPercent(detail.cell.analysis.salesChange), baselineLabel(detail.cell.analysis.salesBaseline)],
              ...(compareWith === "Previous Month" ? [] : [
                ["Net Sales Change vs Previous Month", signedPercent(detail.cell.analysis.previousMonthSalesChange)],
              ]),
              ...(detail.row.type === "supplier" ? [
                ["% of Total Purchase", percent(detail.cell.sharePercent)],
              ] : []),
            ].map(([label, value, helper]) => (
              <div key={label} className="rounded-2xl bg-slate-50 p-4">
                <div className="text-xs font-semibold text-text-secondary">{label}</div>
                <div className="mt-2 text-xl font-bold text-text-primary">{value}</div>
                {helper && <div className="mt-1 text-xs text-text-secondary">{helper}</div>}
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={statusTone[detail.cell.analysis.status]}>{detail.cell.analysis.label}</Badge>
              <span className="text-sm font-semibold text-text-primary">{reportOutlet}</span>
            </div>
            <p className="mt-3 text-sm text-text-secondary">{detail.cell.analysis.reason}.</p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
