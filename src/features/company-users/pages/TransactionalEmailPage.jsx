import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import AuditDetailsDrawer, { auditLabel } from "../../../components/audit/AuditDetailsDrawer.jsx";
import EmptyState from "../../../components/feedback/EmptyState.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminFilterToolbar, { ALL_FILTER_OPTION } from "../../../components/layout/AdminFilterToolbar.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { TRANSACTIONAL_EMAIL_ENVIRONMENT, transactionalEmailService } from "../../../services/transactionalEmailService.js";

const tabs = [{ value:"overview",label:"Overview" },{ value:"logs",label:"Delivery Logs" },{ value:"configuration",label:"Configuration" }];
const brands = { feedx:"FeedX",idamans:"Idamans" };
const streams = { auth:"Auth",operational:"Operational" };
const audiences = { buyer:"Buyer",agent:"Agent",recipient:"Delivery recipient" };
const statuses = {
  queued:["Queued","neutral"], processing:["Processing","info"], retry:["Retry scheduled","warning"],
  accepted:["Provider accepted","info"], delivered:["Delivered","success"], delayed:["Delivery delayed","warning"],
  failed:["Failed","danger"], bounced:["Bounced","danger"], complained:["Complaint","danger"],
  suppressed:["Suppressed","neutral"], expired:["Expired","neutral"],
};
const types = {
  auth:"Auth · type not recorded",signup:"Registration",magiclink:"Sign-in link",recovery:"Password recovery",
  invite:"Invitation",email_change:"Email change",email:"Email verification",reauthentication:"Reauthentication",
  order_received:"Order received",order_confirmed:"Order confirmed",order_closed:"Order closed",payment_result:"Payment review",
  payment_reminder:"Payment reminder",shipment:"Fulfilment",refund:"Refund",consignment_stock:"Consignment stock",
  consignment_statement:"Consignment statement",reward_paid:"Reward payout",application:"Agent application",membership:"Membership",
};
const diagnostics = {
  invalid_recipient:"Recipient unavailable", not_approved:"Recipient outside approved list", event_obsolete:"Event no longer applies",
  source_deleted:"Source record removed", invalid_template:"Message could not be rendered", provider_unavailable:"Provider unavailable",
  provider_rate_limit:"Provider rate limit", provider_rejected:"Provider rejected request", provider_conflict:"Provider request conflict",
  provider_unauthorized:"Provider authorization failed", provider_network:"Provider connection failed", retry_window_elapsed:"Retry window ended",
};
const emptyFilters = { brand:"all",stream:"all",type:"all",status:"all",from:"",to:"",search:"" };
const formatUsd = new Intl.NumberFormat("en-MY",{ style:"currency",currency:"USD",currencyDisplay:"code" });
const tone = row => statuses[row.status]?.[1] || "neutral";
const status = row => statuses[row.status]?.[0] || "Unknown";
const notification = value => types[value] || auditLabel(value);
const selectOptions = options => [ALL_FILTER_OPTION,...Object.entries(options).map(([value,label])=>({value,label}))];
const values = input => input == null ? "—" : input;

function Quota({ title, row, stale }) {
  if (!row) return <MetricCard label={title} value="—" helper="No provider observation" size="compact" />;
  const ratio = row.limit > 0 && row.used / row.limit;
  return <MetricCard label={title} size="compact" value={`${row.used.toLocaleString()}${row.limit == null ? "" : " / " + row.limit.toLocaleString()}`}
    helper={row.resets_at ? "Resets " + formatOperationalMoment(row.resets_at) : row.limit == null ? "No provider quota cap" : undefined}
    status={stale ? "Snapshot is stale" : ratio >= 1 ? "At limit" : ratio >= 0.8 ? "Near limit" : undefined}
    tone={!stale && ratio >= 1 ? "danger" : !stale && ratio >= 0.8 ? "warning" : "neutral"} />;
}

