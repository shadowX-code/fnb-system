import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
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
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatDateDisplay } from "../utils/factoryDates.js";
import { formatOperationalMoment } from "../../../lib/dateTime.js";

const tabs = [
  { value: "applications", label: "Applications" },
  { value: "agents", label: "Registered Agents" },
  { value: "agreements", label: "Agreements" },
];
const labels = {
  submitted: "Submitted", approved: "Approved", rejected: "Rejected", pending_activation: "Pending activation",
  active: "Active", suspended: "Suspended", terminated: "Terminated", pending: "Pending", declined: "Declined",
};
const tones = { submitted: "blue", approved: "green", rejected: "red", pending_activation: "amber", active: "green", suspended: "amber", terminated: "gray" };
const membershipActions = {
  pending_activation: ["activate", "terminate"], active: ["suspend", "terminate"],
  suspended: ["reactivate", "terminate"], terminated: [],
};
const actionLabels = { approve: "Approve", reject: "Reject", activate: "Activate", suspend: "Suspend", reactivate: "Reactivate", terminate: "Terminate", update: "Save", publish_agreement: "Publish Agreement" };
const newAgreement = { title: "", terms: "", effective_from: "" };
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
    <Field label="Search Factory Customers" helper="Link a matching existing Customer when there is one.">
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
      {(update || action === "approve") && <CustomerPicker programme={programme} value={customer} onChange={setCustomer} disabled={busy} />}
      {action === "approve" && <p className="type-body-sm text-text-secondary">The approved application becomes a membership pending activation.</p>}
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

function AgreementModal({ onClose, onSave, busy, error }) {
  const [form, setForm] = useState(newAgreement);
  return <Modal title="Publish Agent Agreement" description="The effective date and agreement terms are recorded with each acceptance."
    size="lg" onClose={busy ? undefined : onClose} footer={
      <><button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="btn-primary" form="factory-agent-agreement" type="submit" disabled={busy || !form.effective_from}>Publish</button></>
    }>
    <form id="factory-agent-agreement" className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSave("publish_agreement", null, form); }}>
      <Field label="Agreement title">
        <input className="control w-full" required maxLength={120} value={form.title} disabled={busy} onChange={(event) => setForm({ ...form, title: event.target.value })} />
      </Field>
      <Field label="Effective from"><FeedXDatePicker placeholder="Select agreement effective date" required disabled={busy}
        value={form.effective_from} onChange={(effective_from) => setForm({ ...form, effective_from })} /></Field>
      <Field label="Agreement terms">
        <textarea className="control w-full" required maxLength={16000} rows={10} value={form.terms} disabled={busy}
          onChange={(event) => setForm({ ...form, terms: event.target.value })} />
      </Field>
      {error && <p role="alert" className={errorClass}>{error}</p>}
    </form>
  </Modal>;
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
      await factoryService.updateFactoryAgent(modal.programme, action, record, payload);
      setModal(null);
      setNotice(action === "publish_agreement" ? "Agreement published." : "Agent record updated.");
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
        ? `Version ${row.accepted_agreement_version}${data?.current_agreement_version !== row.accepted_agreement_version ? " (earlier)" : ""}` : "Awaiting acceptance" },
      { key: "customer_name", label: "Factory Customer", render: (row) => row.customer_name || "—" },
    ] : [{ key: "submitted_at", label: "Submitted", render: (row) => formatOperationalMoment(row.submitted_at) }]),
    { key: "actions", label: "Actions", align: "right", render: (row) => {
      const actions = tab === "agents" ? membershipActions[row.status] || [] : row.status === "submitted" ? ["approve", "reject"] : [];
      return <FactoryRowActions onView={() => show("view", row)} primaryAction={manage && tab === "agents" && row.status !== "terminated"
        ? { label: "Manage", onClick: () => show("update", row) } : undefined}
        secondaryActions={manage ? actions.map((action) => ({
          label: actionLabels[action], destructive: ["reject", "terminate"].includes(action), onClick: () => show(action, row),
        })) : []} />;
    } },
  ];

  return <div className="space-y-5">
    <PageHeader section="Agentship" title="Agents" description="Review applications and manage programme memberships and agreements."
      actions={manage && tab === "agreements" && programmeId && <button className="btn-primary" type="button"
        onClick={() => show("publish_agreement", null)}><Plus size={15} /> New Agreement Version</button>} />
    <AdminUnderlineTabs tabs={tabs} value={tab} ariaLabel="Agents sections"
      onChange={(value) => { setTab(value); setPage(1); setSearch(""); setNotice(""); }} />
    <AdminFilterToolbar compact
      search={tab !== "agreements" && <AdminSearchField label="Find an agent" placeholder="Name or email" maxLength={120} value={search}
        onChange={(value) => { setPage(1); setSearch(value); }} />}
      filters={<SelectField label="Programme" value={programmeId || ""}
        options={(result?.data?.programmes || []).map((item) => ({ value: item.id, label: item.name }))}
        onChange={(id) => { setProgramme(id); setPage(1); setSearch(""); setNotice(""); }} />} />
    {notice && <p role="status" className="type-body-sm font-semibold">{notice}</p>}
    {readError ? <div role="alert" className={errorClass}>{readError} <button className="btn-secondary" type="button"
      onClick={() => setRefresh((current) => current + 1)}>Retry</button></div> : <FactoryDataSurface>
      {tab === "agreements" ? <FactoryTable mobileLayout="stack" loading={loading} rows={data?.agreements || []} emptyTitle="No agreement versions" emptyDescription={null}
        columns={[
          { key: "title", label: "Agreement" },
          { key: "version", label: "Version" },
          { key: "effective_from", label: "Effective from", render: (row) => formatDateDisplay(row.effective_from) },
          { key: "status", label: "Status", render: (row) => <StatusBadge status={row.version === data?.current_agreement_version
            ? "Active" : row.effective_from > data?.today ? "Scheduled" : "Superseded"} /> },
          { key: "actions", label: "Actions", align: "right", render: (row) => <FactoryRowActions onView={() => show("agreement", row)} /> },
        ]} /> : <>
        <FactoryTable mobileLayout="stack" loading={loading} rows={rows} columns={columns} emptyDescription={search.trim() ? "Try another name or email." : null} emptyTitle={search.trim() ? "No matching agents" : tab === "agents" ? "No registered agents" : "No applications"} />
        <FactoryPagination compact page={page} total={data?.total} loading={loading} onPageChange={setPage} />
      </>}
    </FactoryDataSurface>}
    {modal?.action === "view" && <Modal title="Agent details" onClose={() => setModal(null)}>
      <div className="space-y-3"><AgentStatus state={modal.record.status} /><ProfileDetails profile={modal.record.profile} /></div>
      {modal.record.review_reason && <p className="mt-3 type-body-sm">{modal.record.review_reason}</p>}
    </Modal>}
    {modal?.action === "agreement" && <Modal title={modal.record.title} description={`Version ${modal.record.version} · ${formatDateDisplay(modal.record.effective_from)}`}
      onClose={() => setModal(null)} size="lg"><p className="whitespace-pre-wrap break-words type-body-sm">{modal.record.terms}</p></Modal>}
    {modal?.action === "publish_agreement" && <AgreementModal onClose={() => setModal(null)} onSave={save} busy={busy} error={error} />}
    {modal && !["view", "agreement", "publish_agreement"].includes(modal.action) &&
      <DecisionModal record={modal.record} programme={modal.programme} tiers={data?.tiers || []} action={modal.action}
        onClose={() => setModal(null)} onSave={save} busy={busy} error={error} />}
  </div>;
}
