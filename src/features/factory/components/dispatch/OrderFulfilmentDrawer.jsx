import { useRef, useState } from "react";
import AsyncDataSurface from "../../../../components/feedback/AsyncDataSurface.jsx";
import Field from "../../../../components/forms/AdminFormField.jsx";
import { AdminDetailGrid } from "../../../../components/layout/AdminSettingsSection.jsx";
import DashboardSection from "../../../../components/layout/DashboardSection.jsx";
import Drawer from "../../../../components/ui/Drawer.jsx";
import { formatOperationalMoment } from "../../../../lib/dateTime.js";
import { factoryService } from "../../../../services/factoryService.js";
import useResource from "../../hooks/useAgentshipResource.js";
import { formatFactoryDate } from "../../utils/factoryDates.js";
import { isFactoryPermissionError } from "../../utils/factoryPermissions.js";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import DispatchBatchAllocationModal from "../allocation/DispatchBatchAllocationModal.jsx";
import { dispatchAllocationTotal } from "../allocation/finishedGoodBatchAllocationHelpers.js";
import { DispatchAllocationSummary, ReadOnlyBatchAllocationModal } from "./DispatchAllocationPresentation.jsx";
import { finishedGoodDispatchOperatorError } from "./finishedGoodDispatchHelpers.js";
import { dispatchScope, FulfilmentStatus, methodLabel, modeLabel } from "./fulfilmentPresentation.jsx";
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

function ShippingDetails({ shipment }) {
  const pickup = shipment?.pickup;
  const address = shipment?.address;
  const collecting = shipment?.method === "pickup";
  const title = collecting ? "Collection Details" : "Shipping Details";
  const details = collecting ? [
    ["Pickup Point", pickup?.name], ["Collection Address", pickup?.address], ["Collection Hours", pickup?.hours],
    ["Collection Contact", pickup?.contact], ["Collection Instructions", pickup?.instructions],
  ] : [
    ["Recipient", address?.recipient], ["Phone", address?.phone],
    ["Delivery Address", address && [address.line1, address.line2, [address.postcode, address.city].filter(Boolean).join(" "), address.state].filter(Boolean).join("\n")],
  ];
  return <DashboardSection title={title} presentation="inline">
    <AdminDetailGrid items={details} />
  </DashboardSection>;
}

function LinkedBatchEditor({ line, sku, dispatch, onClose, onApply }) {
  const [revision, retry] = useState(0);
  const load = useResource(() => factoryService.getFinishedGoodBatchAvailability({
    finishedGoodId: line.finished_good_id,
    dispatchId: dispatch.id,
    dispatchDate: dispatch.dispatch_date,
  }).catch(error => {
    if (isFactoryPermissionError(error)) return { permissionLimited: true };
    throw error;
  }), revision);
  const error = load.data?.permissionLimited
    ? "Batch availability is hidden by your current role."
    : load.error && "Unable to load the latest batch availability.";
  return <DispatchBatchAllocationModal item={line} sku={sku}
    batches={load.data?.batches || []} batchAvailable={load.data?.allocatable_batch_balance}
    loading={load.loading} error={error} errorKind={load.error ? "load" : "permission"}
    autoAllocateOnLoad={!line.allocations?.length} onRetry={() => retry(value => value + 1)}
    onClose={onClose} onApply={onApply} />;
}