function Overview({ data, provider }) {
  const observation = data.provider_observation;
  const account = provider?.usage || (observation && {
    captured_at:observation.captured_at, source:"resend_console",
    daily:observation.daily_used == null ? null : {used:observation.daily_used,limit:observation.daily_limit},
    monthly:observation.monthly_used == null ? null : {used:observation.monthly_used,limit:observation.monthly_limit},
  });
  const stale = account?.source === "resend_console" && Date.now()-Date.parse(account.captured_at)>86400000;
  const plan = observation?.plan_name;
  const monthly = account?.monthly;
  const excess = monthly && Math.max(0,monthly.used-(monthly.limit ?? monthly.used));
  const hasEstimate = observation?.base_usd != null && monthly && (!excess || observation.overage_per_thousand_usd != null);
  const estimate = hasEstimate ? Number(observation.base_usd)+Math.ceil(excess/1000)*Number(observation.overage_per_thousand_usd ?? 0) : null;
  const { counts } = data;
  return <div className="space-y-4" role="tabpanel" aria-label="Overview">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="Delivery summary">
      {[
        ["Queued / processing",(counts.queued ?? 0)+(counts.processing ?? 0)],["Delivered",counts.delivered ?? 0],
        ["Retry scheduled",counts.retry ?? 0],["Failed / bounced / complaints",(counts.failed ?? 0)+(counts.bounced ?? 0)+(counts.complained ?? 0)],
        ["Suppressed",counts.suppressed ?? 0],
      ].map(([label,value])=><MetricCard key={label} label={label} wrapLabel value={value} size="compact" presentation="summary"/>)}
    </div>
    <DashboardSection density="compact" title="Resend account usage" action={plan && <Badge>{plan} plan</Badge>}
      subtitle={account ? `${account.source === "resend_api" ? "Live account usage" : "Provider dashboard snapshot"} · ${formatOperationalMoment(account.captured_at)}`
        : "Provider account usage is unavailable. Open Resend to check your plan and limits."}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Quota title="Daily quota" row={account?.daily} stale={stale} />
        <Quota title="Monthly quota" row={monthly} stale={stale} />
        <MetricCard size="compact" label="Estimated monthly email cost" wrapLabel value={estimate == null ? "—" : formatUsd.format(estimate)}
          helper={estimate == null ? "Verified plan and usage required" : "Plan and email overage only"} />
      </div>
      {account?.source !== "resend_api" && <p className="mt-2 type-caption text-text-secondary">
        Live usage is {provider?.usage_status === "denied" ? "denied by Resend" : provider?.usage_status === "not_configured" ? "not configured" : "unavailable"}.
        Quota warnings use provider observations. <a className="underline" href="https://resend.com/settings/usage" target="_blank" rel="noreferrer">Open Resend usage</a>
      </p>}
    </DashboardSection>
    <DashboardSection density="compact" title="FeedX-observed usage" subtitle="Accepted messages recorded by FeedX. Daily and monthly counts use Malaysia time.">
      <DataTable density="compact" minWidth={420} rows={data.usage} getRowKey={row=>row.brand} columns={[
        { key:"brand",header:"Brand",render:row=>brands[row.brand] },{key:"daily",header:"Today",align:"right"},{key:"monthly",header:"This month",align:"right"},
      ]} />
    </DashboardSection>
  </div>;
}

