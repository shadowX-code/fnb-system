import AgentshipAuditHistory from "../components/AgentshipAuditHistory.jsx";
import { useRef, useState } from "react";
import { salesModes } from "../utils/agentshipLabels.js";
import useResource from "../hooks/useAgentshipResource.js";
import SettlementsWorkspace from "./SettlementsWorkspace.jsx";
import AssistedTradeDrawer from "./AssistedTradeDrawer.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import AdminFilterToolbar, { allFilterOption } from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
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
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { earningsActions, settlementActions, tradeActions } from "./factoryAgentshipActions.js";

const pages = {
  overview: ["Overview", "Sales, open work and stock exposure across this programme."],
  orders: ["Orders", "Review payment, fulfilment and delivery for Wholesale, Dropshipping, Direct Sales and Affiliate Sales."],
  consignment: ["Consignment", "Track requests, batch custody, confirmed sales and stock adjustments."],
};
const path = "/factory/agent-programme/";
const moneyFormatter = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const money = (value) => value == null ? "—" : moneyFormatter.format(Number(value));
const modeLabels = { ...salesModes, customer_referral: salesModes.referral, direct: "Direct Sales", agent_referral: "Agent Referral" };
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
const deliveryLabel = (value) => ({ delivery: "Delivery", pickup: "Self Pickup" })[value] || "Not recorded";
const paymentLabel = (value) => ({ unsubmitted: "No evidence", submitted: "Under review", verified: "Verified", rejected: "Rejected" })[value] || label(value);
const queues = [
  ["order_review", "Order review"], ["shipping_quote", "Shipping quote"], ["pending_payment", "Pending Payment"],
  ["payment_review", "Review payment"], ["ready_dispatch", "Ready to dispatch"], ["ready_collection", "Ready for collection"],
];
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
    initial: action.startsWith("staff_") ? { amount: row.outstanding ?? row.amount, method: "bank_transfer" } : action === "order_tracking_update" ? { carrier: row.carrier, tracking_reference: row.tracking_reference } : undefined,
    payload: { id: row.id, ...(action.startsWith("review_") && row.payment?.id && { payment_id: row.payment.id }), ...extra } };
}


function LoadingError({ error, retry }) {
  return error && <div role="alert" className="space-x-2">
    <span className={errorClass}>{error}</span>
    <button className="btn-secondary" type="button" onClick={retry}>Retry</button>
  </div>;
}

const overviewMetrics = [
  ["net_sales", "Net product sales", money], ["active_agents", "Active agents"],
  ["consignment_exposure_packs", "Consignment exposure (packs)"],
  ["outstanding_settlement_amount", "Outstanding consignment", money],
];
const tasks = [
  ["pending_orders", "Orders awaiting action", "orders"],
  ["pending_consignment_requests", "Consignment requests", "consignment"],
  ["pending_sales", "Sales to confirm", "consignment"],
  ["pending_dispositions", "Stock adjustments to review", "consignment"],
  ["overdue_settlements", "Overdue settlements", "settlements"],
];

function Summary({ metrics, data, title }) {
  return <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel={title}
    items={metrics.map(([key, label, format], index) => ({
      key, label, wrapLabel: true, emphasis: index === 0,
      value: format ? format(data[key]) : data[key]?.toLocaleString("en-MY") ?? "—",
    }))} />;
}

