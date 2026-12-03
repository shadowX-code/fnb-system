import { useState } from "react";
import { factoryService } from "../../../services/factoryService.js";
import BatchDateEvidenceFields from "../components/BatchDateEvidenceFields.jsx";
import EmptyState from "../../../components/feedback/EmptyState.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import Card from "../../../components/ui/Card.jsx";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import useFactoryNavigation from "../hooks/useFactoryNavigation.js";
import { formatFactoryDate, formatFactoryDateTime } from "../utils/factoryDates.js";
import { traceBatchNo, traceLocationStatus, tracePackQuantity, traceSignedPackQuantity, traceTimeline } from "../utils/batchTraceability.js";

function batchTypeLabel(value) { if (value === "adjustment") return "Adjustment"; if (value === "transfer") return "Transfer"; if (value === "legacy_unallocated") return "Legacy / Unallocated"; return "Production"; }
function packSizeText(batch) { return Number(batch?.pack_size_qty || 0) > 0 ? `${batch.pack_size_qty} ${batch.pack_size_uom || ""}`.trim() : ""; }
function qcStatusLabel(value) { const normalized = String(value || "").trim().toLowerCase(); if (["pass", "passed"].includes(normalized)) return "QC Passed"; if (["fail", "failed"].includes(normalized)) return "QC Failed"; if (["pending", "incomplete", "in_progress"].includes(normalized)) return "QC Incomplete"; if (["no qc", "no qc required", "not required"].includes(normalized)) return "No QC Required"; return value || "—"; }
function exactUsageQuantity(row) { return row.used_qty === null || row.used_qty === undefined ? "—" : [String(row.used_qty), row.used_uom].filter(Boolean).join(" "); }

function RawMaterialUsage({ rows, available }) {
  if (!available) return <div className="rounded-lg border border-border bg-surface px-4 py-3 text-sm font-semibold text-text-secondary">Batch allocation unavailable for this historical production</div>;
  return <FactoryDataSurface><FactoryTable columns={[
    { key: "raw_material", label: "Raw Material", render: (row) => <div><div className="font-semibold text-text-primary">{row.raw_material_name || "—"}</div>{row.raw_material_code ? <div className="text-xs text-text-secondary">{row.raw_material_code}</div> : null}</div> },
    { key: "batch_no", label: "Batch No.", render: (row) => row.batch_no || "—" },
    { key: "used_qty", label: "Used Qty", align: "right", render: (row) => <span className="font-semibold text-text-primary">{exactUsageQuantity(row)}</span> },
    { key: "receiving", label: "Receiving", render: (row) => <div><div className="font-semibold text-text-primary">{row.receiving_no || "—"}</div>{row.receiving_date ? <div className="text-xs text-text-secondary">{formatFactoryDate(row.receiving_date)}</div> : null}</div> },
    { key: "supplier_name", label: "Supplier", render: (row) => row.supplier_name || "—" },
    { key: "storage", label: "Storage", render: (row) => <div><div className="font-semibold text-text-primary">{row.storage_location_name || "—"}</div>{row.storage_location_type ? <div className="text-xs text-text-secondary">{row.storage_location_type}</div> : null}</div> },
  ]} rows={rows} emptyTitle="Batch allocation unavailable for this historical production" /></FactoryDataSurface>;
}

