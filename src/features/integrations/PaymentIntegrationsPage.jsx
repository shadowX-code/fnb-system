import { Fragment, useState } from "react";
import AdminFormField from "../../components/forms/AdminFormField.jsx";
import AdminSearchField from "../../components/forms/AdminSearchField.jsx";
import MonthPickerField from "../../components/forms/MonthPickerField.jsx";
import SelectField from "../../components/forms/SelectField.jsx";
import PageHeader from "../../components/layout/PageHeader.jsx";
import AdminFilterToolbar, { allFilterOption } from "../../components/layout/AdminFilterToolbar.jsx";
import AdminAnalyticalSurface, { AdminAnalyticalReadiness } from "../../components/layout/AdminAnalyticalSurface.jsx";
import AdminSettingsSection, { AdminDetailGrid } from "../../components/layout/AdminSettingsSection.jsx";
import AdminUnderlineTabs from "../../components/navigation/AdminUnderlineTabs.jsx";
import AsyncDataSurface from "../../components/feedback/AsyncDataSurface.jsx";
import ConfirmDialog from "../../components/feedback/ConfirmDialog.jsx";
import AdminSummaryGrid from "../../components/ui/AdminSummaryGrid.jsx";
import Drawer from "../../components/ui/Drawer.jsx";
import StatusBadge from "../../components/ui/StatusBadge.jsx";
import TrendChart from "../../components/charts/TrendChart.jsx";
import { AdminCursorPagination } from "../../components/tables/AdminPagination.jsx";
import { formatOperationalMoment } from "../../lib/dateTime.js";
import { readAgentshipPayments, readPaymentIntegrationSettings, runPaymentProviderAction } from "../../services/paymentIntegrationService.js";
import { FactoryDataSurface, FactoryTable } from "../factory/components/FactoryDataDisplay.jsx";
import FactoryRowActions from "../factory/components/FactoryRowActions.jsx";
import DownloadPaymentSlip from "../factory/components/DownloadPaymentSlip.jsx";
import useResource from "../factory/hooks/useAgentshipResource.js";
import { formatFactoryDate, malaysiaBusinessMonthInput } from "../factory/utils/factoryDates.js";
import { modeLabel } from "../factory/components/dispatch/fulfilmentPresentation.jsx";
import PaymentIntegrationSettings from "./PaymentIntegrationSettings.jsx";

const base = "/factory/agent-programme/";
const currency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const money = amount => amount == null ? "—" : currency.format(amount);
const methodNames = {
  bank_transfer:"Bank Transfer", online_payment:"Online Payment", manual:"Manual evidence",
  cash:"Cash", card:"Card", other:"Other", refund:"Refund record",
};
const states = {
  creating: ["Creating bill", "neutral"], pending: ["Pending provider payment", "pending"],
  failed: ["Payment failed", "danger"], retryable: ["Bill creation failed", "danger"],
  uncertain: ["Bill lookup required", "pending"], paid: ["Provider receipt unlinked", "pending"],
  closed: ["Closed", "neutral"], review: ["Payment exception", "danger"],
  submitted: ["Under review", "pending"], verified: ["Verified", "completed"],
  rejected: ["Rejected", "danger"], refund_recorded: ["Refund recorded", "neutral"],
};
const statusText = value => states[value]?.[0] ?? value;
const badge = row => <StatusBadge status={states[row.status]?.[1]}>{statusText(row.status)}</StatusBadge>;
const opt = (value, label) => ({ value, label });
const date = value => value ? formatOperationalMoment(value) : "—";
const reconcileStates = ["pending","failed","uncertain","review","paid"];
const method = value => methodNames[value] ?? (value || "—");
const surface = (resource, reload, errorTitle) => ({
  hasData: resource.data != null, loading: resource.loading, error: resource.error, onRetry: reload, errorTitle,
});
function linkedRecord(row) {
  const query = new URLSearchParams({ programme: row.programme_id });
  if (row.settlement_id) {
    query.set("family", "consignment");
    query.set("statement", row.settlement_id);
    return base + "settlements?" + query;
  }
  query.set("mode", row.channel);
  query.set("order", row.order_id);
  return base + "orders?" + query;
}