function Overview({ data, programme }) {
  const pending = tasks.filter(([key]) => data[key] > 0);
  const total = data.orders_count;
  const completed = data.completed_orders;
  return <>
    <Summary metrics={overviewMetrics} data={data} title="Programme performance" />
    <div className="grid gap-3 lg:grid-cols-2">
      <DashboardSection title="Pending work">
        {pending.length ? <ul className="divide-y divide-border">{pending.map(([key, title, page]) =>
          <li key={key}><a href={path + page + (programme ? `?programme=${encodeURIComponent(programme)}` : "")}
            className="flex items-center justify-between gap-3 py-2.5 type-body-sm font-semibold text-primary-ink hover:underline">
            {title}<span className="tabular-nums">{data[key]} ›</span>
          </a></li>)}</ul> : <p className="type-body-sm text-text-secondary">{tasks.every(([key]) => data[key] === 0) ? "No pending work." : "Pending counts unavailable."}</p>}
      </DashboardSection>
      <DashboardSection title="Order completion" contentClassName="space-y-2">
        {total > 0 && completed != null ? <>
          <p className="type-heading-sm">{completed} of {total} delivered</p>
          <progress className="admin-progress" aria-label="Delivered orders" value={completed} max={total} />
        </> : <p className="type-body-sm">{total === 0 ? "No orders yet." : "Order totals unavailable."}</p>}
        <h3 className="border-t border-border pt-3 type-body-sm font-semibold">Stock expiry</h3>
        <dl className="grid grid-cols-2 gap-2">{[["Expiring within 30 days", data.expiring_lots], ["Expired lots", data.expired_lots]].map(([name, count]) =>
          <div key={name}><dt className="type-caption text-text-secondary">{name}</dt><dd className="font-semibold">{count ?? "—"}</dd></div>)}</dl>
      </DashboardSection>
    </div>
  </>;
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

function CustomerPicker({ programme, value, change, disabled }) {
  const [search, setSearch] = useState("");
  const load = useResource(() => factoryService.readFactoryAgents({ programme, customerSearch: search }), JSON.stringify([programme, search]));
  const options = (load.data?.customers || []).map((item) => ({ value: item.id, label: `${item.name}${item.code ? ` · ${item.code}` : ""}` }));
  return <><input className="control w-full" aria-label="Search Factory Customers" value={search} disabled={disabled}
    onChange={(event) => setSearch(event.target.value)} maxLength={120} />
    <SearchableSelect ariaLabel="Factory retail customer" value={value || ""} onChange={change} options={options} disabled={disabled} />
    {load.error && <p className={errorClass} role="alert">{load.error}</p>}
  </>;
}

function CommandDialog({ command, programme, candidates, busy, error, close, submit }) {
  const definition = (command.family === "earnings" ? earningsActions : command.family === "settlements" ? settlementActions : tradeActions)[command.action];
  const [form, setForm] = useState({ ...definition.defaults, ...command.initial });
  const receipt = useRef(null);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  function onSubmit(event) {
    event.preventDefault();
    const fields = definition.fields || [];
    if (fields.some((field) => field.required && (!String(form[field.name] ?? "").trim() || (Array.isArray(form[field.name]) && !form[field.name].length)))) return;
    const body = { ...command.payload, ...form };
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
      <button type="submit" form="agentship-command" className="btn-primary" disabled={busy || fields?.some((field) => field.required && !String(form[field.name] ?? "").trim())}>{busy ? "Saving…" : definition.submitLabel || actionTitle}</button></>}>
    <form id="agentship-command" onSubmit={onSubmit} className="space-y-4">
      {command.action === "order_approve" && command.record?.mode === "wholesale" &&
        <p className="type-body-sm">FeedX will recheck the customer, shipping, payment instructions and available stock before releasing this order for payment.</p>}
      {command.action === "order_confirm_delivery_fee" && command.record?.confirmation_review_reason === "shipping_quote_required" &&
        <p className="type-body-sm">A confirmed shipping fee releases the order for payment when the remaining checks pass.</p>}
      {command.action.startsWith("review_") && <div className="type-body-sm space-y-1">
        <p className="font-semibold">{money(command.record.payment?.amount ?? command.record.amount)} · {command.record.payment?.reference}</p>
        <p className="whitespace-pre-wrap break-words">{command.record.payment?.evidence}</p>
        <p>{[command.record.payment?.paid_on, command.record.payment?.method && label(command.record.payment.method), command.record.payment?.notes].filter(Boolean).join(" · ")}</p>
      </div>}
      {command.action.startsWith("review_") && command.record?.payment?.has_slip &&
        <DownloadPaymentSlip programme={programme} payment={command.record.payment} />}
      {command.action === "earnings_settle" && <p className="type-body-sm">
        {Number(command.record?.amount) > 0 ? "Record the reference for the external payout of " + money(command.record.amount) + "." :
          "Record the reference for this reconciliation."}</p>}
      {(fields || []).map((field) => {
        const value = form[field.name];
        const change = (next) => set(field.name, next);
        let control;
        if (field.type === "date") return <DatePickerField key={field.name} label={field.label} required value={value || ""} onChange={change} disabled={busy} />;
        if (field.type === "choice") return <SelectField key={field.name} label={field.label} required value={value || ""} disabled={busy}
          onChange={change} options={field.options.map(([v, title]) => ({ value: v, label: title }))} />;
        if (field.type === "dispatch") control = <DispatchPicker row={command.record} programme={programme} value={value} change={change} disabled={busy} />;
        else if (field.type === "customer") control = <CustomerPicker programme={programme} value={value} change={change} disabled={busy} />;
        else if (field.type === "select") control = <SearchableSelect ariaLabel={field.label} value={value || ""} onChange={change}
          options={candidates.map((item) => ({ value: item.agent_id, label: item.agent_name }))} disabled={busy} />;
        else if (field.type === "events") control = <div className="space-y-2">{(command.events || []).map((item) => <label key={item.id} className="flex gap-2 type-body-sm">
          <input type="checkbox" checked={(value || []).includes(item.id)} disabled={busy} onChange={(event) => {
            change(event.target.checked ? [...(value || []), item.id] : value.filter((id) => id !== item.id));
          }} /> {item.number || item.order_number || label(item.kind)} · {item.quantity ?? item.packs ?? "—"} packs · {money(item.net_amount ?? item.amount)}
        </label>)}</div>;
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
          value={value ?? ""} readOnly={field.readOnly} required={field.required} maxLength={300} disabled={busy}
          onChange={(event) => change(field.type === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value)} />;
        return <Field as={["events", "returned_items", "dispatch", "customer", "select"].includes(field.type) ? "div" : "label"} key={field.name} label={field.label}>{control}</Field>;
      })}
      {error && <p role="alert" className={errorClass}>{error}</p>}
    </form>
  </Modal>;
}

function Detail({ family, detailAction, id, programme, refresh, manage, canViewDispatch, canDispatch, onAction, onStatement, close }) {
  const call = family === "trade" ? factoryService.factoryAgentshipTrade : factoryService.factoryAgentshipEarnings;
  const [retry, setRetry] = useState(0);
  const detail = useResource(() => call(programme, detailAction, { id }), JSON.stringify([programme, id, refresh, retry]));
  const row = detail.data;
  const state = row?.status;
  const payment = row?.payment;
  const actions = row ? recordActions(detailAction, row).filter((action) => !action.endsWith("dispatch_link") || canViewDispatch) : [];
  const pickup = row?.fulfilment?.pickup;
  const deliveryAddress = row?.fulfilment?.address;
  const config = family === "trade" ? tradeActions : earningsActions;
  const show = (action, extra, canRestock) => onAction(recordCommand(family, action, row, extra, canRestock));
  const isOrder = detailAction === "order_detail";
  const primary = orderPrimary(actions, canDispatch);
  const Container = isOrder ? Drawer : Modal;
  return <Container title={row ? number(row) : "Record details"} onClose={close} {...(isOrder ? {
    width: "lg", eyebrow: "Order details", description: row && agent(row),
    footer: <><button type="button" className="btn-secondary" onClick={close}>Close</button>
      {manage && primary && <button type="button" className="btn-primary" onClick={() => primary === "dispatch" ? openWarehouse(row) : show(primary)}>
        {primary === "dispatch" ? "Dispatch" : actionLabel(primary,row)}
      </button>}</>,
  } : { size: "xl" })}>
    {detail.loading && <p role="status">Loading details…</p>}
    <LoadingError error={detail.error} retry={() => setRetry((current) => current + 1)} />
    {row && <div className="space-y-5">
      {isOrder ? <OrderDetailSections row={row} programme={programme} /> : <dl className="grid gap-3 sm:grid-cols-3">
        {[["Agent", agent(row)], ["Buyer",row.customer_snapshot?.name], ["Created by",row.staff_name], ["Source",row.assistance && label(row.assistance.source)], ["Fulfilment details",row.assistance?.fulfilment], ["Notes",row.assistance?.notes], ["Affiliate attribution evidence",row.assistance?.attribution_evidence], ["Status", <StatusBadge status={tradeStatus(row)} />],
          [row.mode === "consignment" ? "Stock value" : row.fulfilment ? "Product subtotal" : "Amount", money(row.total ?? row.total_amount ?? row.amount)], ["Created", date(row.created_at)],
          ["Outstanding", money(row.outstanding)], ["Fulfilment status", row.mode && label(row.fulfilment_status || state)],
          ["Fulfilment method", row.fulfilment && (pickup ? "Self Pickup" : "Delivery")],
          ["Delivery fee", row.fulfilment && (row.delivery_fee == null ? "Awaiting quotation" : money(row.delivery_fee))],
          ["Total payable", row.fulfilment && row.mode !== "consignment" && (row.payable_total == null ? "Awaiting delivery fee" : money(row.payable_total))],
          ["Collection location", pickup && [pickup.name, pickup.address].join(" · ")], ["Collection hours", pickup?.hours],
          ["Collection contact", pickup?.contact], ["Collection instructions", pickup?.instructions],
          ["Payment date", payment?.paid_on], ["Method", payment?.method && label(payment.method)], ["Payment notes", payment?.notes], ["Recorded by", payment?.recorded_by],
          ["Payment", label(row.payment_status ?? payment?.status)],
          ["Payment deadline", row.payment_readiness === "ready_to_pay" && row.payment_due_at && date(row.payment_due_at)],
          ["Payment expired", row.payment_expired_at && date(row.payment_expired_at)], ["Payment reference", payment?.reference || row.payment_reference || row.settlement_reference],
          ["Payment evidence", payment?.has_slip ? <DownloadPaymentSlip programme={programme} payment={payment} /> : payment?.evidence || row.payment_evidence], ["Payment rejection reason", payment?.rejection_reason], ["Dispatch", row.dispatch_number || row.dispatch_no],
          ["Settled", row.settled_at && date(row.settled_at)], ["Due", row.due_date || row.due_on], ["Reason", row.reason], ["Customer contact", row.customer_snapshot?.contact_name || row.customer_snapshot?.email],
          ["Delivery address", deliveryAddress ? [deliveryAddress.recipient, deliveryAddress.phone, deliveryAddress.line1, deliveryAddress.line2,
            deliveryAddress.postcode + " " + deliveryAddress.city, deliveryAddress.state].filter(Boolean).join(", ") : row.customer_snapshot?.address || row.buyer?.address],
        ].filter(([, value]) => value && value !== "—").map(([title, value]) => <div key={title}>
          <dt className="type-caption text-text-secondary">{title}</dt><dd className="break-words type-body-sm font-medium">{value}</dd>
        </div>)}
      </dl>}
      {["wholesale","referral","dropshipping"].includes(row.mode) && row.status === "submitted" &&
        <p className="type-body-sm text-text-secondary">{wholesaleReview[row.confirmation_review_reason]?.[1] ||
          (row.fulfilment?.delivery_rule === "manual" && row.delivery_fee == null
            ? "Confirm the shipping fee before confirming the order." : "Review this pending order and confirm it to release it for payment.")}</p>}
      {actions.some((action) => action.endsWith("dispatch_link")) && <p className="type-body-sm text-text-secondary">
        Complete the <a className="underline" href="/factory/warehouse/dispatch">Factory dispatch</a> using {number(row)} as the reference.
      </p>}
      {manage && <div className="flex flex-wrap gap-2">{actions.filter((action) => config[action] && (!isOrder || action !== primary)).map((action) => <button key={action} type="button"
        className="btn-secondary" onClick={() => show(action)}>{pickup && action === "order_deliver" ? "Confirm collection" :
          ["wholesale","dropshipping"].includes(row.mode) && action === "order_approve" ? "Confirm Order" : config[action].label}</button>)}</div>}
      {!isOrder && <DetailsTable title={family === "earnings" ? "Calculation breakdown" : detailAction === "consignment_settlement_detail" ? "Confirmed sales" : "Products"} items={row.items || row.lines} />}
      {!!row.retail_receipts?.length && <section><h3 className="type-heading-sm">Wholesale retail sales evidence</h3>
        <ul className="divide-y">{row.retail_receipts.map((receipt) => <li key={receipt.id} className="space-y-2 py-3">
          <strong>{receipt.reference}</strong> · {receipt.sold_on} · {receipt.packs} packs · <StatusBadge status={label(receipt.status)} />
          <p>{receipt.evidence}</p>{receipt.verified_reference && <p>Verified source · {receipt.verified_reference}</p>}{receipt.review_note && <p>{receipt.review_note}</p>}
          {receipt.refunded_packs > 0 && <p>{receipt.refunded_packs} refunded</p>}
          {manage && <div className="flex flex-wrap gap-2">{(receipt.status === "submitted" ? ["retail_approve","retail_reject"] :
            receipt.status === "approved" && receipt.packs > receipt.refunded_packs ? ["retail_refund"] : []).map(action =>
              <button type="button" className="btn-secondary" key={action} onClick={() => show(action,{receipt_id:receipt.id})}>{config[action].label}</button>)}</div>}
        </li>)}</ul></section>}
      {!!row.lots?.length && <section><h3 className="type-heading-sm">Batch custody</h3>
        <FactoryTable mobileLayout="stack" rows={row.lots} columns={[
          { key: "batch_no", label: "Batch" }, { key: "label", label: "Product" }, { key: "custody_quantity", label: "In custody (packs)" },
          { key: "available_quantity", label: "Available (packs)" }, { key: "expiry_date", label: "Expiry",
            render: (lot) => <>{lot.expiry_date || "—"} {lot.expired && <StatusBadge status="Expired" />}</> },
        ]} /></section>}
      {detailAction === "consignment_detail" && <section className="space-y-2">
        <h3 className="type-heading-sm">Settlement of confirmed sales</h3>
        {Array.from(new Set((row.events || []).map((e) => e.settlement_id).filter(Boolean))).map((key, i) =>
          <button className="btn-secondary mr-2" key={key} onClick={() => onStatement(key)}>View statement {i + 1}</button>)}
        {manage && row.events?.some((e) => e.kind === "sale" && e.status === "approved" && !e.settlement_id) &&
          <button className="btn-secondary" onClick={() => onAction({ family: "settlements", action: "select_sales",
            payload: { family: "consignment", agent_id: row.agent_id }, events: row.events.filter((e) => e.kind === "sale" && e.status === "approved" && !e.settlement_id)
              .map((e) => ({ ...e, quantity: e.items.reduce((sum, item) => sum + item.quantity, 0) })) })}>Prepare statement draft</button>}
        {!row.events?.some((e) => e.kind === "sale" && e.status === "approved") && <p className="type-body-sm">No confirmed sales to settle.</p>}
      </section>}
      <DetailsTable title="Approved adjustments" items={row.adjustments} />
      <DetailsTable title={detailAction === "order_detail" ? "Returns and adjustments" : "Stock and sales activity"} items={row.events} eventAction={manage ? show : null} />
      <DetailsTable title="Returns" items={row.returns} eventAction={manage ? show : null} />
      <AgentshipAuditHistory programme={programme} record={id} kind={isOrder ? "order" : "consignment"} refresh={refresh} />
    </div>}
  </Container>;
}

function OrderFacts({ values }) {
  return <dl className="grid gap-3 sm:grid-cols-2">{values.filter(([, value]) => value != null && value !== "").map(([title,value]) =>
    <div key={title} className="min-w-0"><dt className="type-caption text-text-secondary">{title}</dt>
      <dd className="break-words type-body-sm font-semibold">{value}</dd></div>)}</dl>;
}

function downloadPackingSlip(row) {
  const { recipient, phone, line1, line2, postcode, city, state } = row.fulfilment.address;
  const lines = ["Idamans", "Packing slip", `Delivery ${row.number}`, "", recipient, phone, line1, line2,
    [postcode, city].filter(Boolean).join(" "), state, "", "Items",
    ...row.items.map(({ quantity, product_name, sku_snapshot, price_snapshot }) =>
      `${quantity} × ${product_name || sku_snapshot?.name || price_snapshot?.product?.name || "Idamans product"}`),
  ].filter(value => value != null);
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
      ["Delivery method", deliveryLabel(row.fulfilment?.method)], ["Agent",row.agent_name], [row.mode === "dropshipping" ? "Purchasing Factory Customer" : "Customer",row.customer_snapshot?.name || row.customer_name],
      ["Recipient",address?.recipient], ["Phone",address?.phone || row.customer_snapshot?.phone], ["Email",row.customer_snapshot?.email],
      ["Address",address ? [address.line1,address.line2,[address.postcode,address.city].filter(Boolean).join(" "),address.state].filter(Boolean).join(", ") : row.customer_snapshot?.address],
      ["Pickup point",pickup && [pickup.name,pickup.address].filter(Boolean).join(" · ")], ["Collection hours",pickup?.hours],
      ["Collection contact",pickup?.contact], ["Collection instructions",pickup?.instructions],
      ["Warehouse dispatch",row.dispatch_number],["Sales source",label(row.mode)],["Carrier",row.carrier],["Tracking reference",row.tracking_reference],["Staff order source",row.assistance?.source && label(row.assistance.source)],
      ["Recorded by",row.staff_name], ["Fulfilment notes",row.assistance?.fulfilment], ["Notes",row.assistance?.notes],
      ["Affiliate attribution evidence",row.assistance?.attribution_evidence],
    ]} /></DashboardSection>
    <DashboardSection title="Payment history">
      {(row.payment_history || (row.payment ? [row.payment] : [])).length ?
        <ul className="divide-y divide-border">{(row.payment_history || [row.payment]).map(p =>
          <li key={p.id} className="space-y-2 py-3 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status}>{paymentLabel(p.status)}</StatusBadge>
            <strong className="type-body-sm">{money(p.amount)} · {p.reference}</strong>
            <span className="type-caption text-text-secondary">{date(p.submitted_at)}</span>
          </div>
          <OrderFacts values={[["Payment date",p.paid_on],["Method",p.method && label(p.method)],["Evidence",p.evidence],["Notes",p.notes],
            ["Rejection reason",p.rejection_reason],["Reviewed",p.reviewed_at && date(p.reviewed_at)]]} />
          {p.has_slip && <DownloadPaymentSlip programme={programme} payment={p} />}
          </li>)}</ul> : <p className="type-body-sm text-text-secondary">No payment evidence recorded.</p>}
    </DashboardSection>
    <DashboardSection title="Activity"><ol className="space-y-2">{activity.map(([title,at], index) =>
      <li key={title+at+index} className="flex justify-between gap-3 border-b border-border pb-2 last:border-0 last:pb-0 type-body-sm">
        <span>{title}</span><time className="shrink-0 text-text-secondary" dateTime={at}>{date(at)}</time></li>)}</ol></DashboardSection>
  </>;
}

