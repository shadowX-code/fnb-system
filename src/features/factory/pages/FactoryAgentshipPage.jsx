import { PayoutDestinationDetails } from "../components/AgentAccountGovernance.jsx";
import { Boxes, CheckCircle2, ClipboardList, PackageCheck, PackageMinus, Store, TriangleAlert, Truck, Wallet } from "lucide-react";
import { FulfilmentMethodBadge, FulfilmentStatus, fulfilmentActionLabel, methodLabel, stageLabel } from "../components/dispatch/fulfilmentPresentation.jsx";
import { fulfilmentSlipLines } from "../components/dispatch/fulfilmentSlip.js";
import DownloadPaymentSlip from "../components/DownloadPaymentSlip.jsx";
import AgentshipAuditHistory from "../components/AgentshipAuditHistory.jsx";
import { useEffect, useRef, useState } from "react";
import FulfilmentDestinationCard from "../components/dispatch/FulfilmentDestinationCard.jsx";
import { AdminDetailGrid } from "../../../components/layout/AdminSettingsSection.jsx";
import { salesChannels } from "../utils/agentshipLabels.js";
import useResource from "../hooks/useAgentshipResource.js";
import AgentshipOverview from "./AgentshipOverview.jsx";
import SettlementsWorkspace from "./SettlementsWorkspace.jsx";
import AssistedTradeDrawer from "./AssistedTradeDrawer.jsx";
import ConsignmentSaleDrawer from "../components/ConsignmentSaleDrawer.jsx";
import ConsignmentReturns, { CreateConsignmentReturn } from "./ConsignmentReturns.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import AdminFilterToolbar, { allFilterOption } from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import CourierField, { courierPayload, courierSelection, courierSelectionIssue } from "../components/dispatch/CourierField.jsx";
import MonthPickerField from "../../../components/forms/MonthPickerField.jsx";
import AdminSummaryGrid from "../../../components/ui/AdminSummaryGrid.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import { AdminCursorPagination } from "../../../components/tables/AdminPagination.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { factoryService } from "../../../services/factoryService.js";
import Field from "../../../components/forms/AdminFormField.jsx";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import { FactoryCellEntity, FactoryCellMuted } from "../components/FactoryTableCell.jsx";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { earningsActions, settlementActions, tradeActions } from "./factoryAgentshipActions.js";

const pages = {
  orders: ["Orders", "Review payment, fulfilment and delivery across your sales channels."],
  consignment: ["Consignment", "Track requests, batch custody, confirmed sales and stock adjustments."],
};
const path = "/factory/agent-programme/";
const moneyFormatter = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const money = (value) => value == null ? "—" : moneyFormatter.format(Number(value));
const modeLabels = { ...salesChannels, customer_referral: salesChannels.referral, agent_referral: "Agent Referral" };
const label = (value) => modeLabels[value] || (value ? String(value).replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase()) : "—");
const wholesaleReview = {
  shipping_quote_required: ["Shipping quote under review", "Confirm the shipping fee. FeedX will recheck eligibility automatically."],
  shipping_details_required: ["Shipping details missing", "Review the saved order details. If the shipping or pickup snapshot is missing, cancel this order and create a replacement."],
  stock_review: ["Stock under review", "Check Warehouse availability. Confirm the order when all quantities are available."],
  payment_instructions_missing: ["Payment instructions missing", "Set payment instructions in Programme Settings, then arrange a replacement order."],
};
function tradeStatus(row) {
  if ((row.fulfilment?.method || row.delivery_method) === "pickup") {
    if (row.status === "dispatched") return "Ready for collection";
    if (row.status === "delivered") return "Collected";
  }
  if (!["wholesale", "referral", "direct", "dropshipping"].includes(row.mode)) return label(row.status);
  if (row.payment_readiness === "expired") return "Payment expired";
  if (row.payment_readiness === "ready_to_pay") return "Pending Payment";
  if (row.payment_readiness === "under_review") return "Payment under review";
  if (row.status === "submitted") return wholesaleReview[row.confirmation_review_reason]?.[0] || "Order under review";
  return label(row.status);
}
const date = (value) => value ? formatOperationalMoment(value) : "—";
const number = (row) => row.number || row.order_no || row.statement_no || row.month || row.reference || row.title || "Record";
const agent = (row) => row.agent_name || row.customer_name || row.customer_snapshot?.name || row.buyer?.name || "—";
const errorClass = "type-body-sm font-semibold text-danger";
const deliveryLabel = value => methodLabel(value, "Not recorded");
const paymentLabel = (value) => ({ unsubmitted: "No evidence", submitted: "Under review", verified: "Verified", rejected: "Rejected" })[value] || label(value);
const orderBuckets = [
  { key:"action_required", label:"Action Required", icon:TriangleAlert, tone:"warning" },
  { key:"pending_payment", label:"Pending Payment", icon:Wallet, tone:"neutral" },
  { key:"pending_fulfilment", label:"Pending Fulfilment", icon:PackageCheck, tone:"info" },
  { key:"ready_collection", label:"Ready for Collection", icon:Store, tone:"success" },
  { key:"in_transit", label:"In Transit", icon:Truck, tone:"info" },
  { key:"completed", label:"Completed", icon:CheckCircle2, tone:"success" },
];
const orderQueueKeys = new Set([...orderBuckets.map(({ key }) => key), "order_review", "shipping_quote", "payment_review", "ready_dispatch"]);

function OrderBadge({ row }) {
  const status = tradeStatus(row);
  const semantic = ["ready_to_pay","under_review","awaiting_shipping_quote","payment_instructions_missing"]
    .includes(row.payment_readiness) ? "pending" : row.payment_readiness === "expired" ? "expired" :
      ({ dispatched: "in_progress", delivered: "completed" })[row.status] || row.status;
  return <StatusBadge status={semantic}>{status}</StatusBadge>;
}

function actionLabel(action, row) {
  if (action === "order_deliver" && (row.fulfilment?.method || row.delivery_method) === "pickup") return "Confirm Collection";
  if (action === "order_approve") return "Confirm Order";
  return tradeActions[action]?.label || earningsActions[action]?.label;
}

function recordCommand(family, action, row, extra = {}, canRestock = false) {
  return { family, action, record: row, canRestock,
    initial: action.startsWith("staff_") ? { amount: row.outstanding ?? row.amount, method: "bank_transfer" }
      : action === "order_tracking_update" ? { courier: courierSelection(row), tracking_reference: row.tracking_reference } : undefined,
    payload: { id: row.id, ...(action.startsWith("review_") && row.payment?.id && { payment_id: row.payment.id }), ...extra } };
}


function LoadingError({ error, retry }) {
  return error && <div role="alert" className="space-x-2">
    <span className={errorClass}>{error}</span>
    <button className="btn-secondary" type="button" onClick={retry}>Retry</button>
  </div>;
}

function DispatchPicker({ row, programme, value, change, disabled }) {
  const load = useResource(() => factoryService.factoryAgentshipTrade(programme, "trade_dispatch_candidates", { id: row.id }), row.id);
  return <><SearchableSelect ariaLabel="Completed Factory dispatch" value={value || ""} onChange={change}
    disabled={disabled || load.loading} emptyText="No matching completed dispatch" options={(load.data?.items || []).map((item) => ({
      value: item.id, label: `${item.number} · ${item.dispatch_date}`,
    }))} />
    {load.error && <p className={errorClass} role="alert">{load.error}</p>}
    <p className="type-caption text-text-secondary">Use {number(row)} as the reference on the <a className="underline" href="/factory/warehouse/dispatch">Factory dispatch</a>.</p>
  </>;
}