function Configuration({ data, provider }) {
  const runtime=provider?.runtime;
  const recent = data.last_tick_at && Date.now()-Date.parse(data.last_tick_at)<180000;
  const healthy = recent && data.last_tick_status === "succeeded";
  const facts = [
    ["Environment",TRANSACTIONAL_EMAIL_ENVIRONMENT],["Idamans capture",data.capture_open ? "Open" : "Paused"],
    ["Capture ends",data.capture_until ? formatOperationalMoment(data.capture_until) : data.capture_open ? "Standing approval" : "—"],
    ["Worker",!runtime ? "Runtime unavailable" : data.worker_configured && runtime.worker_configured ? "Configured" : "Credential missing"],
    ["Scheduler",!data.scheduler_configured ? "Inactive" : healthy ? "Last run succeeded" : data.last_tick_status === "running" && recent ? "Running" : "Check last run"],
    ["Last scheduler run",formatOperationalMoment(data.last_tick_at)],
    ["Operational send switch",runtime ? runtime.operational_enabled ? "Enabled" : "Disabled" : "Unavailable"],
    ["Operational recipients",runtime ? `${runtime.operational_recipients} exact addresses approved` : "Unavailable"],
    ["Auth email switch",runtime ? runtime.auth_enabled ? "Enabled · separate Auth eligibility rules" : "Disabled" : "Unavailable"],
    ...(TRANSACTIONAL_EMAIL_ENVIRONMENT === "Production"
      ? [["Idamans Agent Auth",runtime ? runtime.agent_auth_enabled ? "Enabled" : "Disabled" : "Unavailable"]]
      : [["FeedX sending",runtime ? runtime.feedx_sender_configured ? "Configured" : "Missing" : "Unavailable"]]),
    ["Idamans sending",runtime ? runtime.idamans_sender_configured ? "Configured" : "Missing" : "Unavailable"],
    ["Signed delivery webhook",runtime ? runtime.webhook_configured ? "Configured" : "Missing" : "Unavailable"],
    ["Last signed provider event",formatOperationalMoment(data.last_signed_at)],
    ["Resend account usage",provider?.usage_status === "live" ? "Connected" : data.provider_observation ? "Dashboard snapshot" : "Unavailable"],
  ];
  return <DashboardSection title="Delivery configuration" ariaLabel="Configuration" density="compact">
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{facts.map(([key,value])=><div key={key} className="border-b border-border pb-2">
      <dt className="type-caption text-text-secondary">{key}</dt><dd className="type-body-sm font-semibold">{value}</dd>
    </div>)}</dl>
  </DashboardSection>;
}

