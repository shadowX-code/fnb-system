import { productKey, aggregateItems, rankProducts } from '../../../../supabase/functions/_shared/productAnalyticsModel.js';
import { useMemo, useRef, useState } from "react";
import { ArrowUpDown, BarChart3, Download, FileSpreadsheet, History, ReceiptText, Upload } from "lucide-react";
import Badge from "../../../components/ui/Badge.jsx";
import Card from "../../../components/ui/Card.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import AdminPagination, { useAdminClientPagination } from "../../../components/tables/AdminPagination.jsx";
import FilterBar from "../../../components/forms/FilterBar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { FieldLabel, MonthSelector, YearSelector } from "../../../components/forms/Selectors.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import TrendChart from "../../../components/charts/TrendChart.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import { months } from "../data/mockData.js";
import { monthLabel, recordedPercentageChange, toCurrency, toPercent } from "../utils/analytics.js";
import { canExport, canManage, getAccessibleOutletOptions, getAccessibleOutlets, hasPermission, notifyPermissionDenied } from "../../../utils/accessControl.js";
import { useProductAnalyticsReports } from "../hooks/useCompleteProductItems.js";
import { hasReportMonthMismatch, parseProductReport } from "../utils/productReportImport.js";
import { productAnalyticsService } from "../../../services/productAnalyticsService.js";
import { downloadCsv } from "../../../lib/tabularFile.js";
import { ProductPerformanceMatrix, TopCategories } from "../components/ProductAnalyticsSections.jsx";
import { productEntryKind, reportCurrency } from "../utils/productAnalyticsPresentation.js";
import { buildDynamicYearOptions, yearsFromRecords } from "../../../utils/yearOptions.js";

function previousCompletedProductPeriod(referenceDate = new Date()) {
  const monthIndex = referenceDate.getMonth();
  if (monthIndex === 0) return { month: 12, year: referenceDate.getFullYear() - 1 };
  return { month: monthIndex, year: referenceDate.getFullYear() };
}

const trendColors = ["#10B981", "#3B82F6", "#A16207", "#BE185D", "#7C3AED"];

const reviewKinds = [
  { value: "low", label: "Low recorded units" },
  { value: "zero", label: "Zero-revenue sales" },
  { value: "staff", label: "Staff meals" },
  { value: "fees", label: "Fees and charges" },
];

function contribution(product, total) {
  return total > 0 ? toPercent(product.nett_sales / total * 100) : "—";
}

