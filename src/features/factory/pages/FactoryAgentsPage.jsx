import { AccountChangeBadge, AgentAccountHistory, MembershipChangeReview, accountChangeType } from "../components/AgentAccountGovernance.jsx";
import AgentshipAuditHistory from "../components/AgentshipAuditHistory.jsx";
import { useEffect, useState } from "react";
import Drawer from "../../../components/ui/Drawer.jsx";
import ConfirmDialog from "../../../components/feedback/ConfirmDialog.jsx";
import { AdminEvidenceDisclosure } from "../../../components/layout/AdminAnalyticalSurface.jsx";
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
import { FactoryEvidenceGrid, FactoryEvidenceSection } from "../components/FactoryEvidencePresentation.jsx";
import { formatDateDisplay } from "../utils/factoryDates.js";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatOperationalMoment } from "../../../lib/dateTime.js";

const tabs = [
  { value: "applications", label: "Applications" },
  { value: "agents", label: "Registered Agents" },
  { value: "changes", label: "Change Requests" },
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

function useCustomerResolution(programme, kind, id, enabled) {
  const [search, setSearch] = useState("");
  const [manual, setManual] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [response, setResponse] = useState(null);
  const target = JSON.stringify([programme, kind, id]);
  const key = JSON.stringify([target, search, refresh]);
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      factoryService.readAgentCustomerResolution(programme, kind, id, search || null).then(
        data => { if (current) setResponse({ target, key, data }); },
        cause => { if (current) setResponse({ target, key, error: cause.message }); },
      );
    }, search ? 180 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [enabled, target, key, programme, kind, id, search]);
  const result = response?.key === key ? response : null;
  return {
    data: result?.data, previousData: !result && response?.target === target ? response.data : undefined,
    error: result?.error, search, setSearch, manual, setManual, reload: () => setRefresh(value => value + 1),
  };
}

const customerReadiness = {
  create: "No matching customer. A Factory Customer will be created and linked.",
  reuse: "Verified customer in this Legal Entity. This record will be reused.",
  review: "Possible matches require operator verification.",
  scope_unavailable: "An effective programme policy with an active Legal Entity is required.",
  identity_unverified: "Verify the agent email and complete the individual or business profile.",
  linked: "A Factory Customer has already been linked. Reopen Agent Details.",
};

function customerDecision(resolution, customerId, evidence, createDistinct, allowPending = false) {
  const { data, manual } = resolution;
  if (!data) return null;
  if (data.state === "scope_unavailable" && allowPending) return { customer_legal_entity_id: null };
  const scope = { customer_legal_entity_id: data.legal_entity_id };
  if (customerId && evidence.trim().length >= 12 &&
    data.candidates?.some(candidate => candidate.id === customerId && candidate.can_link)) {
    return { ...scope, customer_resolution: "link", customer_id: customerId, customer_evidence: evidence.trim() };
  }
  if (data.state === "review" && createDistinct && data.can_create_distinct && evidence.trim().length >= 12) {
    return { ...scope, customer_resolution: "create", customer_evidence: evidence.trim() };
  }
  if (["create", "reuse"].includes(data.state) && !manual) return scope;
  return null;
}