export default function TransactionalEmailPage() {
  const [tab,setTab]=useState("overview");
  const [filters,setFilters]=useState(emptyFilters);
  const [page,setPage]=useState(0);
  const [revision,refresh]=useState(0);
  const [data,setData]=useState(null);
  const [changed,setChanged]=useState(false);
  const [error,setError]=useState(false);
  const [provider,setProvider]=useState(null);
  const [event,setEvent]=useState(null);
  const invalid=filters.from && filters.to && filters.from>filters.to;
  const logs=tab==="logs";

  useEffect(() => {
    if (!TRANSACTIONAL_EMAIL_ENVIRONMENT || (logs && invalid)) return;
    let current=true;
    setChanged(true);setError(false);
    const timer=setTimeout(()=>{
      const live=logs ? Object.fromEntries(Object.entries(filters).filter(([,value])=>value && value!=="all")) : {};
      transactionalEmailService.read({ ...live,offset:logs ? page*100 : 0 })
        .then(result=>{if(current){setData(result);setChanged(false);}})
        .catch(()=>{if(current){setError(true);setChanged(false);}});
    }, logs ? 180 : 0);
    return ()=>{current=false;clearTimeout(timer);};
  }, [filters,page,logs,revision,invalid]);

  useEffect(() => {
    if (!TRANSACTIONAL_EMAIL_ENVIRONMENT) return;
    let current=true;
    transactionalEmailService.provider().then(info=>{if(current)setProvider(info);}).catch(()=>{if(current)setProvider(null);});
    return ()=>{current=false;};
  }, [revision]);

  if (!TRANSACTIONAL_EMAIL_ENVIRONMENT) return <EmptyState icon={Mail} title="Transactional Email is unavailable here" />;
  function edit(key,value) { setPage(0);setFilters(current=>({...current,[key]:value})); }
  function inspect(row) {
    setEvent({
      kind:"email",title:notification(row.notification), moduleLabel:"Transactional Email", status:status(row),tone:tone(row),
      timestamp:row.recorded_at,target:row.reference, facts:{ Brand:brands[row.brand],Source:streams[row.stream],
        Audience:audiences[row.audience],Milestone:row.milestone ? auditLabel(row.milestone) : null,
        "Provider reference":row.provider_id,"Provider update":row.provider_updated_at && formatOperationalMoment(row.provider_updated_at),
        Attempts:row.attempts,"Next retry":row.next_attempt_at && formatOperationalMoment(row.next_attempt_at),
        Diagnostic:diagnostics[row.diagnostic] },
    });
  }
  return <div className="space-y-4">
    <PageHeader section="System" title="Transactional Email" description="Monitor Auth receipts and Idamans operational deliveries."
      metadata={<Badge>{TRANSACTIONAL_EMAIL_ENVIRONMENT}</Badge>} actions={<div className="flex flex-wrap gap-2">
        <a href="/system/audit-logs" className="btn-secondary">Audit Logs</a>
        <button className="btn-secondary" type="button" onClick={()=>refresh(value=>value+1)} disabled={changed}>Refresh</button>
      </div>} />
    <AdminUnderlineTabs tabs={tabs} value={tab} onChange={setTab} ariaLabel="Transactional email sections" />
    {error && <p role="alert" className="type-body-sm">Delivery records are unavailable. Refresh to try again.</p>}
    {!data && !error && <p role="status" className="type-body-sm">Loading email monitoring…</p>}
    {tab==="overview" && data && <Overview data={data} provider={provider} />}
    {tab==="configuration" && data && <Configuration data={data} provider={provider} />}
    {logs && <DashboardSection title="Delivery records" density="compact"
      subtitle="Search order or provider references. Historical Auth receipts may have no recorded notification type.">
      <AdminFilterToolbar compact className="mb-3" ariaLabel="Delivery filters"
        search={<AdminSearchField label="Search deliveries" value={filters.search} maxLength={100}
          onChange={value=>edit("search",value)} placeholder="Order or provider reference" />}
        secondaryActions={<button className="btn-secondary" type="button" onClick={()=>{setPage(0);setFilters(emptyFilters);}}>Clear filters</button>}>
        <SelectField label="Brand" value={filters.brand} options={selectOptions(brands)} onChange={value=>edit("brand",value)} />
        <SelectField label="Stream" value={filters.stream} options={selectOptions(streams)} onChange={value=>edit("stream",value)} />
        <SelectField label="Notification type" value={filters.type}
          options={selectOptions(Object.fromEntries((data?.types ?? []).map(type=>[type,notification(type)])))} onChange={value=>edit("type",value)} />
        <SelectField label="Delivery status" value={filters.status}
          options={selectOptions(Object.fromEntries(Object.entries(statuses).map(([value,[label]])=>[value,label])))} onChange={value=>edit("status",value)} />
        <DatePickerField label="From date" value={filters.from} onChange={value=>edit("from",value)} />
        <DatePickerField label="To date" value={filters.to} minDate={filters.from} onChange={value=>edit("to",value)} />
      </AdminFilterToolbar>
      {invalid && <p role="alert" className="type-body-sm">The end date must be on or after the start date.</p>}
      {data && !changed && !error && !invalid && (data.rows.length ? <DataTable rows={data.rows} getRowKey={row=>row.id} density="compact" minWidth={850} columns={[
        { key:"notification",header:"Notification",render:row=><div><strong>{notification(row.notification)}</strong>
          <div className="text-xs text-text-secondary">{[streams[row.stream],audiences[row.audience]].filter(Boolean).join(" · ")}</div></div> },
        { key:"brand",header:"Brand",render:row=>brands[row.brand] },{ key:"reference",header:"Order",render:row=>values(row.reference) },
        { key:"status",header:"Status",render:row=><Badge tone={tone(row)}>{status(row)}</Badge> },
        { key:"diagnostic",header:"Diagnostic",render:row=>diagnostics[row.diagnostic] || "—" },
        { key:"recorded",header:"Recorded",render:row=>formatOperationalMoment(row.recorded_at) },
        { key:"details",header:"Actions",render:row=><button className="btn-secondary" type="button" onClick={()=>inspect(row)}>View</button> },
      ]} /> : <EmptyState icon={Mail} title="No deliveries match these filters" description="Change a filter or clear your search." />)}
      {logs && changed && !invalid && <p className="type-body-sm" role="status">Loading delivery records…</p>}
      {!invalid && data && data.matched>100 && <div className="mt-3 flex justify-end gap-2">
        <button className="btn-secondary" type="button" disabled={changed || page===0} onClick={()=>setPage(value=>value-1)}>Previous</button>
        <span className="self-center type-body-sm">Page {page+1} of {Math.ceil(data.matched/100)}</span>
        <button className="btn-secondary" type="button" disabled={changed || (page+1)*100>=data.matched} onClick={()=>setPage(value=>value+1)}>Next</button>
      </div>}
    </DashboardSection>}
    <AuditDetailsDrawer event={event} onClose={()=>setEvent(null)} />
  </div>;
}