function DetailsTable({ title, items, eventAction }) {
  if (!Array.isArray(items) || !items.length) return null;
  return <section className="space-y-2"><h3 className="type-heading-sm">{title}</h3>
    <FactoryTable mobileLayout="stack" rows={items} rowKey={(row) => row.id || row.lot_id || row.sku_id || row.source_id} columns={[
      { key: "record", label: "Record", render: (item) => item.batch_no || item.label || item.product_name || item.name || item.order_number || item.sku_snapshot?.name || item.snapshot?.sku?.name || label(item.kind || item.mode) },
      { key: "quantity", label: "Packs", render: (item) => item.quantity ?? item.quantity_packs ?? item.packs ?? item.remaining_packs ?? (item.items?.length ? item.items.reduce((sum, line) => sum + line.quantity, 0) : "—") },
      ...(title === "Order items" ? [{ key: "unit_price", label: "Unit price", align: "right", render: (item) => money(item.unit_price) }] : []),
      { key: "amount", label: title === "Order items" ? "Line total" : "Amount", align: "right", render: (item) => money(item.amount ?? item.net_amount ?? item.line_total) },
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

function DownloadPaymentSlip({ programme, payment }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    setBusy(true);
    setError("");
    try {
      const file = await factoryService.factoryAgentshipTrade(programme, "trade_payment_slip", { id: payment.id });
      const extension = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" }[file.mime];
      if (!extension) throw Error("The payment slip format is unavailable.");
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.content), value => value.charCodeAt(0))], { type: file.mime }));
      const link = Object.assign(document.createElement("a"), { href: url, download: "payment-slip." + extension });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <><button type="button" className="btn-secondary" disabled={busy} onClick={download}>Download payment slip</button>
    {error && <p className={errorClass} role="alert">{error}</p>}</>;
}