function Overview({ data, filter }) {
  return <>
    <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Collection metrics" items={[
      { label:"Verified collections", value:money(data.collected), emphasis:true, helper:data.missing_amounts
        ? `${data.missing_amounts} verified records have no amount` : "Selected month · gross receipts" },
      { label:"Unpaid obligations", value:money(data.outstanding), helper:`Current balance · ${data.open_obligations} obligations` },
      { label:"Failed online attempts", value:data.failed_attempts, helper:"Current state · attempts created this month", onClick:() => filter("exceptions") },
      { label:"Recorded refunds", value:money(data.refunds), helper:"Selected month", onClick:() => filter("refund_recorded") },
      { label:"Bank settlements", value:"Unavailable", helper:"Bank payout data is not connected" },
    ]} />
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <AdminAnalyticalSurface title="Collection trend" subtitle="Verified receipts by Malaysia payment date">
        {data.daily?.some(row => Number(row.amount)>0) ? <TrendChart type="area"
          labels={data.daily.map(row => row.day.slice(-2))}
          series={[{ name:"Verified collections", data:data.daily.map(row => Number(row.amount)), stroke:"var(--theme-primary)", area:true, format:money }]} />
          : <AdminAnalyticalReadiness title="No verified collections for this month" />}
      </AdminAnalyticalSurface>
      <AdminAnalyticalSurface title="Payment method breakdown" subtitle="Verified collections in the selected month">
        {data.methods?.length ? <ul className="divide-y divide-border">{data.methods.map(row => <li key={row.method}
          className="flex items-start justify-between gap-3 py-2 type-body-sm">
          <div><strong>{method(row.method)}</strong><p className="type-caption text-text-secondary">{row.payments} payments</p></div>
          <span className="font-semibold tabular-nums">{money(row.amount)}</span>
        </li>)}</ul> : <AdminAnalyticalReadiness title="No payment methods to display" />}
      </AdminAnalyticalSurface>
    </div>
    <AdminAnalyticalSurface title="Payment exceptions" subtitle="Selected month">
      <div className="divide-y divide-border">
        {[[data.to_review,"Manual evidence to review","submitted"],[data.exceptions,"Online attempts needing attention","exceptions"]].map(([count,title,value]) =>
          <button key={value} type="button" className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left type-body-sm font-semibold
            hover:text-primary-ink focus-visible:outline-primary-ink" onClick={() => filter(value)}>
            <span>{title}</span><span className="tabular-nums">{count}</span>
          </button>)}
      </div>
    </AdminAnalyticalSurface>
  </>;
}

