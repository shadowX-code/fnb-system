import { useId, useRef, useState } from "react";
import { Check, Printer } from "lucide-react";
import AsyncDataSurface from "../../../../components/feedback/AsyncDataSurface.jsx";
import Field from "../../../../components/forms/AdminFormField.jsx";
import { AdminDetailGrid } from "../../../../components/layout/AdminSettingsSection.jsx";
import DashboardSection from "../../../../components/layout/DashboardSection.jsx";
import Drawer from "../../../../components/ui/Drawer.jsx";
import { formatOperationalMoment } from "../../../../lib/dateTime.js";
import { factoryService } from "../../../../services/factoryService.js";
import useResource from "../../hooks/useAgentshipResource.js";
import { formatFactoryDate, malaysiaBusinessDateInput } from "../../utils/factoryDates.js";
import { isFactoryPermissionError } from "../../utils/factoryPermissions.js";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import DispatchBatchAllocationModal from "../allocation/DispatchBatchAllocationModal.jsx";
import { dispatchAllocationTotal } from "../allocation/finishedGoodBatchAllocationHelpers.js";
import CourierField, { courierPayload, courierSelection, courierSelectionIssue } from "./CourierField.jsx";
import { DispatchAllocationSummary, ReadOnlyBatchAllocationModal } from "./DispatchAllocationPresentation.jsx";
import { finishedGoodDispatchOperatorError } from "./finishedGoodDispatchHelpers.js";
import { dispatchScope, fulfilmentMethod, FulfilmentStatus, modeLabel } from "./fulfilmentPresentation.jsx";
import FulfilmentDestinationCard from "./FulfilmentDestinationCard.jsx";
import { printFulfilmentSlip } from "./fulfilmentSlip.js";

function pickedLines(items) {
  return items.map(item => ({
    finished_good_id: item.finished_good_id,
    quantity: Number(item.quantity),
    remarks: item.remarks || "",
    batch_no: item.batch_no || "",
    allocations: (item.allocations || []).map(allocation => ({
      batch_balance_id: allocation.batch_id || allocation.batch_balance_id,
      quantity: Number(allocation.quantity),
    })),
  }));
}