function CommandDialog({ command, programme, candidates, busy, error, close, submit }) {
  const definition = (command.family === "earnings" ? earningsActions : command.family === "settlements" ? settlementActions : tradeActions)[command.action];
  const [form, setForm] = useState({ ...definition.defaults, ...command.initial });
  const receipt = useRef(null);
  const [destinationConfirmed, setDestinationConfirmed] = useState(false);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const isMissing = (field) => field.required && (field.type === "courier"
    ? Boolean(courierSelectionIssue(form[field.name])) : !String(form[field.name] ?? "").trim());

  function onSubmit(event) {
    event.preventDefault();
    const fields = definition.fields || [];
    if (fields.some(isMissing) || (command.bank && !destinationConfirmed)) return;
    const { courier, ...values } = form;
    const body = { ...command.payload, ...values, ...(courier && courierPayload(courier)) };
    if (command.bank) body.recipient_reconciled = destinationConfirmed;
    if (body.decision === "reject" && !body.reason?.trim()) return;
    if (body.decision) {
      body.approve = body.decision === "verify";
      delete body.decision;
    }
    const fingerprint = JSON.stringify(body);
    if (receipt.current?.fingerprint !== fingerprint) receipt.current = { fingerprint, id: crypto.randomUUID() };
    submit(definition.action || command.action, { ...body, request_id: receipt.current.id });
  }

  const fields = form.decision === "reject"
    ? [...(definition.fields || []), { name: "reason", label: "Rejection reason (shown to the agent)", type: "textarea", required: true }]
    : definition.fields;
  const actionTitle = command.title || (command.record ? actionLabel(command.action, command.record) || definition.label : definition.label);
  return <Modal title={actionTitle} description={command.record && number(command.record)} onClose={busy ? undefined : close}
    footer={<><button type="button" className="btn-secondary" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" form="agentship-command" className="btn-primary" disabled={busy || fields?.some(isMissing) || Boolean(command.bank && !destinationConfirmed)}>{busy ? "Saving…" : definition.submitLabel || actionTitle}</button></>}>
    <form id="agentship-command" onSubmit={onSubmit} className="space-y-4">
      {command.action === "order_approve" && command.record?.mode === "wholesale" &&
        <p className="type-body-sm">FeedX will recheck the customer, shipping, payment instructions and available stock before releasing this order for payment.</p>}
      {command.action === "order_confirm_delivery_fee" && command.record?.confirmation_review_reason === "shipping_quote_required" &&
        <p className="type-body-sm">A confirmed shipping fee releases the order for payment when the remaining checks pass.</p>}
      {["order_confirm_delivery_fee","consignment_confirm_delivery_fee"].includes(command.action) &&
        <p className="type-body-sm">Enter the fee before any subsidy. FeedX applies the shipping offer saved with the order.</p>}
      {command.action.startsWith("review_") && <div className="type-body-sm space-y-1">
        <p className="font-semibold">{money(command.record.payment?.amount ?? command.record.amount)} · {command.record.payment?.reference}</p>
        <p className="whitespace-pre-wrap break-words">{command.record.payment?.evidence}</p>
        <p>{[command.record.payment?.paid_on, command.record.payment?.method && label(command.record.payment.method), command.record.payment?.notes].filter(Boolean).join(" · ")}</p>
      </div>}
      {command.action.startsWith("review_") && command.record?.payment?.has_slip &&
        <DownloadPaymentSlip programme={programme} payment={command.record.payment} />}
      {["earnings_settle","record_reward_transfer"].includes(command.action) && <p className="type-body-sm">
        {Number(command.record?.amount) > 0 ? "Record the reference for the external payout of " + money(command.record.amount) + "." :
          "Record the reference for this reconciliation."}</p>}
      {command.bank && <>
        <PayoutDestinationDetails programme={programme} bank={command.bank} version={command.bank.version_id} />
        <label className="flex items-start gap-2 type-body-sm">
          <input type="checkbox" checked={destinationConfirmed} onChange={event => setDestinationConfirmed(event.target.checked)} disabled={busy} />
          I reconciled the recipient and verified the external transfer went to this account.
        </label>
      </>}
      {(fields || []).map((field) => {
        const value = form[field.name];
        const change = (next) => set(field.name, next);
        let control;
        if (field.type === "courier") return <CourierField key={field.name} value={value} onChange={change} disabled={busy} />;
        if (field.type === "date") return <DatePickerField key={field.name} label={field.label} required value={value || ""} onChange={change} disabled={busy} />;
        if (field.type === "choice") return <SelectField key={field.name} label={field.label} required value={value || ""} disabled={busy}
          onChange={change} options={field.options.map(([v, title]) => ({ value: v, label: title }))} />;
        if (field.type === "dispatch") control = <DispatchPicker row={command.record} programme={programme} value={value} change={change} disabled={busy} />;
        else if (field.type === "select") control = <SearchableSelect ariaLabel={field.label} value={value || ""} onChange={change}
          options={candidates.map((item) => ({ value: item.agent_id, label: item.agent_name }))} disabled={busy} />;
        else if (field.type === "returned_items") control = <div className="space-y-2">{(command.record.items || []).map((item) => <Field key={item.sku_id} label={item.label}>
          <input className="control w-full" type="number" min={0} max={item.quantity} step={1} disabled={busy}
            value={(value || []).find((entry) => entry.sku_id === item.sku_id)?.quantity || ""} onChange={(event) => {
              const quantity = Number(event.target.value);
              const remaining = (value || []).filter((entry) => entry.sku_id !== item.sku_id);
              change(quantity ? [...remaining, { sku_id: item.sku_id, quantity }] : remaining);
            }} />
        </Field>)}</div>;
        else if (field.type === "restock") control = command.canRestock ? <input type="checkbox" checked={Boolean(value)} disabled={busy}
          onChange={(event) => change(event.target.checked)} /> : <p className="type-caption text-text-secondary">Use Factory batch reconciliation for any physical stock return.</p>;
        else if (field.type === "month") return <MonthPickerField key={field.name} label={field.label} emptyLabel="Select month" value={value || ""} disabled={busy} onChange={change} />;
        else if (field.type === "textarea") control = <textarea className="control w-full" rows={4} maxLength={2000} value={value || ""}
          required={field.required} disabled={busy} onChange={(event) => change(event.target.value)} />;
        else control = <input className="control w-full" type={field.type || "text"} step={field.type === "number" ? "0.01" : undefined}
          value={value ?? ""} readOnly={field.readOnly} required={field.required} maxLength={field.maxLength ?? 300} disabled={busy}
          onChange={(event) => change(field.type === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value)} />;
        return <Field as={["returned_items", "dispatch", "customer", "select"].includes(field.type) ? "div" : "label"} key={field.name} label={field.label}>{control}</Field>;
      })}
      {error && <p role="alert" className={errorClass}>{error}</p>}
    </form>
  </Modal>;
}

const consignmentMetrics = [
  ["custody_packs","Stock in hand (packs)"],
  ["unissued_amount","Confirmed, awaiting statement",money],["issued_outstanding","Issued and unpaid",money],
  ["issued_overdue","Overdue within issued balance",money],
];

const consignmentCards = [
  ["exposure_packs","Stock Exposure",Boxes,"info"],
  ["sellable_packs","Available to Sell",PackageCheck,"success"],
  ["pending_return_packs","Pending Return",PackageMinus,"warning"],
  ["unissued_amount","Awaiting Statement",ClipboardList,"neutral",money],
  ["issued_outstanding","Outstanding",Wallet,"info",money],
  ["issued_overdue","Overdue",TriangleAlert,"danger",money],
];

function ConsignmentBadge({row}) {
  const names = {submitted:"Requested",dispatched:"In Transit",received:"Received",closed:"Closed"};
  const tones = {submitted:"warning",dispatched:"info",received:"success",closed:"neutral"};
  return <StatusBadge tone={tones[row.status]} status={row.status}>{names[row.status] || label(row.status)}</StatusBadge>;
}

function ConsignmentSettlements({ row, onStatement }) {
  const sales = (row.events || []).filter(event => event.kind === "sale" && event.status === "approved");
  const statements = [...new Set(sales.map(event => event.settlement_id).filter(Boolean))];
  if (!row.consignment_balances) return null;
  return <DashboardSection title="Consignment account" presentation="inline" contentClassName="space-y-2">
    <AdminDetailGrid items={consignmentMetrics.map(([key,label,format]) => [label,
      format ? format(row.consignment_balances[key]) : row.consignment_balances[key]])} />
    {statements.length > 0 && <div className="flex flex-wrap gap-2">
      {statements.map((id,index) => <button type="button" className="btn-secondary" key={id}
        onClick={() => onStatement(id)}>View statement {statements.length > 1 ? index+1 : ""}</button>)}
    </div>}
  </DashboardSection>;
}

function Detail({ family, detailAction, id, programme, refresh, manage, canViewDispatch, canDispatch, onAction, onStatement, onRecordSales, close }) {
  const [retry, setRetry] = useState(0);
  const detail = useResource(() => factoryService.factoryAgentshipTrade(programme, detailAction, { id }),
    JSON.stringify([programme, id, refresh, retry]));
  const row = detail.data;
  const isOrder = detailAction === "order_detail";
  const actions = row ? recordActions(detailAction, row).filter(action => !action.endsWith("dispatch_link") || canViewDispatch) : [];
  const prepare = canDispatch && structuredFulfilment(row) && row?.fulfilment_eligible !== false;
  const primary = isOrder ? orderPrimary(actions, prepare) : consignmentPrimary(actions, prepare);
  const canRecord = onRecordSales && !isOrder && row?.status === "received" && row.lots?.some(lot => Number(lot.available_quantity)>0);
  const show = (action, extra, canRestock) => onAction(action, row, extra, canRestock);
  const secondary = actions.filter(action => action !== primary && (!structuredFulfilment(row) || !action.endsWith("dispatch_link")));
  return <Drawer title={row ? number(row) : "Record details"} onClose={close} width="lg"
    eyebrow={isOrder ? "Order details" : "Consignment request"}
    status={row && (isOrder ? <OrderBadge row={row} /> : <ConsignmentBadge row={row} />)}
    footer={<><button type="button" className="btn-secondary" onClick={close}>Close</button>
      {canRecord && <button type="button" className="btn-primary" onClick={() => onRecordSales(row)}>Record Sales</button>}
      {row && <FactoryRowActions primaryAction={primary && (manage || primary === "dispatch") ? {
        label: primary === "dispatch" ? prepareLabel(row) : actionLabel(primary,row), onClick: () => show(primary),
      } : null} secondaryActions={manage ? secondary.map(action => ({
        key: action, label: actionLabel(action,row), onClick: () => show(action), destructive: /_(cancel|reject)$/.test(action),
      })) : []} />}</>}>
    {detail.loading && <p role="status">Loading details…</p>}
    <LoadingError error={detail.error} retry={() => setRetry(current => current + 1)} />
    {row && <div className="space-y-4">
      {isOrder ? <OrderDetailSections row={row} programme={programme} /> : <>
        <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Consignment stock" items={[
          { label:"Requested packs", value:row.quantity },
          { label:"Physical Custody", value:row.stock_activity?.in_hand ?? "—", icon:Boxes },
          { label:"Available to Sell", value:row.stock_activity?.sellable ?? "—", tone:"success", icon:PackageCheck },
          { label:"Pending Return", value:row.stock_activity?.pending_return ?? "—", tone:"warning", icon:PackageMinus },
          { label:"Confirmed Sold", value:row.stock_activity?.sold ?? "—", tone:"info", icon:CheckCircle2 },
          { label:"Stock Value", value:money(row.amount), icon:Wallet },
        ]} />
        <FulfilmentDestinationCard shipment={row.fulfilment} />
        <DashboardSection title="Agent and request" presentation="inline">
          <AdminDetailGrid items={[
            ["Agent",agent(row)], ["Created",date(row.created_at)], ["Recorded by",row.staff_name],
            ["Rank",row.eligibility?.rank], ["Fulfilment",row.fulfilment_status && <FulfilmentStatus value={row.fulfilment_status} />],
            ["Dispatch reference",row.dispatch_number], ["Received",row.received_at && date(row.received_at)],
            ["Receipt confirmed by",row.receipt_confirmation?.employee_name], ["Receipt evidence",row.receipt_confirmation?.reference],
            ["Notes",row.assistance?.notes],
          ].filter(([, value]) => value && value !== "—")} />
        </DashboardSection>
        <DetailsTable title="Products" items={row.items} />
        {row.eligibility && <DashboardSection title="Current eligibility" presentation="inline">
          <AdminDetailGrid items={[
            ["Membership",label(row.eligibility.membership)], ["Consignment approval",label(row.eligibility.approval)],
            ["Approved limit",row.eligibility.limit_packs == null ? "—" : row.eligibility.limit_packs + " packs"],
            ["Stock exposure",row.eligibility.exposure_packs + " packs"],
            ["Delivery fee",row.delivery_rule === "manual" && row.delivery_fee == null ? "Awaiting quotation" : money(row.delivery_fee)],
          ]} />
          {(row.eligibility.blocker || row.fulfilment_blocker) && <p role="status" className="mt-2 type-body-sm text-text-secondary">{row.eligibility.blocker || row.fulfilment_blocker}</p>}
        </DashboardSection>}
      </>}
      {isOrder && ["wholesale","referral","dropshipping"].includes(row.mode) && row.status === "submitted" &&
        <p className="type-body-sm text-text-secondary">{wholesaleReview[row.confirmation_review_reason]?.[1] ||
          (row.fulfilment?.delivery_rule === "manual" && row.delivery_fee == null
            ? "Confirm the shipping fee before confirming the order." : "Review this pending order and confirm it to release it for payment.")}</p>}
      {!structuredFulfilment(row) && actions.some(action => action.endsWith("dispatch_link")) && <p className="type-body-sm text-text-secondary">
        Complete the <a className="underline" href="/factory/warehouse/dispatch">Factory dispatch</a> using {number(row)} as the reference.
      </p>}
      {!!row.retail_receipts?.length && <section><h3 className="type-heading-sm">Wholesale retail sales evidence</h3>
        <ul className="divide-y">{row.retail_receipts.map((receipt) => <li key={receipt.id} className="space-y-2 py-3">
          <strong>{receipt.reference}</strong> · {receipt.sold_on} · {receipt.packs} packs · <StatusBadge status={label(receipt.status)} />
          <p>{receipt.evidence}</p>{receipt.verified_reference && <p>Verified source · {receipt.verified_reference}</p>}{receipt.review_note && <p>{receipt.review_note}</p>}
          {receipt.refunded_packs > 0 && <p>{receipt.refunded_packs} refunded</p>}
          {receipt.refunds?.map(refund => refund.reference_code && <p key={refund.reference_code}>{refund.reference_code} · {refund.packs} packs</p>)}
          {manage && <div className="flex flex-wrap gap-2">{(receipt.status === "submitted" ? ["retail_approve","retail_reject"] :
            receipt.status === "approved" && receipt.packs > receipt.refunded_packs ? ["retail_refund"] : []).map(action =>
              <button type="button" className="btn-secondary" key={action} onClick={() => show(action,{receipt_id:receipt.id})}>{tradeActions[action].label}</button>)}</div>}
        </li>)}</ul></section>}
      {!!row.lots?.length && <DashboardSection title="Batch Custody" density="compact" presentation="inline">
        <FactoryTable mobileLayout="stack" rows={row.lots} columns={[
          { key: "batch_no", label: "Batch" }, { key: "label", label: "Product" }, { key: "custody_quantity", label: "In custody (packs)" },
          { key:"available_quantity", label:"Available to Sell", align:"right",
            render:lot=>lot.expiry_date && !lot.expired ? lot.available_quantity : 0 },
          { key:"pending_return_quantity", label:"Pending Return", align:"right" },
          { key:"sold_quantity", label:"Confirmed Sold", align:"right" },
          { key:"expiry_date", label:"Expiry",
            render:lot=><>{lot.expiry_date ? date(lot.expiry_date).split(" · ")[0] : "Unknown"} {lot.expired && <StatusBadge status="expired">Expired</StatusBadge>}</> },
        ]} /></DashboardSection>}
      {!isOrder && (["received","closed"].includes(row.status) || row.events?.some(event => event.kind === "sale"))
        && <ConsignmentSettlements row={row} onStatement={onStatement} />}
      <DetailsTable title="Approved adjustments" items={row.adjustments} />
      <DetailsTable title={detailAction === "order_detail" ? "Returns and adjustments" : "Stock and sales activity"} items={row.events} eventAction={manage ? show : null} />
      <DetailsTable title="Returns" items={row.returns} eventAction={manage ? show : null} />
      <AgentshipAuditHistory programme={programme} record={id} kind={isOrder ? "order" : "consignment"} refresh={refresh} />
    </div>}
  </Drawer>;
}