function CustomerResolutionPanel({ resolution, customerId, setCustomerId, evidence, setEvidence, createDistinct, setCreateDistinct, disabled, embedded = false }) {
  const { previousData, error, search, setSearch, reload, manual, setManual } = resolution;
  const data = resolution.data ?? previousData;
  if (error) return <div role="alert" className="space-y-2"><p className={errorClass}>{error}</p>
    <button className="btn-secondary" type="button" onClick={reload}>Retry customer check</button></div>;
  if (!data && !search) return <p role="status">Checking for an existing Factory Customer…</p>;
  const options = (data?.candidates || []).map(item => {
    const matches = [
      item.scope === "verified" ? "Verified scope" : item.scope === "conflict" ? "Different Legal Entity" : "Scope unverified",
      item.email_match && "Email matches", item.phone_match && "Phone matches", item.registration_match && "Registration matches",
      item.already_linked && "Already linked", item.status !== "active" && "Inactive", item.registration_conflict && "Registration conflict",
    ].filter(Boolean);
    return { value: item.id, label: [item.name, item.code, ...matches].filter(Boolean).join(" · "), disabled: !item.can_link };
  });
  return <section className="space-y-3" aria-label="Factory Customer readiness">
    {!embedded && <div>
      <h3 className="type-title">Factory Customer readiness</h3>
      {data?.legal_entity && <p className="type-body-sm text-text-secondary">{data.legal_entity}</p>}
      <p role="status" className="type-body-sm">{data ? customerReadiness[data.state] : "Checking Factory Customers…"}</p>
      {data?.state === "reuse" && <p className="type-body-sm font-semibold">{data.candidates.find(item => item.verified_match)?.name}</p>}
    </div>}
    {!embedded && ["create", "reuse"].includes(data?.state) && <button className="btn-secondary" type="button" disabled={disabled}
      onClick={() => { setManual(!manual); setSearch(""); setCustomerId(""); setEvidence(""); }}>
      {manual ? "Use suggested resolution" : "Find another customer"}
    </button>}
    {(data?.state === "review" || manual) && <>
      <AdminSearchField label="Find a Factory Customer" placeholder="Customer name or code" maxLength={120} value={search}
        onChange={value => { setSearch(value); setCustomerId(""); setEvidence(""); }} />
      <Field label="Verified Factory Customer">
        <SearchableSelect ariaLabel="Verified Factory Customer" searchable={false} disabled={disabled || createDistinct || !resolution.data}
          value={customerId} onChange={value => { setCustomerId(value); setEvidence(""); }}
          options={[{ value: "", label: "Select a verified customer" }, ...options]} />
      </Field>
      {data?.state === "review" && data.can_create_distinct && <label className="flex items-center gap-2 type-body-sm">
        <input type="checkbox" checked={createDistinct} disabled={disabled}
          onChange={event => { setCreateDistinct(event.target.checked); setCustomerId(""); setEvidence(""); }} />
        Create a separate customer after confirming the matches are different
      </label>}
      {(customerId || createDistinct) && <Field label="Verification reference" helper="Record how you verified the identity and Legal Entity. Do not include sensitive document numbers.">
        <textarea className="control w-full" value={evidence} onChange={event => setEvidence(event.target.value)}
          disabled={disabled} rows={2} maxLength={500} />
      </Field>}
    </>}
    {!embedded && data?.state === "identity_unverified" && <p className="type-body-sm text-text-secondary">Resolve the profile or verification issue before linking a customer.</p>}
  </section>;
}

