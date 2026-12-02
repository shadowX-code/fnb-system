import { useEffect, useRef, useState } from "react";
import { ClipboardList, Plus, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import Modal from "../../../../components/feedback/Modal.jsx";
import Badge from "../../../../components/ui/Badge.jsx";
import { AdminDetailGrid } from "../../../../components/layout/AdminSettingsSection.jsx";
import DashboardSection from "../../../../components/layout/DashboardSection.jsx";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import Field from "../../../../components/forms/AdminFormField.jsx";
import FactoryBulkSelectionModal, { inputClass } from "../FactoryBulkSelectionModal.jsx";
import FeedXDatePicker from "../FeedXDatePicker.jsx";
import SearchableSelect from "../SearchableSelect.jsx";
import { factoryService, strictDateValue } from "../../../../services/factoryService.js";
import { malaysiaBusinessDateInput, formatFactoryDate } from "../../utils/factoryDates.js";
import { dispatchLineBaseEquivalentLabel, dispatchTotalLabel, finishedGoodLabel, packSizeText, packagingTypeLabel, pluralizePackagingType, quantity, skuBalanceLabel } from "../../utils/factoryFormatters.js";
import { isFactoryPermissionError } from "../../utils/factoryPermissions.js";
import { jobStatusLabel } from "../../utils/factoryStatus.js";
import DispatchBatchAllocationModal from "../allocation/DispatchBatchAllocationModal.jsx";
import { DispatchAllocationSummary, DispatchStockAvailability, ReadOnlyBatchAllocationModal } from "./DispatchAllocationPresentation.jsx";
import { createFinishedGoodDispatchRequestId, factoryActivityDateTime, finishedGoodDispatchOperatorError, validDispatchPackQty } from "./finishedGoodDispatchHelpers.js";
import { dispatchAllocationTotal } from "../allocation/finishedGoodBatchAllocationHelpers.js";
import { focusVisibleFactoryRowField } from "../../utils/factoryDom.js";

export default function FinishedGoodDispatchModal({ initialValue, finishedGoods = [], customers = [], onClose, onSave, onComplete, onReverse, embedded = false, mode = "edit", closeRequestNonce = 0 }) {
  const makeItem = (overrides = {}) => ({ row_id: Math.random().toString(36).slice(2), finished_good_id: "", quantity: "", batch_no: "", remarks: "", allocations: [], allocation_prompted: false, allocation_required: false, ...overrides });
  const [form, setForm] = useState(() => ({
    dispatch_date: malaysiaBusinessDateInput(),
    customer_id: "",
    customer_name: "",
    reference_no: "",
    status: "draft",
    remarks: "",
    ...initialValue,
    completion_request_id: initialValue?.completion_request_id || createFinishedGoodDispatchRequestId(),
    items: initialValue?.items?.length ? initialValue.items.map((item) => ({ ...item, allocations: item.allocations || [], allocation_prompted: Boolean(item.allocations?.length), allocation_required: dispatchAllocationTotal(item.allocations) !== Number(item.quantity || 0), row_id: item.id || Math.random().toString(36).slice(2) })) : [makeItem()],
  }));
  const [submittingAction, setSubmittingAction] = useState("");
  const [error, setError] = useState("");
  const [allocationEditor, setAllocationEditor] = useState(null);
  const [viewAllocation, setViewAllocation] = useState(null);
  const [dispatchBulkSelectOpen, setDispatchBulkSelectOpen] = useState(false);
  const [dispatchNoPreviewState, setDispatchNoPreviewState] = useState(() => ({ value: initialValue?.dispatch_no || "", loading: !initialValue?.dispatch_no, error: "" }));
  const [dispatchNoPreviewRetry, setDispatchNoPreviewRetry] = useState(0);
  const [batchAvailabilityBySku, setBatchAvailabilityBySku] = useState({});
  const [formDirty, setFormDirty] = useState(false);
  const [discardPrompt, setDiscardPrompt] = useState(false);
  const [reversePrompt, setReversePrompt] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
  const batchAvailabilityRequestRef = useRef({});
  const dispatchNoPreviewRequestRef = useRef(0);
  const submissionRef = useRef(false);
  const closeRequestNonceRef = useRef(closeRequestNonce);
  const isViewMode = mode === "view" || (Boolean(initialValue?.id) && initialValue.status !== "draft");
  const isReadOnly = isViewMode;
  const saving = Boolean(submittingAction);
  const dispatchNoDisplay = form.dispatch_no || dispatchNoPreviewState.value || (dispatchNoPreviewState.loading ? "Loading preview..." : isReadOnly ? "—" : "Preview unavailable");
  const activeSkus = finishedGoods.filter((sku) => sku.status === "active" || form.items.some((item) => item.finished_good_id === sku.id));
  const activeCustomers = customers.filter((customer) => customer.status === "active" || customer.id === form.customer_id);
  const customerOptions = activeCustomers.map((customer) => ({
    value: customer.id,
    label: customer.customer_name,
    helper: [customer.customer_code, customer.customer_type, customer.phone].filter(Boolean).join(" · ") || customer.status,
  }));
  const skuOptions = activeSkus.map((sku) => ({
    value: sku.id,
    label: [sku.product_code || "No SKU", sku.product_family_name || sku.product_name_en || sku.product_name, sku.variant_name || packSizeText(sku)].filter(Boolean).join(" · "),
    helper: `Total stock ${skuBalanceLabel(sku)} · ${packSizeText(sku) || "No pack size"}`,
  }));
  const dispatchBulkItems = finishedGoods.map((sku) => ({
    id: sku.id,
    primary: finishedGoodLabel(sku) || "Finished Good",
    secondary: sku.product_family_name_cn || sku.product_name_cn || "",
    code: [sku.product_code || "No SKU", packSizeText(sku) || packagingTypeLabel(sku)].filter(Boolean).join(" · "),
    meta: `Current stock ${skuBalanceLabel(sku)}`,
    category: sku.category || "",
    disabled: sku.status !== "active",
    statusLabel: sku.status === "active" ? "Active" : jobStatusLabel(sku.status),
    source: sku,
  }));

  const selectedSkuSignature = Array.from(new Set(form.items.map((item) => item.finished_good_id).filter(Boolean))).sort().join("|");

  useEffect(() => {
    if (dispatchBulkSelectOpen && !finishedGoods.length) setDispatchBulkSelectOpen(false);
  }, [dispatchBulkSelectOpen, finishedGoods.length]);

  useEffect(() => {
    const requestId = dispatchNoPreviewRequestRef.current + 1;
    dispatchNoPreviewRequestRef.current = requestId;
    if (form.dispatch_no) {
      setDispatchNoPreviewState({ value: form.dispatch_no, loading: false, error: "" });
      return undefined;
    }
    if (isReadOnly || !form.dispatch_date) {
      setDispatchNoPreviewState({ value: "", loading: false, error: "" });
      return undefined;
    }

    setDispatchNoPreviewState({ value: "", loading: true, error: "" });
    factoryService.getFinishedGoodDispatchNoPreview(form.dispatch_date)
      .then((value) => {
        if (dispatchNoPreviewRequestRef.current !== requestId) return;
        setDispatchNoPreviewState({ value, loading: false, error: value ? "" : "Unable to load preview." });
      })
      .catch((previewError) => {
        if (dispatchNoPreviewRequestRef.current !== requestId) return;
        console.error("[Factory] Unable to load Dispatch number preview.", previewError);
        setDispatchNoPreviewState({
          value: "",
          loading: false,
          error: isFactoryPermissionError(previewError) ? "Preview hidden by your current role." : "Unable to load preview.",
        });
      });

    return () => {
      if (dispatchNoPreviewRequestRef.current === requestId) dispatchNoPreviewRequestRef.current += 1;
    };
  }, [dispatchNoPreviewRetry, form.dispatch_date, form.dispatch_no, isReadOnly]);

  async function loadBatchAvailability(finishedGoodId) {
    if (!finishedGoodId) return null;
    const requestId = Number(batchAvailabilityRequestRef.current[finishedGoodId] || 0) + 1;
    batchAvailabilityRequestRef.current[finishedGoodId] = requestId;
    setBatchAvailabilityBySku((current) => ({
      ...current,
      [finishedGoodId]: { ...current[finishedGoodId], loading: true, errorKind: "", operatorMessage: "", dispatchDate: form.dispatch_date },
    }));
    try {
      const data = await factoryService.getFinishedGoodBatchAvailability({
        finishedGoodId,
        dispatchId: form.id || null,
        dispatchDate: form.dispatch_date,
      });
      if (batchAvailabilityRequestRef.current[finishedGoodId] !== requestId) return null;
      setBatchAvailabilityBySku((current) => ({
        ...current,
        [finishedGoodId]: { data, loading: false, errorKind: "", isStale: false, operatorMessage: "", dispatchDate: form.dispatch_date },
      }));
      return data;
    } catch (loadError) {
      if (batchAvailabilityRequestRef.current[finishedGoodId] !== requestId) return null;
      const permissionDenied = isFactoryPermissionError(loadError);
      console.error("[Factory] Unable to load Finished Goods batch availability.", loadError);
      setBatchAvailabilityBySku((current) => ({
        ...current,
        [finishedGoodId]: permissionDenied
          ? {
            data: null,
            loading: false,
            errorKind: "permission",
            isStale: false,
            operatorMessage: "Some Finished Goods batch availability data is hidden by your current role.",
            dispatchDate: form.dispatch_date,
          }
          : {
            ...current[finishedGoodId],
            loading: false,
            errorKind: "load",
            isStale: Boolean(current[finishedGoodId]?.data),
            operatorMessage: current[finishedGoodId]?.data
              ? "Unable to load the latest batch availability. Showing the last successfully loaded results."
              : "Unable to load the latest batch availability.",
            dispatchDate: form.dispatch_date,
          },
      }));
      if (permissionDenied) {
        setAllocationEditor((current) => {
          const currentItem = form.items.find((item) => item.row_id === current?.rowId);
          return currentItem?.finished_good_id === finishedGoodId ? null : current;
        });
        setForm((current) => ({
          ...current,
          items: current.items.map((item) => item.finished_good_id === finishedGoodId ? {
            ...item,
            allocations: [],
            batch_no: "",
            allocation_required: validDispatchPackQty(item.quantity),
          } : item),
        }));
      }
      throw loadError;
    }
  }

  useEffect(() => {
    const selectedSkuIds = selectedSkuSignature ? selectedSkuSignature.split("|") : [];
    selectedSkuIds.forEach((finishedGoodId) => {
      const current = batchAvailabilityBySku[finishedGoodId];
      if (current?.dispatchDate === form.dispatch_date && (current.loading || current.data)) return;
      loadBatchAvailability(finishedGoodId).catch(() => {});
    });
  }, [selectedSkuSignature, form.dispatch_date, form.id]);

  if (isViewMode) {
    const isCompleted = form.status === "completed";
    const isReversed = form.status === "reversed";
    const statusToneValue = form.status === "completed" ? "success" : form.status === "cancelled" || isReversed ? "neutral" : "warning";
    const completionTiming = factoryActivityDateTime("", "", form.completed_at);
    const completedAtLabel = form.completed_at ? `${completionTiming.dateLabel} · ${completionTiming.timeLabel}` : "Metadata unavailable";
    return (
      <>
      <Modal
        title="Finished Goods Dispatch"
        description={isCompleted ? "Completed finished goods dispatch record." : isReversed ? "Reversed dispatch with immutable original and reversal history." : "Read-only finished goods dispatch record."}
        size="xl"
        onClose={onClose}
        footer={<div className="flex w-full items-center justify-end gap-2">
          <button className="btn-secondary" type="button" onClick={onClose}>Close</button>
          {isCompleted && onReverse ? <button className="btn-danger" type="button" onClick={() => setReversePrompt(true)}><RotateCcw size={15} /> Reverse Dispatch</button> : null}
        </div>}
      >
        <div className="space-y-5">
          <DashboardSection title={form.dispatch_no || "Dispatch details"} presentation="inline"
            action={<Badge tone={statusToneValue}>{jobStatusLabel(form.status)}</Badge>}>
            <AdminDetailGrid items={[
              ["Customer", form.customer_name], ["Customer Type", form.customer_type],
              ["Dispatch Date", formatFactoryDate(form.dispatch_date)],
              ["Items", Number(form.items_count || form.items.length || 0).toLocaleString("en-MY")],
              ["Dispatched Quantity", dispatchTotalLabel(form)],
              ...(isCompleted ? [["Completed At", completedAtLabel], ["Completed By", form.completed_by_name]] : []),
              ...(form.reference_no ? [["Reference", form.reference_no]] : []),
              ...(form.remarks ? [["Remarks", form.remarks]] : []),
            ]} />
          </DashboardSection>
          <DashboardSection title="Dispatch Items" presentation="inline">
            <FactoryDataSurface>
              <FactoryTable mobileLayout="stack" rowKey={item => item.row_id} rows={form.items.filter(item => item.finished_good_id)}
                emptyTitle="No Dispatch Items" columns={[
                  { key: "product", label: "Product", render: item => <div className="break-words">
                    <div className="font-semibold">{item.product_name || item.sku_product_name || "Finished Good"}</div>
                    <div className="type-caption text-text-secondary">{[item.product_code, item.variant_name || packSizeText(item)].filter(Boolean).join(" · ")}</div>
                  </div> },
                  { key: "quantity", label: "Dispatch Qty", align: "right", render: item => quantity(item.quantity, pluralizePackagingType(packagingTypeLabel(item), item.quantity)) },
                  { key: "allocation", label: "Batch Allocation", render: item => <DispatchAllocationSummary item={{ ...item, read_only: true }}
                    sku={item} onEdit={() => setViewAllocation(item)} /> },
                  { key: "base", label: "Base Equivalent", render: item => dispatchLineBaseEquivalentLabel(item) },
                  { key: "remarks", label: "Remarks", className: "break-words", render: item => item.remarks || "—" },
                ]} />
            </FactoryDataSurface>
          </DashboardSection>
          {isReversed ? (
            <div className="rounded-xl border border-border bg-slate-50 px-4 py-3">
              <div className="font-bold text-text-primary">Dispatch Reversal</div>
              <div className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
                <div><div className="text-xs font-semibold text-text-muted">Reason</div><div className="mt-1 text-text-primary">{form.reversal_reason || "—"}</div></div>
                <div><div className="text-xs font-semibold text-text-muted">Reversed By</div><div className="mt-1 text-text-primary">{form.reversed_by_name || "—"}</div></div>
                <div><div className="text-xs font-semibold text-text-muted">Reversed At</div><div className="mt-1 text-text-primary">{form.reversed_at ? `${factoryActivityDateTime("", "", form.reversed_at).dateLabel} · ${factoryActivityDateTime("", "", form.reversed_at).timeLabel}` : "—"}</div></div>
              </div>
            </div>
          ) : null}
        </div>
      </Modal>
      {reversePrompt ? (
        <Modal
          title="Reverse Finished Goods Dispatch?"
          description="The exact dispatched quantities will return to their original batches and Locations. Original stock-out history remains unchanged."
          size="md"
          onClose={() => { if (!submittingAction) setReversePrompt(false); }}
          footer={<div className="flex w-full justify-end gap-2">
            <button className="btn-secondary" type="button" disabled={Boolean(submittingAction)} onClick={() => setReversePrompt(false)}>Cancel</button>
            <button className="btn-danger" type="button" disabled={Boolean(submittingAction) || !reverseReason.trim()} onClick={async () => {
              if (submissionRef.current || !reverseReason.trim()) return;
              submissionRef.current = true;
              setSubmittingAction("reverse");
              setError("");
              try {
                const reversed = await onReverse(form, reverseReason.trim(), crypto.randomUUID());
                setForm((current) => ({ ...current, ...reversed, items: reversed.items || current.items }));
                setReversePrompt(false);
                setReverseReason("");
              } catch (reverseError) {
                setError(reverseError.message || "Unable to reverse this Dispatch.");
              } finally {
                submissionRef.current = false;
                setSubmittingAction("");
              }
            }}>{submittingAction === "reverse" ? "Reversing…" : "Reverse Dispatch"}</button>
          </div>}
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-slate-50 px-3 py-2 text-sm text-text-secondary">
              <span className="font-bold text-text-primary">{form.dispatch_no}</span> · {form.items_count || form.items.length} items · {dispatchTotalLabel(form)}
            </div>
            <Field label="Reason *"><textarea className={`${inputClass} min-h-24 resize-y`} value={reverseReason} disabled={Boolean(submittingAction)} onChange={(event) => setReverseReason(event.target.value)} placeholder="Explain why this completed Dispatch is being reversed" /></Field>
            {error ? <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</div> : null}
          </div>
        </Modal>
      ) : null}
      {viewAllocation ? <ReadOnlyBatchAllocationModal title="Dispatch Batch Allocation" subtitle={[form.dispatch_no, viewAllocation.product_code, viewAllocation.product_name].filter(Boolean).join(" · ")} allocations={viewAllocation.allocations || []} onClose={() => setViewAllocation(null)} /> : null}
      </>
    );
  }

  function updateItem(rowId, patch) {
    setFormDirty(true);
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.row_id === rowId ? { ...item, ...patch } : item),
    }));
  }

  function updateItemQuantity(rowId, value) {
    setFormDirty(true);
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => {
        if (item.row_id !== rowId) return item;
        const matchesAllocation = validDispatchPackQty(value) && dispatchAllocationTotal(item.allocations) === Number(value);
        return { ...item, quantity: value, allocation_required: !matchesAllocation && Boolean(item.allocations?.length) };
      }),
    }));
  }

  function updateItemSku(item, value) {
    const shouldPrompt = validDispatchPackQty(item.quantity);
    const nextItem = { ...item, finished_good_id: value, allocations: [], batch_no: "", allocation_prompted: shouldPrompt, allocation_required: shouldPrompt };
    updateItem(item.row_id, nextItem);
    if (value && shouldPrompt) openBatchAllocation(nextItem, true);
  }

  async function openBatchAllocation(item, autoAllocateOnLoad = false) {
    if (!item?.finished_good_id || !validDispatchPackQty(item.quantity)) return;
    setAllocationEditor((current) => current?.rowId === item.row_id ? {
      ...current,
      loading: true,
      error: "",
      errorKind: "",
      autoAllocateOnLoad,
    } : {
      rowId: item.row_id,
      loading: true,
      error: "",
      errorKind: "",
      isStale: false,
      batches: [],
      unavailableBatches: [],
      aggregateBalance: 0,
      batchAvailable: 0,
      availableToThisLine: 0,
      otherLinesAllocated: 0,
      unavailableBalance: 0,
      autoAllocateOnLoad,
    });
    try {
      const availability = await loadBatchAvailability(item.finished_good_id);
      if (!availability) return;
      const eligibleBatches = new Map(availability.batches.map((batch) => [batch.batch_id, batch]));
      const otherLineUsage = form.items.reduce((usage, line) => {
        if (line.row_id === item.row_id || line.finished_good_id !== item.finished_good_id) return usage;
        (line.allocations || []).forEach((allocation) => {
          const batchId = allocation.batch_id || allocation.batch_balance_id;
          const allocationQty = Number(allocation.quantity || 0);
          const eligibleBatch = eligibleBatches.get(batchId);
          if (!eligibleBatch || !Number.isInteger(allocationQty) || allocationQty <= 0 || allocationQty > Number(eligibleBatch.available_qty || 0)) return;
          usage[batchId] = (usage[batchId] || 0) + allocationQty;
        });
        return usage;
      }, {});
      const otherLinesAllocated = Object.values(otherLineUsage).reduce((sum, value) => sum + Number(value || 0), 0);
      const availableToThisLine = Math.max(Number(availability.allocatable_batch_balance || 0) - otherLinesAllocated, 0);
      const availableBatches = availability.batches.map((batch) => ({
        ...batch,
        available_qty: Math.max(Number(batch.available_qty || 0) - Number(otherLineUsage[batch.batch_id] || 0), 0),
      })).filter((batch) => batch.available_qty > 0);
      setAllocationEditor((current) => current?.rowId === item.row_id ? {
        ...current,
        loading: false,
        batches: availableBatches,
        unavailableBatches: availability.unavailable_batches,
        aggregateBalance: availability.aggregate_balance,
        batchAvailable: availability.allocatable_batch_balance,
        availableToThisLine,
        otherLinesAllocated,
        unavailableBalance: availability.unavailable_balance,
        error: "",
        errorKind: "",
        isStale: false,
      } : current);
    } catch (loadError) {
      const permissionDenied = isFactoryPermissionError(loadError);
      setAllocationEditor((current) => current?.rowId === item.row_id
        ? permissionDenied
          ? null
          : {
            ...current,
            loading: false,
            error: current.batches?.length ? "" : "Unable to load the latest batch availability.",
            errorKind: "load",
            isStale: Boolean(current.batches?.length),
          }
        : current);
    }
  }

  function promptAllocationOnce(rowId) {
    const item = form.items.find((row) => row.row_id === rowId);
    if (!item || item.allocation_prompted || !validDispatchPackQty(item.quantity) || !item.finished_good_id) return;
    updateItem(rowId, { allocation_prompted: true });
    openBatchAllocation({ ...item, allocation_prompted: true }, true);
  }

  function applyBatchAllocation(rowId, allocations) {
    updateItem(rowId, {
      allocations,
      allocation_prompted: true,
      allocation_required: dispatchAllocationTotal(allocations) !== Number(form.items.find((item) => item.row_id === rowId)?.quantity || 0),
      batch_no: allocations.length === 1 ? allocations[0].batch_no : "",
    });
    setAllocationEditor(null);
  }

  function addItem() {
    setFormDirty(true);
    setForm((current) => ({ ...current, items: [...current.items, makeItem()] }));
  }

  function addSelectedDispatchSkus(selectedItems) {
    const newRows = selectedItems.map((item) => makeItem({ finished_good_id: item.id }));
    if (!newRows.length) return;
    setFormDirty(true);
    setForm((current) => {
      const hasOnlyBlankRow = current.items.length === 1 && !current.items[0].finished_good_id && !current.items[0].quantity && !current.items[0].remarks;
      return { ...current, items: [...(hasOnlyBlankRow ? [] : current.items), ...newRows] };
    });
    setDispatchBulkSelectOpen(false);
    focusVisibleFactoryRowField("dispatch-qty", newRows[0].row_id);
  }

  function removeItem(rowId) {
    setFormDirty(true);
    setForm((current) => ({ ...current, items: current.items.length > 1 ? current.items.filter((item) => item.row_id !== rowId) : current.items }));
  }

  function requestedQtyForSku(finishedGoodId, rows = form.items) {
    return rows.filter((row) => row.finished_good_id === finishedGoodId)
      .reduce((sum, row) => sum + (validDispatchPackQty(row.quantity) ? Number(row.quantity) : 0), 0);
  }

  function batchAvailabilityExceeded(item, rows = form.items) {
    const availability = batchAvailabilityBySku[item.finished_good_id];
    if (!availability?.data || availability.loading || availability.errorKind || availability.isStale || availability.dispatchDate !== form.dispatch_date) return false;
    return requestedQtyForSku(item.finished_good_id, rows) > Number(availability.data.allocatable_batch_balance || 0);
  }

  function batchAvailabilityMessage(item, rows = form.items) {
    if (!batchAvailabilityExceeded(item, rows)) return "";
    const availability = batchAvailabilityBySku[item.finished_good_id].data;
    const sku = activeSkus.find((row) => row.id === item.finished_good_id);
    const available = Number(availability.allocatable_batch_balance || 0);
    const unit = pluralizePackagingType(packagingTypeLabel(sku), available).toLowerCase();
    return `Only ${quantity(available, unit)} ${available === 1 ? "is" : "are"} available for dispatch.`;
  }

  function dispatchValidationMessage({ requireAllocations = true } = {}) {
    if (!form.customer_id) return "Select a customer.";
    if (strictDateValue(form.dispatch_date) === null) return "Select a valid Dispatch Date.";
    const rows = form.items.filter((item) => item.finished_good_id || item.quantity || item.batch_no || item.remarks);
    if (!rows.length) return "Add at least one Dispatch Line.";
    if (rows.some((item) => !item.finished_good_id)) return "Select a Packaging SKU for every line.";
    if (rows.some((item) => !validDispatchPackQty(item.quantity))) return "Enter a positive whole-number Dispatch Qty for every line.";
    const rowsRequiringAvailability = requireAllocations ? rows : rows.filter((item) => item.allocations?.length);
    const unavailableRow = rowsRequiringAvailability.find((item) => {
      const availability = batchAvailabilityBySku[item.finished_good_id];
      return !availability?.data || availability.loading || availability.errorKind || availability.isStale || availability.dispatchDate !== form.dispatch_date;
    });
    if (unavailableRow) return "Verify current batch availability for every line.";
    if (requireAllocations) {
      const overBatchAvailability = rows.find((item) => batchAvailabilityExceeded(item, rows));
      if (overBatchAvailability) return batchAvailabilityMessage(overBatchAvailability, rows);
      if (rows.some((item) => !item.allocations?.length)) return "Allocate batches for all lines.";
    }

    const allocatedByBatch = new Map();
    for (const item of rows) {
      if (!item.allocations?.length && !requireAllocations) continue;
      const availability = batchAvailabilityBySku[item.finished_good_id]?.data;
      const eligibleById = new Map((availability?.batches || []).map((batch) => [batch.batch_id, batch]));
      if (dispatchAllocationTotal(item.allocations) !== Number(item.quantity)) return "Batch allocation must exactly match every Dispatch Qty.";
      for (const allocation of item.allocations) {
        const batchId = allocation.batch_id || allocation.batch_balance_id;
        const allocationQty = Number(allocation.quantity);
        const eligibleBatch = eligibleById.get(batchId);
        if (!eligibleBatch) return "One or more selected batches are no longer available. Please reallocate.";
        if (allocation.location_valid === false) return "This batch is not available from an active Finished Goods location.";
        if (allocation.expiry_date && allocation.expiry_date < form.dispatch_date) return "This batch has expired and cannot be dispatched.";
        if (!Number.isInteger(allocationQty) || allocationQty <= 0) return "Batch allocations must use positive whole-pack quantities.";
        const nextTotal = Number(allocatedByBatch.get(batchId) || 0) + allocationQty;
        allocatedByBatch.set(batchId, nextTotal);
        if (nextTotal > Number(eligibleBatch.available_qty || 0)) return "One or more selected batches have insufficient available stock.";
      }
    }
    return "";
  }

  const saveDraftBlockReason = isReadOnly ? "" : dispatchValidationMessage({ requireAllocations: false });
  const completeBlockReason = isReadOnly ? "" : dispatchValidationMessage();

  async function submit(event, action = "draft") {
    event?.preventDefault();
    if (submissionRef.current) return;
    setError("");
    if (isReadOnly) return;
    const rows = form.items.filter((item) => item.finished_good_id || item.quantity || item.batch_no || item.remarks);
    const validationMessage = action === "complete" ? completeBlockReason : saveDraftBlockReason;
    if (validationMessage) {
      setError(validationMessage);
      return;
    }
    submissionRef.current = true;
    setSubmittingAction(action);
    try {
      if (action === "complete") await onComplete?.({ ...form, items: rows });
      else await onSave({ ...form, items: rows });
      if (embedded) {
        setForm({
          dispatch_date: malaysiaBusinessDateInput(),
          customer_id: "",
          customer_name: "",
          reference_no: "",
          status: "draft",
          remarks: "",
          completion_request_id: createFinishedGoodDispatchRequestId(),
          items: [makeItem()],
        });
        setBatchAvailabilityBySku({});
      }
      setFormDirty(false);
    } catch (submitError) {
      setError(finishedGoodDispatchOperatorError(submitError, action === "complete" ? "Unable to complete the Dispatch. Please retry." : "Unable to save the Dispatch Draft. Please retry."));
    } finally {
      submissionRef.current = false;
      setSubmittingAction("");
    }
  }

  function requestClose() {
    if (saving) return;
    if (!isReadOnly && formDirty) {
      setDiscardPrompt(true);
      return;
    }
    onClose?.();
  }

  useEffect(() => {
    if (closeRequestNonce === closeRequestNonceRef.current) return;
    closeRequestNonceRef.current = closeRequestNonce;
    requestClose();
  }, [closeRequestNonce]);

  const formContent = (
    <form id={embedded ? undefined : "factory-finished-good-dispatch-form"} className="space-y-4" onSubmit={(event) => submit(event, "draft")}>
      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</div> : null}
      <DashboardSection title="Dispatch Details" presentation="inline" contentClassName="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Customer *">
          <SearchableSelect
            value={form.customer_id || ""} options={customerOptions} ariaLabel="Customer *"
            placeholder={customerOptions.length ? "Select Customer" : "Create a Customer first"}
            searchPlaceholder="Search customers" emptyText="No customers"
            onChange={value => {
              const customer = activeCustomers.find(row => row.id === value);
              setFormDirty(true);
              setForm(current => ({ ...current, customer_id: value, customer_name: customer?.customer_name || "" }));
            }}
          />
        </Field>
        <Field label="Dispatch Date *">
          <FeedXDatePicker value={form.dispatch_date || ""} required
            onChange={dispatch_date => { setFormDirty(true); setForm(current => ({ ...current, dispatch_date })); }} />
        </Field>
        <Field label="Reference / DO No.">
          <input className={inputClass()} value={form.reference_no || ""} onChange={event => {
            setFormDirty(true);
            setForm(current => ({ ...current, reference_no: event.target.value }));
          }} />
        </Field>
        <Field label="Dispatch No." as="div">
          <div className="type-body-sm font-semibold">{dispatchNoDisplay}</div>
          {form.id && form.status === "draft" ? <Badge tone="warning">Draft</Badge> : null}
          {!form.dispatch_no && dispatchNoPreviewState.value ? <div className="type-caption text-text-secondary">Preview only</div> : null}
          {!form.dispatch_no && dispatchNoPreviewState.error ? <button className="mt-1 inline-flex items-center gap-1 type-caption text-primary-ink hover:underline"
            type="button" onClick={() => setDispatchNoPreviewRetry(current => current + 1)}><RefreshCw size={12} /> Retry</button> : null}
        </Field>
        <Field label="Remarks" className="sm:col-span-2 xl:col-span-4">
          <textarea className={inputClass()} rows={2} value={form.remarks || ""} onChange={event => {
            setFormDirty(true);
            setForm(current => ({ ...current, remarks: event.target.value }));
          }} />
        </Field>
      </DashboardSection>

      <DashboardSection title="Dispatch Items" presentation="inline" action={<>
        <button className="btn-secondary" type="button" onClick={addItem}><Plus size={15} /> Add Row</button>
        <button className="btn-secondary" type="button" onClick={() => setDispatchBulkSelectOpen(true)}><ClipboardList size={15} /> Select Multiple</button>
      </>}>
        <FactoryDataSurface>
          <FactoryTable mobileLayout="stack" rowKey={item => item.row_id} rows={form.items} columns={[
            { key: "sku", label: "Packaging SKU", render: item => <div className="min-w-0 space-y-1">
              <SearchableSelect value={item.finished_good_id || ""} options={skuOptions} placeholder="Select Packaging SKU"
                ariaLabel="Packaging SKU" searchPlaceholder="Search SKU" emptyText="No packaging SKUs"
                onChange={value => updateItemSku(item, value)} />
              {item.finished_good_id && <span className="type-caption text-text-secondary">
                {packSizeText(activeSkus.find(row => row.id === item.finished_good_id)) || "—"}
              </span>}
            </div> },
            { key: "stock", label: "Stock Available", render: item => <DispatchStockAvailability
              sku={activeSkus.find(row => row.id === item.finished_good_id)}
              availability={batchAvailabilityBySku[item.finished_good_id]}
              onRetry={() => loadBatchAvailability(item.finished_good_id).catch(() => {})} /> },
            { key: "quantity", label: "Dispatch Qty", className: "w-24", render: item => {
              const sku = activeSkus.find(row => row.id === item.finished_good_id);
              const message = item.quantity !== "" && !validDispatchPackQty(item.quantity)
                ? "Enter a whole number greater than zero." : batchAvailabilityMessage(item);
              return <div className="min-w-0">
                <input data-factory-row-field="dispatch-qty" data-row-id={item.row_id} className={inputClass(Boolean(message))}
                  aria-label="Dispatch Qty" type="number" min="1" step="1" value={item.quantity || ""}
                  onChange={event => updateItemQuantity(item.row_id, event.target.value)} onBlur={() => promptAllocationOnce(item.row_id)} />
                <div className="mt-1 type-caption text-text-secondary">{pluralizePackagingType(packagingTypeLabel(sku), item.quantity || 0)}</div>
                {message && <div className="mt-1 type-caption text-danger">{message}</div>}
              </div>;
            } },
            { key: "batch", label: "Batch Allocation", render: item => <DispatchAllocationSummary item={item}
              sku={activeSkus.find(row => row.id === item.finished_good_id)}
              onEdit={validDispatchPackQty(item.quantity) && item.finished_good_id ? () => openBatchAllocation(item) : null} /> },
            { key: "remarks", label: "Remarks", className: "w-28", render: item => <input className={inputClass()}
              aria-label="Item Remarks" value={item.remarks || ""} onChange={event => updateItem(item.row_id, { remarks: event.target.value })} /> },
            { key: "actions", label: "Actions", mobileLabel: "", className: "w-10", align: "right", render: item =>
              <button className="icon-btn" type="button" aria-label="Remove item" title="Remove item" onClick={() => removeItem(item.row_id)}><Trash2 size={15} /></button> },
          ]} />
        </FactoryDataSurface>
      </DashboardSection>

      {discardPrompt ? <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><span className="font-semibold">Discard unsaved Dispatch changes?</span><span className="flex shrink-0 items-center gap-2"><button className="btn-secondary h-8 px-3 text-xs" type="button" onClick={() => setDiscardPrompt(false)}>Keep editing</button><button className="btn-danger h-8 px-3 text-xs" type="button" onClick={onClose}>Discard changes</button></span></div> : null}

      {embedded && !isReadOnly ? (
        <div className="space-y-2 border-t border-border pt-4">
          {completeBlockReason ? <div className="text-right text-xs font-semibold text-amber-800">{completeBlockReason}</div> : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button className="btn-secondary shrink-0" type="button" disabled={saving} onClick={requestClose}>Cancel</button>
            <button className="btn-secondary shrink-0" type="submit" disabled={saving || Boolean(saveDraftBlockReason)}>{submittingAction === "draft" ? "Saving..." : "Save Draft"}</button>
            {onComplete ? <button className="btn-primary shrink-0" type="button" disabled={saving || Boolean(completeBlockReason)} onClick={() => submit(null, "complete")}>{submittingAction === "complete" ? "Completing…" : "Complete Dispatch"}</button> : null}
          </div>
        </div>
      ) : null}
    </form>
  );

  const allocationItem = allocationEditor ? form.items.find((item) => item.row_id === allocationEditor.rowId) : null;
  const allocationSku = allocationItem ? activeSkus.find((sku) => sku.id === allocationItem.finished_good_id) : null;
  const allocationModal = allocationEditor && allocationItem ? (
    <DispatchBatchAllocationModal
      key={`${allocationItem.row_id}-${allocationEditor.autoAllocateOnLoad ? "auto" : "edit"}`}
      item={allocationItem}
      sku={allocationSku}
      batches={allocationEditor.batches || []}
      batchAvailable={allocationEditor.batchAvailable || 0}
      availableToThisLine={allocationEditor.availableToThisLine || 0}
      otherLinesAllocated={allocationEditor.otherLinesAllocated || 0}
      loading={allocationEditor.loading}
      error={allocationEditor.error}
      errorKind={allocationEditor.errorKind}
      isStale={allocationEditor.isStale}
      autoAllocateOnLoad={allocationEditor.autoAllocateOnLoad}
      onRetry={() => openBatchAllocation(allocationItem, allocationEditor.autoAllocateOnLoad)}
      onClose={() => setAllocationEditor(null)}
      onApply={(allocations) => applyBatchAllocation(allocationItem.row_id, allocations)}
    />
  ) : null;
  const bulkSelectionModal = dispatchBulkSelectOpen ? (
    <FactoryBulkSelectionModal
      title="Select Packaging SKUs"
      description="Choose multiple active Packaging SKUs to add as blank Dispatch rows."
      items={dispatchBulkItems}
      existingIds={form.items.map((item) => item.finished_good_id)}
      onClose={() => setDispatchBulkSelectOpen(false)}
      onAdd={addSelectedDispatchSkus}
    />
  ) : null;

  if (embedded) {
    return <>{formContent}{allocationModal}{bulkSelectionModal}</>;
  }

  return (
    <>
      <Modal
        title={isReadOnly ? "View Finished Goods Dispatch" : initialValue?.id ? "Edit Finished Goods Dispatch" : "Create Finished Goods Dispatch"}
        description="Record outbound Packaging SKU dispatch from Factory warehouse."
        size="xl"
        onClose={saving ? undefined : requestClose}
        footer={(
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <button className="btn-secondary shrink-0" type="button" disabled={saving} onClick={requestClose}>{isReadOnly ? "Close" : "Cancel"}</button>
            {!isReadOnly ? <button className="btn-secondary shrink-0" type="submit" form="factory-finished-good-dispatch-form" disabled={saving || Boolean(saveDraftBlockReason)}>{submittingAction === "draft" ? "Saving..." : "Save Draft"}</button> : null}
            {!isReadOnly && onComplete ? <button className="btn-primary shrink-0" type="button" disabled={saving || Boolean(completeBlockReason)} onClick={() => submit(null, "complete")}>{submittingAction === "complete" ? "Completing…" : "Complete Dispatch"}</button> : null}
            {!isReadOnly && completeBlockReason ? <div className="basis-full text-right text-xs font-semibold text-amber-800">{completeBlockReason}</div> : null}
          </div>
        )}
      >
        {formContent}
      </Modal>
      {allocationModal}
      {bulkSelectionModal}
    </>
  );
}
