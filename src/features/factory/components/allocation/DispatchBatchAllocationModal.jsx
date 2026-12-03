import { useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import AsyncDataSurface from "../../../../components/feedback/AsyncDataSurface.jsx";
import Modal from "../../../../components/feedback/Modal.jsx";
import Badge from "../../../../components/ui/Badge.jsx";
import AdminSummaryGrid from "../../../../components/ui/AdminSummaryGrid.jsx";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import { formatFactoryDate } from "../../utils/factoryDates.js";
import { packSizeText, packagingTypeLabel, pluralizePackagingType, quantity } from "../../utils/factoryFormatters.js";
import { operatorFinishedGoodBatchNo } from "../../utils/factoryReferences.js";

function batchTypeLabel(value) {
  if (value === "adjustment") return "Adjustment";
  if (value === "transfer") return "Transfer";
  if (value === "legacy_unallocated") return "Legacy / Unallocated";
  return "Production";
}

export default function DispatchBatchAllocationModal({ item, sku, batches, unavailableBatches = [], batchAvailable = null, availableToThisLine = null, otherLinesAllocated = 0, loading, error, errorKind = "", isStale = false, autoAllocateOnLoad, allowExpired = false, referenceDate = "", purpose = "dispatch", onRetry, onClose, onApply }) {
  const [quantities, setQuantities] = useState(() => Object.fromEntries((item.allocations || []).map((allocation) => [allocation.batch_id || allocation.batch_balance_id, String(allocation.quantity)])));
  const [manualEditing, setManualEditing] = useState(false);
  const autoAllocatedRef = useRef(false);
  const requiredQty = Number(item.quantity || 0);
  const eligibleBatchIds = new Set(batches.map((batch) => batch.batch_id));
  const eligibleBatchCapacity = batches.reduce((sum, batch) => sum + Number(batch.available_qty || 0), 0);
  const explicitBatchAvailable = batchAvailable != null && Number.isFinite(Number(batchAvailable));
  const explicitAvailableToThisLine = availableToThisLine != null && Number.isFinite(Number(availableToThisLine));
  const resolvedBatchAvailable = Math.max(explicitBatchAvailable ? Number(batchAvailable) : eligibleBatchCapacity, 0);
  const resolvedAvailableToThisLine = Math.max(
    explicitAvailableToThisLine
      ? Number(availableToThisLine)
      : explicitBatchAvailable
        ? resolvedBatchAvailable
        : eligibleBatchCapacity,
    0,
  );
  const staleAllocationKeys = Object.entries(quantities).filter(([batchId, value]) => value !== "" && !eligibleBatchIds.has(batchId));
  const allocatedQty = Object.entries(quantities).reduce((sum, [batchId, value]) => eligibleBatchIds.has(batchId) ? sum + Number(value || 0) : sum, 0);
  const shortage = Math.max(requiredQty - resolvedAvailableToThisLine, 0);
  const hasProvisionalReservations = batches.some((batch) => Number(batch.provisional_qty || 0) > 0);
  const invalidQuantity = Object.values(quantities).some((value) => value !== "" && (!Number.isInteger(Number(value)) || Number(value) < 0));
  const exceedsAvailability = batches.some((batch) => Number(quantities[batch.batch_id] || 0) > Number(batch.available_qty || 0));
  const isStockCheck = purpose === "stock-check";
  // Stock Check uses the current availability result; saved flags cannot veto an eligible batch.
  const invalidLocationAllocations = isStockCheck ? [] : (item.allocations || []).filter((allocation) => (
    allocation.location_valid === false && Number(quantities[allocation.batch_id || allocation.batch_balance_id] || 0) > 0
  ));
  const hasCurrentAvailability = !loading && !error && !isStale;
  const canApply = hasCurrentAvailability
    && Number.isInteger(requiredQty) && requiredQty > 0
    && requiredQty <= resolvedAvailableToThisLine
    && allocatedQty === requiredQty
    && !staleAllocationKeys.length
    && !invalidQuantity
    && !exceedsAvailability
    && !invalidLocationAllocations.length;
  const isExpired = (batch) => Boolean(referenceDate && batch.expiry_date && batch.expiry_date < referenceDate);

  function autoAllocate() {
    let remaining = requiredQty;
    const next = {};
    batches.forEach((batch) => {
      const allocation = Math.min(remaining, Math.floor(Number(batch.available_qty || 0)));
      if (allocation > 0) next[batch.batch_id] = String(allocation);
      remaining -= allocation;
    });
    setQuantities(next);
  }

  useEffect(() => {
    if (!autoAllocateOnLoad || loading || error || autoAllocatedRef.current) return;
    autoAllocatedRef.current = true;
    autoAllocate();
  }, [autoAllocateOnLoad, batches, error, loading]);

  function applyAllocation() {
    if (!canApply) return;
    onApply(batches.flatMap((batch) => {
      const allocationQty = Number(quantities[batch.batch_id] || 0);
      return allocationQty > 0 ? [{ ...batch, quantity: allocationQty }] : [];
    }));
  }

  const allocationInput = batch => <input className="control w-full min-w-0" type="number" min="0" step="1"
    aria-label={`${isStockCheck ? "Reduction Qty" : "Allocate Qty"} for ${operatorFinishedGoodBatchNo(batch)}`}
    value={quantities[batch.batch_id] || ""}
    onChange={event => setQuantities(current => ({ ...current, [batch.batch_id]: event.target.value }))} />;
  const columns = [
    { key: "batch", label: "Batch No.", render: batch => <div className="flex min-w-0 flex-wrap items-center gap-1.5 break-words">
      <span className="font-semibold">{operatorFinishedGoodBatchNo(batch)}</span>
      <Badge tone={batch.batch_type === "legacy_unallocated" ? "warning" : "neutral"}>{batchTypeLabel(batch.batch_type)}</Badge>
      {isExpired(batch) && <Badge tone="danger">Expired</Badge>}
    </div> },
    ...(!isStockCheck ? [
      { key: "manufacturing", label: "Manufactured", render: batch => formatFactoryDate(batch.manufacturing_date) },
      { key: "expiry", label: "Expiry", render: batch => batch.expiry_date ? formatFactoryDate(batch.expiry_date) : <span className="text-warning">No Expiry Recorded</span> },
      { key: "location", label: "Storage Location", render: batch => <div className="break-words">
        <div>{batch.storage_location || "—"}</div><div className="type-caption text-text-secondary">{batch.storage_location_type || "—"}</div>
      </div> },
    ] : []),
    { key: "available", label: isStockCheck ? "Current Qty" : "Available Qty", align: "right", render: batch =>
      quantity(batch.available_qty, pluralizePackagingType(packagingTypeLabel(sku), batch.available_qty)) },
    { key: "allocated", label: isStockCheck ? "Reduction Qty" : "Allocate Qty", className: "w-28", render: batch =>
      isStockCheck && !manualEditing ? <span className="font-semibold text-danger">-{Number(quantities[batch.batch_id] || 0)} Packs</span> : allocationInput(batch) },
    ...(isStockCheck ? [{ key: "remaining", label: "Remaining Qty", align: "right", render: batch =>
      quantity(Number(batch.available_qty || 0) - Number(quantities[batch.batch_id] || 0), "Packs") }] : []),
  ];

  return (
    <Modal
      title={isStockCheck ? "Suggested Batch Resolution (FEFO)" : "Batch Allocation"}
      description={[sku?.product_family_name || sku?.product_name_en || sku?.product_name, sku?.product_code, sku?.variant_name || packSizeText(sku)].filter(Boolean).join(" · ")}
      size="xl"
      onClose={onClose}
      footer={(
        <>
          <button className="btn-secondary" type="button" onClick={onClose}>Cancel</button>
          <button className="btn-primary" type="button" disabled={!canApply} onClick={applyAllocation}>{isStockCheck ? "Accept Suggested Resolution" : "Apply Allocation"}</button>
        </>
      )}
    >
      <div className="space-y-4">
        <AdminSummaryGrid variant="compact" mobileColumns={3} ariaLabel="Allocation summary" items={[
          [isStockCheck ? "Missing Qty" : "Required Qty", requiredQty],
          [isStockCheck ? "Resolved Qty" : "Allocated Qty", allocatedQty],
          ["Stock Available", resolvedAvailableToThisLine],
        ].map(([label, value]) => ({ label, wrapLabel: true, valueClassName: "type-title font-bold", value: quantity(value, pluralizePackagingType(packagingTypeLabel(sku), value)) }))} />
        {otherLinesAllocated > 0 || hasProvisionalReservations ? <div className="text-xs font-semibold text-text-secondary">Availability considers other active Draft Dispatches.</div> : null}

        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" type="button" disabled={loading || !batches.length} onClick={autoAllocate}><RefreshCw size={14} /> Auto Allocate FEFO</button>
          {isStockCheck ? <button className="btn-secondary" type="button" disabled={loading} onClick={() => {
            if (manualEditing) autoAllocate();
            setManualEditing((current) => !current);
          }}>{manualEditing ? "Use Suggested Values" : "Edit Manually"}</button> : null}
          <button className="btn-secondary" type="button" disabled={loading} onClick={() => setQuantities({})}>Clear Allocation</button>
        </div>

        {unavailableBatches.length > 0 && <div className="rounded-control border border-border px-3 py-2 type-caption font-semibold text-text-secondary">{unavailableBatches.length} batch balance{unavailableBatches.length === 1 ? " is" : "s are"} excluded: {[...new Set(unavailableBatches.map((batch) => batch.exclusion_reason).filter(Boolean))].join(" · ") || "Storage or reconciliation metadata unavailable"}.</div>}

        {error && <AsyncDataSurface error={error} onRetry={errorKind === "load" ? onRetry : undefined} />}
        {!loading && isStale ? <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-800"><div>Unable to load the latest batch availability. Showing the last successfully loaded results.</div><button className="mt-2 underline" type="button" onClick={onRetry}>Retry</button></div> : null}
        {hasCurrentAvailability && staleAllocationKeys.length ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">One or more selected batches are no longer available. Please reallocate.</div> : null}
        {hasCurrentAvailability && invalidLocationAllocations.length ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            <div className="font-bold">This batch is not available from an active Finished Goods location.</div>
            <div className="mt-1 text-xs">Clear or auto-allocate again before applying.</div>
          </div>
        ) : null}
        {!error && <FactoryDataSurface>
          {loading && !batches.length
            ? <p role="status" className="p-4 type-body-sm text-text-secondary">Loading available batches...</p>
            : <FactoryTable mobileLayout="stack" columns={columns} rowKey={batch => batch.batch_id} rows={batches}
              loading={loading} emptyTitle="No Available Batches"
              emptyDescription={allowExpired ? "No active Finished Goods batches have available pack balance." : "No active, unexpired Finished Goods batches have available pack balance."} />}
        </FactoryDataSurface>}

        {hasCurrentAvailability && shortage > 0 ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">Only {quantity(resolvedAvailableToThisLine, pluralizePackagingType(packagingTypeLabel(sku), resolvedAvailableToThisLine).toLowerCase())} {resolvedAvailableToThisLine === 1 ? "is" : "are"} available. {isStockCheck ? "Review batch reconciliation before submitting." : "Review stock availability before continuing."}</div> : null}
        {hasCurrentAvailability && shortage === 0 && allocatedQty !== requiredQty ? <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">Allocate exactly {quantity(requiredQty, pluralizePackagingType(packagingTypeLabel(sku), requiredQty))} before applying.</div> : null}
        {hasCurrentAvailability && shortage === 0 && exceedsAvailability ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">One or more selected batches exceed the available quantity. Please reallocate.</div> : null}
      </div>
    </Modal>
  );
}
