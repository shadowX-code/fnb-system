import { formatFactoryBatchNo, quantity, signedQuantity } from "./factoryFormatters.js";

export function traceBatchNo(batch) {
  const sourceType = String(batch?.batch_type || batch?.source_type || "").toLowerCase();
  if (sourceType === "production") return formatFactoryBatchNo(batch.batch_no);
  // Reconciliation batches are canonical, source-linked batch records. Show
  // their ADJ reference without presenting them as Production evidence.
  return sourceType && !["adjustment", "transfer"].includes(sourceType) ? "—" : batch?.batch_no || "—";
}

export function tracePackQuantity(value) { return quantity(value, Number(value || 0) === 1 ? "Pack" : "Packs"); }
export function traceSignedPackQuantity(value) { return signedQuantity(value, Number(Math.abs(value || 0)) === 1 ? "Pack" : "Packs"); }

export function traceLocationStatus(batch) {
  const state = String(batch?.storage_location_status || "").toLowerCase();
  if (!batch?.storage_location_id && !batch?.storage_location_name) return { label: "Unavailable", tone: "warning" };
  if (state === "active") return { label: "Active", tone: "success" };
  if (["archived", "inactive"].includes(state)) return { label: "Archived", tone: "neutral" };
  return { label: "Unavailable", tone: "warning" };
}

export function traceTimeline(batch, dispatches, positiveAdjustmentEvents, stockCheckAdjustments) {
  const sourceType = String(batch?.batch_type || "").toLowerCase();
  const isProduction = sourceType === "production";
  const isAdjustment = sourceType === "adjustment";
  const timeline = [
    ...(isProduction ? [{ id: `opening-${batch.id}`, date: batch.source_event_at || batch.manufacturing_date || batch.created_at, dateOnly: !batch.source_event_at, type: "Production Opening", reference: batch.job_order_no || "—", quantity: Number(batch.original_qty || 0), balance: Number(batch.original_qty || 0), order: 0 }] : []),
    ...positiveAdjustmentEvents.map((adjustment) => ({ id: `positive-adjustment-${adjustment.event_id}`, date: adjustment.adjustment_date, dateOnly: false,
      type: adjustment.opening ? "Opening Stock Check" : "Stock Check Increase", reference: adjustment.stock_check_reference || "—",
      stockCheckId: adjustment.stock_check_id, quantity: Number(adjustment.quantity || 0), balance: null, order: 0 })),
    ...(isAdjustment && Number(batch.adjustment_carried_forward_qty || 0) > 0 ? [{ id: `adjustment-carried-${batch.id}`, date: "", type: "Adjustment balance carried forward", reference: "—", quantity: Number(batch.adjustment_carried_forward_qty), balance: null, order: 0 }] : []),
    ...(!isProduction && !isAdjustment && sourceType !== "transfer" ? [{ id: `legacy-carried-${batch.id}`, date: "", type: "Legacy balance carried forward", reference: batch.source_reference || "—", quantity: Number(batch.original_qty || 0), balance: null, order: 0 }] : []),
    ...(batch.transfer_events || []).map((transfer) => ({ id: transfer.id, date: transfer.date, dateOnly: true,
      type: transfer.opening ? "Opening Transfer In" : Number(transfer.quantity) < 0 ? "Transfer Out" : "Transfer In",
      reference: transfer.reference, quantity: Number(transfer.quantity), order: 1 })),
    ...dispatches.flatMap((dispatch) => [
      { id: `dispatch-${dispatch.allocation_id}`, date: dispatch.dispatch_date, dateOnly: true, type: "Dispatch",
        reference: dispatch.dispatch_no || "—", quantity: -Number(dispatch.quantity || 0), order: 1 },
      ...(dispatch.dispatch_status === "reversed" ? [{ id: `reversal-${dispatch.allocation_id}`, date: dispatch.reversed_at,
        type: "Dispatch Reversal", reference: dispatch.dispatch_no || "—", quantity: Number(dispatch.quantity || 0), order: 2 }] : []),
    ]),
    ...(batch.return_events || []).map((returned) => ({ id: returned.id, date: returned.date, dateOnly: true, type: "Stock Returned",
      reference: returned.reference, quantity: Number(returned.quantity), order: 2 })),
    ...stockCheckAdjustments.map((adjustment) => ({ id: `stock-check-${adjustment.adjustment_id}`, date: adjustment.adjustment_date, dateOnly: false, type: "Stock Check Adjustment", reference: adjustment.stock_check_reference || "—", stockCheckId: adjustment.stock_check_id, quantity: -Number(adjustment.quantity || 0), balance: null, order: 2 })),
  ].sort((left, right) => new Date(left.date || 0).getTime() - new Date(right.date || 0).getTime() || left.order - right.order || String(left.id).localeCompare(String(right.id)));
  timeline.push({ id: `current-${batch.id}`, date: "", type: "Current Remaining Balance", reference: traceBatchNo(batch), quantity: null, balance: Number(batch.current_balance || 0) });
  return timeline;
}