function recordActions(detailAction, row) {
  const status = row.status;
  const payment = row.payment_status ?? row.payment?.status;
  const pendingFee = row.mode !== "consignment" && row.payable_total === null || row.fulfilment?.delivery_rule === "manual" && row.delivery_fee == null;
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
    if (status === "submitted") return ["consignment_approve", "consignment_reject", "consignment_cancel", ...(pendingFee ? ["consignment_confirm_delivery_fee"] : [])];
    if (status === "approved") return [pendingFee ? "consignment_confirm_delivery_fee" : "consignment_dispatch_link", "consignment_cancel"];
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

function openWarehouse(row) {
  const query = new URLSearchParams({ agentshipReference: row.number });
  window.location.assign("/factory/warehouse/dispatch?" + query);
}

const orderTabs = [{ value: "wholesale", label: "Wholesale" }, { value: "dropshipping", label: "Dropshipping" }, { value: "direct", label: "Direct Sales" }, { value: "referral", label: salesModes.referral }];
const lists = {
  orders: { list: "order_list", detail: "order_detail", noun: "orders" },
  consignment: { list: "consignment_list", detail: "consignment_detail", noun: "consignment requests" },
};

function GrowthSettings({ data, manage, onAction, showMaterials }) {
  const readiness = data.storefront_readiness;
  const checks = [["retail_customer","Active Factory retail customer"],["policy","Effective published policy"],
    ["products","Eligible retail products and prices"],["online_payment","Online payment"],["delivery_or_pickup","Delivery or Self Pickup"]];
  return <FactoryDataSurface className="space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="type-heading-sm">Public Shop checkout</h2><p className="type-body-sm text-text-secondary">
        {readiness ? checks.every(([key]) => readiness[key]) ? "Ready to receive guest orders" : "Checkout setup incomplete"
          : data.referral_customer_id ? "Factory retail customer linked" : "Choose a Factory retail customer to enable checkout."}
      </p></div>
      {manage && <button className="btn-secondary" type="button" onClick={() => onAction("referral_settings", {}, {
        customer_id: data.referral_customer_id,
      })}>Edit storefront settings</button>}
    </div>
    {readiness && <ul className="grid gap-2 sm:grid-cols-2" aria-label="Storefront readiness">{checks.map(([key,label]) =>
      <li key={key} className="flex items-center justify-between gap-2 type-body-sm">
        <span>{label}</span><StatusBadge status={readiness[key] ? "approved" : "pending"}>{readiness[key] ? "Ready" : "Required"}</StatusBadge>
      </li>)}</ul>}
    {showMaterials && <><div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"><h3 className="type-heading-sm">Marketing materials</h3>
      {manage && <button className="btn-secondary" type="button" onClick={() => onAction("material_save")}>Add material</button>}
    </div>
    <FactoryTable mobileLayout="stack" rows={data.materials || []} emptyTitle="No marketing materials" columns={[
      { key: "title", label: "Title" },
      { key: "url", label: "Link", render: (item) => item.url && /^https:\/\//i.test(item.url)
        ? <a href={item.url} target="_blank" rel="noreferrer" className="underline">Open resource</a> : "—" },
      { key: "status", label: "Status", render: (item) => <StatusBadge status={item.archived_at ? "Archived" : "Available"} /> },
      ...(manage ? [{ key: "actions", label: "Actions", align: "right", render: (item) => !item.archived_at && <FactoryRowActions
        primaryAction={{ label: "Edit", onClick: () => onAction("material_save", { id: item.id }, item) }}
        secondaryActions={[{ label: "Archive", onClick: () => onAction("material_archive", { id: item.id }) }]} /> }] : []),
    ]} /></>}
  </FactoryDataSurface>;
}

function TradeWorkspace({ view }) {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agents.manage");
  const canViewDispatch = can("factory_finished_goods_dispatch.view");
  const canDispatch = canViewDispatch && can("factory_finished_goods_dispatch.create");
  const [selectedProgramme, setProgramme] = useState(null);
  const [selection, setSelection] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [cursors, setCursors] = useState([]);
  const [refresh, setRefresh] = useState(0);
  const [detail, setDetail] = useState(null);
  const [command, setCommand] = useState(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deliveryFilter, setDeliveryFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [queue, setQueue] = useState("");
  const [actionLoading, setActionLoading] = useState(null);
  const [rowError, setRowError] = useState("");

  const [mutationError, setMutationError] = useState("");
  const [notice, setNotice] = useState("");

  const reload = () => setRefresh((current) => current + 1);
  const [directoryAttempt, setDirectoryAttempt] = useState(0);
  const programmes = useResource(() => factoryService.readFactoryAgents({ view: "agents" }), directoryAttempt);
  const requestedProgramme = selectedProgramme || new URLSearchParams(window.location.search).get("programme");
  const programme = programmes.data?.programmes?.find((item) => item.id === requestedProgramme)?.id || programmes.data?.programme_id || programmes.data?.programmes?.[0]?.id;
  const selectedTab = selection?.view === view ? selection.tab : view === "orders" ? "wholesale" : "consignment";
  const currentList = lists[view];
  const family = "trade";
  const listPayload = {
    ...(view === "orders" && { mode: selectedTab, ...(status && { status }), ...(search.trim() && { search: search.trim() }),
      ...(deliveryFilter && { delivery_method: deliveryFilter }), ...(paymentFilter && { payment_status: paymentFilter }), ...(queue && { queue }) }), ...(cursors.length && { after: cursors[cursors.length - 1] }),
  };
  const records = useResource(() => factoryService.factoryAgentshipTrade(programme, currentList?.list || "trade_overview", listPayload),
    programme ? JSON.stringify([programme, view, listPayload, refresh]) : null);
  const ancillaryAction = view === "orders" && ["direct","referral"].includes(selectedTab) ? "earnings_list" : null;
  const ancillary = useResource(() => ancillaryAction === "earnings_list"
    ? factoryService.factoryAgentshipEarnings(programme, ancillaryAction)
    : factoryService.factoryAgentshipTrade(programme, ancillaryAction), programme && ancillaryAction ? JSON.stringify([programme, ancillaryAction, refresh]) : null);

  function open(entry) {
    setMutationError("");
    setNotice("");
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
      setNotice("Record updated.");
      reload();
    } catch (error) {
      setMutationError(error.message);
    } finally {
      setSaving(false);
    }
  }

  const rows = records.data?.items || [];
  const matched = view === "orders" ? rows : rows.filter((row) => (!status || row.status === status) &&
    (!search.trim() || `${number(row)} ${agent(row)}`.toLowerCase().includes(search.trim().toLowerCase())));
  const filtered = Boolean(search.trim() || status || view === "orders" && (deliveryFilter || paymentFilter || queue));
  const statuses = view === "orders" ? ["submitted","approved","dispatched","delivered","expired","cancelled","rejected"]
    : [...new Set([status, ...rows.map((row) => row.status)].filter(Boolean))].sort();
  function resetOrderFilters() {
    setCursors([]); setStatus(""); setSearch(""); setDeliveryFilter(""); setPaymentFilter(""); setQueue(""); setNotice(""); setRowError("");
  }

  async function openOrderAction(action, row) {
    if (action === "dispatch") { openWarehouse(row); return; }
    if (actionLoading) return;
    setActionLoading(row.id); setRowError("");
    try {
      const latest = await factoryService.factoryAgentshipTrade(programme,"order_detail",{ id: row.id });
      if (!recordActions("order_detail",latest).includes(action)) {
        reload();
        throw Error("This order changed. Choose an action from the updated row.");
      }
      open(recordCommand("trade",action,latest));
    } catch (cause) { setRowError(cause.message); }
    finally { setActionLoading(null); }
  }

  function rowActions(row) {
    const viewDetails = () => setDetail({ id: row.id, family, action: currentList.detail });
    if (view !== "orders" || !manage) return <FactoryRowActions onView={viewDetails} />;
    const actions = recordActions("order_detail",row).filter(action => action !== "order_dispatch_link" || canViewDispatch);
    const primary = orderPrimary(actions,canDispatch);
    const asAction = action => ({ key:action, label:action === "dispatch" ? "Dispatch" : actionLabel(action,row),
      disabled: !!actionLoading, destructive: action === "order_cancel" || action === "order_reject",
      onClick: () => void openOrderAction(action,row) });
    return <FactoryRowActions onView={viewDetails} primaryAction={primary && asAction(primary)}
      secondaryActions={actions.filter(action => action !== primary).map(asAction)} />;
  }
  const updateGrowth = (action, payload, initial) => open({ family: "earnings", action, payload,
    initial: initial && (action === "material_save" ? { title: initial.title, body: initial.body, url: initial.url } : initial) });

  return <div className="space-y-5">
    <PageHeader section="Agentship" title={pages[view][0]} description={pages[view][1]}
      actions={manage && programme && (view === "consignment" || (view === "orders" && selectedTab !== "direct"))
        ? <button className="btn-primary" onClick={() => setCreating(true)}>{view === "consignment" ? "Create Consignment" : "Create Order"}</button>
        : null} />
    {view === "orders" ? <AdminUnderlineTabs tabs={orderTabs}
      value={selectedTab} ariaLabel={pages[view][0]} onChange={(tab) => { setSelection({ view, tab }); resetOrderFilters(); }} /> : null}
    <AdminFilterToolbar compact presentation={currentList ? "surface" : "inline"}
      search={currentList && <AdminSearchField label={view === "orders" ? "Search orders" : "Search current list"} placeholder="Reference or name" value={search} maxLength={120} onChange={(value) => { setSearch(value); setCursors([]); }} />}
      filters={<><SelectField label="Programme" value={programme || ""} options={(programmes.data?.programmes || []).map((item) => ({ value: item.id, label: item.name }))}
        onChange={(value) => { setProgramme(value); setDetail(null); resetOrderFilters(); }} />
        {currentList && <SelectField label={view === "orders" ? "Order Status" : "Status"} value={status} onChange={(value) => { setStatus(value); setCursors([]); }}
            options={[allFilterOption(""), ...statuses.map((value) => ({ value,
              label: view === "orders" && ["wholesale", "dropshipping"].includes(selectedTab) && value === "submitted" ? "Order under review" :
                view === "orders" && ["wholesale", "dropshipping"].includes(selectedTab) && value === "approved" ? "Confirmed" : label(value),
            }))]} />}
        {view === "orders" && <>
          <SelectField key="delivery-method" label="Delivery Method" value={deliveryFilter} onChange={(value) => { setDeliveryFilter(value); setCursors([]); }}
            options={[allFilterOption(""), ...["delivery","pickup","unspecified"].map(value => ({ value, label:deliveryLabel(value) }))]} />
          <SelectField key="payment-status" label="Payment Status" value={paymentFilter} onChange={(value) => { setPaymentFilter(value); setCursors([]); }}
            options={[allFilterOption(""), ...["unsubmitted","submitted","verified","rejected"].map(value => ({ value, label:paymentLabel(value) }))]} />
        </>}</>} />
    <LoadingError error={programmes.error || records.error} retry={programmes.error ? () => setDirectoryAttempt((current) => current + 1) : reload} />
    <LoadingError error={rowError} retry={() => { setRowError(""); reload(); }} />
    {view === "orders" && records.data?.summary && <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Programme order queues"
      items={queues.map(([key, metric]) => ({ key, label:metric, value:records.data.summary[key], active: queue === key,
        onClick: () => { const next = queue === key ? "" : key; resetOrderFilters(); setQueue(next); } }))} />}
    {notice && <p className="type-body-sm font-semibold" role="status">{notice}</p>}
    {!programme && !programmes.loading && !programmes.error && <p className="type-body-sm text-text-secondary">Create a programme in Programme Settings to get started.</p>}
    {view === "overview" && records.loading && <p role="status">Loading programme overview…</p>}
    {view === "overview" && records.data && <Overview data={records.data} programme={programmes.data?.programmes?.length > 1 ? programme : null} />}
    {view === "consignment" && records.data && <Summary title="Consignment exposure" data={records.data} metrics={[
      ["exposure_packs", "Stock exposure (packs)"], ["overdue_amount", "Overdue balance", money],
      ["expiring_lots", "Lots expiring within 30 days"], ["expired_lots", "Expired lots"],
    ]} />}
    {currentList && programme && !records.error && <FactoryDataSurface><FactoryTable mobileLayout="stack" rows={matched} loading={records.loading} emptyTitle={filtered ? `No matching ${currentList.noun}` : `No ${currentList.noun} yet`}
      emptyDescription={filtered ? "Change the filters to see other records." : null}
      columns={[
        { key: "number", label: view === "orders" ? "Order Reference" : "Reference", render: number },
        { key: "agent", label: view === "orders" ? "Agent / Customer" : "Agent or customer", render: row => view === "orders" ? <>{agent(row)}{row.customer_name && agent(row) !== row.customer_name && <small className="block text-text-secondary">{row.customer_name}</small>}</> : agent(row) },
        { key: "quantity", label: "Packs", align: "right" },
        ...(view === "orders" ? [
          { key: "sales_source", label: "Sales Source", render: (row) => label(row.mode) },
          { key: "delivery", label: "Delivery Method", render: (row) => deliveryLabel(row.delivery_method) },
          { key: "amount", label: "Total Payable", align: "right", render: (row) => row.payable_total == null ? "Shipping fee unconfirmed" : money(row.payable_total) },
        ] : []),
        { key: "status", label: view === "orders" ? "Order Status" : "Status", render: (row) => view === "orders" ? <OrderBadge row={row} /> : <StatusBadge status={tradeStatus(row)} /> },
        ...(view === "orders" ? [{ key: "payment", label: "Payment Status", render: (row) => <StatusBadge status={row.payment_status}>{paymentLabel(row.payment_status)}</StatusBadge> }] : []),
        ...(view !== "orders" ? [{ key: "amount", label: "Stock value", align: "right", render: (row) => money(row.total ?? row.total_amount ?? row.amount) }] : []),
        { key: "time", label: "Created", render: (row) => date(row.created_at) },
        { key: "actions", label: "Actions", align: "right", render: rowActions },
      ]} />
      <AdminCursorPagination page={cursors.length + 1} hasNext={Boolean(records.data?.next_cursor)} loading={records.loading}
        onPrevious={() => setCursors((items) => items.slice(0, -1))}
        onNext={() => setCursors((items) => [...items, records.data.next_cursor])} />
    </FactoryDataSurface>}
    <LoadingError error={ancillary.error} retry={reload} />
    {view === "orders" && ancillary.data && <GrowthSettings data={ancillary.data} manage={manage} onAction={updateGrowth} showMaterials={selectedTab === "referral"} />}
    {creating && <AssistedTradeDrawer programme={programme} mode={view === "consignment" ? view : selectedTab} close={() => setCreating(false)}
      completed={(result) => { setCreating(false); reload(); setDetail({ family: "trade", action: currentList.detail, id: result.id }); }} />}
    {detail && !command && <Detail family={detail.family} detailAction={detail.action} id={detail.id} programme={programme} refresh={refresh}
      manage={manage} canViewDispatch={canViewDispatch} canDispatch={canDispatch} onAction={open} onStatement={(id) => window.location.assign(path + "settlements?" + new URLSearchParams({ programme, statement:id }))} close={() => setDetail(null)} />}
    {command && <CommandDialog command={command} programme={programme} candidates={records.data?.candidates || []} busy={saving}
      error={mutationError} close={() => setCommand(null)} submit={submit} />}
  </div>;
}

export default function FactoryAgentshipPage({ view }) {
  const { can } = useFactoryPermissions();
  return view === "settlements" ? <SettlementsWorkspace manage={can("factory_agents.manage")} CommandDialog={CommandDialog}
    DownloadPaymentSlip={DownloadPaymentSlip} recordCommand={recordCommand} /> : <TradeWorkspace view={view} />;
}
