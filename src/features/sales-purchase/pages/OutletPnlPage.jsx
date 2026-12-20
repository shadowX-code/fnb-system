import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, Award, BarChart3, Building2, ChevronDown, CircleDollarSign, Download, FileSpreadsheet, FileText, Info, TrendingDown, TrendingUp } from "lucide-react";
import PnlExpenseDrawer from "../components/PnlExpenseDrawer.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import FilterBar from "../../../components/forms/FilterBar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Card from "../../../components/ui/Card.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import TrendChart from "../../../components/charts/TrendChart.jsx";
import ActionMenu from "../../../components/ui/ActionMenu.jsx";
import { percentageChange, toCurrency as formatCurrency, toPercent as formatPercent } from "../utils/analytics.js";
import { reportingService } from "../../../services/reportingService.js";
import { comparableOutletPnlTotals, projectOutletPnl } from "../../../services/outletPnlProjection.js";
import { canExport, getAccessibleOutletOptions, notifyPermissionDenied } from "../../../utils/accessControl.js";
import { financialTerminology } from "../../../utils/financialTerminology.js";

function defaultYear(store) {
  const years = [...store.salesRecords, ...store.purchaseRecords, ...(store.operatingExpenses ?? [])]
    .map((record) => Number(record.year))
    .filter(Boolean);
  return years.length ? Math.max(...years) : new Date().getFullYear();
}

const toCurrency = (value) => value === null || value === undefined ? "—" : formatCurrency(value);
const closingCurrency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const toPercent = (value) => value === null || value === undefined ? "—" : formatPercent(value);

function yoy(current, previous) {
  if (current === null || previous === null) return "Incomplete comparison";
  if (previous === 0) return "Prior-year value was zero";
  const change = percentageChange(current, previous);
  return `${change >= 0 ? "+" : ""}${toPercent(change)} YoY`;
}

function yoyValue(current, previous) {
  if (current === null || previous === null) return null;
  if (!previous) return null;
  return percentageChange(current, previous);
}

function signedCurrency(value) {
  if (value === null || value === undefined) return "—";
  const amount = Math.abs(Number(value) || 0);
  return `${Number(value) < 0 ? "-" : ""}${toCurrency(amount)}`;
}

function marginStatus(margin) {
  if (margin === null) return { label: "Incomplete", tone: "neutral", className: "border-slate-200 bg-slate-50 text-slate-600" };
  if (margin >= 25) return { label: "Excellent", tone: "success", className: "border-emerald-200 bg-emerald-50 text-emerald-700" };
  if (margin >= 15) return { label: "Healthy", tone: "success", className: "border-green-200 bg-green-50 text-green-700" };
  if (margin >= 5) return { label: "Warning", tone: "warning", className: "border-amber-200 bg-amber-50 text-amber-700" };
  return { label: "Critical", tone: "danger", className: "border-rose-200 bg-rose-50 text-rose-700" };
}

function coverageLabel(months = [], year) {
  if (!months.length) return "No recorded months";
  const monthName = (month) => new Date(2020, month - 1, 1).toLocaleString("en", { month: "short" });
  const ranges = [];
  for (const month of months) {
    const range = ranges.at(-1);
    if (range && month === range.end + 1) range.end = month;
    else ranges.push({ start: month, end: month });
  }
  const period = ranges.map(({ start, end }) => start === end ? monthName(start) : `${monthName(start)}–${monthName(end)}`).join(", ");
  return `${period} ${year}, ${months.length} ${months.length === 1 ? "month" : "months"}`;
}