export default function ProductAnalyticsPage({ store, ui, auth }) {
  const inputRef = useRef(null);
  const activeOutlets = useMemo(() => getAccessibleOutlets(auth, store.outlets).filter((outlet) => outlet.status === "active"), [auth, store.outlets]);
  const defaultPeriod = useMemo(() => previousCompletedProductPeriod(), []);
  const [outletId, setOutletId] = useState("all");
  const [month, setMonth] = useState(defaultPeriod.month);
  const [year, setYear] = useState(defaultPeriod.year);
  const [compareMode, setCompareMode] = useState("previous");
  const [uploadModal, setUploadModal] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fullTableOpen, setFullTableOpen] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [productCategory, setProductCategory] = useState("");
  const [productSort, setProductSort] = useState("net_sales");
  const [productViewMode, setProductViewMode] = useState("summary");
  const [productSelection, setProductSelection] = useState(null);
  const [rankBy, setRankBy] = useState("sales");
  const [lowFilter, setLowFilter] = useState("lt5");
  const [reviewKind, setReviewKind] = useState("low");
  const [uploadBanner, setUploadBanner] = useState(null);
  const [uploadSaving, setUploadSaving] = useState(false);
  const uploadRequestIdRef = useRef(null);
  const fileParseRef = useRef(0);
  const [uploadForm, setUploadForm] = useState({ outletId: "", month: new Date().getMonth() + 1, year: new Date().getFullYear(), file: null, parsedItems: [], columnMapping: null, reportMetadata: {}, parseError: "" });
  const canUpload = hasPermission(auth, "product_analytics.upload");
  const canExportReport = canExport(auth, "product_analytics");
  const canManageReports = canManage(auth, "product_analytics");
  const reportMonthMismatch = hasReportMonthMismatch(uploadForm.reportMetadata.report_date_range, uploadForm.month, uploadForm.year);
  const previous = useMemo(() => (month === 1 ? { month: 12, year: year - 1 } : { month: month - 1, year }), [month, year]);
  const comparePeriod = compareMode === "previous" ? previous : null;
  const {
    reports, currentReports, compareReports, yearReports, outletIds, items, analyticsError, analyticsReady, refreshReports,
  } = useProductAnalyticsReports({ activeOutlets, outletId, year, month, comparePeriod, actorId: auth?.user?.id });
  const yearOptions = useMemo(() => buildDynamicYearOptions(yearsFromRecords(reports, "report_year")), [reports]);
  const viewScope = JSON.stringify([auth?.user?.id, outletIds, year, month]);
  const selectedProduct = productSelection?.scope === viewScope ? productSelection.row : null;
  const setSelectedProduct = (row) => setProductSelection(row ? { scope: viewScope, row } : null);
  const yearReportIds = new Set(yearReports.map(({ id }) => id));
  const yearItems = items.filter(({ report_id }) => yearReportIds.has(report_id));

  const currentReportIds = new Set(currentReports.map((report) => report.id));
  const compareReportIds = new Set(compareReports.map((report) => report.id));
  const currentItems = items.filter((item) => currentReportIds.has(item.report_id));
  const compareItems = items.filter((item) => compareReportIds.has(item.report_id));
  const current = aggregateItems(currentItems);
  const currentVariantDetail = aggregateItems(currentItems, { includeVariants: true });
  const currentOutlets = new Set(currentReports.map(({ outlet_id }) => outlet_id));
  const priorOutlets = new Set(compareReports.map(({ outlet_id }) => outlet_id));
  const matchedOutlets = new Set([...currentOutlets].filter((id) => priorOutlets.has(id)));
  const hasCurrentReport = currentOutlets.size > 0;
  const matchedCurrent = aggregateItems(currentItems.filter(({ outlet_id }) => matchedOutlets.has(outlet_id))).totals;
  const matchedPrior = aggregateItems(compareItems.filter(({ outlet_id }) => matchedOutlets.has(outlet_id))).totals;
  const groups = { menu: [], zero: [], staff: [], fees: [] };
  for (const item of currentItems) groups[productEntryKind(item)].push(item);
  const rankedProducts = rankProducts(aggregateItems(groups.menu).products);
  const tableProducts = rankProducts(productViewMode === "variant" ? currentVariantDetail.products : current.products,
    productSort === "quantity" ? "quantity" : "sales");
  const topProducts = rankProducts(rankedProducts.filter((row) => rankBy === "quantity" ? row.quantity > 0 : row.nett_sales > 0), rankBy).slice(0, 10);

  const recentWindowSize = lowFilter === "last2" ? 2 : lowFilter === "last3" ? 3 : 0;
  const lowThreshold = lowFilter === "lt3" ? 3 : lowFilter === "lt10" ? 10 : 5;
  const recentMonths = [...new Set(yearReports.map(({ report_month }) => report_month))]
    .filter((reportMonth) => reportMonth <= month).sort((a, b) => b - a).slice(0, recentWindowSize);
  const recentReportIds = new Set(yearReports.filter(({ report_month }) => recentMonths.includes(report_month)).map(({ id }) => id));
  const recentUnits = new Map();
  if (recentWindowSize && recentMonths.length === recentWindowSize) {
    for (const item of yearItems) {
      if (!recentReportIds.has(item.report_id) || productEntryKind(item) !== "menu") continue;
      const key = productKey(item);
      recentUnits.set(key, (recentUnits.get(key) ?? 0) + item.quantity);
    }
  }
  const lowUnitItems = rankedProducts
    .map((product) => ({ ...product, reviewUnits: recentWindowSize ? recentUnits.get(product.key) : product.quantity }))
    .filter(({ reviewUnits }) => reviewUnits >= 0 && reviewUnits < lowThreshold)
    .sort((a, b) => a.reviewUnits - b.reviewUnits || a.nett_sales - b.nett_sales)
    .slice(0, 12);
  const reviewRows = reviewKind === "low" ? lowUnitItems : rankProducts(aggregateItems(groups[reviewKind]).products);
  const netSalesPerUnit = current.totals.quantity > 0 ? reportCurrency.format(current.totals.nett_sales / current.totals.quantity) : "—";
  const salesChange = recordedPercentageChange(matchedCurrent.nett_sales, matchedPrior.nett_sales);
  const qtyChange = recordedPercentageChange(matchedCurrent.quantity, matchedPrior.quantity);
  const compareLabel = comparePeriod ? monthLabel(comparePeriod.month) + " " + comparePeriod.year : "";
  const changeHelp = (change, currentValue, priorValue) => {
    if (!comparePeriod) return "Current period";
    if (change === null) return "Comparison unavailable";
    return (change >= 0 ? "+" : "") + toPercent(change) + " vs " + compareLabel
      + " · " + currentValue + " vs " + priorValue + " for matched outlets";
  };
  const monthsByReport = new Map(yearReports.map(({ id, report_month }) => [id, report_month]));
  const monthCoverage = new Map();
  for (const { report_month, outlet_id } of yearReports) {
    if (!monthCoverage.has(report_month)) monthCoverage.set(report_month, new Set());
    monthCoverage.get(report_month).add(outlet_id);
  }
  const salesByMonth = new Map();
  for (const item of yearItems) {
    const reportMonth = monthsByReport.get(item.report_id);
    if (!salesByMonth.has(reportMonth)) salesByMonth.set(reportMonth, new Map());
    const sales = salesByMonth.get(reportMonth);
    const key = productKey(item);
    sales.set(key, (sales.get(key) ?? 0) + item.nett_sales);
  }
  const trendMonth = hasCurrentReport ? month : Math.max(0, ...monthCoverage.keys());
  const trendItems = hasCurrentReport ? currentItems : yearItems.filter(({ report_id }) => monthsByReport.get(report_id) === trendMonth);
  const trendProducts = rankProducts(aggregateItems(trendItems.filter((item) => ["menu", "zero"].includes(productEntryKind(item)))).products).slice(0, 5);
  const trendSeries = trendProducts.map(({ key, product, category }, index) => ({
    name: trendProducts.some((row) => row.product === product && row.key !== key) ? product + " · " + category : product,
    data: months.map(({ value }) => monthCoverage.has(value) ? salesByMonth.get(value)?.get(key) ?? 0 : null),
    details: index === 0 ? months.map(({ value }) => (monthCoverage.get(value)?.size ?? 0) + "/" + outletIds.length + " outlets reported") : undefined,
    stroke: trendColors[index],
    format: (amount) => reportCurrency.format(amount),
  }));
  const productCategories = ["", ...new Set(tableProducts.map((product) => product.category).filter(Boolean))];
  const filteredProducts = tableProducts
    .filter((product) => !productCategory || product.category === productCategory)
    .filter((product) => {
      const search = productSearch.trim().toLowerCase();
      if (!search) return true;
      return [product.product, product.variant, product.category, product.key].some((value) => String(value ?? "").toLowerCase().includes(search));
    });
  const sortedProducts = [...filteredProducts].sort((a, b) => {
    if (productSort === "quantity") return b.quantity - a.quantity;
    if (productSort === "lowest_sales") return a.nett_sales - b.nett_sales;
    if (productSort === "highest_discount") return b.discount - a.discount;
    if (productSort === "product_name") return a.product.localeCompare(b.product);
    return b.nett_sales - a.nett_sales;
  });
  const productPagination = useAdminClientPagination(
    "restaurant.product-analytics-products",
    sortedProducts.length,
    20,
    JSON.stringify({ productViewMode, productCategory, productSearch, productSort }),
  );
  const pagedProducts = sortedProducts.slice(productPagination.from, productPagination.to);
  const historyReports = reports.filter((report) => outletId === "all" || report.outlet_id === outletId);

  async function handleFile(file) {
    if (!file) return;
    uploadRequestIdRef.current = null;
    const parseId = ++fileParseRef.current;
    setUploadForm((currentForm) => ({ ...currentForm, file, parsedItems: [], columnMapping: null, reportMetadata: {}, parseError: "" }));
    try {
      const parsedReport = await parseProductReport(file);
      if (parseId !== fileParseRef.current) return;
      const groupedReport = aggregateItems(parsedReport.items);
      setUploadForm((currentForm) => ({
        ...currentForm,
        file,
        parsedItems: parsedReport.items,
        columnMapping: parsedReport.mapping,
        reportMetadata: {
          ...parsedReport.metadata,
          grouped_product_count: groupedReport.products.length,
          variant_row_count: parsedReport.items.filter((item) => String(item.variant_name ?? "").trim()).length,
        },
        parseError: "",
      }));
    } catch (error) {
      if (parseId !== fileParseRef.current) return;
      setUploadForm((currentForm) => ({ ...currentForm, file, parsedItems: [], columnMapping: null, reportMetadata: {}, parseError: error.message }));
    }
  }

  async function submitUpload() {
    if (uploadSaving) return;
    if (!canUpload) return notifyPermissionDenied(ui, "upload product reports");
    if (!uploadForm.outletId || !uploadForm.month || !uploadForm.year || !uploadForm.file) {
      ui.notify({ title: "Missing upload details", message: "Select outlet, month, year and report file.", tone: "error" });
      return;
    }
    if (reportMonthMismatch) {
      ui.notify({ title: "Report month mismatch", message: "Select the month shown in the report or choose another file.", tone: "error" });
      return;
    }
    if (!uploadForm.parsedItems.length) {
      ui.notify({ title: "No report rows", message: "Upload a valid report file first.", tone: "error" });
      return;
    }
    try {
      setUploadSaving(true);
      if (!uploadRequestIdRef.current) {
        const existing = await productAnalyticsService.findReport(uploadForm.outletId, uploadForm.month, uploadForm.year);
        if (existing) {
          if (!canManageReports) return notifyPermissionDenied(ui, "replace product reports");
          if (!(await ui.confirm({
            title: "Replace existing report?",
            message: monthLabel(uploadForm.month) + " " + uploadForm.year + " already has a product sales report for this outlet.",
            confirmLabel: "Replace Report",
            danger: true,
          }))) return;
        }
        uploadRequestIdRef.current = { requestId: crypto.randomUUID(), existingReportId: existing?.id ?? null };
      }
      const report = await productAnalyticsService.replaceReport({
        outletId: uploadForm.outletId,
        month: Number(uploadForm.month),
        year: Number(uploadForm.year),
        fileName: uploadForm.file.name,
        items: uploadForm.parsedItems,
        ...uploadRequestIdRef.current,
        metadata: { ...uploadForm.reportMetadata, column_mapping: uploadForm.columnMapping, row_count: uploadForm.parsedItems.length },
      });
      refreshReports();
      setOutletId(report.outlet_id);
      setMonth(report.report_month);
      setYear(report.report_year);
      setUploadModal(false);
      setUploadBanner({
        rows: uploadForm.parsedItems.length,
        netSales: report.total_net_sales,
        skipped: Number(uploadForm.reportMetadata?.skipped_rows ?? 0),
      });
      setUploadForm({ outletId: "", month: new Date().getMonth() + 1, year: new Date().getFullYear(), file: null, parsedItems: [], columnMapping: null, reportMetadata: {}, parseError: "" });
      uploadRequestIdRef.current = null;
      ui.notify({ title: "Product report uploaded", message: "Product analytics updated." });
    } catch (error) {
      console.error("Unable to upload product report", error);
      ui.notify({ title: "Unable to upload report", message: error.message, tone: "error" });
    } finally {
      setUploadSaving(false);
    }
  }

  function openUploadModal() {
    fileParseRef.current += 1;
    uploadRequestIdRef.current = null;
    setUploadModal(true);
  }

  function exportCurrent() {
    if (!analyticsReady || !hasCurrentReport) return;
    if (!canExportReport) return notifyPermissionDenied(ui, "export product analytics");
    downloadCsv(`product-analytics-${monthLabel(month)}-${year}.csv`, [
      ["Product", "Variant", "Category", "Quantity", "Net Sales", "Contribution"],
      ...topProducts.map((product) => [product.product, product.variant, product.category, product.quantity, product.nett_sales, current.totals.nett_sales ? product.nett_sales / current.totals.nett_sales : 0]),
    ]);
  }

  async function deleteReport(report) {
    if (!canManageReports) return notifyPermissionDenied(ui, "manage product report history");
    if (!(await ui.confirm({ title: "Delete product report?", message: `${report.file_name} will be removed from analytics.`, danger: true, confirmLabel: "Delete" }))) return;
    try {
      await productAnalyticsService.deleteReport(report);
      refreshReports();
      ui.notify({ title: "Product report deleted" });
    } catch (error) {
      console.error("Unable to delete product report", error);
      ui.notify({ title: "Unable to delete report", message: error.message, tone: "error" });
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        section="Overview"
        title="Product Sales Analytics"
        actions={
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" type="button" onClick={() => setHistoryOpen(true)}><History size={16} /> Upload History</button>
            {canExportReport ? <button className="btn-secondary" type="button" disabled={!analyticsReady || !hasCurrentReport} onClick={exportCurrent}><Download size={16} /> Export</button> : null}
            {canUpload ? <button className="btn-primary" type="button" onClick={openUploadModal}><Upload size={16} /> Upload Report</button> : <Badge tone="neutral">Read-only access</Badge>}
          </div>
        }
      />
      <FilterBar compact>
        <SelectField
          label="Outlet"
          value={outletId}
          searchable
          options={getAccessibleOutletOptions(auth, activeOutlets)}
          onChange={setOutletId}
        />
        <MonthSelector value={month} onChange={setMonth} />
        <YearSelector value={year} onChange={setYear} years={yearOptions} />
        <SelectField
          label="Compare With"
          value={compareMode}
          options={[
            { value: "previous", label: `Previous Month (${monthLabel(previous.month)} ${previous.year})` },
            { value: "none", label: "No Comparison" },
          ]}
          onChange={setCompareMode}
        />
      </FilterBar>

      {uploadBanner ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <div className="font-bold">{uploadBanner.rows} products imported successfully.</div>
          <div className="mt-1 font-semibold">{toCurrency(uploadBanner.netSales)} net sales analyzed. Data quality: Healthy.</div>
          {uploadBanner.skipped ? <div className="mt-1 font-semibold text-amber-700">{uploadBanner.skipped} rows skipped. Review upload details.</div> : null}
        </div>
      ) : null}

      {!analyticsReady ? (
        <div className="card p-6" role={analyticsError ? "alert" : "status"}>
          <p>{analyticsError ? "Product analytics could not be loaded completely. No product totals are shown." : "Loading complete product analytics…"}</p>
          {analyticsError ? <button className="btn-secondary mt-3" type="button" onClick={() => window.location.reload()}>Reload</button> : null}
        </div>
      ) : <>
      {!hasCurrentReport ? (
        <div className="card border-dashed p-8 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary"><FileSpreadsheet size={22} /></div>
          <h2 className="mt-3 text-lg font-bold text-text-primary">No completed product sales report for this period.</h2>
          <p className="mt-1 text-sm text-text-secondary">Use the Upload Report button above to import POS sales data.</p>
        </div>
      ) : null}

      <div className="text-sm text-text-secondary" aria-label="Report coverage">
        {currentOutlets.size}/{outletIds.length} outlets reported for {monthLabel(month)} {year}.
        {comparePeriod ? " " + priorOutlets.size + "/" + outletIds.length + " reported for " + compareLabel
          + " · " + matchedOutlets.size + "/" + outletIds.length + " outlets matched." : ""}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Product analytics KPIs">
        <MetricCard variant="compact" wrapLabel helperClassName="whitespace-normal" label="Net Sales" value={hasCurrentReport ? reportCurrency.format(current.totals.nett_sales) : "—"}
          helper={changeHelp(salesChange, reportCurrency.format(matchedCurrent.nett_sales), reportCurrency.format(matchedPrior.nett_sales))} icon={BarChart3} />
        <MetricCard variant="compact" wrapLabel helperClassName="whitespace-normal" label="Units Sold" value={hasCurrentReport ? current.totals.quantity.toLocaleString() : "—"}
          helper={changeHelp(qtyChange, matchedCurrent.quantity.toLocaleString(), matchedPrior.quantity.toLocaleString())} icon={ArrowUpDown} />
        <MetricCard variant="compact" wrapLabel label="Net Sales per Unit" value={netSalesPerUnit} icon={ReceiptText} />
        <MetricCard variant="compact" label="Discounts" value={hasCurrentReport ? reportCurrency.format(current.totals.discount) : "—"} icon={ReceiptText} />
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]">
        <Card title="Top Products" description={rankBy === "quantity" ? "Ranked by units sold." : "Ranked by net sales."}
          action={<button className="btn-secondary h-9 shrink-0 text-xs" type="button" onClick={() => setFullTableOpen(true)}>View all products</button>}>
          <div className="px-3.5 py-2">
            <SelectField ariaLabel="Rank products by" value={rankBy} options={[
              { value: "sales", label: "Net Sales" }, { value: "quantity", label: "Units Sold" },
            ]} onChange={setRankBy} className="w-full max-w-48" />
          </div>
          <DataTable density="compact" minWidth={500} mobileLayout="stack" columns={[
            { key: "product", header: "Product", render: (row, index) => (
              <button className="text-left font-semibold hover:underline focus-visible:underline" type="button" onClick={() => setSelectedProduct(row)}>
                <span className="mr-2 text-text-muted">#{index + 1}</span>{row.product}
              </button>
            ) },
            { key: "category", header: "Category" },
            { key: "quantity", header: "Units sold", align: "right", render: (row) => row.quantity.toLocaleString() },
            { key: "nett_sales", header: "Net sales", align: "right", render: (row) => reportCurrency.format(row.nett_sales) },
          ]} rows={topProducts} getRowKey={(row) => row.key} />
          {!topProducts.length ? <p className="px-3.5 pb-3 type-caption text-text-secondary">No eligible product sales for this ranking.</p> : null}
        </Card>
        <TopCategories categories={current.categories} />
      </div>

      <Card title="Monthly Trend" description={trendMonth ? "Top products by net sales in " + monthLabel(trendMonth) + " " + year + "." : undefined}>
        <div className="min-w-0 p-4">
          {trendSeries.length ? <TrendChart preserveGaps labels={months.map(({ label }) => label)}
            axisLabels={months.map(({ label }) => label + " ’" + String(year).slice(-2))}
            series={trendSeries} tickFormat={toCurrency} heightClassName="h-56 sm:h-64" />
            : <p className="type-caption text-text-secondary">No completed product history for the selected year.</p>}
        </div>
      </Card>

      <ProductPerformanceMatrix key={viewScope} products={rankedProducts} />

      <Card title="Items to Review" description="Check availability, visibility, or how the POS entry was recorded.">
        <div className="grid gap-2 px-3.5 py-2 sm:grid-cols-2">
          <SelectField label="Review group" value={reviewKind} options={reviewKinds} onChange={setReviewKind} />
          {reviewKind === "low" ? <SelectField label="Recorded units" value={lowFilter} options={[
            { value: "lt3", label: "Fewer than 3 units" }, { value: "lt5", label: "Fewer than 5 units" },
            { value: "lt10", label: "Fewer than 10 units" }, { value: "last2", label: "Below 5 across last 2 recorded months" },
            { value: "last3", label: "Below 5 across last 3 recorded months" },
          ]} onChange={setLowFilter} buttonClassName="admin-select-wrap" /> : null}
        </div>
        {reviewRows.length ? <DataTable density="compact" minWidth={500} mobileLayout="stack" columns={[
          { key: "product", header: "Product", render: (row) => (
            <button className="text-left font-semibold hover:underline focus-visible:underline" type="button" onClick={() => setSelectedProduct(row)}>{row.product}</button>
          ) },
          { key: "category", header: "Category" },
          { key: "quantity", header: "Units in selected month", align: "right", render: (row) => row.quantity.toLocaleString() },
          { key: "nett_sales", header: "Net sales in selected month", align: "right", render: (row) => reportCurrency.format(row.nett_sales) },
          ...(reviewKind === "low" && recentWindowSize ? [{
            key: "reviewUnits", header: "Units across " + recentWindowSize + " months", align: "right",
          }] : []),
        ]} rows={reviewRows} getRowKey={(row) => row.key} />
          : <p className="p-4 type-caption text-text-secondary">{reviewKind === "low" && recentMonths.length < recentWindowSize
            ? "There are too few completed months for this review window." : "No entries match this review group."}</p>}
      </Card>

      {fullTableOpen ? (
        <Modal
          title="Product Performance Table"
          description="All reported products and variants for the selected period."
          size="2xl"
          onClose={() => setFullTableOpen(false)}
          footer={<button className="btn-primary" type="button" onClick={() => setFullTableOpen(false)}>Done</button>}
        >
          <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_190px_190px_220px]">
            <FieldLabel label="Search product">
              <input
                className="input"
                value={productSearch}
                onChange={(event) => setProductSearch(event.target.value)}
                placeholder="Search product or variant"
              />
            </FieldLabel>
            <SelectField
              label="View Mode"
              value={productViewMode}
              options={[
                { value: "summary", label: "Product Summary" },
                { value: "variant", label: "Variant Detail" },
              ]}
              onChange={(value) => { setProductViewMode(value); setProductCategory(""); }}
            />
            <SelectField
              label="Category"
              value={productCategory}
              options={productCategories.map((category) => ({ value: category, label: category || "All categories" }))}
              onChange={(value) => {
                setProductCategory(value);
              }}
            />
            <SelectField
              label="Sort by"
              value={productSort}
              options={[
                { value: "net_sales", label: "Net Sales" },
                { value: "quantity", label: "Units Sold" },
                { value: "lowest_sales", label: "Lowest Sales" },
                { value: "highest_discount", label: "Highest Discount" },
                { value: "product_name", label: "Product Name" },
              ]}
              onChange={(value) => {
                setProductSort(value);
              }}
            />
          </div>
          <DataTable
            density="compact"
            mobileLayout="stack"
            columns={[
              { key: "product", header: "Product", render: (row) => (
                <button className="text-left font-semibold hover:underline focus-visible:underline" type="button" onClick={() => setSelectedProduct(row)}>{row.product}</button>
              ) },
              { key: "rank", header: productSort === "quantity" ? "Units sold rank" : "Net sales rank", render: (row) => `#${row.rank}` },
              { key: "variant", header: "Variant", render: (row) => productViewMode === "variant" ? (row.variant || "Default") : row.variant_count > 1 ? `${row.variant_count} variants` : "Default" },
              { key: "category", header: "Category" },
              { key: "quantity", header: "Qty", align: "right", render: (row) => row.quantity.toLocaleString() },
              { key: "gross_sales", header: "Gross Sales", align: "right", render: (row) => toCurrency(row.gross_sales) },
              { key: "discount", header: "Discount", align: "right", render: (row) => toCurrency(row.discount) },
              { key: "nett_sales", header: "Net Sales", align: "right", render: (row) => toCurrency(row.nett_sales) },
              { key: "contribution", header: "% Net sales", align: "right", render: (row) => contribution(row, current.totals.nett_sales) },
              { key: "net_sales_per_unit", header: "Net Sales per Unit", align: "right", render: (row) => row.quantity > 0 ? reportCurrency.format(row.nett_sales / row.quantity) : "—" },
            ]}
            rows={pagedProducts}
            getRowKey={(row) => row.key}
          />
          <AdminPagination page={productPagination.page} pageSize={productPagination.pageSize} total={sortedProducts.length} onPageChange={productPagination.setPage} onPageSizeChange={productPagination.setPageSize} />
        </Modal>
      ) : null}

      {selectedProduct ? (
        <Modal
          title={selectedProduct.product}
          description={`${selectedProduct.category} product performance and variant breakdown.`}
          size="lg"
          onClose={() => setSelectedProduct(null)}
          footer={<button className="btn-primary" type="button" onClick={() => setSelectedProduct(null)}>Done</button>}
        >
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-xs font-bold uppercase text-text-muted">Units Sold</div>
              <div className="mt-2 text-2xl font-bold text-text-primary">{selectedProduct.quantity.toLocaleString()}</div>
            </div>
            <div className="rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-xs font-bold uppercase text-text-muted">Net Sales</div>
              <div className="mt-2 text-2xl font-bold text-text-primary">{toCurrency(selectedProduct.nett_sales)}</div>
            </div>
            <div className="rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-xs font-bold uppercase text-text-muted">Variants</div>
              <div className="mt-2 text-2xl font-bold text-text-primary">{selectedProduct.variant_count || 1}</div>
            </div>
          </div>
          <div className="mt-5">
            <div className="mb-3 text-sm font-bold text-text-primary">Variant Breakdown</div>
            <DataTable
              density="compact"
              columns={[
                { key: "variant", header: "Variant", render: (row) => row.variant || "Default" },
                { key: "quantity", header: "Qty", align: "right", render: (row) => row.quantity.toLocaleString() },
                { key: "gross_sales", header: "Gross Sales", align: "right", render: (row) => toCurrency(row.gross_sales) },
                { key: "discount", header: "Discount", align: "right", render: (row) => toCurrency(row.discount) },
                { key: "nett_sales", header: "Net Sales", align: "right", render: (row) => toCurrency(row.nett_sales) },
              ]}
              rows={selectedProduct.variants?.length ? selectedProduct.variants : [{ variant: selectedProduct.variant || "Default", quantity: selectedProduct.quantity, gross_sales: selectedProduct.gross_sales, discount: selectedProduct.discount, nett_sales: selectedProduct.nett_sales }]}
              getRowKey={(row) => row.variant}
            />
          </div>
        </Modal>
      ) : null}

      </>}

      {uploadModal ? (
        <Modal
          title="Upload Product Sales Report"
          description="Upload monthly POS product sales report in CSV or XLSX format."
          size="lg"
          onClose={() => setUploadModal(false)}
          footer={<><button className="btn-secondary" type="button" disabled={uploadSaving} onClick={() => setUploadModal(false)}>Cancel</button><button className="btn-primary" type="button" disabled={uploadSaving || reportMonthMismatch || !uploadForm.parsedItems.length} onClick={submitUpload}>{uploadSaving ? "Uploading..." : "Upload Report"}</button></>}
        >
          <div className="grid gap-4 md:grid-cols-3">
            <SelectField label="Outlet" value={uploadForm.outletId} searchable options={activeOutlets.map((outlet) => ({ value: outlet.id, label: outlet.name }))} onChange={(value) => { uploadRequestIdRef.current = null; setUploadForm((currentForm) => ({ ...currentForm, outletId: value })); }} required />
            <MonthSelector value={uploadForm.month} onChange={(value) => { uploadRequestIdRef.current = null; setUploadForm((currentForm) => ({ ...currentForm, month: value })); }} />
            <YearSelector value={uploadForm.year} onChange={(value) => { uploadRequestIdRef.current = null; setUploadForm((currentForm) => ({ ...currentForm, year: value })); }} years={yearOptions} />
          </div>
          <div className="mt-4 rounded-2xl border border-dashed border-border bg-slate-50 p-5 text-center">
            <input ref={inputRef} hidden type="file" accept=".csv,.xlsx" onChange={(event) => handleFile(event.target.files?.[0])} />
            <button className="btn-secondary mx-auto" type="button" onClick={() => inputRef.current?.click()}><FileSpreadsheet size={16} /> Select Report File</button>
            <div className="mt-3 text-sm font-semibold text-text-primary">{uploadForm.file?.name ?? "No file selected"}</div>
            <div className="mt-1 text-xs text-text-secondary">{uploadForm.parsedItems.length ? `${uploadForm.parsedItems.length} product rows ready to import.` : "Required fields: Product Name, Quantity and Nett Sales. Category and other amount fields are detected when available."}</div>
            {uploadForm.parsedItems.length ? (
              <div className="mt-3 flex flex-wrap justify-center gap-2 text-xs font-semibold text-text-secondary">
                <span className="rounded-full bg-white px-3 py-1">{uploadForm.parsedItems.length} raw rows detected</span>
                <span className="rounded-full bg-white px-3 py-1">{Number(uploadForm.reportMetadata.grouped_product_count ?? 0).toLocaleString()} products after grouping</span>
                <span className="rounded-full bg-white px-3 py-1">{Number(uploadForm.reportMetadata.variant_row_count ?? 0).toLocaleString()} variant rows detected</span>
              </div>
            ) : null}
          </div>
          {reportMonthMismatch ? (
            <p role="alert" className="mt-4 rounded-xl border border-border p-3 text-sm">
              The report date range ({uploadForm.reportMetadata.report_date_range}) falls outside the selected month.
              Select the correct month or choose another file.
            </p>
          ) : null}
          {uploadForm.parseError ? (
            <div className="mt-4 whitespace-pre-line rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
              {uploadForm.parseError}
            </div>
          ) : null}
          {uploadForm.columnMapping ? (
            <div className="mt-4 rounded-2xl border border-border bg-white p-4">
              <div className="text-sm font-bold text-text-primary">Detected mapping</div>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {Object.entries(uploadForm.columnMapping).map(([field, mapping]) => (
                  <div key={field} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                    <span className="font-bold text-text-secondary">{mapping.label}</span>
                    <span className={mapping.detected ? "font-semibold text-text-primary" : "font-semibold text-text-muted"}>
                      {mapping.detected ? `“${mapping.detected}”` : mapping.required ? "Not detected" : "Optional"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {uploadForm.columnMapping && Object.keys(uploadForm.reportMetadata ?? {}).length ? (
            <div className="mt-4 rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-sm font-bold text-text-primary">Report details detected</div>
              <div className="mt-3 grid gap-2 text-xs font-semibold text-text-secondary md:grid-cols-2">
                {uploadForm.reportMetadata.merchant ? <div>Merchant: <span className="text-text-primary">{uploadForm.reportMetadata.merchant}</span></div> : null}
                {uploadForm.reportMetadata.report_date_range ? <div>Date: <span className="text-text-primary">{uploadForm.reportMetadata.report_date_range}</span></div> : null}
                {uploadForm.reportMetadata.time_range ? <div>Time: <span className="text-text-primary">{uploadForm.reportMetadata.time_range}</span></div> : null}
                {uploadForm.reportMetadata.generated_at ? <div>Generated: <span className="text-text-primary">{uploadForm.reportMetadata.generated_at}</span></div> : null}
              </div>
            </div>
          ) : null}
        </Modal>
      ) : null}

      {historyOpen ? (
        <Modal title="Upload History" description="Monthly POS product reports uploaded for accessible outlets." size="xl" onClose={() => setHistoryOpen(false)} footer={<button className="btn-primary" type="button" onClick={() => setHistoryOpen(false)}>Done</button>}>
          <DataTable
            columns={[
              { key: "outlet", header: "Outlet", render: (row) => activeOutlets.find((outlet) => outlet.id === row.outlet_id)?.name ?? "Unknown Outlet" },
              { key: "month", header: "Month", render: (row) => monthLabel(row.report_month) },
              { key: "year", header: "Year", render: (row) => row.report_year },
              { key: "file_name", header: "File Name" },
              { key: "uploaded_by", header: "Uploaded By", render: (row) => row.uploaded_by || "—" },
              { key: "uploaded_at", header: "Uploaded At", render: (row) => row.uploaded_at ? new Date(row.uploaded_at).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" }) : "—" },
              { key: "rows", header: "Rows Imported", align: "right", render: (row) => Number(row.raw_metadata?.row_count ?? 0).toLocaleString() },
              { key: "total", header: "Total Net Sales", align: "right", render: (row) => toCurrency(row.total_net_sales) },
              { key: "status", header: "Status", render: (row) => <Badge tone="success">{row.status}</Badge> },
              { key: "actions", header: "Actions", align: "right", render: (row) => (
                <div className="flex justify-end gap-2">
                  <button className="btn-secondary h-8 text-xs" type="button" onClick={() => { setOutletId(row.outlet_id); setMonth(row.report_month); setYear(row.report_year); setHistoryOpen(false); }}>View</button>
                  {canUpload && canManageReports ? <button className="btn-secondary h-8 text-xs" type="button" onClick={() => {
                    fileParseRef.current += 1;
                    uploadRequestIdRef.current = null;
                    setUploadForm({ outletId: row.outlet_id, month: row.report_month, year: row.report_year, file: null, parsedItems: [], columnMapping: null, reportMetadata: {}, parseError: "" });
                    setHistoryOpen(false);
                    setUploadModal(true);
                  }}>Replace</button> : null}
                  {canManageReports ? <button className="btn-danger h-8 text-xs" type="button" onClick={() => deleteReport(row)}>Delete</button> : null}
                </div>
              ) },
            ]}
            rows={historyReports}
            getRowKey={(row) => row.id}
          />
        </Modal>
      ) : null}
    </div>
  );
}
