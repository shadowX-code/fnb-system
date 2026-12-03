import { AlertTriangle, Layers } from "lucide-react";
import Modal from "../../../../components/feedback/Modal.jsx";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import { formatFactoryDate } from "../../utils/factoryDates.js";
import { packagingTypeLabel, pluralizePackagingType, quantity } from "../../utils/factoryFormatters.js";
import { dispatchAllocationTotal } from "../allocation/finishedGoodBatchAllocationHelpers.js";
import { validDispatchPackQty } from "./finishedGoodDispatchHelpers.js";

function batchTypeLabel(value) {
  if (value === "adjustment") return "Adjustment";
  if (value === "legacy_unallocated") return "Legacy / Unallocated";
  return "Production";
}

export function DispatchAllocationSummary({ item, sku, onEdit, compact = false }) {
  const allocations = item.allocations || [];
  const total = dispatchAllocationTotal(allocations);
  const needsUpdate = Boolean(item.allocation_required) || total !== Number(item.quantity || 0);
  if (compact) {
    const count = allocations.length;
    return <div className="grid min-w-0 justify-items-start gap-1">
      <span className="type-caption text-text-secondary break-words">
        {count === 1 ? allocations[0].batch_no || "1 batch" : count > 1 ? `${count} batches` : item.batch_no || "Not allocated"}
      </span>
      {onEdit && validDispatchPackQty(item.quantity) && <button className="btn-secondary whitespace-nowrap" type="button" onClick={onEdit}>
        <Layers size={14} aria-hidden="true" />
        {item.read_only ? "View Batches" : needsUpdate ? "Allocate Batches" : "Edit Batches"}
      </button>}
    </div>;
  }
  const singleAllocationLabel = allocations.length === 1 && ["adjustment", "legacy_unallocated"].includes(allocations[0].batch_type)
    ? batchTypeLabel(allocations[0].batch_type)
    : allocations[0]?.batch_no || "Batch";
  if (!allocations.length) {
    return (
      <div className="space-y-1">
        <div className="text-xs font-semibold text-text-muted">{item.batch_no ? `${item.batch_no} · Legacy batch reference` : "No allocation"}</div>
        {onEdit && validDispatchPackQty(item.quantity) ? <button className="text-xs font-bold text-primary hover:underline" type="button" onClick={onEdit}>Allocate batches</button> : null}
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-1">
      <div className="text-xs font-bold text-text-primary">{allocations.length === 1 ? `${singleAllocationLabel} · ${quantity(total, pluralizePackagingType(packagingTypeLabel(sku), total))}` : `${allocations.length} Batches · ${quantity(total, pluralizePackagingType(packagingTypeLabel(sku), total))}`}</div>
      {!item.read_only && allocations.length > 1 ? allocations.slice(0, 2).map((allocation) => <div key={allocation.batch_id || allocation.batch_balance_id} className="truncate text-[11px] text-text-secondary">{allocation.batch_no || "Batch"} · {quantity(allocation.quantity)}</div>) : null}
      {allocations.length === 1 && allocations[0].expiry_date ? <div className="text-[11px] text-text-secondary">Expiry {formatFactoryDate(allocations[0].expiry_date)}</div> : null}
      {needsUpdate ? <div className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800"><AlertTriangle size={11} /> Allocation update required</div> : null}
      {onEdit ? <button className="block text-xs font-bold text-primary hover:underline" type="button" onClick={onEdit}>{item.read_only ? "View Batch Allocation" : "Edit Allocation"}</button> : null}
    </div>
  );
}

export function DispatchStockAvailability({ sku, availability, onRetry }) {
  if (!sku) return <div><div className="mt-1 text-sm font-bold text-text-muted">—</div></div>;
  if (!availability || availability.loading) return <div><div className="mt-1 text-xs font-semibold text-text-muted">Loading…</div></div>;
  if (!availability.data || availability.isStale || availability.errorKind) return (
    <div className="space-y-1">

      <div className="text-sm font-bold text-text-muted">—</div>
      {availability.errorKind === "load" && onRetry ? <button className="text-xs font-bold text-primary hover:underline" type="button" onClick={onRetry}>Retry</button> : null}
    </div>
  );
  const allocatable = Number(availability.data.available_to_commit ?? availability.data.allocatable_batch_balance ?? 0);
  const reserved = Number(availability.data.agentship_reserved_quantity || 0);
  const packagingType = pluralizePackagingType(packagingTypeLabel(sku), allocatable);
  return (
    <div className="min-w-0">

      <div className={`mt-1 text-sm font-black ${allocatable > 0 ? "text-emerald-700" : "text-rose-700"}`}>{quantity(allocatable, packagingType)}</div>
      {reserved > 0 && <div className="type-caption text-text-secondary">
        {quantity(reserved)} reserved for Agentship{availability.data.own_reserved_quantity > 0
          && ` (${quantity(availability.data.own_reserved_quantity)} for this dispatch)`}
      </div>}
    </div>
  );
}

export function ReadOnlyBatchAllocationModal({ title = "Batch Allocation", subtitle = "", allocations = [], onClose }) {
  return (
    <Modal title={title} description={subtitle} size="lg" onClose={onClose} footer={<button className="btn-secondary" type="button" onClick={onClose}>Close</button>}>
      <FactoryDataSurface>
        <FactoryTable mobileLayout="stack" rows={allocations}
          rowKey={row => row.id || row.allocation_id || row.batch_id || row.batch_balance_id}
          emptyTitle="No Batch Allocations" emptyDescription="No batch allocation rows are linked to this record."
          columns={[
            { key: "batch", label: "Batch No.", render: row => <div className="break-words">
              <div className="font-semibold">{row.batch_no || batchTypeLabel(row.batch_type)}</div>
              <div className="type-caption text-text-secondary">{batchTypeLabel(row.batch_type)}</div>
            </div> },
            { key: "dates", label: "Batch Dates", render: row => <div className="type-caption">
              <div>Made {formatFactoryDate(row.manufacturing_date)}</div>
              <div>{row.expiry_date ? `Expires ${formatFactoryDate(row.expiry_date)}` : "No Expiry Recorded"}</div>
            </div> },
            { key: "location", label: "Storage", render: row => <div className="break-words">
              {row.storage_location || "—"}
              {row.location_valid === false && <div className="type-caption text-danger">Location unavailable · {row.location_issue}</div>}
            </div> },
            { key: "quantity", label: "Allocated", align: "right", render: row => quantity(row.quantity) },
            { key: "balance", label: "Current Balance", align: "right", render: row => row.current_balance == null ? "—" : quantity(row.current_balance) },
          ]} />
      </FactoryDataSurface>
    </Modal>
  );
}
