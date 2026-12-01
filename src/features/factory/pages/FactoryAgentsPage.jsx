import { useEffect, useState } from "react";
import Drawer from "../../../components/ui/Drawer.jsx";
import { AgreementModal } from "./ProgrammeAgreements.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import { factoryService } from "../../../services/factoryService.js";
import Field from "../../../components/forms/AdminFormField.jsx";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import FactoryPagination from "../components/FactoryPagination.jsx";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatOperationalMoment } from "../../../lib/dateTime.js";

const tabs = [
  { value: "applications", label: "Applications" },
  { value: "agents", label: "Registered Agents" },
];
const labels = {
  information_requested: "Information requested", submitted: "Submitted", approved: "Approved", rejected: "Rejected", pending_activation: "Pending activation",
  active: "Active", suspended: "Suspended", terminated: "Terminated", pending: "Pending", declined: "Declined",
};
const tones = { submitted: "blue", approved: "green", rejected: "red", pending_activation: "amber", active: "green", suspended: "amber", terminated: "gray" };
const membershipActions = {
  pending_activation: ["activate", "terminate"], active: ["suspend", "terminate"],
  suspended: ["reactivate", "terminate"], terminated: [],
};
const actionLabels = { approve: "Approve", reject: "Reject", activate: "Activate", suspend: "Suspend", reactivate: "Reactivate", terminate: "Terminate", update: "Save", publish_agreement: "Publish Agreement" };
const errorClass = "type-body-sm font-semibold text-danger";

function AgentStatus({ state }) {
  return <StatusBadge status={labels[state] || state || "Unavailable"} tone={tones[state]} />;
}

function ProfileDetails({ profile }) {
  if (!profile) return null;
  const details = [
    ["Profile type", profile.kind === "business" ? "Business" : profile.kind === "individual" ? "Individual" : null],
    ["Contact", profile.contact_name], ["Business", profile.business_name],
    ["Registration number", profile.registration_number], ["Email", profile.email], ["Phone", profile.phone],
    ["Sales channels", profile.sales_channels?.join(", ")],
  ];
  return <dl className="grid gap-3 sm:grid-cols-2">
    {details.filter(([, value]) => value).map(([label, value]) => <div key={label}>
      <dt className="type-caption text-text-secondary">{label}</dt>
      <dd className="break-words type-body-sm font-semibold">{value}</dd>
    </div>)}
  </dl>;
}

function CustomerPicker({ programme, value, onChange, disabled }) {
  const [search, setSearch] = useState("");
  const [items, setItems] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const delay = setTimeout(() => {
      factoryService.readFactoryAgents({ programme, customerSearch: search }).then(
        (data) => { if (active) { setItems(data.customers); setError(""); } },
        (cause) => { if (active) setError(cause.message); },
      );
    }, 180);
    return () => { active = false; clearTimeout(delay); };
  }, [programme, search]);
  const options = [{ value: "", label: "No linked customer" }, ...items.map((item) => ({
    value: item.id, label: [item.name, item.code].filter(Boolean).join(" · "),
  }))];
  if (value?.id && !items.some((item) => item.id === value.id)) options.push({ value: value.id, label: value.name });
  return <div className="grid gap-3 sm:grid-cols-2">
    <Field label="Search Factory Customers" helper="Wholesale and consignment require an active Factory Customer. Link the matching record here.">
      <input className="control w-full" value={search} maxLength={120} disabled={disabled} onChange={(event) => setSearch(event.target.value)} />
    </Field>
    <Field label="Linked Factory Customer" error={error}>
      <SearchableSelect ariaLabel="Linked Factory Customer" searchable={false} options={options} disabled={disabled}
        value={value?.id || ""} onChange={(id) => onChange(id ? { id, name: options.find((item) => item.value === id)?.label } : null)} />
    </Field>
  </div>;
}