export default function OrderFulfilmentDrawer({ selection, finishedGoods = [], can, close, changed, ui }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [courier, setCourier] = useState("");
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
  const fullyAllocated = lines.length > 0 && lines.every(line => dispatchAllocationTotal(line.allocations) === Number(line.quantity));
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
    const confirmLabel = collecting ? "Confirm Collection" : "Confirm Dispatch";
    if (!await ui?.confirm?.({
      title: confirmLabel,
      message: collecting ? "Confirm the customer has collected the packed items. This posts the stock movement."
        : "Confirm the courier has received the packed items. This posts the stock movement.",
      confirmLabel, tone: "warning",
    })) return;
    await run("complete", { carrier: courier, tracking_reference: tracking });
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

  const footer = order && !order.blocked && (
    !dispatch && can(dispatchScope + "create") ?
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void run("prepare")}>Start Preparation</button>
      : packing ? <>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => void run("save", { items: pickedLines(lines) })}>Save Draft</button>
        <button type="button" className="btn-primary" disabled={busy || !fullyAllocated}
          onClick={() => void run("pack", { items: pickedLines(lines) })}>Verify Packing</button>
      </> : handover && (edit || complete) ? <>
        {edit && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run("reopen")}>Reopen Packing</button>}
        {complete && (collecting && !dispatch.pickup_ready_at
          ? <button type="button" className="btn-primary" disabled={busy} onClick={() => void run("ready")}>Mark Ready for Collection</button>
          : <button type="button" className="btn-primary" disabled={busy || (!collecting && !courier.trim())}
            onClick={() => void confirmHandover()}>{collecting ? "Confirm Collection" : "Confirm Dispatch"}</button>)}
      </> : null
  );

  return <>
    <Drawer title={order?.number || selection.reference || "Warehouse Fulfilment"} width="xl"
      status={order?.progress && <FulfilmentStatus value={order.progress} />}
      onClose={busy ? undefined : close} footer={footer}>
      <AsyncDataSurface loading={load.loading && !order} hasData={Boolean(order)} error={load.error}
        errorTitle="Unable to load fulfilment" onRetry={reload} contentClassName="space-y-5">
        {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-danger">
          <p className="type-body-sm">{error}</p>
          <button type="button" className="btn-secondary" disabled={busy} onClick={reload}>Reload</button>
        </div>}
        {order && <>
          {order.blocked && <p role="status" className="type-body-sm text-text-secondary">{order.blocked}</p>}
          <DashboardSection title="Order Information" presentation="inline">
            <AdminDetailGrid items={[
              ["Buyer", order.buyer], ["Sales Channel", modeLabel(order.mode)], ["Delivery Method", methodLabel(order.fulfilment?.method)],
            ]} />
          </DashboardSection>
          <ShippingDetails shipment={order.fulfilment} />
          <DashboardSection title="Dispatch Items" presentation="inline">
            <FactoryDataSurface>
              <FactoryTable mobileLayout="stack" rowKey={item => item.sku_id} rows={order.items || []}
                emptyTitle="No dispatch items" columns={[
                  { key: "product", label: "Product", render: item => <div className="min-w-0 break-words">
                    <div className="font-semibold">{item.name}</div><div className="type-caption text-text-secondary">{item.code}</div>
                  </div> },
                  { key: "quantity", label: "Packs", align: "right" },
                  ...(dispatch?.status !== "completed" ? [{ key: "committed", label: "Committed", align: "right" }] : []),
                  ...(dispatch ? [{ key: "allocations", label: "Batch Allocation", render: item => {
                    const line = lines.find(row => row.finished_good_id === item.sku_id);
                    return line ? <DispatchAllocationSummary item={{ ...line, read_only: !packing }} sku={skuFor(item)}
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
            {packing && !fullyAllocated && <p className="mt-2 type-caption text-text-secondary">Allocate batches for every item before verifying packing.</p>}
          </DashboardSection>
          <DashboardSection title="Dispatch Details" presentation="inline"
            action={<button type="button" className="btn-secondary" disabled={busy} onClick={print}>Print Packing Slip</button>}>
            {dispatch ? <AdminDetailGrid items={[
              ["Dispatch Number", dispatch.dispatch_no], ["Dispatch Date", dispatch.dispatch_date && formatFactoryDate(dispatch.dispatch_date)],
              ["Packing Verified", dispatch.packing_verified_at && formatOperationalMoment(dispatch.packing_verified_at)],
              ["Ready for Collection", dispatch.pickup_ready_at && formatOperationalMoment(dispatch.pickup_ready_at)],
              [collecting ? "Collected" : "Dispatched", dispatch.completed_at && formatOperationalMoment(dispatch.completed_at)],
              ["Courier", order.carrier], ["Tracking Reference", order.tracking_reference],
            ].filter(([, value]) => value)} /> : <p className="type-body-sm text-text-secondary">Start preparation to create a dispatch draft.</p>}
            {handover && !collecting && complete && <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Courier" required><input className="control w-full" required maxLength={80} value={courier}
                disabled={busy} onChange={event => setCourier(event.target.value)} /></Field>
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