function DecisionModal({ record, action, tiers, onSave, onClose, busy, error }) {
  const [reason, setReason] = useState("");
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
      const payload = update ? { tier_key: tier || null, consignment_approval: consignment,
        consignment_limit_packs: limit === "" ? null : Number(limit) } : { reason };
      onSave(action, record, payload);
    }}>
      <ProfileDetails profile={record.profile} />
      {record.review_reason && <p className="type-body-sm text-text-secondary">{record.review_reason}</p>}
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
  const [customerId, setCustomerId] = useState("");
  const [evidence, setEvidence] = useState("");
  const [createDistinct, setCreateDistinct] = useState(false);
  const readiness=record.readiness || {};
  const open=manage && record.status==="submitted";
  const mayDecline=manage && (open || record.status==="information_requested");
  const resolution = useCustomerResolution(programme, "application", record.id, open);
  const decision = customerDecision(resolution, customerId, evidence, createDistinct, true);
  const activationPending = readiness.activation_blocker || resolution.data?.state === "scope_unavailable";
  return <Drawer title="Application review" onClose={busy ? undefined : onClose} bodyClassName="space-y-4" footer={mayDecline && <>
    <button className="btn-secondary" disabled={busy || !reason.trim()} onClick={()=>onSave("reject",record,{reason})}>Reject</button>
    {open && <><button className="btn-secondary" disabled={busy || !reason.trim()} onClick={()=>onSave("request_information",record,{reason})}>Request Information</button>
    <button className="btn-primary" disabled={busy || !!readiness.review_blocker || !readiness.accepted_at || !decision}
      onClick={()=>onSave("approve_activate",record,decision)}>
      {activationPending ? "Approve · pending activation" : "Approve & Activate"}</button></>}
  </>}>
    <AgentStatus state={record.status}/><ProfileDetails profile={record.profile}/>
    <dl className="grid gap-3 sm:grid-cols-2">{[
      ["Verified email",readiness.verified_at ? formatOperationalMoment(readiness.verified_at) : "Verification required"],
      ["Agreement",readiness.accepted_at ? `Version ${readiness.agreement_version} · ${formatOperationalMoment(readiness.accepted_at)}` : "Awaiting current terms"],
      ["Initial rank",readiness.initial_rank?.name || "Unavailable"],
      ["Activation readiness",readiness.review_blocker || readiness.activation_blocker || "Ready"],
    ].map(([label,value])=><div key={label}><dt className="type-caption">{label}</dt><dd className="type-body-sm font-semibold">{value}</dd></div>)}</dl>
    {record.review_reason && <p>{record.review_reason}</p>}
    {open && <CustomerResolutionPanel resolution={resolution} customerId={customerId} setCustomerId={setCustomerId}
      evidence={evidence} setEvidence={setEvidence} createDistinct={createDistinct} setCreateDistinct={setCreateDistinct} disabled={busy} />}
    {mayDecline && <Field label="Review note" helper="Required for information requests and rejection. The applicant sees information requests.">
      <textarea className="control w-full" maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></Field>}
    <AgentshipAuditHistory programme={programme} record={record.id} kind="application" />
    {error && <p role="alert" className={errorClass}>{error}</p>}
  </Drawer>;
}

const customerBadges = {
  create: ["Ready to create", "blue"],
  reuse: ["Verified match", "blue"],
  review: ["Review required", "amber"],
  identity_unverified: ["Verification required", "amber"],
  scope_unavailable: ["Legal Entity unavailable", "amber"],
  linked: ["Linked", "green"],
  inactive: ["Customer inactive", "red"],
  unlinked: ["Link required", "amber"],
};