function FinanceBadge({ children, tone = "neutral" }) {
  const classes = {
    neutral: "border-slate-200 bg-slate-50 text-slate-600",
    success: "border-emerald-200 bg-emerald-50 text-emerald-700",
    warning: "border-amber-200 bg-amber-50 text-amber-700",
    danger: "border-rose-200 bg-rose-50 text-rose-700",
    info: "border-blue-200 bg-blue-50 text-blue-700",
  };

  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${classes[tone]}`}>{children}</span>;
}

function monthMarginBadgeClass(item) {
  if (item.margin === null) return "border-slate-200 bg-slate-50 text-slate-500";
  if (item.revenue <= 0) return "border-slate-200 bg-slate-50 text-slate-500";
  if (item.margin < 0) return "border-rose-200 bg-rose-50 text-rose-700";
  if (item.margin === 0) return "border-slate-200 bg-slate-50 text-slate-500";
  if (item.margin < 10) return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

function pnlRatio(value, revenue) {
  if (value === null || !revenue) return "—";
  return `(${toPercent(Math.abs(value) / revenue * 100)})`;
}

function PnlStatementRow({ label, amount, ratio, muted = false }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_3.5rem] items-baseline gap-2">
      <span className="min-w-0 text-[11px] font-medium text-text-muted">{label}</span>
      <strong className={`text-right text-xs ${muted ? "text-text-secondary" : "text-text-primary"}`}>{amount}</strong>
      <span className="text-right text-[10px] font-semibold text-text-muted">{ratio}</span>
    </div>
  );
}

function PnlKpiCard({ label, value, helper, coverage, icon: Icon, primary = false, tone = "neutral", badge, insight }) {
  const isNegative = tone === "danger";
  return (
    <div
      className={`card min-h-[118px] p-4 transition duration-150 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-card ${
        primary ? "border-primary/25 bg-primary/5 shadow-sm" : "bg-surface"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {Icon ? (
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${primary ? "bg-primary/10 text-primary" : "bg-slate-100 text-text-secondary"}`}>
              <Icon size={16} />
            </span>
          ) : null}
          <div className="truncate text-[12px] font-bold uppercase tracking-[0.04em] text-text-secondary">{label}</div>
        </div>
        {badge}
      </div>
      <div className={`mt-3 min-w-0 break-words text-primary-type-kpi-value ${isNegative ? "text-rose-600" : "text-text-primary"}`}>
        {value}
      </div>
      <div className="mt-2 text-xs font-semibold text-text-secondary">{coverage}</div>
      <div className="mt-1 text-xs text-text-muted">{helper}</div>
      {insight ? <div className="mt-2 text-xs leading-4 text-text-muted">{insight}</div> : null}
    </div>
  );
}

function TrendSeriesTooltip({ label, currentLabel, previousLabel, currentValue, previousValue, valueClassName = "text-text-primary" }) {
  return (
    <div className="min-w-[220px]">
      <div className="mb-2 border-b border-border pb-2">
        <div className="font-bold text-text-primary">{label}</div>
      </div>
      {[
        [currentLabel, toCurrency(currentValue), valueClassName],
        [previousLabel, toCurrency(previousValue), "text-text-primary"],
      ].map(([name, value, className]) => (
        <div key={name} className="mt-1.5 flex justify-between gap-8 text-text-secondary">
          <span>{name}</span>
          <strong className={className}>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function pnlInsights({ total, previousTotal, monthly, coverage, cogsRatio, missingOpexCount, rankingRows, groupNetProfit, period }) {
  const insights = [];
  const latest = monthly.findLast((item) => !item.future && item.grossProfit !== null && item.revenue > 0);
  const previousMonth = monthly.find((item) => item.month === latest?.month - 1);
  const cogsRatioChange = latest && previousMonth?.grossProfit != null && previousMonth.revenue > 0
    ? (latest.cogs / latest.revenue - previousMonth.cogs / previousMonth.revenue) * 100 : null;
  const revenueGrowth = yoyValue(total.revenue, previousTotal.revenue);

  if (revenueGrowth !== null && Math.abs(revenueGrowth) > 0.1) {
    insights.push({
      tone: revenueGrowth >= 0 ? "success" : "warning",
      icon: TrendingUp,
      label: "Revenue",
      coverage: period("revenue"),
      title: revenueGrowth >= 0 ? `Revenue increased ${toPercent(revenueGrowth)} vs previous year.` : `Revenue declined ${toPercent(Math.abs(revenueGrowth))} vs previous year.`,
      body: revenueGrowth >= 0 ? "Confirm whether profit conversion is keeping pace with sales growth." : "Review outlet traffic, channel mix and operating calendar.",
    });
  }
  if (total.netProfit < 0) {
    insights.push({ tone: "danger", icon: AlertTriangle, label: "Critical", coverage: period("netProfit"), title: `${financialTerminology.ebitda} is negative.`, body: `${signedCurrency(total.netProfit)} YTD ${financialTerminology.ebitda}. Review COGS and OpEx immediately.` });
  }
  if (total.margin !== null && total.margin < 15) {
    insights.push({ tone: "warning", icon: TrendingDown, label: "Margin", coverage: period("margin"), title: `${financialTerminology.ebitdaMargin} dropped below healthy threshold.`, body: `${toPercent(total.margin)} YTD ${financialTerminology.ebitdaMargin}. Review pricing, wastage and controllable expenses.` });
  }
  if (cogsRatio > 45) {
    insights.push({ tone: "warning", icon: BarChart3, label: "COGS", coverage: period("grossProfit"), title: "COGS ratio is above 45%.", body: `${toPercent(cogsRatio)} YTD COGS ratio. Check supplier pricing and wastage.` });
  } else if (cogsRatioChange > 5) {
    insights.push({ tone: "warning", icon: BarChart3, label: "COGS", title: `COGS ratio increased by ${toPercent(cogsRatioChange)} in ${latest.label}.`, body: "Compare purchase invoices against sales movement for the latest active month." });
  }
  if (coverage.revenue.length === coverage.netProfit.length && previousTotal.revenue !== null
    && previousTotal.netProfit !== null && total.revenue > previousTotal.revenue && total.netProfit < previousTotal.netProfit) {
    insights.push({ tone: "warning", icon: CircleDollarSign, label: financialTerminology.ebitda, coverage: period("netProfit"), title: `Revenue increased but ${financialTerminology.ebitda} dropped.`, body: "Sales improved YoY, but profit conversion weakened. Review cost movement." });
  }
  if (missingOpexCount) {
    insights.push({ tone: "info", icon: Info, label: "OpEx", title: `Operating expense data missing for ${missingOpexCount} months.`, body: "Enter the missing source evidence to complete the P&L." });
  }
  const topOutlet = rankingRows?.filter((row) => row.netProfit > 0).sort((a, b) => b.netProfit - a.netProfit)[0];
  if (topOutlet && groupNetProfit > 0) {
    const contribution = (topOutlet.netProfit / groupNetProfit) * 100;
    if (contribution >= 50) {
      insights.push({ tone: "info", icon: Building2, label: "Group", coverage: period("netProfit"), title: `${topOutlet.outlet.name} contributes ${toPercent(contribution)} of group ${financialTerminology.ebitda}.`, body: "Monitor concentration risk and outlet dependency in monthly management review." });
    }
  }
  if (!insights.length) {
    insights.push({ tone: "info", icon: Award, label: "Coverage", title: total.revenue === null ? "Revenue evidence is unavailable." : "No risk signals in the available evidence.", body: `Revenue: ${period("revenue")} · EBITDA: ${period("netProfit")}` });
  }
  return insights.slice(0, 5);
}

function BreakdownBar({ total, mix, period }) {
  if (mix.netProfit === null) return (
    <dl className="space-y-2 text-sm">
      {[["revenue", "Revenue"], ["cogs", "COGS"], ["opex", "OpEx"], ["grossProfit", "Gross Profit"]].map(([key, label]) => total[key] !== null && (
        <div key={key} className="rounded-xl border border-border px-3 py-2">
          <div className="flex justify-between gap-2"><dt>{label}</dt><dd className="font-bold">{toCurrency(total[key])}</dd></div>
          <p className="text-xs text-text-muted">{period(key)}</p>
        </div>
      ))}
      <div className="text-text-secondary">Cost and profit mix needs a month with Revenue, COGS and OpEx.</div>
    </dl>
  );
  const absolute = Math.max(mix.revenue, mix.cogs + mix.opex + Math.max(mix.netProfit, 0), 1);
  const parts = [
    { label: "Revenue", value: mix.revenue, color: "bg-slate-900", ring: "#0f172a", muted: true },
    { label: "COGS", value: mix.cogs, color: "bg-emerald-500", ring: "#22c55e" },
    { label: "OpEx", value: mix.opex, color: "bg-amber-400", ring: "#f59e0b" },
    { label: financialTerminology.ebitda, value: Math.max(mix.netProfit, 0), color: "bg-blue-500", ring: "#3b82f6" },
  ];
  const cogsPct = (parts[1].value / absolute) * 100;
  const opexPct = (parts[2].value / absolute) * 100;
  const profitPct = (parts[3].value / absolute) * 100;
  const ringBackground = `conic-gradient(
    #22c55e 0 ${cogsPct}%,
    #f59e0b ${cogsPct}% ${cogsPct + opexPct}%,
    #3b82f6 ${cogsPct + opexPct}% ${cogsPct + opexPct + profitPct}%,
    #e2e8f0 ${cogsPct + opexPct + profitPct}% 100%
  )`;
  return (
    <div className="space-y-5">
      <div className="mx-auto grid h-44 w-44 place-items-center rounded-full bg-surface shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
        <div className="grid h-40 w-40 place-items-center rounded-full p-2" style={{ background: ringBackground }}>
          <div className="grid h-[7.1rem] w-[7.1rem] place-items-center rounded-full bg-surface text-center shadow-[inset_0_0_0_1px_rgba(226,232,240,0.9)]">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-text-muted">{financialTerminology.ebitdaMargin}</div>
              <div className={`mt-1 text-2xl font-semibold tracking-tight ${mix.margin < 0 ? "text-rose-600" : "text-text-primary"}`}>{toPercent(mix.margin)}</div>
              <div className="mt-1 text-[10px] font-semibold text-text-muted">YTD</div>
            </div>
          </div>
        </div>
      </div>
      <div className="space-y-2.5">
        {parts.map((part) => (
          <div key={part.label} className="rounded-xl border border-border/80 bg-surface px-3 py-2">
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
                <span className={`h-2 w-2 rounded-full ${part.color}`} />
                {part.label}
              </span>
              <span className="text-sm font-bold text-text-primary">{part.label === financialTerminology.ebitda ? signedCurrency(mix.netProfit) : toCurrency(part.value)}</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full ${part.color}`}
                style={{ width: `${Math.min(100, Math.max(0, part.value / absolute * 100))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function OutletPnlPage({ store, ui, auth }) {
  const [outletId, setOutletId] = useState("all");
  const [year, setYear] = useState(defaultYear(store));
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [report, setReport] = useState({ key: "", loading: true, error: "" });
  const [expense, setExpense] = useState(null);
  const accessibleOutlets = getAccessibleOutletOptions(auth, store.outlets).filter((option) => option.value !== "all");
  const accessibleKey = accessibleOutlets.map((option) => option.value).join("|");
  const reportKey = `${outletId}:${year}:${accessibleKey}`;
  useEffect(() => {
    let cancelled = false;
    setExpense(null);
    setReport({ key: reportKey, loading: true, error: "" });
    const scope = outletId === "all" ? null : outletId;
    Promise.all([
      reportingService.getYearlyScopeFinancialReport({ outletId: scope, year }),
      reportingService.getYearlyScopeFinancialReport({ outletId: scope, year: year - 1 }),
      outletId === "all" ? Promise.all(accessibleOutlets.map(async (outlet) => ({
        outlet: { id: outlet.value, name: outlet.label },
        pnl: projectOutletPnl(await reportingService.getYearlyScopeFinancialReport({ outletId: outlet.value, year })),
      }))) : Promise.resolve([]),
    ]).then(([current, previous, rankingRows]) => {
      if (!cancelled) setReport({ key: reportKey, loading: false, error: "", current: projectOutletPnl(current), previous: projectOutletPnl(previous), rankingRows });
    }).catch((error) => {
      if (!cancelled) setReport({ key: reportKey, loading: false, error: error.message || "Reporting data unavailable." });
    });
    return () => { cancelled = true; };
  }, [reportKey, accessibleKey]);
  const empty = projectOutletPnl({ months: [] });
  const current = report.key === reportKey ? report.current ?? empty : empty;
  const previous = report.key === reportKey ? report.previous ?? empty : empty;
  const previousTotal = comparableOutletPnlTotals(current, previous);
  const period = (name) => coverageLabel(current.coverage[name], year);
  const exportAllowed = canExport(auth, "outlet_pnl");
  const rankingRows = (report.key === reportKey ? report.rankingRows ?? [] : [])
    .map(({ outlet, pnl }) => ({ outlet, ...pnl.total, coverage: pnl.coverage }))
    .toSorted((a, b) => (b.netProfit ?? -Infinity) - (a.netProfit ?? -Infinity));
  const comparableOutlets = (name) => current.coverage[name].length > 0 && rankingRows.length > 0
    && rankingRows.every((row) => row.coverage[name].join(",") === current.coverage[name].join(","));
  const totalGroupNetProfit = comparableOutlets("netProfit") ? current.total.netProfit : null;
  const highestRevenue = comparableOutlets("revenue") ? Math.max(...rankingRows.map((row) => row.revenue), 0) : null;
  const highestMargin = comparableOutlets("margin") ? Math.max(...rankingRows.map((row) => row.margin), 0) : null;
  const visibleMonthly = current.monthly.filter((item) => !item.future);
  const missingOpexCount = visibleMonthly.filter((item) => item.opex === null).length;
  const insights = pnlInsights({ total: current.total, previousTotal, monthly: visibleMonthly, coverage: current.coverage, cogsRatio: current.cogsRatio,
    missingOpexCount, rankingRows, groupNetProfit: totalGroupNetProfit, period });
  const marginHealth = marginStatus(current.total.margin);
  const previousVisible = previous.monthly.slice(0, visibleMonthly.length);
  const previousRevenueAvailable = previousVisible.some((item) => item.revenue !== null);
  const previousProfitAvailable = previousVisible.some((item) => item.netProfit !== null);

  function queueExport(format) {
    if (!exportAllowed) {
      notifyPermissionDenied(ui, `export Outlet P&L ${format}`);
      return;
    }
    setExportMenuOpen(false);
    ui.notify({ title: `${format} export queued`, message: "Outlet P&L export will use the current filter selection." });
  }

  const rankingValue = (row, name, format = toCurrency) => (
    <div>{format(row[name])}{row[name] !== null && row.coverage[name].length !== current.elapsedMonths &&
      <div className="text-[10px] text-text-muted" title={coverageLabel(row.coverage[name], year)}>{row.coverage[name].length} mo.</div>}</div>
  );
  const rankingColumns = [
    {
      key: "outlet",
      header: "Outlet",
      render: (row, index) => (
        <div className="flex items-start gap-3">
          <span className="mt-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-text-secondary">#{index + 1}</span>
          <div className="min-w-0">
            <div className="font-semibold text-text-primary">{row.outlet.name}</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {row.revenue === highestRevenue && row.revenue > 0 ? <FinanceBadge tone="success">Highest Revenue</FinanceBadge> : null}
              {row.margin === highestMargin && row.revenue > 0 ? <FinanceBadge tone="info">Highest Margin</FinanceBadge> : null}
              {row.margin !== null && row.margin < 5 && row.revenue > 0 ? <FinanceBadge tone="danger">Loss Risk</FinanceBadge> : null}
            </div>
          </div>
        </div>
      ),
    },
    { key: "revenue", header: "Revenue", align: "right", render: (row) => rankingValue(row, "revenue") },
    { key: "cogs", header: "COGS", align: "right", render: (row) => rankingValue(row, "cogs") },
    { key: "opex", header: "OpEx", align: "right", render: (row) => rankingValue(row, "opex") },
    { key: "netProfit", header: financialTerminology.ebitda, align: "right", render: (row) => <div className={row.netProfit < 0 ? "font-bold text-rose-600" : "font-bold text-text-primary"}>{rankingValue(row, "netProfit")}</div> },
    { key: "margin", header: `${financialTerminology.ebitdaMargin} %`, align: "right", render: (row) => rankingValue(row, "margin", toPercent) },
    {
      key: "contribution",
      header: "Contribution %",
      align: "right",
      render: (row) => {
        if (row.netProfit === null || !totalGroupNetProfit) return "—";
        const contribution = (row.netProfit / totalGroupNetProfit) * 100;
        return (
          <div className="ml-auto w-32">
            <div className="text-xs font-bold text-text-primary">{toPercent(contribution)}</div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.min(100, Math.max(0, contribution))}%` }} />
            </div>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      {expense?.key === reportKey && (
        <PnlExpenseDrawer key={reportKey} outletId={outletId} year={year} item={expense.item}
          store={store} auth={auth} onClose={() => setExpense(null)} />
      )}
      <PageHeader
        section="Overview"
        title="Outlet P&L"
        description="Management P&L by outlet using saved sales, purchases and monthly operating expenses."
      />

      <FilterBar
        compact
        actions={(
          <>
            <button className="btn-secondary" type="button" onClick={() => { setOutletId("all"); setYear(defaultYear(store)); }}>Reset</button>
            <ActionMenu
              open={exportMenuOpen}
              onOpenChange={setExportMenuOpen}
              width={220}
              trigger={({ toggle, ariaLabel }) => (
                <button className="btn-secondary" type="button" onClick={toggle} aria-label={ariaLabel}>
                  <Download size={15} /> Export <ChevronDown size={14} />
                </button>
              )}
            >
              <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50" type="button" onClick={() => queueExport("PDF")}>
                <FileText size={15} /> Export PDF
              </button>
              <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50" type="button" onClick={() => queueExport("Excel")}>
                <FileSpreadsheet size={15} /> Export Excel
              </button>
              <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50" type="button" onClick={() => queueExport("Management Summary")}>
                <BarChart3 size={15} /> Management Summary
              </button>
            </ActionMenu>
          </>
        )}
      >
        <SelectField
          label="Outlet"
          value={outletId}
          className="min-w-56"
          options={getAccessibleOutletOptions(auth, store.outlets)}
          onChange={setOutletId}
          searchable
        />
        <SelectField
          label="Year"
          value={year}
          className="min-w-32"
          options={[2024, 2025, 2026, 2027].map((item) => ({ value: item, label: item }))}
          onChange={(nextValue) => setYear(Number(nextValue))}
        />
      </FilterBar>

      {report.loading || report.key !== reportKey ? <p role="status" className="card p-4">Loading canonical Reporting evidence…</p> : report.error ? <p role="alert" className="card p-4 text-rose-700">{report.error} Financial results are unavailable.</p> : current.completeness !== "complete" && current.elapsedMonths > 0 ? <p role="status" className="card p-4 text-amber-800"><strong>Partial YTD.</strong> Totals use the recorded months shown for each metric. Trend gaps indicate missing inputs.</p> : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <PnlKpiCard label="Total Revenue" value={toCurrency(current.total.revenue)} helper={yoy(current.total.revenue, previousTotal.revenue)} coverage={period("revenue")} icon={TrendingUp} insight="Saved net sales across selected outlets." />
        <PnlKpiCard label="Gross Profit" value={toCurrency(current.total.grossProfit)} helper={yoy(current.total.grossProfit, previousTotal.grossProfit)} coverage={period("grossProfit")} icon={BarChart3} insight="Revenue after COGS before OpEx." />
        <PnlKpiCard primary label={financialTerminology.ebitda} value={signedCurrency(current.total.netProfit)} helper={yoy(current.total.netProfit, previousTotal.netProfit)} coverage={period("netProfit")} tone={current.total.netProfit === null ? "neutral" : current.total.netProfit < 0 ? "danger" : "success"} icon={current.total.netProfit < 0 ? TrendingDown : TrendingUp} insight={financialTerminology.ebitdaExplanation} />
        <PnlKpiCard
          primary
          label={financialTerminology.ebitdaMargin}
          value={toPercent(current.total.margin)}
          helper={yoy(current.total.margin, previousTotal.margin)} coverage={period("margin")}
          tone={current.total.margin === null ? "neutral" : current.total.margin < 5 ? "danger" : current.total.margin < 15 ? "warning" : "success"}
          icon={CircleDollarSign}
          badge={<span className={`rounded-full border px-2 py-1 text-[11px] font-bold ${marginHealth.className}`}>{marginHealth.label}</span>}
          insight={financialTerminology.ebitdaExplanation}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Revenue Trend" description="Monthly net sales compared with previous year.">
          <div className="p-4">
            {current.coverage.revenue.length || previousRevenueAvailable ? <TrendChart
              labels={visibleMonthly.map((month) => month.label)}
              type="area"
              preserveGaps
              tension={0.38}
              series={[
                { name: `${year} Revenue`, data: visibleMonthly.map((item) => item.revenue), stroke: "#16a34a", fill: "#22c55e", area: true, areaOpacity: 0.14, format: toCurrency },
                ...(previousRevenueAvailable ? [{ name: `${year - 1} Revenue`, data: previousVisible.map((item) => item.revenue), stroke: "#94a3b8", fill: "#94a3b8", strokeWidth: 2, format: toCurrency }] : []),
              ]}
              highlightIndex={new Date().getMonth()}
              renderTooltip={({ label, index }) => (
                <TrendSeriesTooltip
                  label={label}
                  currentLabel={`${year} Revenue`}
                  previousLabel={`${year - 1} Revenue`}
                  currentValue={current.monthly[index]?.revenue}
                  previousValue={previous.monthly[index]?.revenue}
                />
              )}
            /> : <p className="text-sm text-text-secondary">Revenue trend unavailable: source evidence is missing. See the monthly breakdown.</p>}
          </div>
        </Card>
        <Card title={financialTerminology.ebitdaTrend} description={financialTerminology.ebitdaExplanation}>
          <div className="p-4">
            {current.coverage.netProfit.length || previousProfitAvailable ? <TrendChart
              labels={visibleMonthly.map((month) => month.label)}
              type="area"
              preserveGaps
              tension={0.38}
              series={[
                { name: `${year} ${financialTerminology.ebitda}`, data: visibleMonthly.map((item) => item.netProfit), stroke: current.total.netProfit < 0 ? "#e11d48" : "#2563eb", fill: current.total.netProfit < 0 ? "#e11d48" : "#2563eb", area: true, areaOpacity: 0.12, format: toCurrency },
                ...(previousProfitAvailable ? [{ name: `${year - 1} ${financialTerminology.ebitda}`, data: previousVisible.map((item) => item.netProfit), stroke: "#94a3b8", fill: "#94a3b8", strokeWidth: 2, format: toCurrency }] : []),
              ]}
              highlightIndex={new Date().getMonth()}
              renderTooltip={({ label, index }) => (
                <TrendSeriesTooltip
                  label={label}
                  currentLabel={`${year} ${financialTerminology.ebitda}`}
                  previousLabel={`${year - 1} ${financialTerminology.ebitda}`}
                  currentValue={current.monthly[index]?.netProfit}
                  previousValue={previous.monthly[index]?.netProfit}
                  valueClassName={current.monthly[index]?.netProfit < 0 ? "text-rose-600" : "text-text-primary"}
                />
              )}
            /> : <p className="text-sm text-text-secondary">No months with EBITDA evidence in this comparison.</p>}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card title="Monthly P&L Breakdown" description="Select an OpEx amount to see categories and outlet coverage.">
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {visibleMonthly.map((item) => (
              <div key={item.month} className="rounded-2xl border border-border bg-surface p-3 text-left transition hover:border-primary/20 hover:shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-bold text-text-primary">{item.label}</div>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${monthMarginBadgeClass(item)}`}>
                    {item.revenue > 0 && item.margin < 0 ? <AlertTriangle size={12} /> : null}
                    {toPercent(item.margin)}
                  </span>
                </div>
                <div className="mt-3 grid gap-1.5">
                  <PnlStatementRow label="Revenue" amount={toCurrency(item.revenue)} ratio="" />
                  <PnlStatementRow label="COGS" amount={item.cogs === null ? "—" : `-${toCurrency(item.cogs)}`} ratio={pnlRatio(item.cogs, item.revenue)} />
                  <PnlStatementRow label="OpEx" ratio={pnlRatio(item.opex, item.revenue)} amount={(
                    <button type="button" className="inline-flex items-center gap-0.5 rounded-sm font-semibold text-primary-ink underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-primary-ink"
                      aria-label={`View OpEx breakdown for ${item.label} ${year}, ${item.opex == null ? "incomplete" : closingCurrency.format(item.opex)}`}
                      title="View OpEx breakdown" onClick={() => setExpense({ key: reportKey, item })}>
                      {item.opex == null ? "—" : `${item.opex > 0 ? "−" : ""}${toCurrency(item.opex)}`}
                      <ArrowUpRight size={12} aria-hidden="true" />
                    </button>
                  )} />
                  <div className="mt-1.5 flex justify-between border-t border-border pt-2.5"><span className="text-xs font-bold text-text-primary">{financialTerminology.ebitda}</span><strong className={`text-base font-bold ${item.netProfit < 0 ? "text-rose-500" : "text-text-primary"}`}>{signedCurrency(item.netProfit)}</strong></div>
                  <div className="space-y-1 text-xs text-text-secondary">
                    <PnlStatementRow
                      label={item.closingStockEvidence?.valuationStatus === "partial" ? "Closing Stock (Partial)" : "Closing Stock"}
                      amount={item.closingStock === null ? "—" : closingCurrency.format(item.closingStock)}
                      ratio={Number.isFinite(item.closingStock) && Number.isFinite(item.revenue) && item.revenue !== 0
                        ? pnlRatio(item.closingStock, item.revenue)
                        : ""}
                      muted
                    />
                    {item.closingStockEvidence?.totalItemCount != null && <p>
                      {item.closingStockEvidence.valuedItemCount} of {item.closingStockEvidence.totalItemCount} items valued
                    </p>}
                  </div>
                </div>
              </div>
            ))}
            {!visibleMonthly.length ? (
              <div className="col-span-full rounded-2xl border border-border bg-slate-50 p-6 text-sm font-semibold text-text-secondary">
                {current.monthly.length > 0 && !current.elapsedMonths ? "No months are available for this future year yet." : "Monthly Reporting evidence is not available."}
              </div>
            ) : null}
          </div>
        </Card>

        <div className="space-y-4">
          <Card title="P&L Summary YTD" description="Management cost and profit mix.">
            <div className="p-4">
              {current.coverage.netProfit.length > 0 && <p className="mb-3 text-xs text-text-muted">Matched cost and profit mix · {period("netProfit")}</p>}
              <BreakdownBar total={current.total} mix={current.mix} period={period} />
            </div>
          </Card>
          <Card title="Profitability Insights">
            <div className="space-y-2.5 p-3">
              {insights.map((insight) => (
                <div key={insight.title} className={`rounded-2xl border p-3 transition hover:-translate-y-0.5 hover:shadow-sm ${insight.tone === "danger" ? "border-rose-100 bg-rose-50/40" : insight.tone === "warning" ? "border-amber-100 bg-amber-50/40" : insight.tone === "success" ? "border-emerald-100 bg-emerald-50/30" : "border-blue-100 bg-blue-50/25"}`}>
                  <div className="flex items-start gap-3">
                    <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl ${insight.tone === "danger" ? "bg-rose-100/70 text-rose-700" : insight.tone === "warning" ? "bg-amber-100/70 text-amber-700" : insight.tone === "success" ? "bg-emerald-100/70 text-emerald-700" : "bg-blue-100/60 text-blue-700"}`}>
                      <insight.icon size={15} />
                    </span>
                    <div className="min-w-0">
                      <FinanceBadge tone={insight.tone}>{insight.label}</FinanceBadge>
                      <div className="mt-1.5 text-sm font-bold text-text-primary">{insight.title}</div>
                      <p className="mt-1 text-xs leading-5 text-text-secondary">{insight.body}</p>
                      {insight.coverage && <p className="mt-1 text-xs text-text-muted">{insight.coverage}</p>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <Card title="Outlet Ranking YTD" description={outletId === "all" ? "Profitability ranking across all outlets." : "Select All Outlets to compare outlet ranking."}>
        {outletId === "all" ? (
          <DataTable
            columns={rankingColumns}
            rows={rankingRows}
            getRowKey={(row) => row.outlet.id}
            density="compact"
            tableClassName="min-w-[1080px]"
            getRowClassName={() => "hover:bg-primary/5"}
            getRowProps={(row) => ({
              onClick: () => ui.notify({ title: row.outlet.name, message: "Outlet ranking drill-down will be connected later." }),
            })}
          />
        ) : (
          <div className="p-6 text-sm text-text-secondary">Single outlet selected. Ranking is hidden so the page can focus on monthly performance for this outlet.</div>
        )}
      </Card>
    </div>
  );
}