export default function FinishedGoodBatchTraceabilityModal({ batch, loading = false, error = "", onRetry, onDatesSaved, canViewStockChecks = false, onClose }) {
  const { openingBatchTraceabilityDispatchId, openBatchTraceabilityDispatch, openAuditReference, auditReferenceLoading } = useFactoryNavigation();
  const [dates, setDates] = useState(null);
  const [dateBusy, setDateBusy] = useState(false);
  const [dateError, setDateError] = useState("");
  const canOpenStockCheck = canViewStockChecks && openAuditReference;
  async function saveDates() {
    if (!dates || dateBusy || !(dates.manufacturing || dates.expiry) || !dates.evidence.trim()) return;
    setDateBusy(true);
    setDateError("");
    try {
      await factoryService.correctFinishedGoodBatchDates(batch.batch_balance_id || batch.id, dates);
      setDates(null);
      (onDatesSaved || onRetry)?.();
    } catch (cause) {
      setDateError(cause.message || "Unable to record the verified dates.");
    } finally {
      setDateBusy(false);
    }
  }
  const dispatches = Array.isArray(batch.dispatch_allocations) ? batch.dispatch_allocations : [];
  const diagnostics = Array.isArray(batch.diagnostics) ? batch.diagnostics : [];
  const positiveAdjustmentEvents = Array.isArray(batch.positive_adjustment_events) ? batch.positive_adjustment_events : [];
  const stockCheckAdjustments = Array.isArray(batch.stock_check_adjustments) ? batch.stock_check_adjustments : [];
  const rawMaterialUsage = Array.isArray(batch.raw_material_usage) ? batch.raw_material_usage : [];
  const sourceType = String(batch.batch_type || "").toLowerCase(); const isProduction = sourceType === "production"; const isAdjustment = sourceType === "adjustment";
  const locationStatus = traceLocationStatus(batch); const packagingSku = [batch.packaging_sku_code, packSizeText(batch)].filter(Boolean).join(" · ") || "—";
  const diagnosticNote = diagnostics.map((diagnostic) => diagnostic.message).filter(Boolean).join(" ") || batch.source_reason || "Metadata unavailable";
  const timeline = traceTimeline(batch, dispatches, positiveAdjustmentEvents, stockCheckAdjustments);
  const adjustments = positiveAdjustmentEvents.filter(event => !event.opening).reduce((sum, event) => sum + Number(event.quantity), 0)
    - stockCheckAdjustments.reduce((sum, event) => sum + Number(event.quantity), 0);
  const transfers = (batch.transfer_events || []).filter(event => !event.opening).reduce((sum, event) => sum + Number(event.quantity), 0);
  const returns = (batch.return_events || []).reduce((sum, event) => sum + Number(event.quantity), 0);
  const reconciled = Number(batch.original_qty) + adjustments + transfers + returns - Number(batch.completed_dispatch_qty);
  const quantitySummary = [
    ["Opening", batch.original_qty, false], ["Net Stock Check Adjustments", adjustments, true],
    ["Net Transfers After Opening", transfers, true], ["Net Dispatches", -Number(batch.completed_dispatch_qty), true],
    ["Restocked Returns", returns, true], ["Remaining", batch.current_balance, false],
  ];
  const sourceDetails = isProduction ? [["Job Order", batch.job_order_no || "—"], ["Operator", batch.operator_name || "—"], ["Production SOP", [batch.sop_name, batch.sop_version].filter(Boolean).join(" · ") || "—"], ["Recipe Version", batch.recipe_version || "—"], ["QC Status", batch.qc_status ? qcStatusLabel(batch.qc_status) : "—"]] : isAdjustment ? (positiveAdjustmentEvents.length === 1 && Number(batch.adjustment_carried_forward_qty || 0) === 0 ? [["Stock Check Reference", batch.stock_check_reference || "—"], ["Adjustment Reason", batch.adjustment_reason || "—"], ["Approved By", batch.adjustment_approved_by || "—"], ["Adjustment Date", formatFactoryDateTime(batch.adjustment_date)]] : [["Adjustment Events", positiveAdjustmentEvents.length.toLocaleString("en-MY")], ["Source Detail", Number(batch.adjustment_carried_forward_qty || 0) > 0 ? "Historical metadata unavailable" : "See Batch Timeline"]]) : [["Reconciliation Status", <Badge tone={batch.reconciliation_status === "reconciled" ? "success" : "warning"}>{String(batch.reconciliation_status || "unavailable").replace(/_/g, " ")}</Badge>], ["Diagnostic Note", diagnosticNote]];
  return <Modal title="Batch Traceability" description={[traceBatchNo(batch), batchTypeLabel(batch.batch_type), batch.packaging_sku_code].filter(Boolean).join(" · ")} size="xl" onClose={onClose} footer={<button className="btn-secondary" type="button" onClick={onClose}>Close</button>}><div className="space-y-5">{loading ? <div className="rounded-lg border border-border bg-slate-50 px-4 py-3 text-sm font-semibold text-text-secondary">Loading the latest batch details...</div> : null}{error ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900"><span>{error}</span><button className="btn-secondary px-3 py-1.5 text-xs" type="button" onClick={onRetry}>Retry</button></div> : null}<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Batch Type", batchTypeLabel(batch.batch_type)], ["Opening Qty", tracePackQuantity(batch.original_qty)], ["Dispatched Qty", tracePackQuantity(batch.completed_dispatch_qty)], ["Remaining Qty", tracePackQuantity(batch.current_balance)]].map(([label, value]) => <div key={label} className="rounded-xl border border-border bg-slate-50 p-3"><div className="text-[10.5px] font-semibold text-text-muted">{label}</div><div className="mt-1 font-black text-text-primary">{value}</div></div>)}</div><div className="grid gap-4 lg:grid-cols-2"><Card title="Batch Information"><div className="grid gap-3 p-4 text-sm sm:grid-cols-2"><div><div className="text-xs font-semibold text-text-muted">Finished Good</div><div className="font-bold text-text-primary">{batch.finished_good_name || "—"}</div>{batch.finished_good_name_cn ? <div className="mt-0.5 text-xs font-semibold text-text-secondary">{batch.finished_good_name_cn}</div> : null}</div><div><div className="text-xs font-semibold text-text-muted">Packaging SKU</div><div className="font-bold text-text-primary">{packagingSku}</div></div><div><div className="text-xs font-semibold text-text-muted">Manufacturing Date</div><div className="font-bold text-text-primary">{batch.manufacturing_date ? formatFactoryDate(batch.manufacturing_date) : "Unknown"}</div></div><div><div className="text-xs font-semibold text-text-muted">Expiry Date</div><div className="font-bold text-text-primary">{batch.expiry_date ? formatFactoryDate(batch.expiry_date) : <Badge tone="warning">Missing expiry</Badge>}</div></div><div><div className="text-xs font-semibold text-text-muted">Storage Location</div><div className="font-bold text-text-primary">{batch.storage_location_name || "—"}</div>{batch.storage_location_type ? <div className="mt-0.5 text-xs font-semibold text-text-secondary">{batch.storage_location_type}</div> : null}</div><div><div className="text-xs font-semibold text-text-muted">Location Status</div><div className="mt-1"><Badge tone={locationStatus.tone}>{locationStatus.label}</Badge></div></div></div>
    {!batch.expiry_date && <p className="px-4 pb-3 type-caption text-text-secondary">This batch remains on hand, but it is not eligible for Consignment without a verified expiry date.</p>}
    {batch.date_evidence && <p className="break-words px-4 pb-3 type-caption text-text-secondary">Latest date evidence · {batch.date_evidence}</p>}
    {batch.can_correct_dates && (onDatesSaved || onRetry) && !loading && <div className="space-y-3 border-t border-border p-4">
      {!dates ? <button className="btn-secondary" type="button" onClick={() => { setDateError(""); setDates({ manufacturing: "", expiry: "", evidence: "" }); }}>Record Verified Dates</button>
        : <>
          <BatchDateEvidenceFields value={dates} onChange={setDates} missingManufacturing={!batch.manufacturing_date} missingExpiry={!batch.expiry_date} disabled={dateBusy} />
          {dateError && <p role="alert" className="type-body-sm text-danger">{dateError}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" type="button" disabled={dateBusy} onClick={() => setDates(null)}>Cancel</button>
            <button className="btn-primary" type="button" disabled={dateBusy || !(dates.manufacturing || dates.expiry) || !dates.evidence.trim()} onClick={saveDates}>{dateBusy ? "Saving…" : "Save Verified Dates"}</button>
          </div>
        </>}
    </div>}
    </Card><Card title={isProduction ? "Production Source" : isAdjustment ? "Stock Check Adjustment Source" : "Legacy Reconciliation Source"}><div className="grid gap-3 p-4 text-sm sm:grid-cols-2">{sourceDetails.map(([label, value]) => <div key={label} className={label === "Diagnostic Note" ? "sm:col-span-2" : ""}><div className="text-xs font-semibold text-text-muted">{label}</div><div className="font-bold text-text-primary">{value}</div></div>)}</div></Card></div>{isProduction ? <section className="space-y-2"><div className="text-sm font-bold text-text-primary">Raw Material Usage</div><RawMaterialUsage rows={rawMaterialUsage} available={batch.raw_material_usage_available} /></section> : null}<Card title="Quantity Reconciliation"><div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">{quantitySummary.map(([label, value, signed]) => <div key={label}>
      <div className="text-xs font-semibold text-text-muted">{label}</div>
      <div className="font-black text-text-primary">{loading && signed ? "…" : signed && value ? traceSignedPackQuantity(value) : tracePackQuantity(value)}</div>
    </div>)}</div>
    {!loading && !error && Math.abs(reconciled - Number(batch.current_balance)) > 0.0001 && <p className="px-4 pb-3 type-caption text-warning">The saved history does not fully explain this balance. Review the source records before making corrections.</p>}
    </Card><Card title="Dispatch History"><div className="p-4">{dispatches.length ? <FactoryTable columns={[{ key: "dispatch_no", label: "Dispatch No.", render: (row) => row.dispatch_id && openBatchTraceabilityDispatch ? <button className="font-bold text-primary underline decoration-dotted underline-offset-4 hover:text-emerald-800 disabled:cursor-wait disabled:opacity-60" type="button" disabled={openingBatchTraceabilityDispatchId === row.dispatch_id} onClick={() => openBatchTraceabilityDispatch(row)}>{openingBatchTraceabilityDispatchId === row.dispatch_id ? "Opening..." : row.dispatch_no || "—"}</button> : row.dispatch_no || "—" }, { key: "customer", label: "Customer", render: (row) => row.customer || "—" }, { key: "date", label: "Date", render: (row) => formatFactoryDate(row.dispatch_date) }, { key: "quantity", label: "Qty", render: (row) => <span className="font-bold text-text-primary">{tracePackQuantity(row.quantity)}</span> }, { key: "status", label: "Status", render: row => row.dispatch_status === "reversed" ? <Badge tone="neutral">Reversed</Badge> : <Badge tone="success">Completed</Badge> }]} rows={dispatches} /> : <EmptyState title="No Completed Dispatches" description="This batch has not been allocated to a completed Dispatch." />}</div></Card><Card title="Batch Timeline"><div className="divide-y divide-border p-4">{timeline.map((event) => <div key={event.id} className="grid gap-2 py-3 text-sm sm:grid-cols-[150px_minmax(150px,1fr)_minmax(120px,1fr)_110px_130px] sm:items-center"><div className="text-xs font-semibold text-text-secondary">{event.date ? (event.dateOnly ? formatFactoryDate(event.date) : formatFactoryDateTime(event.date)) : event.type === "Current Remaining Balance" ? "Now" : "Date unavailable"}</div><div className="font-bold text-text-primary">{event.type}</div><div className="font-semibold text-text-secondary">{event.stockCheckId && canOpenStockCheck
      ? <button className="font-semibold text-primary underline decoration-dotted underline-offset-4" type="button" disabled={auditReferenceLoading === event.id}
          onClick={() => openAuditReference({ id: event.id, reference_id: event.stockCheckId, reference_type: "product_stock_check" })}>{event.reference}</button>
      : event.reference}</div><div className="font-bold text-text-primary">{event.quantity == null ? "—" : traceSignedPackQuantity(event.quantity)}</div><div className="text-xs font-semibold text-text-secondary">{event.balance == null ? null : `Balance ${tracePackQuantity(event.balance)}`}</div></div>)}</div></Card></div></Modal>;
}