function AgentDetails({ record, programme, manage, busy, error, onClose, onSave, onIssueAgreement }) {
  const [detail, setDetail] = useState(null);
  const [readError, setReadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [customerId, setCustomerId] = useState("");
  const [evidence, setEvidence] = useState("");
  const [createDistinct, setCreateDistinct] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const status = detail?.status ?? record.status;
  const profile = detail?.profile ?? record.profile;
  const name = profile?.business_name || profile?.contact_name || "Agent";
  const profileType = profile?.kind === "business" ? "Business" : profile?.kind === "individual" ? "Individual" : "Profile type unavailable";
  const canResolve = !!detail && manage && !detail.customer && ["active", "pending_activation"].includes(status);
  const resolution = useCustomerResolution(programme, "member", record.id, canResolve);

  useEffect(() => {
    let current = true;
    factoryService.readFactoryAgentDetails(programme, record.id).then(
      result => { if (current) { setDetail(result); setReadError(""); } },
      cause => { if (current) setReadError(cause.message); },
    );
    return () => { current = false; };
  }, [programme, record.id, refresh]);

  const candidate = resolution.data?.candidates?.find(item => item.id === customerId || (!customerId && !resolution.manual && item.verified_match));
  const customer = detail?.customer;
  const readiness = resolution.data ?? resolution.previousData;
  const state = customer ? (customer.status === "active" ? "linked" : "inactive") : readiness?.state ?? "unlinked";
  const badge = customerBadges[state] ?? customerBadges.unlinked;
  const decision = customerDecision(resolution, customerId, evidence, createDistinct);
  const link = !createDistinct && !!(
    customerId || (state === "reuse" && !resolution.manual)
  );
  const action = link || resolution.manual || (state === "review" && !createDistinct) ? "Link Existing" : "Create & Link Customer";
  const legalEntity = readiness?.legal_entity || detail?.operating_entity;
  const displayCustomer = customer || candidate;
  const customerMessage = {
    review: readiness?.can_create_distinct
      ? "Verify an existing match or confirm a separate customer." : "Verify an existing match before linking.",
    identity_unverified: customerReadiness.identity_unverified,
    scope_unavailable: customerReadiness.scope_unavailable,
    linked: customerReadiness.linked,
    unlinked: canResolve ? null : "An active Factory Customer link is required for checkout.",
  }[state];

  function changeLinkMode() {
    resolution.setManual(!resolution.manual);
    resolution.setSearch("");
    setCustomerId("");
    setEvidence("");
    setCreateDistinct(false);
  }

  function requestConfirmation() {
    if (!decision) return;
    const payload = decision.customer_resolution ? decision : { ...decision, expected_customer_match: link ? candidate?.id : null };
    if (link && !candidate) return;
    setConfirm({
      title: link ? "Link existing Factory Customer?" : "Create and link Factory Customer?",
      message: link ? `Link ${candidate.name} to ${name} for ${legalEntity}.`
        : `Create a Factory Customer for ${name} under ${legalEntity} and link it to this membership.`,
      confirmLabel: action,
      payload,
    });
  }

  async function confirmCustomer() {
    const payload = confirm.payload;
    setConfirm(null);
    const saved = await onSave("resolve_customer", { ...record, revision: detail.revision }, payload);
    if (saved) {
      setDetail(null);
      setRefresh(value => value + 1);
    } else {
      resolution.reload();
    }
  }

  const contact = [
    { label: "Email", value: profile?.email },
    { label: "Phone", value: profile?.phone },
    ...(profile?.contact_name && profile.contact_name !== name ? [{ label: "Contact person", value: profile.contact_name }] : []),
    ...(profile?.registration_number ? [{ label: "Business registration", value: profile.registration_number }] : []),
    ...(profile?.sales_channels?.length ? [{ label: "Sales channels", value: profile.sales_channels.join(", "), fullWidth: true }] : []),
  ].map(item => ({ ...item, value: item.value && <span className="break-words">{item.value}</span> }));

  return <>
    <Drawer title={name} eyebrow="Agent Details" width="md" onClose={busy ? undefined : onClose}
      bodyClassName="divide-y divide-border [&>section:first-child]:pt-0 [&>section+section]:mt-4"
      description={<span className="flex flex-wrap items-center gap-2">
        <span>{profileType}</span><AgentStatus state={status} />
        {detail && <StatusBadge tone="gray" icon={false}>{detail.rank ? `${detail.rank} rank` : "Rank unavailable"}</StatusBadge>}
      </span>}>
      <FactoryEvidenceSection title="Contact Information" headingAs="h3">
        <FactoryEvidenceGrid items={contact} />
      </FactoryEvidenceSection>
      <FactoryEvidenceSection title="Trade Readiness" headingAs="h3">
        {readError ? <div className="space-y-2"><p role="alert" className={errorClass}>{readError}</p>
          <button type="button" className="btn-secondary" onClick={() => { setReadError(""); setRefresh(value => value + 1); }}>Retry details</button>
        </div> : !detail ? <p role="status" className="type-body-sm text-text-secondary">Loading trade readiness…</p> :
          <div className="space-y-2">
            <div className="space-y-3 rounded-lg border border-border bg-surface-muted p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="type-body-sm font-semibold">Factory Customer</h4>
                <StatusBadge status={badge[0]} tone={badge[1]} />
              </div>
              <FactoryEvidenceGrid items={[
                { label: "Operating Legal Entity", value: legalEntity && <span className="break-words">{legalEntity}</span>, fullWidth: true },
                ...(displayCustomer ? [
                  { label: customer ? "Customer name" : "Proposed customer", value: <span className="break-words">{displayCustomer.name}</span> },
                  { label: "Customer code", value: displayCustomer.code },
                  ...(customer?.type ? [{ label: "Customer type", value: customer.type }] : []),
                  ...(customer?.scope_status ? [{
                    label: "Verified Customer scope",
                    value: customer.verified_legal_entity || "Unverified legacy link",
                  }] : []),
                ] : []),
              ]} />
              {customer?.scope_status === "different" && <p className="type-body-sm text-text-secondary">The verified Customer scope differs from this programme’s operating Legal Entity.</p>}
              {state === "inactive" && <p className="type-body-sm text-text-secondary">Restore this customer in Factory Customers to resume checkout.</p>}
              {!customer && customerMessage && <p role="status" className="type-body-sm text-text-secondary">{customerMessage}</p>}
              {canResolve && (
                <>
                  {(!resolution.data || state === "review" || resolution.manual) &&
                    <CustomerResolutionPanel resolution={resolution} customerId={customerId} setCustomerId={setCustomerId}
                      evidence={evidence} setEvidence={setEvidence} createDistinct={createDistinct} setCreateDistinct={setCreateDistinct} disabled={busy} embedded />}
                  {["create", "reuse", "review"].includes(state) && <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn-primary" disabled={busy || !decision} onClick={requestConfirmation}>
                      {action}
                    </button>
                    {["create", "reuse"].includes(state) && <button type="button" className="btn-secondary" disabled={busy} onClick={changeLinkMode}>
                      {resolution.manual ? "Use suggested resolution" : state === "create" ? "Link Existing" : "Find another customer"}
                    </button>}
                  </div>}
                </>
              )}
              {error && <p role="alert" className={errorClass}>{error}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 type-body-sm">
              <span className="text-text-secondary">Consignment approval</span><AgentStatus state={detail.consignment_approval} />
              {detail.consignment_limit_packs > 0 && <span>{detail.consignment_limit_packs} pack limit</span>}
              <a className="font-semibold text-primary-ink underline" href={"/factory/agent-programme/consignment?" +
                new URLSearchParams({ programme,agent:record.id })}>View Consignment Custody</a>
            </div>
            {detail.trade_blocker && <p className="type-body-sm text-text-secondary">{detail.trade_blocker}</p>}
          </div>}
      </FactoryEvidenceSection>
      <AgentAccountHistory programme={programme} agent={record.id} manage={manage} refresh={refresh} />
      <FactoryEvidenceSection title="Agreement History" headingAs="h3">
        {detail && (
          <div className="space-y-2">
            {detail.agreement_history?.length ? detail.agreement_history.map(agreement => (
              <AdminEvidenceDisclosure key={agreement.id} variant="accordion" label={
                <span className="min-w-0">
                  <span className="block break-words">{agreement.title}</span>
                  <span className="block type-caption font-normal text-text-secondary">
                    Version {agreement.version} · Accepted {formatOperationalMoment(agreement.accepted_at)}
                  </span>
                </span>
              }>
                <FactoryEvidenceGrid items={[
                  { label: "Applies to", value: agreement.individual ? "Individual member" : "Programme members" },
                  { label: "Effective from", value: formatDateDisplay(agreement.effective_from, "—") },
                ]} />
                {agreement.id === detail.required_agreement_id && <StatusBadge className="mt-2" status="Current requirement" tone="green" />}
                <p className="mt-2 whitespace-pre-wrap break-words type-body-sm text-text-secondary">{agreement.terms}</p>
              </AdminEvidenceDisclosure>
            )) : <p className="type-body-sm text-text-secondary">No recorded acceptances.</p>}
            {manage && status !== "terminated" && <button className="btn-secondary" type="button" disabled={busy} onClick={onIssueAgreement}>Issue individual agreement</button>}
          </div>
        )}
      </FactoryEvidenceSection>
      <AgentshipAuditHistory programme={programme} record={record.id} kind="agent" refresh={refresh} />
    </Drawer>
    <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} onConfirm={confirmCustomer} />
  </>;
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
      if (action !== "resolve_customer") setModal(null);
      setNotice(action === "approve_activate" ? (result.membership_status === "active" ? "Membership activated." : result.customer_id ? "Approved. Membership awaits the programme entry rank." : "Approved. Activation awaits an effective policy and a verified customer link.")
        : action === "resolve_customer" ? "Factory Customer linked." : "Agent record updated.");
      setRefresh((current) => current + 1);
      return result;
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  const columns = tab === "changes" ? [
    { key: "name", label: "Agent", render: row => row.name || "Agent" },
    { key: "kind", label: "Request", render: row => accountChangeType(row.kind) },
    { key: "status", label: "Status", render: row => <AccountChangeBadge status={row.status} /> },
    { key: "requested_at", label: "Requested", render: row => formatOperationalMoment(row.requested_at) },
    { key: "actions", label: "Actions", align: "right", render: row => <FactoryRowActions
      onView={() => show("account_change", row)}
      primaryAction={manage && row.status === "pending" ? { label: "Review", onClick: () => show("account_change", row) } : null} /> },
  ] : [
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
      { key: "customer_name", label: "Factory Customer", render: (row) => row.customer_name || "Link required" },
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
      search={<AdminSearchField label="Search" placeholder={tab === "changes" ? "Agent, request type or status" : "Name or email"} maxLength={120} value={search}
        onChange={(value) => { setPage(1); setSearch(value); }} />}
      filters={<SelectField label="Programme" value={programmeId || ""}
        options={(result?.data?.programmes || []).map((item) => ({ value: item.id, label: item.name }))}
        onChange={(id) => { setProgramme(id); setPage(1); setSearch(""); setNotice(""); }} />} />
    {notice && <p role="status" className="type-body-sm font-semibold">{notice}</p>}
    {readError ? <div role="alert" className={errorClass}>{readError} <button className="btn-secondary" type="button"
      onClick={() => setRefresh((current) => current + 1)}>Retry</button></div> : <FactoryDataSurface>
        <FactoryTable mobileLayout="stack" loading={loading} rows={rows} columns={columns} emptyDescription={search.trim() ? "Try another search." : null} emptyTitle={search.trim() ? "No matching records" : tab === "changes" ? "No change requests" : tab === "agents" ? "No registered agents" : "No applications"} />
        <FactoryPagination compact page={page} total={data?.total} loading={loading} onPageChange={setPage} />
    </FactoryDataSurface>}
    {modal?.action === "account_change" && <MembershipChangeReview key={modal.record.id} programme={modal.programme}
      record={modal.record} today={data?.today} manage={manage} onClose={() => setModal(null)}
      onReviewed={action => {
        setModal(null);
        setNotice(action === "approve" ? "Account change approved." : "Account change rejected.");
        setRefresh(current => current + 1);
      }} />}
    {modal?.action === "review" && <ApplicationReview record={modal.record} programme={modal.programme} manage={manage}
      busy={busy} error={error} onClose={()=>setModal(null)} onSave={save} />}
    {modal?.action === "view" && <AgentDetails record={modal.record} programme={modal.programme} manage={manage} busy={busy} error={error}
      onClose={() => setModal(null)} onSave={save} onIssueAgreement={() => show("issue_agreement", modal.record)} />}
    {modal?.action === "issue_agreement" && <AgreementModal individual={modal.record} onClose={()=>setModal(null)} onSave={save} busy={busy} error={error}/>}
    {modal && !["view", "review", "issue_agreement", "account_change"].includes(modal.action) &&
      <DecisionModal record={modal.record} tiers={data?.tiers || []} action={modal.action}
        onClose={() => setModal(null)} onSave={save} busy={busy} error={error} />}
  </div>;
}