function FulfilmentProgress({ order }) {
  const pickup = order.fulfilment?.method === "pickup";
  if (!fulfilmentMethod(order.fulfilment?.method)) return null;
  const steps = ["Prepare", "Pack", pickup ? "Ready for Collection" : "Dispatch",
    pickup ? "Collect" : order.mode === "consignment" ? "Receive Stock" : "Deliver"];
  const stage = { pending: 0, preparing: 0, packed: 1, ready_for_collection: 2, dispatched: 2,
    collected: 3, delivered: 3, received: 3, closed: 3 }[order.progress];
  if (stage == null) return null;
  const doneThrough = order.progress === "preparing" || order.progress === "pending" ? -1 : stage;
  return <ol aria-label="Fulfilment progress" className="grid grid-cols-4 gap-2 rounded-control border border-border p-2.5">
    {steps.map((step, index) => <li key={step} aria-current={index === stage ? "step" : undefined}
      className={`flex min-w-0 flex-col items-start gap-1 rounded-control p-1 type-caption sm:flex-row sm:items-center ${index === stage ? "font-bold text-primary-ink" : "text-text-secondary"}`}>
      <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${index <= stage ? "badge-success" : "border-border"}`}>
        {index <= doneThrough ? <Check size={12} /> : index + 1}
      </span>
      {step}
      {index <= doneThrough && <span className="sr-only"> (complete)</span>}
    </li>)}
  </ol>;
}

function LinkedBatchEditor({ line, sku, dispatch, onClose, onApply }) {
  const [revision, retry] = useState(0);
  const load = useResource(() => factoryService.getFinishedGoodBatchAvailability({
    finishedGoodId: line.finished_good_id,
    dispatchId: dispatch.id,
    dispatchDate: malaysiaBusinessDateInput(),
  }).catch(error => {
    if (isFactoryPermissionError(error)) return { permissionLimited: true };
    throw error;
  }), revision);
  const error = load.data?.permissionLimited
    ? "Batch availability is hidden by your current role."
    : load.error && "Unable to load the latest batch availability.";
  return <DispatchBatchAllocationModal item={line} sku={sku}
    batches={load.data?.batches || []} unavailableBatches={load.data?.unavailable_batches || []}
    batchAvailable={load.data?.allocatable_batch_balance} availableToThisLine={load.data?.available_to_commit}
    loading={load.loading} error={error} errorKind={load.error ? "load" : "permission"}
    autoAllocateOnLoad={!line.allocations?.length} onRetry={() => retry(value => value + 1)}
    onClose={onClose} onApply={onApply} />;
}

export default function OrderFulfilmentDrawer({ selection, finishedGoods = [], can, close, changed, ui }) {
  const blockId = useId();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [courier, setCourier] = useState(() => courierSelection());
  const [tracking, setTracking] = useState("");
  const [editedLines, setEditedLines] = useState(null);
  const [activeLineId, setActiveLineId] = useState(null);
  const load = useResource(() => factoryService.factoryAgentshipFulfilment("detail", selection.id, { reference: selection.reference }), revision);
  const order = result || load.data;
  const dispatch = order?.dispatch;
  const collecting = order?.fulfilment?.method === "pickup";
  const edit = can(dispatchScope + "edit");
  const complete = can(dispatchScope + "complete");
  const available = dispatch?.status === "draft" && !order?.blocked;
  const packing = available && !dispatch.packing_verified_at && edit;
  const handover = available && Boolean(dispatch.packing_verified_at);
  const lines = editedLines || dispatch?.items || [];
  const activeLine = lines.find(line => line.finished_good_id === activeLineId);
  const shortages = order?.stock_shortages || [];
  const businessDate = malaysiaBusinessDateInput();
  const checkExpiry = dispatch?.status === "draft" && order?.mode === "consignment";
  const validPick = batch => !checkExpiry || Boolean(batch.expiry_date && batch.expiry_date >= businessDate);
  const pickedQuantity = line => dispatchAllocationTotal((line?.allocations || []).filter(validPick));
  const expiredOrUndatedPick = lines.some(line => (line.allocations || []).some(batch => !validPick(batch)));
  const fullyAllocated = lines.length > 0 && lines.every(line => pickedQuantity(line) === Number(line.quantity));
  const skuFor = item => finishedGoods.find(sku => sku.id === item.sku_id) || { product_name: item.name, product_code: item.code };
  const activeProduct = order?.items?.find(item => item.sku_id === activeLineId);

  function reload() {
    setResult(null);
    setError("");
    setEditedLines(null);
    setRevision(value => value + 1);
  }

  async function run(action, payload = {}) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = await factoryService.factoryAgentshipFulfilment(action, order.id, { ...payload, updated_at: dispatch?.updated_at });
      setResult(updated);
      setEditedLines(null);
      changed(action === "complete");
    } catch (cause) {
      setError(action === "save" || action === "pack"
        ? finishedGoodDispatchOperatorError(cause, action === "pack" ? "Unable to verify packing." : "Unable to save the dispatch draft.")
        : cause.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function confirmHandover() {
    if (!collecting && courierSelectionIssue(courier)) return;
    const confirmLabel = collecting ? "Confirm Collection" : "Confirm Dispatch";
    if (!await ui?.confirm?.({
      title: confirmLabel,
      message: collecting ? "Confirm the customer has collected the packed items. This posts the stock movement."
        : "Confirm the courier has received the packed items. This posts the stock movement.",
      confirmLabel, tone: "warning",
    })) return;
    await run("complete", collecting ? {} : { ...courierPayload(courier), tracking_reference: tracking });
  }

  function updateLine(skuId, fields) {
    setEditedLines(current => (current || dispatch.items).map(line => line.finished_good_id === skuId ? { ...line, ...fields } : line));
  }

  function applyAllocation(allocations) {
    updateLine(activeLineId, { allocations, batch_no: allocations.length === 1 ? allocations[0].batch_no : "" });
    setActiveLineId(null);
  }

  function print() {
    try { printFulfilmentSlip(order); } catch (cause) { setError(cause.message); }
  }

  const courierIssue = handover && !collecting && complete ? courierSelectionIssue(courier) : "";
  const blockReason = order?.blocked || ((packing || handover) && shortages.length
    ? "Resolve the eligible-stock shortage before continuing."
    : packing && expiredOrUndatedPick ? "Replace the undated or expired batch before verifying packing."
    : packing && !fullyAllocated
    ? "Allocate the required quantity for every item before verifying packing."
    : courierIssue);
  const allocatedItems = (order?.items || []).filter(item => {
    const line = lines.find(row => row.finished_good_id === item.sku_id);
    return line && pickedQuantity(line) === Number(item.quantity);
  }).length;
  const footerActions = order && !order.blocked && (
    !dispatch && can(dispatchScope + "create") ?
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void run("prepare")}>Start Preparation</button>
      : packing ? <>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => void run("save", { items: pickedLines(lines) })}>Save Draft</button>
        <button type="button" className="btn-primary" disabled={busy || !fullyAllocated || expiredOrUndatedPick || shortages.length > 0} aria-describedby={blockReason ? blockId : undefined}
          onClick={() => void run("pack", { items: pickedLines(lines) })}>Verify Packing</button>
      </> : handover && (edit || complete) ? <>
        {edit && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run("reopen")}>Reopen Packing</button>}
        {complete && (collecting && !dispatch.pickup_ready_at
          ? <button type="button" className="btn-primary" disabled={busy || shortages.length > 0} onClick={() => void run("ready")}>Mark Ready for Collection</button>
          : <button type="button" className="btn-primary" disabled={busy || shortages.length > 0 || Boolean(courierIssue)}
            aria-describedby={blockReason ? blockId : undefined}
            onClick={() => void confirmHandover()}>{collecting ? "Confirm Collection" : "Confirm Dispatch"}</button>)}
      </> : null
  );
  const footer = (footerActions || blockReason) && <>
    {blockReason && <p id={blockId} role="status" className="mr-auto w-full type-caption font-semibold text-text-secondary sm:w-auto sm:flex-1">{blockReason}</p>}
    {footerActions}
  </>;

  return <>
    <Drawer title={order?.number || selection.reference || "Warehouse Fulfilment"} width="lg"
      status={order?.progress && <FulfilmentStatus value={order.progress} />}
      onClose={busy ? undefined : close} footer={footer}>
      <AsyncDataSurface loading={load.loading && !order} hasData={Boolean(order)} error={load.error}
        errorTitle="Unable to load fulfilment" onRetry={reload} contentClassName="space-y-4">
        {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-danger">
          <p className="type-body-sm">{error}</p>
          <button type="button" className="btn-secondary" disabled={busy} onClick={reload}>Reload</button>
        </div>}
        {order && <>
          <FulfilmentDestinationCard shipment={order.fulfilment} />
          <FulfilmentProgress order={order} />
          <DashboardSection title="Dispatch Items" presentation="inline"
            subtitle={dispatch && order.items?.length ? `${allocatedItems} of ${order.items.length} items fully allocated` : "Quantities in packs"}
            action={<button type="button" className="btn-secondary" disabled={busy} onClick={print}>
              <Printer size={15} aria-hidden="true" /> Print Packing Slip
            </button>}>
            {shortages.length > 0 && <div role="status" className="mb-3 rounded-control border border-border p-3 type-body-sm">
              <p className="font-semibold text-warning">Not enough stock with verified expiry</p>
              <ul className="mt-1 space-y-1 text-text-secondary">
                {shortages.map(item => <li key={item.sku_id}>
                  {item.code} · {item.required} required · {item.eligible} eligible · {item.shortfall} short
                  {Number(item.missing_expiry_quantity) > 0 && ` · ${item.missing_expiry_quantity} on hand without expiry`}
                </li>)}
              </ul>
              <p className="mt-1 text-text-secondary">Allocate verified, unexpired stock or resolve the missing dates in Batch Traceability using physical evidence.</p>
              <button className="btn-secondary mt-2" type="button" disabled={busy} onClick={reload}>Refresh Stock</button>
            </div>}
            <FactoryDataSurface>
              <FactoryTable mobileLayout="stack" rowKey={item => item.sku_id} rows={order.items || []}
                emptyTitle="No dispatch items" columns={[
                  { key: "product", label: "Product", render: item => <div className="min-w-0 break-words">
                    <div className="font-semibold">{item.name}</div><div className="type-caption text-text-secondary">{item.code}</div>
                  </div> },
                  { key: "quantity", label: "Required", align: "right" },
                  { key: "committed", label: "Reserved", align: "right" },
                  { key: "allocated", label: checkExpiry ? "Eligible Allocated" : "Allocated", align: "right", render: item =>
                    pickedQuantity(lines.find(line => line.finished_good_id === item.sku_id)) },
                  ...(dispatch ? [{ key: "allocations", label: "Batches", render: item => {
                    const line = lines.find(row => row.finished_good_id === item.sku_id);
                    return line ? <DispatchAllocationSummary compact item={{ ...line, read_only: !packing }} sku={skuFor(item)}
                      onEdit={!busy && (packing || line.allocations?.length) ? () => setActiveLineId(item.sku_id) : null} /> : "—";
                  } }] : []),
                  ...(packing || lines.some(line => line.remarks) ? [{ key: "notes", label: "Picking Note", render: item => {
                    const line = lines.find(row => row.finished_good_id === item.sku_id);
                    return packing && line ? <input className="control w-full min-w-0" value={line.remarks || ""}
                      aria-label={`Picking note for ${item.code || item.name}`} disabled={busy}
                      onChange={event => updateLine(item.sku_id, { remarks: event.target.value })} /> : line?.remarks || "—";
                  } }] : []),
                ]} />
            </FactoryDataSurface>
          </DashboardSection>
          <DashboardSection title="Order & Dispatch Details" presentation="inline" className="border-t border-border pt-3">
            <AdminDetailGrid items={[
              ["Buyer", order.buyer], ["Sales Channel", modeLabel(order.mode)], ["Dispatch Number", dispatch?.dispatch_no],
              ["Preparation Started", dispatch?.created_at && formatOperationalMoment(dispatch.created_at)],
              ["Planned Stock-out Date", dispatch?.status === "draft" && dispatch.dispatch_date && formatFactoryDate(dispatch.dispatch_date)],
              ["Packing Verified", dispatch?.packing_verified_at && formatOperationalMoment(dispatch.packing_verified_at)],
              ["Ready for Collection", dispatch?.pickup_ready_at && formatOperationalMoment(dispatch.pickup_ready_at)],
              ["Actual Stock-out", dispatch?.completed_at && formatOperationalMoment(dispatch.completed_at)],
              ["Courier", order.carrier], ["Tracking Reference", order.tracking_reference],
            ].filter(([, value]) => value)} />
            {handover && !collecting && complete && <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <CourierField value={courier} onChange={setCourier} disabled={busy} />
              <Field label="Tracking Reference"><input className="control w-full" maxLength={100} value={tracking}
                disabled={busy} onChange={event => setTracking(event.target.value)} /></Field>
            </div>}
          </DashboardSection>
        </>}
      </AsyncDataSurface>
    </Drawer>
    {activeLine && activeProduct && (packing
      ? <LinkedBatchEditor line={activeLine} sku={skuFor(activeProduct)} dispatch={dispatch}
        onClose={() => setActiveLineId(null)} onApply={applyAllocation} />
      : <ReadOnlyBatchAllocationModal subtitle={[activeProduct.name, activeProduct.code].filter(Boolean).join(" · ")}
        allocations={activeLine.allocations} onClose={() => setActiveLineId(null)} />)}
  </>;
}