function DecisionModal({ record, action, programme, tiers, onSave, onClose, busy, error }) {
  const [reason, setReason] = useState("");
  const [customer, setCustomer] = useState(record.customer_id ? { id: record.customer_id, name: record.customer_name } : null);
  const [tier, setTier] = useState(record.tier_key || "");
  const [consignment, setConsignment] = useState(record.consignment_approval || "pending");
  const [limit, setLimit] = useState(record.consignment_limit_packs ?? "");
  const needsReason = ["reject", "suspend", "terminate"].includes(action);
  const update = action === "update";
  const tierOptions = tiers.some((item) => item.key === tier) || !tier ? tiers : [...tiers, { key: tier, name: "Previously assigned rank" }];
  return <Modal title={update ? "Membership settings" : `${actionLabels[action]} ${["approve","reject"].includes(action) ? "application" : "membership"}`}
    onClose={busy ? undefined : onClose} size="md"
    footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="btn-primary" type="submit" form="factory-agent-decision" disabled={busy}>{actionLabels[action]}</button></>}>
    <form id="factory-agent-decision" className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      const payload = update ? { customer_id: customer?.id ?? null, tier_key: tier || null, consignment_approval: consignment,
        consignment_limit_packs: limit === "" ? null : Number(limit) } : { reason, customer_id: customer?.id ?? null };
      onSave(action, record, payload);
    }}>
      <ProfileDetails profile={record.profile} />
      {record.review_reason && <p className="type-body-sm text-text-secondary">{record.review_reason}</p>}
      {update && <CustomerPicker programme={programme} value={customer} onChange={setCustomer} disabled={busy} />}
      {update && <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="Rank" value={tier} disabled={busy} onChange={setTier}
          options={[{ value: "", label: "Programme entry rank" }, ...tierOptions.map((item) => ({ value: item.key, label: item.name }))]} />
        <SelectField label="Consignment decision" value={consignment} disabled={busy} onChange={setConsignment}
          options={["pending", "approved", "declined"].map((value) => ({ value, label: labels[value] }))} />
        <Field label="Agent limit (packs)" helper="Blank uses the rank limit.">
          <input className="control w-full" type="number" min={0} max={2147483647} step={1} value={limit} disabled={busy} onChange={(event) => setLimit(event.target.value)} />
        </Field>
      </div>}
      {needsReason && <Field label="Reason">
        <textarea className="control w-full" required maxLength={1000} rows={3} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} />
      </Field>}
      {error && <p role="alert" className={errorClass}>{error}</p>}
    </form>
  </Modal>;
}

function ApplicationReview({ record, programme, manage, busy, error, onClose, onSave }) {
  const [reason,setReason]=useState("");
  const [customer,setCustomer]=useState(null);
  const readiness=record.readiness || {};
  const open=manage && record.status==="submitted";
  const mayDecline=manage && (open || record.status==="information_requested");
  return <Drawer title="Application review" onClose={busy ? undefined : onClose} bodyClassName="space-y-4" footer={mayDecline && <>
    <button className="btn-secondary" disabled={busy || !reason.trim()} onClick={()=>onSave("reject",record,{reason})}>Reject</button>
    {open && <><button className="btn-secondary" disabled={busy || !reason.trim()} onClick={()=>onSave("request_information",record,{reason})}>Request Information</button>
    <button className="btn-primary" disabled={busy || !!readiness.review_blocker || !readiness.accepted_at}
      onClick={()=>onSave("approve_activate",record,{customer_id:customer?.id || null})}>
      {readiness.activation_blocker ? "Approve · pending activation" : "Approve & Activate"}</button></>}
  </>}>
    <AgentStatus state={record.status}/><ProfileDetails profile={record.profile}/>
    <dl className="grid gap-3 sm:grid-cols-2">{[
      ["Verified email",readiness.verified_at ? formatOperationalMoment(readiness.verified_at) : "Verification required"],
      ["Agreement",readiness.accepted_at ? `Version ${readiness.agreement_version} · ${formatOperationalMoment(readiness.accepted_at)}` : "Awaiting current terms"],
      ["Initial rank",readiness.initial_rank?.name || "Unavailable"],
      ["Activation readiness",readiness.review_blocker || readiness.activation_blocker || "Ready"],
    ].map(([label,value])=><div key={label}><dt className="type-caption">{label}</dt><dd className="type-body-sm font-semibold">{value}</dd></div>)}</dl>
    {record.review_reason && <p>{record.review_reason}</p>}
    {open && <CustomerPicker programme={programme} value={customer} onChange={setCustomer} disabled={busy}/>}
    {mayDecline && <Field label="Review note" helper="Required for information requests and rejection. The applicant sees information requests.">
      <textarea className="control w-full" maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></Field>}
    {error && <p role="alert" className={errorClass}>{error}</p>}
  </Drawer>;
}

