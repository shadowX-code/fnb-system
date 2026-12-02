import { useState } from "react";
import AdminSearchField from "../../../../components/forms/AdminSearchField.jsx";
import Field from "../../../../components/forms/AdminFormField.jsx";
import { AdminDetailGrid } from "../../../../components/layout/AdminSettingsSection.jsx";
import { AdminCursorPagination } from "../../../../components/tables/AdminPagination.jsx";
import Drawer from "../../../../components/ui/Drawer.jsx";
import StatusBadge from "../../../../components/ui/StatusBadge.jsx";
import { factoryService } from "../../../../services/factoryService.js";
import { formatOperationalMoment } from "../../../../lib/dateTime.js";
import { salesModes } from "../../utils/agentshipLabels.js";
import useResource from "../../hooks/useAgentshipResource.js";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import FactoryRowActions from "../FactoryRowActions.jsx";
import FinishedGoodDispatchModal from "./FinishedGoodDispatchModal.jsx";
import { printFulfilmentSlip } from "./fulfilmentSlip.js";

const scope = "factory_finished_goods_dispatch.";
const modeLabel = mode => mode === "direct" ? "Direct Sales" : salesModes[mode];
const methodLabel = method => method === "pickup" ? "Self Pickup" : "Delivery";
export const stageLabel = {
  pending: "Pending Preparation", preparing: "Preparing", packed: "Packed",
  ready_for_collection: "Ready for Collection", collected: "Collected",
  dispatched: "Dispatched", delivered: "Delivered", received: "Received", cancelled: "Cancelled",
};

export function fulfilmentActionLabel(stage) {
  return stage && stage !== "pending" ? "Resume Fulfilment" : "Prepare Shipment";
}

function FulfilmentStatus({ value }) {
  return <StatusBadge status={value === "collected" || value === "delivered" ? "completed"
    : value === "pending" ? "pending" : "in_progress"}>{stageLabel[value] || value}</StatusBadge>;
}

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

export default function OrderFulfilmentQueue({ selection, finishedGoods, customers, can, onOpen, onClose, onCompleted, ui }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const load = useResource(() => factoryService.factoryAgentshipFulfilment("queue", null, { search, offset: page * 25 }),
    JSON.stringify([search, page, revision]));
  const refresh = () => setRevision(value => value + 1);
  return <div className="space-y-3">
    <AdminSearchField label="Search fulfilment" placeholder="Order reference or buyer" value={search} maxLength={120}
      onChange={value => { setSearch(value); setPage(0); }} />
    {load.error ? <div role="alert" className="flex items-center gap-3">
      <p className="type-body-sm text-danger">{load.error}</p>
      <button type="button" className="btn-secondary" onClick={refresh}>Retry</button>
    </div> : <FactoryDataSurface>
      <FactoryTable mobileLayout="stack" loading={load.loading} rows={load.data?.items || []}
        emptyTitle={search ? "No matching orders" : "No orders awaiting fulfilment"}
        columns={[
          { key: "number", label: "Source Reference" },
          { key: "buyer", label: "Buyer" },
          { key: "mode", label: "Sales Channel", render: row => modeLabel(row.mode) },
          { key: "method", label: "Delivery Method", render: row => methodLabel(row.method) },
          { key: "quantity", label: "Packs", align: "right" },
          { key: "progress", label: "Fulfilment", render: row => <FulfilmentStatus value={row.progress} /> },
          { key: "actions", label: "Actions", align: "right", render: row => <FactoryRowActions onView={() => onOpen({ id: row.id })}
            primaryAction={(can(scope + "create") || row.dispatch_id && (can(scope + "edit") || can(scope + "complete")))
              ? { label: fulfilmentActionLabel(row.progress), onClick: () => onOpen({ id: row.id }) } : null} /> },
        ]} />
      <AdminCursorPagination page={page + 1} hasNext={!!load.data?.has_more} loading={load.loading}
        onPrevious={() => setPage(value => Math.max(0, value - 1))} onNext={() => setPage(value => value + 1)} />
    </FactoryDataSurface>}
    {selection && <OrderFulfilmentDrawer key={selection.id || selection.reference} selection={selection}
      finishedGoods={finishedGoods} customers={customers} can={can} ui={ui} close={onClose}
      changed={completed => { refresh(); if (completed) onCompleted(); }} />}
  </div>;
}

