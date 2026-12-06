import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileBarChart2, FileText, RefreshCw } from "lucide-react";
import useAdminLocation from "../../../app/useAdminLocation.js";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import FilterBar from "../../../components/forms/FilterBar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { getAccessibleOutletOptions } from "../../../utils/accessControl.js";
import { reportingService } from "../../../services/reportingService.js";
import { outletService } from "../../../services/outletService.js";
import MonthlyReviews from "../components/MonthlyReviews.jsx";
import { ASSISTANT_STAGING_ALLOWED } from "../../ai-assistant/assistantEnvironment.js";
import MonthlyProfitPoster from "../components/MonthlyProfitPoster.jsx";
import YearlyPnlPoster from "../components/YearlyPnlPoster.jsx";
import { reportMonths, statusLabel } from "../components/reportingFormatters.js";
import { exportPoster, REPORT_POSTER_LOGICAL_WIDTH, REPORT_POSTER_MONTHLY_LOGICAL_HEIGHT, REPORT_POSTER_YEARLY_LOGICAL_HEIGHT } from "../services/reportPosterExport.js";
import { financialTerminology } from "../../../utils/financialTerminology.js";

const ALL_OUTLETS_SCOPE = "all";

function defaultPeriod() {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export default function ReportsPage({ store, ui, auth }) {
  const initial = defaultPeriod();
  const exportPosterRef = useRef(null);
  const [draft, setDraft] = useState({ reportType: "monthly", outletId: ALL_OUTLETS_SCOPE, year: initial.year, month: initial.month });
  const [generated, setGenerated] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportSuccess, setExportSuccess] = useState("");
  const outletOptions = useMemo(() => [
    { value: ALL_OUTLETS_SCOPE, label: "All" },
    ...getAccessibleOutletOptions(auth, store.outlets, { includeAll: false }),
  ], [auth, store.outlets]);
  const reviewOutlet = useAdminLocation()?.query?.reviewOutlet;
  const requestedReview = ASSISTANT_STAGING_ALLOWED && reviewOutlet && outletOptions.some(option => option.value !== ALL_OUTLETS_SCOPE && option.value === reviewOutlet);
  useEffect(() => {
    if (requestedReview) setDraft(previous => ({ ...previous, outletId: reviewOutlet }));
  }, [requestedReview, reviewOutlet]);
  const yearOptions = useMemo(() => Array.from({ length: 5 }, (_, index) => initial.year - 2 + index).map((year) => ({ value: year, label: year })), [initial.year]);
  const hasExportPermission = Boolean(auth?.hasPermission?.("reports.export"));

  async function generate() {
    if (!draft.outletId) {
      setError("Select an accessible outlet before generating a report.");
      return;
    }
    setError("");
    setExportError("");
    setExportSuccess("");
    setLoading(true);
    try {
      const isAllOutlets = draft.outletId === ALL_OUTLETS_SCOPE;
      const dataset = draft.reportType === "monthly"
        ? isAllOutlets
          ? await reportingService.getMonthlyAllOutletsReport({ year: Number(draft.year), month: Number(draft.month) })
          : await reportingService.getMonthlyOutletReport({ outletId: draft.outletId, year: Number(draft.year), month: Number(draft.month) })
        : isAllOutlets
          ? await reportingService.getYearlyAllOutletsFinancialReport({ year: Number(draft.year) })
          : await reportingService.getYearlyOutletFinancialReport({ outletId: draft.outletId, year: Number(draft.year) });
      setGenerated({ reportType: draft.reportType, dataset, filters: { ...draft } });
    } catch (nextError) {
      setError(nextError?.message ?? "Unable to generate this report.");
      ui?.notify?.({ title: "Report unavailable", message: "The Reporting service could not return this authorized-scope dataset.", tone: "error" });
    } finally {
      setLoading(false);
    }
  }

  async function download(format) {
    if (!generated || exporting || !hasExportPermission) return;
    setExportError("");
    setExportSuccess("");
    setExporting(format);
    try {
      const filename = await exportPoster({ element: exportPosterRef.current, reportType: generated.reportType, dataset: generated.dataset, filters: generated.filters, format });
      const message = `${format.toUpperCase()} downloaded: ${filename}`;
      setExportSuccess(message);
      ui?.notify?.({ title: "Report downloaded", message, tone: "success" });
    } catch (nextError) {
      setExportError(nextError?.message ?? "Unable to export this report. Please try again.");
      ui?.notify?.({ title: "Export failed", message: "The generated poster could not be downloaded. Please try again.", tone: "error" });
    } finally {
      setExporting("");
    }
  }

  const generatedStatus = generated?.reportType === "monthly" ? statusLabel(generated.dataset.financialCompleteness) : statusLabel(generated?.dataset.completeness, generated?.dataset.periodMode);
  const exportDisabled = !generated || !hasExportPermission || Boolean(exporting);
  const renderPoster = () => {
    const canonicalOutlet = store.outlets.find((item) => item.id === generated.dataset.outlet?.id) ?? generated.dataset.outlet;
    const logoUrl = canonicalOutlet?.logo_path ? outletService.logoPublicUrl(canonicalOutlet.logo_path, canonicalOutlet.logo_version) : "";
    return generated.reportType === "monthly" ? <MonthlyProfitPoster dataset={generated.dataset} outlet={canonicalOutlet} logoUrl={logoUrl} /> : <YearlyPnlPoster dataset={generated.dataset} outlet={canonicalOutlet} logoUrl={logoUrl} />;
  };

  return <div className="space-y-5">
    <PageHeader section="Overview" title="Reports" description="Generate financial poster previews from the canonical, permission-scoped Reporting read contract." />
    <FilterBar actions={<button className="btn-primary" type="button" onClick={generate} disabled={loading || !draft.outletId}><FileBarChart2 size={15} />{loading ? "Generating…" : "Generate Report"}</button>}>
      <SelectField label="Report Type" value={draft.reportType} options={[{ value: "monthly", label: financialTerminology.monthlyPnl }, { value: "yearly", label: financialTerminology.yearlyPnl }]} onChange={(reportType) => setDraft((current) => ({ ...current, reportType }))} />
      <SelectField label="Outlet" value={draft.outletId} options={outletOptions} placeholder="Select outlet" searchable onChange={(outletId) => setDraft((current) => ({ ...current, outletId }))} />
      {draft.reportType === "monthly" ? <SelectField label="Month" value={draft.month} options={reportMonths} onChange={(month) => setDraft((current) => ({ ...current, month: Number(month) }))} /> : null}
      <SelectField label="Year" value={draft.year} options={yearOptions} onChange={(year) => setDraft((current) => ({ ...current, year: Number(year) }))} />
    </FilterBar>
    <p className="-mt-2 text-xs text-text-muted">Changing filters does not refresh the preview. Select <b>Generate Report</b> to use the new selection.</p>
    {ASSISTANT_STAGING_ALLOWED && !auth?.loading && !auth?.contextLoading && auth?.user?.id && auth?.hasPermission?.("reports.view") && <MonthlyReviews key={auth.user.id + (requestedReview ? reviewOutlet : "")} initiallyOpen={Boolean(requestedReview)} auth={auth} outletId={outletOptions.find(option => option.value === draft.outletId && option.value !== ALL_OUTLETS_SCOPE)?.value} />}
    {error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div> : null}
    {generated ? <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white px-4 py-3">
        <div className="flex items-baseline gap-2"><span className="text-sm font-semibold text-text-primary">{generated.dataset.outlet?.name ?? "Outlet"} · {generated.reportType === "monthly" ? `${reportMonths[generated.filters.month - 1]?.label} ${generated.filters.year}` : generated.filters.year}</span><span className="text-xs text-text-secondary">{generatedStatus}</span></div>
        <div className="flex flex-wrap items-center gap-2"><div className="flex overflow-hidden rounded-lg border border-border"><button className="btn-secondary rounded-none border-0" type="button" onClick={() => download("png")} disabled={exportDisabled} title={!hasExportPermission ? "reports.export permission is required" : undefined}><Download size={15} />{exporting === "png" ? "Preparing PNG…" : "Download PNG"}</button><button className="btn-secondary rounded-none border-0 border-l border-border" type="button" onClick={() => download("pdf")} disabled={exportDisabled} title={!hasExportPermission ? "reports.export permission is required" : undefined}><FileText size={15} />{exporting === "pdf" ? "Preparing PDF…" : "Download PDF"}</button></div><button className="btn-ghost" type="button" onClick={generate} disabled={loading || Boolean(exporting)}><RefreshCw size={15} className={loading ? "animate-spin" : ""} />Regenerate</button></div>
      </div>
      {!hasExportPermission ? <p className="text-xs text-text-muted">Download controls require the <b>reports.export</b> permission.</p> : null}
      {exportError ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{exportError}</div> : null}
      {exportSuccess ? <p role="status" className="text-sm font-semibold text-emerald-700">{exportSuccess}</p> : null}
      <div className="rounded-3xl border border-border bg-slate-100/80 p-3 sm:p-6"><div className="mx-auto w-full max-w-[760px]">{renderPoster()}</div></div>
      <div ref={exportPosterRef} aria-hidden="true" style={{ position: "fixed", left: "-10000px", top: 0, width: `${REPORT_POSTER_LOGICAL_WIDTH}px`, height: `${generated.reportType === "yearly" ? REPORT_POSTER_YEARLY_LOGICAL_HEIGHT : REPORT_POSTER_MONTHLY_LOGICAL_HEIGHT}px`, overflow: "hidden", pointerEvents: "none" }}>{renderPoster()}</div>
    </section> : <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center"><FileBarChart2 className="mx-auto text-primary" size={28} /><h2 className="mt-3 text-base font-bold text-text-primary">Generate a report preview</h2><p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">Choose a report type, outlet and period. The poster will use server-authoritative Reporting data only.</p></div>}
  </div>;
}