export default function FactoryAgentsPage() {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agents.manage");
  const [programme, setProgramme] = useState(null);
  const [tab, setTab] = useState("applications");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = JSON.stringify([programme, tab, page, search, refresh]);
  const data = result?.request === request ? result.data : null;
  const readError = result?.request === request ? result.error : null;
  const loading = !data && !readError;
  const programmeId = programme || result?.data?.programme_id;
  const rows = data?.rows || [];

  useEffect(() => {
    let active = true;
    const delay = setTimeout(() => {
      factoryService.readFactoryAgents({ programme, view: tab, page, search }).then(
        (payload) => { if (active) setResult({ request, data: payload }); },
        (cause) => { if (active) setResult({ request, error: cause.message }); },
      );
    }, search ? 200 : 0);
    return () => { active = false; clearTimeout(delay); };
  }, [request, programme, tab, page, search]);

  function show(action, record) {
    setError("");
    setNotice("");
    setModal({ action, record, programme: programmeId });
  }

  async function save(action, record, payload) {
    setBusy(true);
    setError("");
    try {
      const result = await factoryService.updateFactoryAgent(modal.programme, action, record, payload);
      setModal(null);
      setNotice(action === "approve_activate" ? (result.membership_status === "active" ? "Membership activated." : "Approved. Membership awaits the programme entry rank.") : "Agent record updated.");
      setRefresh((current) => current + 1);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  const columns = [
    { key: "profile", label: "Agent", render: (row) => <div>
      <div className="font-semibold">{row.profile?.business_name || row.profile?.contact_name || "Agent"}</div>
      <div className="type-caption text-text-secondary">{row.profile?.email}</div>
    </div> },
    { key: "status", label: tab === "agents" ? "Membership" : "Application", render: (row) => <AgentStatus state={row.status} /> },
    ...(tab === "agents" ? [
      { key: "tier_key", label: "Rank", render: (row) => data?.tiers?.find((rank) => rank.key === row.tier_key)?.name || (row.tier_key ? "Previously assigned rank" : "Programme entry") },
      { key: "consignment_approval", label: "Consignment", render: (row) => <AgentStatus state={row.consignment_approval} /> },
      { key: "accepted_agreement_version", label: "Agreement", render: (row) => row.accepted_agreement_version
        ? `Version ${row.accepted_agreement_version}${row.required_version !== row.accepted_agreement_version ? " (earlier)" : ""}` : "Awaiting acceptance" },
      { key: "customer_name", label: "Factory Customer", render: (row) => row.customer_name || "—" },
    ] : [{ key: "submitted_at", label: "Submitted", render: (row) => formatOperationalMoment(row.submitted_at) }]),
    { key: "actions", label: "Actions", align: "right", render: (row) => {
      const actions = tab === "agents" ? membershipActions[row.status] || [] : [];
      return <FactoryRowActions onView={() => show(tab === "applications" ? "review" : "view", row)} primaryAction={manage && tab === "agents" && row.status !== "terminated"
        ? { label: "Manage", onClick: () => show("update", row) } : undefined}
        secondaryActions={manage ? actions.map((action) => ({
          label: actionLabels[action], destructive: ["reject", "terminate"].includes(action), onClick: () => show(action, row),
        })) : []} />;
    } },
  ];

  return <div className="space-y-5">
    <PageHeader section="Agentship" title="Agents" description="Review applications and manage programme memberships." />
    <AdminUnderlineTabs tabs={tabs} value={tab} ariaLabel="Agents sections"
      onChange={(value) => { setTab(value); setPage(1); setSearch(""); setNotice(""); }} />
    <AdminFilterToolbar compact
      search={<AdminSearchField label="Find an agent" placeholder="Name or email" maxLength={120} value={search}
        onChange={(value) => { setPage(1); setSearch(value); }} />}
      filters={<SelectField label="Programme" value={programmeId || ""}
        options={(result?.data?.programmes || []).map((item) => ({ value: item.id, label: item.name }))}
        onChange={(id) => { setProgramme(id); setPage(1); setSearch(""); setNotice(""); }} />} />
    {notice && <p role="status" className="type-body-sm font-semibold">{notice}</p>}
    {readError ? <div role="alert" className={errorClass}>{readError} <button className="btn-secondary" type="button"
      onClick={() => setRefresh((current) => current + 1)}>Retry</button></div> : <FactoryDataSurface>
        <FactoryTable mobileLayout="stack" loading={loading} rows={rows} columns={columns} emptyDescription={search.trim() ? "Try another name or email." : null} emptyTitle={search.trim() ? "No matching agents" : tab === "agents" ? "No registered agents" : "No applications"} />
        <FactoryPagination compact page={page} total={data?.total} loading={loading} onPageChange={setPage} />
    </FactoryDataSurface>}
    {modal?.action === "review" && <ApplicationReview record={modal.record} programme={modal.programme} manage={manage}
      busy={busy} error={error} onClose={()=>setModal(null)} onSave={save} />}
    {modal?.action === "view" && <Drawer title="Agent details" onClose={() => setModal(null)} bodyClassName="space-y-4">
      <AgentStatus state={modal.record.status} /><ProfileDetails profile={modal.record.profile} />
      {modal.record.status==="pending_activation" && <p>{modal.record.readiness?.review_blocker || modal.record.readiness?.activation_blocker || "Awaiting membership activation."}</p>}
      <h3 className="type-title">Agreement history</h3>
      {modal.record.agreement_history?.length ? <ul>{modal.record.agreement_history.map(item=><li key={item.version}>{item.title} · Version {item.version} · {formatOperationalMoment(item.accepted_at)}</li>)}</ul> : <p>No recorded acceptance.</p>}
      {manage && modal.record.status!=="terminated" && <button className="btn-secondary" onClick={()=>show("issue_agreement",modal.record)}>Issue individual agreement</button>}
    </Drawer>}
    {modal?.action === "issue_agreement" && <AgreementModal individual={modal.record} onClose={()=>setModal(null)} onSave={save} busy={busy} error={error}/>}
    {modal && !["view", "review", "issue_agreement"].includes(modal.action) &&
      <DecisionModal record={modal.record} programme={modal.programme} tiers={data?.tiers || []} action={modal.action}
        onClose={() => setModal(null)} onSave={save} busy={busy} error={error} />}
  </div>;
}