function OrderFulfilmentDrawer({ selection, finishedGoods, customers, can, close, changed, ui }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [courier, setCourier] = useState("");
  const [tracking, setTracking] = useState("");
  const load = useResource(() => factoryService.factoryAgentshipFulfilment("detail", selection.id, { reference: selection.reference }), revision);
  const order = result || load.data;
  const dispatch = order?.dispatch;
  const shipment = order?.fulfilment;
  const pickup = shipment?.pickup;
  const address = shipment?.address;
  const edit = can(scope + "edit");
  const complete = can(scope + "complete");
  const activeDraft = dispatch?.status === "draft";
  const reload = () => { setResult(null); setError(""); setRevision(value => value + 1); };

  async function run(action, payload = {}, form = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await factoryService.factoryAgentshipFulfilment(action, order.id, { ...payload, updated_at: dispatch?.updated_at });
      setResult(updated);
      changed(action === "complete");
    } catch (cause) {
      if (form) throw cause;
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  async function confirmHandover() {
    const confirmLabel = pickup ? "Confirm Collection" : "Confirm Dispatch";
    if (!await ui?.confirm?.({
      title: confirmLabel,
      message: pickup ? "Confirm the customer has collected the packed items. This posts the stock movement."
        : "Confirm the courier has received the packed items. This posts the stock movement.",
      confirmLabel, tone: "warning",
    })) return;
    await run("complete", { carrier: courier, tracking_reference: tracking });
  }
  function print() {
    try { printFulfilmentSlip(order); } catch (cause) { setError(cause.message); }
  }

  return <Drawer width="xl" eyebrow="Warehouse fulfilment" title={order?.number || "Prepare Shipment"} onClose={busy ? undefined : close}
    footer={<>
      <button type="button" className="btn-secondary" disabled={busy} onClick={close}>Close</button>
      {order && !order.blocked && !dispatch && can(scope + "create") && <button type="button" className="btn-primary"
        disabled={busy} onClick={() => void run("prepare")}>Start Preparation</button>}
      {activeDraft && !order.blocked && dispatch.packing_verified_at && complete && (pickup && !dispatch.pickup_ready_at
        ? <button type="button" className="btn-primary" disabled={busy} onClick={() => void run("ready")}>Mark Ready for Collection</button>
        : <button type="button" className="btn-primary" disabled={busy || (!pickup && !courier.trim())}
          onClick={() => void confirmHandover()}>{pickup ? "Confirm Collection" : "Confirm Dispatch"}</button>)}
    </>}>
    <div className="space-y-4">
      {load.loading && !order && <p role="status">Loading fulfilment…</p>}
      {(load.error || error) && <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="type-body-sm text-danger">{load.error || error}</p>
        <button type="button" className="btn-secondary" disabled={busy} onClick={reload}>Reload</button>
      </div>}
      {order && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FulfilmentStatus value={order.progress} />
          <button type="button" className="btn-secondary" disabled={busy} onClick={print}>Print Packing Slip</button>
        </div>
        {order.blocked && <p role="status" className="type-body-sm text-text-secondary">{order.blocked}</p>}
        <AdminDetailGrid items={[
          ["Buyer", order.buyer], ["Channel", modeLabel(order.mode)],
          ["Delivery Method", shipment?.method && methodLabel(shipment.method)], ["Dispatch", dispatch?.dispatch_no],
          ["Recipient", address?.recipient], ["Recipient Phone", address?.phone],
          ["Delivery Address", address && [address.line1, address.line2, [address.postcode, address.city].filter(Boolean).join(" "), address.state].filter(Boolean).join("\n")],
          ["Pickup Point", pickup?.name], ["Collection Address", pickup?.address], ["Collection Hours", pickup?.hours],
          ["Collection Contact", pickup?.contact], ["Collection Instructions", pickup?.instructions],
          ["Packed", dispatch?.packing_verified_at && formatOperationalMoment(dispatch.packing_verified_at)],
          ["Ready", dispatch?.pickup_ready_at && formatOperationalMoment(dispatch.pickup_ready_at)],
          ["Carrier", order.carrier], ["Tracking Reference", order.tracking_reference],
        ].filter(([, value]) => value)} />
        <FactoryTable mobileLayout="stack" rows={(order.items || []).map(item => ({ ...item, id: item.sku_id }))}
          columns={[
            { key: "name", label: "Product" }, { key: "code", label: "SKU" },
            { key: "quantity", label: "Packs", align: "right" }, { key: "committed", label: "Committed", align: "right" },
            ...(dispatch?.packing_verified_at ? [{ key: "picked", label: "Picked Batches", render: item =>
              dispatch.items.find(line => line.finished_good_id === item.sku_id)?.allocations
                .map(batch => [batch.batch_no, batch.quantity].join(" × ")).join(", ") || "—" }] : []),
          ]} />
        {activeDraft && !order.blocked && edit && !dispatch.packing_verified_at && <FinishedGoodDispatchModal embedded linkedOrder
          key={dispatch.updated_at} initialValue={dispatch} finishedGoods={finishedGoods} customers={customers} onClose={close}
          onSave={form => run("save", { items: pickedLines(form.items) }, true)}
          onComplete={form => run("pack", { items: pickedLines(form.items) }, true)} />}
        {activeDraft && !order.blocked && dispatch.packing_verified_at && <>
          {!pickup && complete && <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Courier"><input className="control w-full" required maxLength={80} value={courier}
              disabled={busy} onChange={event => setCourier(event.target.value)} /></Field>
            <Field label="Tracking reference"><input className="control w-full" maxLength={100} value={tracking}
              disabled={busy} onChange={event => setTracking(event.target.value)} /></Field>
          </div>}
          {edit && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run("reopen")}>Reopen Packing</button>}
        </>}
      </>}
    </div>
  </Drawer>;
}