function PaymentDetail({ record, entity, configured, canManage, canReadTrade, canVerify, close, refresh, onNotify }) {
  const [retry,setRetry] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [confirm,setConfirm] = useState(false);
  const detail = useResource(() => readAgentshipPayments("detail", { legal_entity_id:entity, id:record.id }), JSON.stringify([entity,record.id,retry]));
  const row = detail.data;
  const reconcile = canManage && configured?.integration_id && row?.kind === "attempt" && row.attempt_id && reconcileStates.includes(row.provider_state);
  const scope = { legal_entity_id:entity, revision:configured?.revision, attempt_id:row?.attempt_id };
  async function perform(action,input) {
    setBusy(true);
    setError("");
    try {
      if (action === "reconcile") await runPaymentProviderAction(action, { ...scope, ...input });
      else await readPaymentIntegrationSettings(action, { ...scope, ...input });
      setRetry(current => current + 1);
      refresh();
      onNotify?.({ tone:"success", title:action === "reconcile" ? "Provider status checked" : "Attempt closed" });
    } catch(cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Drawer title={record.reference_code || record.number} eyebrow="Payment details" width="lg" status={row && badge(row)} onClose={busy ? undefined : close}
      footer={<><button className="btn-secondary" type="button" onClick={close} disabled={busy}>Close</button>
        {canReadTrade && <a className={canVerify && row?.status === "submitted" ? "btn-primary" : "btn-secondary"} href={linkedRecord(row || record)}>
          {canVerify && row?.status === "submitted" ? (record.settlement_id ? "Review in Settlements" : "Review in Orders") : record.settlement_id ? "Open settlement" : "Open order"}
        </a>}
        {reconcile && <button className="btn-primary" type="submit" form="reconcile-payment" disabled={busy}>{busy ? "Rechecking…" : "Reconcile"}</button>}
      </>}>
      <AsyncDataSurface {...surface(detail, () => setRetry(current => current + 1), "Unable to load payment details")} contentClassName="space-y-4">
        {row && <>
          <AdminSettingsSection title="Payment record">
            <AdminDetailGrid items={[
              ["Channel",modeLabel(row.channel)],["Method",method(row.method)],["Amount",money(row.amount)],
              ["Record reference",row.reference_code],["Transfer / provider reference",row.reference],["Recorded",date(row.activity_at)],["Paid on",row.paid_on || row.collected_on],
              ["Reviewed",row.reviewed_at && date(row.reviewed_at)],["Rejection reason",row.rejection_reason],
              ["Evidence",row.evidence],["Notes",row.notes],["Recorded refund reference",row.refund_reference],
            ].filter(([, value]) => value)} />
            {canReadTrade && row.has_slip && <DownloadPaymentSlip programme={row.programme_id} payment={row} />}
          </AdminSettingsSection>
          {row.attempt_id && <AdminSettingsSection title="Provider attempt">
            <AdminDetailGrid items={[
              ["Provider","Billplz"],
              ["Provider status",row.provider_state === "paid" && row.kind === "payment" ? "Paid · linked to verified receipt" : statusText(row.provider_state)],
              ["Bill ID",row.provider_id || "Unlinked"],
              ["FeedX payment attempt reference",row.attempt_id],["Reported receipt",money(row.received_amount)],
              ["Last checked",row.checked_at && date(row.checked_at)],
            ]} />
            {reconcile && <form id="reconcile-payment" className="space-y-3 border-t border-border pt-3" onSubmit={event => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              void perform("reconcile", { provider_id:fields.get("provider_id"), close:fields.has("close") });
            }}>
              {["review","paid"].includes(row.provider_state) && <p className="type-body-sm">Match the reported receipt to the order in the merchant dashboard before reconciliation.</p>}
              <AdminFormField label="Billplz bill ID" required>
                <input className="control w-full" name="provider_id" required defaultValue={row.provider_id || ""} maxLength={80} disabled={busy} />
              </AdminFormField>
              {["pending","failed","uncertain"].includes(row.provider_state) && <label className="flex items-center gap-2 type-body-sm">
                <input name="close" type="checkbox" className="admin-checkbox" disabled={busy} /> Close the bill if unpaid
              </label>}
              {row.provider_state === "uncertain" && !row.provider_id && <button className="btn-secondary" type="button"
                disabled={busy} onClick={() => setConfirm(true)}>Confirm no bill exists</button>}
            </form>}
          </AdminSettingsSection>}
        </>}
        {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
      </AsyncDataSurface>
    </Drawer>
    <ConfirmDialog request={confirm ? {
      title:"Confirm no Billplz bill exists?",
      message:"Search the merchant dashboard using this exact FeedX payment attempt reference before confirming. This closes the payment attempt and allows unpaid stock to expire.",
      confirmLabel:"Confirm no bill",
    } : null} onCancel={() => setConfirm(false)} onConfirm={() => {
      setConfirm(false);
      void perform("confirm_no_bill", { confirmed_reference:row.attempt_id });
    }} />
  </>;
}

function newerSettings(candidate, current) {
  if (!current) return true;
  const revision = (candidate.revision ?? 0) - (current.revision ?? 0);
  if (revision !== 0) return revision > 0;
  const timestamp = record => Math.max(0,...["verified_at","methods_discovered_at","methods_sync_failed_at"]
    .map(key => Date.parse(record[key]) || 0));
  return timestamp(candidate) >= timestamp(current);
}

export default function PaymentIntegrationsPage({ auth, ui }) {
  const canReadTrade = auth?.hasPermission?.("factory_agents.view") === true;
  const canReadProvider = auth?.hasPermission?.("payment_integrations.view") === true;
  const canVerify = auth?.hasPermission?.("payment_integrations.verify") === true;
  const tabs = [
    ...(canReadTrade ? [opt("overview","Overview")] : []), opt("transactions","Transactions"),
    ...(canReadProvider ? [opt("settings","Settings")] : []),
  ];
  const params = new URLSearchParams(window.location.search);
  const requestedTab = params.get("paymentTab") || (window.location.pathname === "/system/settings/payment-integrations" ? "settings" : null);
  const [tab,setTab] = useState(() => tabs.some(item => item.value === requestedTab) ? requestedTab : tabs[0].value);
  const [selectedEntity,setEntity] = useState(params.get("legalEntity") || "");
  const [month,setMonth] = useState(malaysiaBusinessMonthInput);
  const [filters,setFilters] = useState({ search:"", channel:"", method:"", status:"" });
  const [cursors,setCursors] = useState([]);
  const [record,setRecord] = useState(null);
  const [revision,setRevision] = useState(0);
  const [settingsRevision,setSettingsRevision] = useState(0);
  const refresh = () => setRevision(current => current + 1);
  const settingsRefresh = () => setSettingsRevision(current => current + 1);
  const [directoryRevision,setDirectoryRevision] = useState(0);
  const monitoringEntities = useResource(() => readAgentshipPayments("entities"), directoryRevision);
  const providerDirectory = useResource(() => readPaymentIntegrationSettings("list"), canReadProvider ? settingsRevision : null);
  const entities = [...new Map([
    ...(providerDirectory.data?.entities ?? []),
    ...(monitoringEntities.data ?? []),
  ].map(item => [item.id, item])).values()];
  const singleEntity = monitoringEntities.data?.length === 1 ? monitoringEntities.data[0].id : entities.length === 1 ? entities[0].id : "";
  const entity = selectedEntity ? (entities.some(item => item.id === selectedEntity) ? selectedEntity : "") : singleEntity;
  const monitored = monitoringEntities.data?.some(item => item.id === entity);
  const [updatedSettings,setUpdatedSettings] = useState(null);
  const settings = useResource(() => readPaymentIntegrationSettings("list", { legal_entity_id:entity }),
    canReadProvider && entity && (tab === "settings" || record) ? JSON.stringify([entity,settingsRevision]) : null);
  const loaded = settings.data?.entities?.[0];
  const updated = updatedSettings?.entity === entity ? updatedSettings.configured : null;
  const configured = updated && newerSettings(updated, loaded) ? updated : loaded;
  const scope = { legal_entity_id:entity, month };
  const listInput = { ...scope, ...filters, cursor:cursors.at(-1) };
  const isTransactions = tab === "transactions";
  const result = useResource(() => readAgentshipPayments(isTransactions ? "list" : "overview", isTransactions ? listInput : scope),
    monitored && tab !== "settings" && month ? JSON.stringify([tab,isTransactions ? listInput : scope,revision]) : null);

  function go(next, nextEntity = selectedEntity) {
    setTab(next);
    setRecord(null);
    setCursors([]);
    const url = new URL(window.location.href);
    url.searchParams.set("paymentTab",next);
    if (nextEntity) url.searchParams.set("legalEntity",nextEntity);
    else url.searchParams.delete("legalEntity");
    window.history.replaceState(null,"",url);
  }
  function filter(key,value) {
    setFilters(current => ({ ...current, [key]:value }));
    setCursors([]);
  }
  function showStatus(status) {
    setFilters({ search:"", channel:"", method:"", status });
    go("transactions", entity);
  }
  const directory = tab === "settings" ? providerDirectory : monitoringEntities;
  const search = isTransactions && <AdminSearchField label="Search" placeholder="Order, statement or payment reference"
    value={filters.search} maxLength={120} onChange={value => filter("search",value)} />;
  const rowActions = row => {
    const view = () => setRecord(row);
    const canReconcile = canReadProvider && canVerify && row.kind === "attempt" && reconcileStates.includes(row.provider_state);
    const primaryAction = canReadTrade && canVerify && row.status === "submitted" ? { label:row.settlement_id ? "Review in Settlements" : "Review in Orders", onClick:() => window.location.assign(linkedRecord(row)) }
      : canReconcile ? { label:"Reconcile", onClick:view } : null;
    return <FactoryRowActions onView={view} primaryAction={primaryAction}
      secondaryActions={canReadTrade ? [{ key:"linked",label:row.settlement_id ? "Open settlement" : "Open order",
        onClick:() => window.location.assign(linkedRecord(row)) }] : []} />;
  };

  return <div className="space-y-4">
    <PageHeader section="Agentship" title="Payments" description="Monitor verified collections, payment evidence and provider activity by Legal Entity." />
    <AdminUnderlineTabs tabs={tabs} ariaLabel="Payments views" value={tab} onChange={value => go(value,entity)} />
    <AdminFilterToolbar compact search={search}
      period={tab !== "settings" && <MonthPickerField label="Reporting month" value={month} onChange={value => { setMonth(value); setCursors([]); }} />}
      filters={<>
        <SelectField key="legal-entity" adminFilterRole="legal-entity" label="Legal Entity" value={entity} placeholder="Select a Legal Entity"
          options={(entities ?? []).map(item => opt(item.id,item.name))} onChange={value => { setEntity(value); go(tab,value); }} />
        {isTransactions && <Fragment key="transaction-filters">
          <SelectField label="Channel" value={filters.channel} onChange={value => filter("channel",value)}
            options={[allFilterOption(""), ...["wholesale","consignment","dropshipping","direct","referral"].map(value => opt(value,modeLabel(value)))]} />
          <SelectField label="Method" value={filters.method} onChange={value => filter("method",value)}
            options={[allFilterOption(""),opt("online_payment","Online Payment"),opt("manual","Manual evidence"),opt("bank_transfer","Bank Transfer"),opt("refund","Refund record")]} />
          <SelectField label="Status" value={filters.status} onChange={value => filter("status",value)}
            options={[allFilterOption(""),opt("exceptions","Online exceptions"), ...Object.keys(states).map(value => opt(value,statusText(value)))]} />
        </Fragment>}
      </>} />
    {directory.error && <p role="alert" className="type-body-sm text-danger">{directory.error} <button type="button" className="btn-secondary" onClick={tab === "settings" ? settingsRefresh : () => setDirectoryRevision(current => current + 1)}>Retry</button></p>}
    {directory.loading && !entity && <p role="status" className="type-body-sm text-text-secondary">Loading Legal Entities…</p>}
    {!entity && !directory.loading && !directory.error && <AdminAnalyticalReadiness title={entities?.length ? "Choose a Legal Entity" : "No Agentship Legal Entities available"} />}
    {entity && tab === "settings" && <AsyncDataSurface {...surface(settings,settingsRefresh,"Unable to load provider settings")} contentClassName="space-y-4">
      {configured && <PaymentIntegrationSettings key={entity} configured={configured} environment={settings.data.environment}
        canManage={settings.data.can_manage} onChange={updated => setUpdatedSettings({ entity, configured: updated.entities[0] })} onNotify={ui?.notify} />}
    </AsyncDataSurface>}
    {entity && tab !== "settings" && monitoringEntities.data && !monitored &&
      <AdminAnalyticalReadiness title="No Agentship payments for this Legal Entity" />}
    {monitored && tab !== "settings" && <AsyncDataSurface {...surface(result,refresh,"Unable to load payments")} contentClassName="space-y-4">
      {result.data && (isTransactions ? <FactoryDataSurface>
        <FactoryTable mobileLayout="stack" rows={result.data.items} emptyTitle="No matching payment records" columns={[
          { key:"number", label:"Order / Statement", render:row => <><strong>{row.number}</strong><div className="type-caption text-text-secondary">{row.settlement_id ? "Issued settlement" : modeLabel(row.channel)}</div></> },
          { key:"method", label:"Method", render:row => method(row.method) },
          { key:"reference", label:"Payment reference", className:"break-all", render:row => <>
            <strong>{row.reference_code || row.reference || "—"}</strong>
            {row.reference_code && row.reference && <small className="block text-text-secondary">{row.reference}</small>}</> },
          { key:"amount", label:"Amount", align:"right", render:row => money(row.amount) },
          { key:"status", label:"Status", render:badge },
          { key:"date", label:"Payment / Record Date", render:row => row.collected_on ? formatFactoryDate(row.collected_on) : date(row.activity_at) },
          { key:"actions", label:"Actions", align:"right", render:rowActions },
        ]} />
        <AdminCursorPagination page={cursors.length + 1} hasNext={Boolean(result.data.next_cursor)} loading={result.loading}
          onPrevious={() => setCursors(current => current.slice(0,-1))}
          onNext={() => setCursors(current => [...current,result.data.next_cursor])} />
      </FactoryDataSurface> : <Overview data={result.data} filter={showStatus} />)}
    </AsyncDataSurface>}
    {record && entity && <PaymentDetail key={record.id} record={record} entity={entity} configured={configured}
      canManage={canReadProvider && canVerify} canReadTrade={canReadTrade} canVerify={canVerify} close={() => setRecord(null)} refresh={refresh} onNotify={ui?.notify} />}
  </div>;
}