function OrderFacts({ values }) {
  return <dl className="grid gap-3 sm:grid-cols-2">{values.filter(([, value]) => value != null && value !== "").map(([title,value]) =>
    <div key={title} className="min-w-0"><dt className="type-caption text-text-secondary">{title}</dt>
      <dd className="break-words type-body-sm font-semibold">{value}</dd></div>)}</dl>;
}

function downloadPackingSlip(row) {
  const lines = fulfilmentSlipLines({ brand: "Idamans", number: row.number, fulfilment: row.fulfilment,
    items: row.items.map(({ quantity, product_name, sku_snapshot, price_snapshot }) => ({
      quantity, name: product_name || sku_snapshot?.name || price_snapshot?.product?.name || "Idamans product",
    })) });
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=UTF-8" }));
  const download = Object.assign(document.createElement("a"), { href: url, download: row.number + "-packing-slip.txt" });
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function OrderDetailSections({ row, programme }) {
  const address = row.fulfilment?.address;
  const pickup = row.fulfilment?.pickup;
  const activity = [
    ["Order submitted",row.created_at], ["Shipping fee confirmed",row.delivery_fee_confirmed_at], ["Order confirmed",row.confirmed_at],
    ["Dispatched",row.dispatched_at], [pickup ? "Collected" : "Delivered", row.delivered_at],
    [tradeStatus(row),row.payment_expired_at || row.closed_at],
    ...(row.payment_history || []).flatMap(p => [["Payment evidence recorded",p.submitted_at],
      [p.status === "verified" ? "Payment verified" : "Payment rejected",p.reviewed_at]]),
  ].filter(([, at]) => at).sort((a,b) => Date.parse(b[1]) - Date.parse(a[1]));
  return <>
    <DashboardSection title="Financial summary" contentClassName="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="type-caption text-text-secondary">Total Payable</p>
          <p className="type-section-title font-bold tabular-nums">{row.payable_total == null ? "Shipping fee unconfirmed" : money(row.payable_total)}</p></div>
        <OrderBadge row={row} />
      </div>
      <OrderFacts values={[["Product subtotal",money(row.amount)],["Shipping fee",row.fulfilment && (row.delivery_fee == null ? "Unconfirmed" : money(row.delivery_fee))],
        ["Outstanding",row.outstanding == null ? "Pending confirmed charges" : money(row.outstanding)],
        ["Payment status",<StatusBadge status={row.payment_status}>{paymentLabel(row.payment_status)}</StatusBadge>],
        ["Payment deadline",row.payment_due_at && (row.payment_readiness === "under_review" ? "Paused during review" : date(row.payment_due_at))],
      ]} />
    </DashboardSection>
    <DetailsTable title="Order items" items={row.items} />
    <DashboardSection title="Shipping & Collection"
      action={row.mode === "dropshipping" && address && row.items?.length > 0 && ["approved","dispatched","delivered"].includes(row.status) &&
        row.payment_status === "verified" && <button className="btn-secondary" type="button" onClick={() => downloadPackingSlip(row)}>Download packing slip</button>}><OrderFacts values={[
      ["Delivery method", <FulfilmentMethodBadge method={row.fulfilment?.method} fallback="Not recorded" />], ["Agent",row.agent_name], [row.mode === "dropshipping" ? "Purchasing Factory Customer" : "Customer",row.customer_snapshot?.name || row.customer_name],
      ["Recipient",address?.recipient], ["Phone",address?.phone || row.customer_snapshot?.phone], ["Email",row.customer_snapshot?.email],
      ["Address",address ? [address.line1,address.line2,[address.postcode,address.city].filter(Boolean).join(" "),address.state].filter(Boolean).join(", ") : row.customer_snapshot?.address],
      ["Pickup point",pickup && [pickup.name,pickup.address].filter(Boolean).join(" · ")], ["Collection hours",pickup?.hours],
      ["Collection contact",pickup?.contact], ["Collection instructions",pickup?.instructions],
      ["Warehouse dispatch",row.dispatch_number],["Sales source",label(row.mode)],["Courier",row.carrier],["Tracking reference",row.tracking_reference],["Staff order source",row.assistance?.source && label(row.assistance.source)],
      ["Recorded by",row.staff_name], ["Fulfilment notes",row.assistance?.fulfilment], ["Notes",row.assistance?.notes],
      ["Affiliate attribution evidence",row.assistance?.attribution_evidence],
    ]} /></DashboardSection>
    <DashboardSection title="Payment history">
      {(row.payment_history || (row.payment ? [row.payment] : [])).length ?
        <ul className="divide-y divide-border">{(row.payment_history || [row.payment]).map(p =>
          <li key={p.id} className="space-y-2 py-3 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status}>{paymentLabel(p.status)}</StatusBadge>
            <strong className="type-body-sm">{money(p.amount)} · {p.reference_code || p.reference}</strong>
            <span className="type-caption text-text-secondary">{date(p.submitted_at)}</span>
          </div>
          <OrderFacts values={[["Payment date",p.paid_on],["Transfer / provider reference",p.reference_code && p.reference],["Method",p.method && label(p.method)],["Evidence",p.evidence],["Notes",p.notes],
            ["Rejection reason",p.rejection_reason],["Reviewed",p.reviewed_at && date(p.reviewed_at)]]} />
          {p.has_slip && <DownloadPaymentSlip programme={programme} payment={p} />}
          </li>)}</ul> : <p className="type-body-sm text-text-secondary">No payment evidence recorded.</p>}
    </DashboardSection>
    <DetailsTable title="Returns and refunds" items={row.events} />
    <DashboardSection title="Activity"><ol className="space-y-2">{activity.map(([title,at], index) =>
      <li key={title+at+index} className="flex justify-between gap-3 border-b border-border pb-2 last:border-0 last:pb-0 type-body-sm">
        <span>{title}</span><time className="shrink-0 text-text-secondary" dateTime={at}>{date(at)}</time></li>)}</ol></DashboardSection>
  </>;
}

function DetailsTable({ title, items, eventAction }) {
  if (!Array.isArray(items) || !items.length) return null;
  return <section className="space-y-2"><h3 className="type-heading-sm">{title}</h3>
    <FactoryTable mobileLayout="stack" rows={items} rowKey={(row) => row.id || row.lot_id || row.sku_id || row.source_id} columns={[
      { key: "record", label: "Record", render: (item) => item.reference_code || item.batch_no || item.label || item.product_name || item.name || item.order_number || item.sku_snapshot?.name || item.snapshot?.sku?.name || label(item.kind || item.mode) },
      { key: "quantity", label: "Packs", render: (item) => item.quantity ?? item.quantity_packs ?? item.packs ?? item.remaining_packs ?? (item.items?.length ? item.items.reduce((sum, line) => sum + line.quantity, 0) : "—") },
      ...(title === "Order items" ? [{ key: "unit_price", label: "Unit price", align: "right", render: (item) => money(item.unit_price) }] : []),
      { key: "amount", label: title === "Order items" ? "Line total" : title === "Products" ? "Stock value" : "Amount", align: "right", render: (item) => money(item.amount ?? item.net_amount ?? item.line_total) },
      ...(items.some(item => item.sale_reference) ? [{ key:"sale_reference",label:"Sale evidence",render:item => <>
        {item.external_reference || item.sale_reference || "—"} {item.sold_on && <small className="block text-text-secondary">{item.sold_on}</small>}
        {item.review_blocker && <small className="block text-text-secondary">{item.review_blocker}</small>}
      </> }] : []),
      ...(items.some(item => item.staff_recording || item.confirmed_by) ? [{ key:"sale_actors",label:"Staff evidence",render:item => <>
        {item.staff_recording && <p>Staff-assisted · {item.staff_recording.employee_name || "Staff"}</p>}
        {item.confirmed_by && <small className="block text-text-secondary">Confirmed by {item.confirmed_by} · {date(item.reviewed_at)}</small>}
      </> }] : []),
      ...(items.some((item) => item.status) ? [{ key: "status", label: "Status", render: (item) => item.status ? <StatusBadge status={label(item.status)} /> : "—" }] : []),
      ...(items.some((item) => item.reason || item.reference || item.policy_version) ? [{ key: "reason", label: "Notes", render: (item) => item.reason || item.reference || item.policy_version && `Policy v${item.policy_version}` || "—" }] : []),
      ...(eventAction && items.some((item) => ["submitted", "pending"].includes(item.status)) ? [{ key: "actions", label: "Actions", render: (item) => {
        const type = item.kind;
        const orderReturn = ["Returns", "Returns and adjustments"].includes(title);
        const decisions = type === "sale" ? ["consignment_sale_review", "consignment_sale_reject"]
          : orderReturn ? ["order_return_review", "order_return_reject"] : ["consignment_disposition_review", "consignment_disposition_reject"];
        if (type === "return" && !orderReturn) decisions.splice(1, 0, "consignment_return_no_restock");
        return ["submitted", "pending"].includes(item.status) && <div className="flex flex-wrap gap-2">{decisions.map((action) =>
          <button key={action} className="btn-secondary" type="button" onClick={() => eventAction(action, orderReturn
            ? { adjustment_id: item.id } : { event_id: item.id }, Boolean(item.items?.length && item.items.every((row) => row.lot_id)))}>{tradeActions[action].label}</button>)}</div>;
      } }] : []),
    ]} />
  </section>;
}

function recordActions(detailAction, row) {
  const status = row.status;
  const payment = row.payment_status ?? row.payment?.status;
  const pendingFee = row.mode !== "consignment" && row.payable_total === null
    || (row.fulfilment?.delivery_rule || row.delivery_rule) === "manual" && row.delivery_fee == null;
  if (detailAction === "earnings_statement") {
    if (status === "draft") return ["earnings_adjust", "earnings_approve"];
    if (status === "approved") return ["earnings_settle"];
  }
  if (detailAction === "order_detail") {
    if (row.payment_readiness === "expired") return [];
    return [
      ...(status === "submitted" ? [
        ...(!pendingFee && !["payment_instructions_missing", "shipping_details_required"].includes(row.confirmation_review_reason) ? ["order_approve"] : []),
        "order_reject",
      ] : []),
      ...(pendingFee && ["submitted", "approved"].includes(status) ? ["order_confirm_delivery_fee"] : []),
      ...(["submitted", "approved"].includes(status) ? ["order_cancel"] : []),
      ...(status === "approved" && payment === "submitted" ? ["review_order_payment"] : []),
      ...(!row.online_payment && !pendingFee && status === "approved" && ["unsubmitted", "rejected"].includes(payment) ? ["staff_order_payment"] : []),
      ...(!pendingFee && status === "approved" && payment === "verified" ? ["order_dispatch_link"] : []),
      ...(status === "dispatched" ? ["order_deliver"] : []),
      ...(["direct", "referral", "dropshipping"].includes(row.mode) && ["dispatched", "delivered"].includes(status)
        && (row.fulfilment?.method || row.delivery_method) === "delivery" ? ["order_tracking_update"] : []),
      ...(status === "delivered" ? ["order_return_request"] : []),
    ];
  }
  if (detailAction === "consignment_detail") {
    if (status === "submitted") return [
      ...(pendingFee ? ["consignment_confirm_delivery_fee"] : []),
      ...(!row.eligibility?.blocker ? ["consignment_approve"] : []), "consignment_reject", "consignment_cancel",
    ];
    if (status === "approved") return [pendingFee ? "consignment_confirm_delivery_fee" : "consignment_dispatch_link", "consignment_cancel"];
    if (status === "dispatched") return ["consignment_receive"];
    if (status === "received") return ["consignment_close"];
  }
  if (detailAction === "consignment_settlement_detail" && (payment === "submitted" || status === "payment_submitted")) {
    return ["review_statement_payment"];
  }
  if (detailAction === "consignment_settlement_detail" && status === "outstanding" && ["unsubmitted","rejected"].includes(payment)) return ["staff_statement_payment"];
  return [];
}

function orderPrimary(actions, canDispatch) {
  return ["review_order_payment","order_confirm_delivery_fee","order_approve","staff_order_payment",
    canDispatch && actions.includes("order_dispatch_link") ? "dispatch" : null,"order_deliver"]
    .find(action => action && (action === "dispatch" || actions.includes(action)));
}

function consignmentPrimary(actions, canDispatch) {
  return actions.find(action => ["consignment_confirm_delivery_fee", "consignment_approve", "consignment_receive"].includes(action))
    || (canDispatch && actions.includes("consignment_dispatch_link") ? "dispatch" : null);
}

function structuredFulfilment(row) {
  return ["delivery", "pickup"].includes(row?.fulfilment?.method || row?.delivery_method);
}

function prepareLabel(row) {
  return fulfilmentActionLabel(["preparing", "packed", "ready_for_collection"].includes(row.fulfilment_status) ? row.fulfilment_status : null);
}

function openWarehouse(row) {
  const query = new URLSearchParams({ fulfilment: row.id });
  window.location.assign("/factory/warehouse/dispatch?" + query);
}

const orderTabs = [
  { value: "all", label: "All Orders" },
  ...["wholesale", "dropshipping", "direct", "referral"].map(value => ({ value, label: salesChannels[value] })),
];

function OrderItemsCell({ order }) {
  const [showItems, setShowItems] = useState(false);
  const items = order.items || [];
  const [first] = items;
  if (!first) return <FactoryCellMuted />;

  const itemName = item => item.label || item.sku_code || "Product name unavailable";
  const compact = text => text?.toLowerCase().replace(/\s+/g, "");
  const variantAlreadyShown = first.variant && compact(itemName(first)).includes(compact(first.variant));
  return <div className="min-w-0 max-w-64 break-words">
    <FactoryCellEntity name={itemName(first)} code={variantAlreadyShown ? undefined : first.variant} />
    {items.length > 1 && <>
      <button type="button" className="rounded-sm text-left type-caption font-semibold text-primary-ink underline underline-offset-2"
        aria-haspopup="dialog" aria-label={`+${items.length - 1} more, view all items for ${number(order)}`}
        onClick={() => setShowItems(true)}>+{items.length - 1} more</button>
      {showItems && <Modal title={`Items for ${number(order)}`} size="sm" onClose={() => setShowItems(false)}>
        <ul className="divide-y divide-border" aria-label="Order items">
          {items.map(item => <li key={item.id} className="flex min-w-0 justify-between gap-3 py-2">
            <FactoryCellEntity name={itemName(item)} code={[item.variant, item.sku_code].filter(Boolean).join(" · ")} className="min-w-0 break-words" />
            <span className="shrink-0 type-body-sm tabular-nums">{item.quantity} {Number(item.quantity) === 1 ? "pack" : "packs"}</span>
          </li>)}
        </ul>
      </Modal>}
    </>}
  </div>;
}
const lists = {
  orders: { list: "order_list", detail: "order_detail", noun: "orders" },
  consignment: { list: "consignment_list", detail: "consignment_detail", noun: "consignment requests" },
};

function TradeWorkspace({ view, onNotify }) {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agents.manage");
  const canRecordSales = can("factory_agents.view") && (manage || can("factory_agents.record"));
  const canViewDispatch = can("factory_finished_goods_dispatch.view");
  const canDispatch = canViewDispatch && can("factory_finished_goods_dispatch.create");
  const params = new URLSearchParams(window.location.search);
  const requestedMode = params.get("mode");
  const linkedQueue = params.get("queue");
  const [selectedProgramme, setProgramme] = useState(null);
  const [selection, setSelection] = useState(() => view === "orders" && orderTabs.some(tab => tab.value === requestedMode)
    ? { view, tab: requestedMode } : null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(() => params.get("status") === "submitted" ? "submitted" : "");
  const [cursors, setCursors] = useState([]);
  const [refresh, setRefresh] = useState(0);
  const [detail, setDetail] = useState(() => params.get("order") ? { id: params.get("order"), family: "trade", action: lists[view].detail } : null);
  const [command, setCommand] = useState(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deliveryFilter, setDeliveryFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [queue, setQueue] = useState(() => (view === "orders" ? orderQueueKeys.has(linkedQueue)
    : ["sales", "adjustments", "expiry"].includes(linkedQueue)) ? linkedQueue : "");
  const [actionLoading, setActionLoading] = useState(null);
  const [rowError, setRowError] = useState("");
  const [agentFilter, setAgentFilter] = useState(() => view === "consignment" ? params.get("agent") || "" : "");
  const [saleDrawer, setSaleDrawer] = useState(null);
  const [consignmentTab,setConsignmentTab] = useState("activity");
  const [returnOrder,setReturnOrder] = useState(null);
  const [saleSelection, setSaleSelection] = useState([]);
  const [confirmSales, setConfirmSales] = useState(false);
  const [saleResults, setSaleResults] = useState([]);

  const [mutationError, setMutationError] = useState("");

  const reload = () => setRefresh((current) => current + 1);
  const [directoryAttempt, setDirectoryAttempt] = useState(0);
  const programmes = useResource(() => factoryService.readFactoryAgents({ view: "agents" }), directoryAttempt);
  const requestedProgramme = selectedProgramme || new URLSearchParams(window.location.search).get("programme");
  const programme = programmes.data?.programmes?.find((item) => item.id === requestedProgramme)?.id || programmes.data?.programme_id || programmes.data?.programmes?.[0]?.id;
  const selectedTab = selection?.view === view ? selection.tab : view === "orders" ? "wholesale" : "consignment";
  const mixedOrders = view === "orders" && selectedTab === "all";
  const currentList = lists[view];
  const family = "trade";
  const listPayload = {
    ...(status && { status }), ...(search.trim() && { search: search.trim() }),
    ...(queue && { queue }), ...(cursors.length && { after: cursors.at(-1) }),
    ...(view === "consignment" && agentFilter && { agent_id:agentFilter }),
    ...(view === "orders" && { ...(!mixedOrders && { mode: selectedTab }),
      ...(deliveryFilter && { delivery_method: deliveryFilter }), ...(paymentFilter && { payment_status: paymentFilter }) }),
  };
  const returnsView = view==="consignment" && consignmentTab==="returns";
  const records = useResource(() => factoryService.factoryAgentshipTrade(programme, currentList.list, listPayload),
    programme && !returnsView ? JSON.stringify([programme, view, listPayload, refresh]) : null);

  const summaryScope = view === "orders" && programme ? `${programme}/${selectedTab}` : null;
  const [lastOrderSummary, setLastOrderSummary] = useState(null);
  const loadedOrderSummary = summaryScope && records.data?.summary;
  useEffect(() => {
    if (loadedOrderSummary) setLastOrderSummary({ scope: summaryScope, summary: loadedOrderSummary });
  }, [summaryScope, loadedOrderSummary]);
  const orderSummary = loadedOrderSummary || (lastOrderSummary?.scope === summaryScope ? lastOrderSummary?.summary : null);

  const retailOrders = view === "orders" && ["direct", "referral"].includes(selectedTab);
  const storefront = useResource(() => factoryService.readAgentshipStorefront(programme),
    programme && retailOrders ? JSON.stringify([programme, refresh]) : null);
  const channelReadiness = storefront.data?.channels?.[selectedTab];

  async function open(entry) {
    setMutationError("");
    if (entry.action === "earnings_settle" && Number(entry.record.amount) > 0) {
      try {
        const result = await factoryService.factoryAgentshipSettlements(programme,"payout_destination",{
          family:"rewards",agent_id:entry.record.agent_id,
        });
        const { destination } = result;
        if (!destination) throw Error(result.bank_change_pending ? "A bank account change is pending review." : "This Agent needs a bank account for the current profile.");
        setCommand({ ...entry,bank:destination,payload:{ ...entry.payload,bank_version_id:destination.version_id } });
      } catch (cause) { setMutationError(cause.message); }
      return;
    }
    setCommand(entry);
  }

  async function submit(action, payload) {
    setSaving(true);
    setMutationError("");
    try {
      const mutate = command.family === "settlements" ? factoryService.factoryAgentshipSettlements
        : command.family === "earnings" ? factoryService.factoryAgentshipEarnings : factoryService.factoryAgentshipTrade;
      const result = await mutate(programme, action, payload);
      if (command.family === "settlements") {
        window.location.assign(path + "settlements?" + new URLSearchParams({ programme, statement: result.id }));
        return;
      }
      setCommand(null);
      onNotify?.({ title: "Record updated", tone: "success" });
      reload();
    } catch (error) {
      setMutationError(error.message);
    } finally {
      setSaving(false);
    }
  }

  const matched = records.data?.items || [];
  const custodyAgent = view === "consignment" && records.data?.agents?.find(item => item.id === agentFilter);
  const submittedSales = view === "consignment" && queue === "sales"
    ? matched.flatMap(row => (row.submitted_sales || []).map(sale => ({ ...sale, order:row }))) : [];
  const selectedSales = submittedSales.filter(sale => !sale.blocker && saleSelection.includes(sale.id));
  const filtered = Boolean(search.trim() || status || queue || agentFilter || (view === "orders" && (deliveryFilter || paymentFilter)));
  const statuses = view === "orders" ? ["submitted","approved","dispatched","delivered","expired","cancelled","rejected"]
    : ["submitted","approved","dispatched","received","closed","cancelled","rejected"];
  function resetOrderFilters() {
    setCursors([]); setStatus(""); setSearch(""); setDeliveryFilter(""); setPaymentFilter(""); setQueue(""); setRowError("");
    setAgentFilter(""); setSaleSelection([]); setSaleResults([]);
  }

  async function approveSales() {
    if (saving || selectedSales.length === 0) return;
    setSaving(true); setMutationError("");
    try {
      const result = await factoryService.factoryAgentshipTrade(programme,"consignment_confirm_sales",
        { event_ids:selectedSales.map(sale => sale.id) });
      setSaleResults(result.results || []);
      setSaleSelection([]);
      setConfirmSales(false);
      reload();
    } catch (cause) { setMutationError(cause.message); }
    finally { setSaving(false); }
  }

  useEffect(() => {
    if (!detail || command) return;
    function refreshVisible() {
      if (document.visibilityState === "visible") setRefresh(current => current + 1);
    }
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("focus", refreshVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("focus", refreshVisible);
    };
  }, [detail, command]);

  async function openRecordAction(action, row, extra, canRestock) {
    if (typeof action === "object") { open(action); return; }
    if (extra?.event_id || extra?.adjustment_id || extra?.receipt_id) {
      open(recordCommand("trade",action,row,extra,canRestock));
      return;
    }
    if (actionLoading) return;
    setActionLoading(row.id);
    setRowError("");
    try {
      const latest = await factoryService.factoryAgentshipTrade(programme,currentList.detail,{ id: row.id });
      const current = recordActions(currentList.detail,latest);
      const dispatch = canDispatch && structuredFulfilment(latest) && latest.fulfilment_eligible !== false
        && current.some(item => item.endsWith("dispatch_link"));
      if (action === "dispatch" ? !dispatch : !current.includes(action)) {
        reload();
        throw Error("This record changed. Choose an action from the updated record.");
      }
      if (action === "dispatch") openWarehouse(latest);
      else open(recordCommand("trade",action,latest,extra));
    } catch (cause) {
      if (detail) onNotify?.({ title:"Action unavailable", message:cause.message, tone:"error" });
      setRowError(cause.message);
    } finally {
      setActionLoading(null);
    }
  }

  function rowActions(row) {
    const viewDetails = () => { setRowError(""); setDetail({ id: row.id, family, action: currentList.detail }); };
    const actions = recordActions(currentList.detail, row).filter(action => !action.endsWith("dispatch_link") || canViewDispatch);
    const prepare = canDispatch && structuredFulfilment(row) && row.fulfilment_eligible !== false && actions.some(action => action.endsWith("dispatch_link"));
    const primary = view === "orders" ? orderPrimary(actions, prepare) : consignmentPrimary(actions, prepare);
    const asAction = action => ({ key:action, label:action === "dispatch" ? prepareLabel(row) : actionLabel(action,row),
      disabled: !!actionLoading, destructive: /_(cancel|reject)$/.test(action), onClick: () => void openRecordAction(action,row) });
    const returnAction = view==="consignment" && (row.status==="received" && row.returnable_packs>0
      || ["received","closed"].includes(row.status) && row.stock_activity?.sold>0)
      ? [{key:"return_stock",label:"Return Stock",onClick:()=>setReturnOrder(row)}] : [];
    return <FactoryRowActions onView={viewDetails}
      primaryAction={manage && primary ? asAction(primary) : prepare ? asAction("dispatch") : view==="consignment"
        && canRecordSales && row.status==="received" && row.stock_activity?.sellable>0 ? {
          key:"record_sales",label:"Record Sales",onClick:()=>setSaleDrawer({order:row,
            agent:records.data?.agents?.find(item=>item.id===row.agent_id) || {id:row.agent_id,name:agent(row)}}),
        } : null}
      secondaryActions={manage ? [...actions.filter(action => action !== primary && (!structuredFulfilment(row) || !action.endsWith("dispatch_link"))).map(asAction), ...returnAction] : []} />;
  }
  return <div className="space-y-5">
    <PageHeader section="Agentship" title={pages[view][0]} description={pages[view][1]}
      actions={manage && programme && !returnsView && (view === "consignment" || (view === "orders" && !mixedOrders && selectedTab !== "direct"))
        ? <button className="btn-primary" onClick={() => setCreating(true)}>{view === "consignment" ? "Create Consignment" : "Create Order"}</button>
        : null} />
    {view === "orders" ? <AdminUnderlineTabs tabs={orderTabs}
      value={selectedTab} ariaLabel={pages[view][0]} onChange={(tab) => { setSelection({ view, tab }); resetOrderFilters(); }} /> : null}
    {view==="consignment" && <AdminUnderlineTabs ariaLabel="Consignment views" value={consignmentTab}
      tabs={[{value:"activity",label:"Stock Activity"},{value:"returns",label:"Returns"}]} onChange={setConsignmentTab}/>}
    {returnsView ? <ConsignmentReturns key={programme} programme={programme}
      programmes={programmes.data?.programmes || []} onProgramme={setProgramme} manage={manage}
      canReceive={can("factory_finished_goods_dispatch.complete")} notify={onNotify}/> : <>
    {channelReadiness?.available === false && <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm">
      <StatusBadge status="pending">Checkout unavailable</StatusBadge>
      <span className="text-text-secondary">{label(selectedTab)} storefront orders are currently unavailable.</span>
      {can("factory_agent_programme.view") && <a className="font-semibold text-primary-ink underline"
        href={path + "settings?" + new URLSearchParams({ programme, section: "operations" })}>Review Operations</a>}
    </div>}
    <AdminFilterToolbar compact presentation={currentList ? "surface" : "inline"}
      search={currentList && <AdminSearchField label={"Search"} placeholder="Reference or name" value={search} maxLength={120} onChange={(value) => { setSearch(value); setCursors([]); }} />}
      filters={<><SelectField label="Programme" value={programme || ""} options={(programmes.data?.programmes || []).map((item) => ({ value: item.id, label: item.name }))}
        onChange={(value) => { setProgramme(value); setDetail(null); resetOrderFilters(); }} />
        {currentList && <SelectField label={view === "orders" ? "Order Status" : "Status"} value={status} onChange={(value) => { setStatus(value); setCursors([]); }}
            options={[allFilterOption(""), ...statuses.map((value) => ({ value,
              label: view === "orders" && ["wholesale", "dropshipping"].includes(selectedTab) && value === "submitted" ? "Order under review" :
                view === "orders" && ["wholesale", "dropshipping"].includes(selectedTab) && value === "approved" ? "Confirmed" : label(value),
            }))]} />}
        {view === "consignment" && <SelectField label="Work queue" value={queue}
          onChange={value => { setQueue(value); setCursors([]); setSaleSelection([]); setSaleResults([]); }}
          options={[allFilterOption(""), ...(queue==="sales" ? [{value:"sales",label:"Historical sales"}] : []), { value:"expiry",label:"Expiry risks" }, { value: "adjustments", label: "Stock adjustments to review" }]} />}
        {view === "consignment" && <SelectField label="Agent" searchable value={agentFilter}
          onChange={value => { setAgentFilter(value); setCursors([]); setSaleSelection([]); setSaleResults([]); }}
          options={[allFilterOption(""), ...(records.data?.agents || []).map(item => ({ value:item.id,label:item.name }))]} />}
        {view === "orders" && <>
          <SelectField key="delivery-method" label="Delivery Method" value={deliveryFilter} onChange={(value) => { setDeliveryFilter(value); setCursors([]); }}
            options={[allFilterOption(""), ...["delivery","pickup","unspecified"].map(value => ({ value, label:deliveryLabel(value) }))]} />
          <SelectField key="payment-status" label="Payment Status" value={paymentFilter} onChange={(value) => { setPaymentFilter(value); setCursors([]); }}
            options={[allFilterOption(""), ...["unsubmitted","submitted","verified","rejected"].map(value => ({ value, label:paymentLabel(value) }))]} />
        </>}</>} />
    <LoadingError error={programmes.error || records.error} retry={programmes.error ? () => setDirectoryAttempt((current) => current + 1) : reload} />
    <LoadingError error={rowError} retry={() => { setRowError(""); reload(); }} />
    {summaryScope && <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Order status summary"
      items={orderBuckets.map(bucket => ({
        ...bucket, wrapLabel:true, value:orderSummary?.[bucket.key],
        state:orderSummary?.[bucket.key] != null ? "ready" : records.loading ? "loading" : "unavailable",
        active:queue === bucket.key,
        onClick:() => { resetOrderFilters(); setQueue(queue === bucket.key ? "" : bucket.key); },
      }))} />}
    {!programme && !programmes.loading && !programmes.error && <p className="type-body-sm text-text-secondary">Create a programme in Programme Settings to get started.</p>}
    {custodyAgent && <DashboardSection title="Agent custody" presentation="inline"
      action={canRecordSales && <button type="button" className="btn-primary" onClick={() => setSaleDrawer({ agent:custodyAgent })}>Record Sales</button>}>
      <p className="type-body-sm text-text-secondary">{custodyAgent.name}</p>
    </DashboardSection>}
    {view==="consignment" && records.data?.consignment_balances && <>
      <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Stock activity summary"
        items={consignmentCards.map(([key,label,icon,tone,format])=>{
          const value=records.data.consignment_balances[key] ?? records.data[key];
          return {key,label,icon,tone,wrapLabel:true,value:format ? format(value) : value ?? "—"};
        })}/>
      {Boolean(Number(records.data.expiring_lots) || Number(records.data.expired_lots)) &&
        <div className="badge-warning flex flex-wrap items-center justify-between gap-2 rounded-control border px-3 py-2 type-body-sm">
          <div className="flex items-center gap-2"><TriangleAlert size={16} aria-hidden/>
            <span><strong>Expiry risks</strong> · {records.data.expired_lots} expired · {records.data.expiring_lots} expiring within 30 days</span></div>
          <button type="button" className="btn-secondary" aria-pressed={queue==="expiry"} onClick={()=>{
            setQueue(queue==="expiry"?"":"expiry");setCursors([]);setStatus("");
          }}>{queue==="expiry"?"Show all stock":"Review expiry risks"}</button>
        </div>}
    </>}
    {view==="consignment" && records.data?.consignment_balances?.sales_to_review>0 && <details className="type-body-sm">
      <summary className="cursor-pointer text-text-secondary">Historical sales awaiting resolution</summary>
      <button type="button" className="btn-secondary mt-2" onClick={()=>{
        setQueue(queue==="sales"?"":"sales");setCursors([]);setSaleSelection([]);setSaleResults([]);
      }}>{queue==="sales"?"Return to all activity":`Review ${records.data.consignment_balances.sales_to_review} historical reports`}</button>
    </details>}
    {saleResults.length > 0 && <DashboardSection title="Sales confirmation results"
      action={<button type="button" className="btn-secondary" onClick={() => setSaleResults([])}>Dismiss</button>}>
      <ul className="space-y-1 type-body-sm">{saleResults.map(result => <li key={result.id}>
        {result.order && <strong>{result.order} · </strong>}{result.message || "Confirmed"}
      </li>)}</ul>
    </DashboardSection>}
    {submittedSales.length > 0 && <DashboardSection title="Historical submitted sales"
      action={manage && <button className="btn-primary" type="button" disabled={!selectedSales.length || saving}
        onClick={() => { setMutationError(""); setConfirmSales(true); }}>Confirm Selected{selectedSales.length ? ` (${selectedSales.length})` : ""}</button>}>
      <FactoryTable mobileLayout="stack" rows={submittedSales} columns={[
        ...(manage ? [{ key:"select",label:"Select",render:sale => !sale.blocker && <input type="checkbox"
          aria-label={`Select sale ${sale.reference}`} checked={saleSelection.includes(sale.id)}
          disabled={!saleSelection.includes(sale.id) && selectedSales.length>=50}
          onChange={event => setSaleSelection(current => event.target.checked ? [...current,sale.id] : current.filter(id => id!==sale.id))} /> }] : []),
        { key:"order",label:"Consignment",render:sale => number(sale.order) },
        { key:"reference",label:"Evidence",render:sale => <>{sale.reference || "Legacy report"}<small className="block">{sale.sold_on}</small></> },
        { key:"packs",label:"Packs",align:"right" },
        { key:"amount",label:"Amount",align:"right",render:sale => money(sale.amount) },
        { key:"readiness",label:"Review",render:sale => sale.blocker || "Ready to confirm" },
        { key:"actions",label:"Actions",render:sale => <FactoryRowActions onView={() =>
          setDetail({ id:sale.order.id,family,action:currentList.detail })} /> },
      ]}/>
    </DashboardSection>}
    {currentList && programme && !records.error && <FactoryDataSurface><FactoryTable mobileLayout="stack" rows={matched} loading={records.loading} emptyTitle={filtered ? `No matching ${currentList.noun}` : `No ${currentList.noun} yet`}
      emptyDescription={filtered ? "Change the filters to see other records." : null}
      columns={[
        { key: "number", label: view === "orders" ? "Order Reference" : "Reference", render: number },
        { key: "agent", label: view === "orders" ? "Agent / Customer" : "Agent or customer", render: row => view === "orders" ? <>{agent(row)}{row.customer_name && agent(row) !== row.customer_name && <small className="block text-text-secondary">{row.customer_name}</small>}</> : agent(row) },
        { key: "items", label: "Items", render: row => <OrderItemsCell order={row} /> },
        { key: "quantity", label: "Packs", align: "right" },
        ...(mixedOrders ? [{ key: "sales_source", label: "Sales Source", render: row => label(row.mode) }] : []),
        ...(view === "orders" ? [
          { key: "delivery", label: "Delivery Method", render: (row) => <FulfilmentMethodBadge method={row.delivery_method} fallback="Not recorded" /> },
          { key: "amount", label: "Total Payable", align: "right", render: (row) => row.payable_total == null ? "Shipping fee unconfirmed" : money(row.payable_total) },
        ] : []),
        { key: "status", label: view === "orders" ? "Order Status" : "Status", render: (row) => view === "orders" ? <OrderBadge row={row} /> : <ConsignmentBadge row={row} /> },
        ...(view === "orders" ? [
          { key: "payment", label: "Payment Status", render: (row) => <StatusBadge status={row.payment_status}>{paymentLabel(row.payment_status)}</StatusBadge> },
          { key: "fulfilment", label: "Fulfilment", render: (row) => stageLabel[row.fulfilment_status] || "—" },
        ] : []),
        ...(view === "consignment" ? [
          { key: "method", label: "Delivery Method", render: row => <FulfilmentMethodBadge method={row.delivery_method} /> },
          { key:"custody", label:"Physical Custody", align:"right", render:row=>row.stock_activity?.in_hand ?? "—" },
          { key:"sellable", label:"Available to Sell", align:"right", render:row=>row.stock_activity?.sellable ?? "—" },
          { key:"pending_return", label:"Pending Return", align:"right", render:row=>row.stock_activity?.pending_return ?? "—" },
          { key:"sold", label:"Confirmed Sold", align:"right", render:row=>row.stock_activity?.sold ?? "—" },
          { key:"unissued", label:"Awaiting Statement", align:"right", render:row=>money(row.consignment_balances?.unissued_amount) },
          { key:"outstanding", label:"Outstanding", align:"right", render:row=><>
            {money(row.consignment_balances?.issued_outstanding)}
            {Number(row.consignment_balances?.issued_overdue)>0 && <small className="block text-danger">{money(row.consignment_balances.issued_overdue)} overdue</small>}
          </> },
        ] : []),
        { key: "time", label: view==="consignment"?"Requested Date":"Created", render: (row) => date(row.created_at) },
        { key: "actions", label: "Actions", align: "right", render: rowActions },
      ]} />
      <AdminCursorPagination page={cursors.length + 1} hasNext={Boolean(records.data?.next_cursor)} loading={records.loading}
        onPrevious={() => setCursors((items) => items.slice(0, -1))}
        onNext={() => setCursors((items) => [...items, records.data.next_cursor])} />
    </FactoryDataSurface>}
    {creating && <AssistedTradeDrawer programme={programme} mode={view === "consignment" ? view : selectedTab} close={() => setCreating(false)}
      completed={(result) => { setCreating(false); reload(); setDetail({ family: "trade", action: currentList.detail, id: result.id }); }} />}
    {returnOrder && <CreateConsignmentReturn programme={programme} row={returnOrder} close={()=>setReturnOrder(null)}
      changed={reference=>{setReturnOrder(null);reload();setConsignmentTab("returns");onNotify?.({title:"Return requested",message:reference,tone:"success"});}}/>}
    {detail && programme && !command && !saleDrawer && <Detail family={detail.family} detailAction={detail.action} id={detail.id} programme={programme} refresh={refresh}
      manage={manage} canViewDispatch={canViewDispatch} canDispatch={canDispatch} onAction={openRecordAction}
      onRecordSales={canRecordSales ? row => setSaleDrawer({
        agent:records.data?.agents?.find(item => item.id === row.agent_id) || { id:row.agent_id,name:agent(row) },order:row,
      }) : null}
      onStatement={(id) => window.location.assign(path + "settlements?" + new URLSearchParams({ programme, statement:id }))} close={() => setDetail(null)} />}
    {saleDrawer && programme && view === "consignment" && <ConsignmentSaleDrawer programme={programme} {...saleDrawer}
      close={() => setSaleDrawer(null)} completed={(result) => {
        setSaleDrawer(null); reload();
        setDetail({ id:result.id,family:"trade",action:currentList.detail });
        onNotify?.({ tone:"success",title:"Sale recorded",message:result.events?.find(event=>event.id===result.event_id)?.report_reference });
      }} />}
    {command && <CommandDialog command={command} programme={programme} candidates={records.data?.candidates || []} busy={saving}
      error={mutationError} close={() => setCommand(null)} submit={submit} />}
    {confirmSales && <Modal title="Confirm consignment sales" onClose={saving ? undefined : () => setConfirmSales(false)} footer={<>
      <button type="button" className="btn-secondary" disabled={saving} onClick={() => setConfirmSales(false)}>Cancel</button>
      <button type="button" className="btn-primary" disabled={saving || !selectedSales.length} onClick={() => void approveSales()}>
        {saving ? "Confirming…" : "Confirm sales"}
      </button>
    </>}>
      <p className="type-body-sm">Confirm {selectedSales.length} sale reports. FeedX rechecks each report before adding it to confirmed sales.</p>
      {mutationError && <p role="alert" className={errorClass}>{mutationError}</p>}
    </Modal>}
    </>}
  </div>;
}

export default function FactoryAgentshipPage({ view, onNotify }) {
  const { can } = useFactoryPermissions();
  if (view === "overview") return <AgentshipOverview />;
  return view === "settlements" ? <SettlementsWorkspace manage={can("factory_agents.manage")} CommandDialog={CommandDialog}
    DownloadPaymentSlip={DownloadPaymentSlip} recordCommand={recordCommand} /> : <TradeWorkspace view={view} onNotify={onNotify} />;
}
