import { Ban, Boxes, CirclePause, Users } from "lucide-react";
import AdminSummaryGrid from "../../../components/ui/AdminSummaryGrid.jsx";
import { AccountChangeBadge, AgentAccountHistory, MembershipChangeReview, accountChangeType } from "../components/AgentAccountGovernance.jsx";
import AgentshipAuditHistory from "../components/AgentshipAuditHistory.jsx";
import { useEffect, useState } from "react";
import Drawer from "../../../components/ui/Drawer.jsx";
import ConfirmDialog from "../../../components/feedback/ConfirmDialog.jsx";
import { AdminEvidenceDisclosure } from "../../../components/layout/AdminAnalyticalSurface.jsx";
import { AgreementModal } from "./ProgrammeAgreements.jsx";
import AdminFilterToolbar, { allFilterOption } from "../../../components/layout/AdminFilterToolbar.jsx";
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
const actionLabels = {
  activate: "Activate Membership", suspend: "Suspend Membership", reactivate: "Reactivate Membership", terminate: "Terminate Membership",
  consignment_approve: "Approve Consignment", consignment_decline: "Reject Consignment", consignment_suspend: "Suspend Consignment",
};
const emptyFilters = { membership: "", rank: "", consignment: "" };
const summaries = [
  { key:"active",label:"Active Agents",icon:Users,tone:"success",filters:{ membership:"active" } },
  { key:"consignment_approved",label:"Consignment Approved",icon:Boxes,tone:"info",filters:{ membership:"active",consignment:"approved" } },
  { key:"suspended",label:"Suspended",icon:CirclePause,tone:"warning",filters:{ membership:"suspended" } },
  { key:"terminated",label:"Terminated",icon:Ban,tone:"danger",filters:{ membership:"terminated" } },
];

function agentName(row) {
  return row.identity?.business_name || row.identity?.legal_name || row.profile?.business_name || row.profile?.contact_name || "Agent";
}

function decisions(row) {
  const primary = row.status === "active" && row.consignment_approval !== "approved" ? "consignment_approve" : null;
  const other = [...(membershipActions[row.status] || [])];
  if (row.consignment_approval === "pending" && ["active","pending_activation"].includes(row.status)) other.unshift("consignment_decline");
  if (row.consignment_approval === "approved" && ["active","suspended"].includes(row.status)) other.unshift("consignment_suspend");
  return { primary, other };
}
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

function DecisionModal({ record, action, onSave, onClose, busy, error }) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const needsReason = ["suspend", "terminate", "consignment_decline", "consignment_suspend"].includes(action);
  const terminating = action === "terminate";
  const description = {
    suspend: "New sales and stock requests will pause. Existing orders, custody and balances remain available for resolution.",
    reactivate: "Restore commercial access once the agent has accepted the current agreement.",
    terminate: "This formally ends the membership. Existing custody, balances, earned rewards and history remain available for resolution.",
    consignment_approve: "Allow requests up to the effective published rank limit and any retained legacy cap.",
    consignment_decline: "Decline this agent’s consignment approval request.",
    consignment_suspend: "Pause new consignment activity. The agent’s membership, custody and settlement records remain available.",
  }[action];
  return <Modal title={actionLabels[action]} description={agentName(record)}
    onClose={busy ? undefined : onClose} size="md"
    footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
      <button className={terminating ? "btn-danger" : "btn-primary"} type="submit" form="factory-agent-decision"
        disabled={busy || (needsReason && !reason.trim()) || (terminating && !confirmed)}>{actionLabels[action]}</button></>}>
    <form id="factory-agent-decision" className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if ((needsReason && !reason.trim()) || (terminating && !confirmed)) return;
      onSave(action, record, { reason, ...(terminating && { confirmed }) });
    }}>
      {description && <p className="type-body-sm">{description}</p>}
      {needsReason && <Field label="Reason">
        <textarea className="control w-full" required maxLength={1000} rows={3} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
      </Field>}
      {terminating && <label className="flex items-start gap-2 type-body-sm">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />
        Confirm that this membership is ending permanently.
      </label>}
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
  return <Drawer title="Application review" description={record.reference_code} onClose={busy ? undefined : onClose} bodyClassName="space-y-4" footer={mayDecline && <>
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

function AgentDetails({ record, programme, manage, canIssueAgreement, canRevealBank, busy, error, onClose, onSave, onIssueAgreement, onDecision }) {
  const [detail, setDetail] = useState(null);
  const [readError, setReadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [customerId, setCustomerId] = useState("");
  const [evidence, setEvidence] = useState("");
  const [createDistinct, setCreateDistinct] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const status = detail?.status ?? record.status;
  const profile = detail?.profile ?? record.profile;
  const name = agentName({ ...record, ...detail, profile });
  const kind = detail?.identity?.kind ?? record.identity?.kind ?? profile?.kind;
  const profileType = kind === "business" ? "Business" : kind === "individual" ? "Individual" : "Account type unavailable";
  const { primary, other } = decisions(detail ?? record);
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
    { label: "Contact person", value: profile?.contact_name },
    ...(profile?.sales_channels?.length ? [{ label: "Sales channels", value: profile.sales_channels.join(", "), fullWidth: true }] : []),
  ].map(item => ({ ...item, value: item.value && <span className="break-words">{item.value}</span> }));

  return <>
    <Drawer title={name} eyebrow="Agent Details" width="md" onClose={busy ? undefined : onClose}
      bodyClassName="divide-y divide-border [&>section:first-child]:pt-0 [&>section+section]:mt-4"
      description={<span className="flex flex-wrap items-center gap-2">
        <span>{profileType}</span><AgentStatus state={status} />
        {detail && <StatusBadge tone="gray" icon={false}>{detail.rank ? `${detail.rank} rank` : "Rank unavailable"}</StatusBadge>}
      </span>}
      footer={manage && detail && (primary || other.length > 0) ? <FactoryRowActions
        primaryAction={primary ? { label:actionLabels[primary],onClick:()=>onDecision(primary,{ ...record,...detail }) } : undefined}
        secondaryActions={other.map(action=>({ label:actionLabels[action],destructive:action==="terminate",
          onClick:()=>onDecision(action,{ ...record,...detail }) }))} /> : undefined}>
      <FactoryEvidenceSection title="Membership and Rank" headingAs="h3">
        <FactoryEvidenceGrid items={[
          { label:"Effective Rank",value:detail?.rank },
          { label:"Rank Effective From",value:detail?.effective_rank?.rank_effective_from && formatDateDisplay(detail.effective_rank.rank_effective_from,"—") },
          { label:"Monthly Qualifying Packs",value:detail?.rank_progress ? `${detail.rank_progress.qualifying_packs} packs` : null },
          { label:"Projected Rank for Next Month",value:detail?.rank_progress?.projected_rank?.name },
          { label:"Next Qualification Target",value:detail?.rank_progress?.next_rank ?
            `${detail.rank_progress.next_rank.name} · ${detail.rank_progress.packs_to_next_rank} more packs` : detail?.rank_progress ? "Highest target reached" : null },
        ]} />
      </FactoryEvidenceSection>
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
              <span className="text-text-secondary">Consignment eligibility</span><AgentStatus state={detail.consignment_approval} />
              <a className="font-semibold text-primary-ink underline" href={"/factory/agent-programme/consignment?" +
                new URLSearchParams({ programme,agent:record.id })}>View Consignment Custody</a>
            </div>
            <FactoryEvidenceGrid items={[
              { label:"Published Rank Limit",value:detail.policy_consignment_limit_packs == null ? null : `${detail.policy_consignment_limit_packs} packs` },
              ...(detail.legacy_consignment_cap_packs == null ? [] : [{ label:"Retained Legacy Cap",value:`${detail.legacy_consignment_cap_packs} packs` }]),
              { label:"Effective Request Limit",value:`${detail.consignment_limit_packs} packs` },
              { label:"Current Exposure",value:`${detail.consignment_exposure_packs} packs` },
            ]} />
            {detail.consignment_limit_packs < detail.consignment_exposure_packs &&
              <p className="type-body-sm text-text-secondary">Existing exposure exceeds the request limit. Replenishment is paused.</p>}
            {detail.trade_blocker && <p className="type-body-sm text-text-secondary">{detail.trade_blocker}</p>}
          </div>}
      </FactoryEvidenceSection>
      <AgentAccountHistory programme={programme} agent={record.id} agentCode={detail?.reference_code || record.reference_code} manage={canRevealBank} refresh={refresh} />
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
            {canIssueAgreement && status !== "terminated" && <button className="btn-secondary" type="button" disabled={busy} onClick={onIssueAgreement}>Issue individual agreement</button>}
          </div>
        )}
      </FactoryEvidenceSection>
      <AgentshipAuditHistory programme={programme} record={record.id} kind="agent" label="Membership History" refresh={refresh} />
    </Drawer>
    <ConfirmDialog request={confirm} onCancel={() => setConfirm(null)} onConfirm={confirmCustomer} />
  </>;
}

export default function FactoryAgentsPage() {
  const { can } = useFactoryPermissions();
  const manage = can("factory_agents.approve");
  const canReviewBanks = can("factory_agents.review");
  const canRevealBank = can("factory_agents.access");
  const canIssueAgreement = can("factory_agent_programme.publish");
  const canReviewChange = (row) => row.kind === "bank" ? canReviewBanks : manage;
  const [programme, setProgramme] = useState(null);
  const [tab, setTab] = useState("applications");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(emptyFilters);
  const changeFilter = (key,value) => { setFilters(current=>({ ...current,[key]:value })); setPage(1); };
  const filterActive = Object.values(filters).some(Boolean);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = JSON.stringify([programme, tab, page, search, refresh, filters]);
  const data = result?.request === request ? result.data : null;
  const readError = result?.request === request ? result.error : null;
  const loading = !data && !readError;
  const programmeId = programme || result?.data?.programme_id;
  const rows = data?.rows || [];

  useEffect(() => {
    let active = true;
    const delay = setTimeout(() => {
      const read = tab === "agents" ? factoryService.readRegisteredFactoryAgents({ programme, page, search, filters })
        : factoryService.readFactoryAgents({ programme, view: tab, page, search });
      read.then(
        (payload) => { if (active) setResult({ request, data: payload }); },
        (cause) => { if (active) setResult({ request, error: cause.message }); },
      );
    }, search ? 200 : 0);
    return () => { active = false; clearTimeout(delay); };
  }, [request, programme, tab, page, search, filters]);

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
    { key: "kind", label: "Request", render: row => <>{accountChangeType(row.kind)}{row.reference_code && <small className="block text-text-secondary">{row.reference_code}</small>}</> },
    { key: "status", label: "Status", render: row => <AccountChangeBadge status={row.status} savedDirectly={row.saved_directly} /> },
    { key: "requested_at", label: "Requested", render: row => formatOperationalMoment(row.requested_at) },
    { key: "actions", label: "Actions", align: "right", render: row => <FactoryRowActions
      onView={() => show("account_change", row)}
      primaryAction={canReviewChange(row) && row.status === "pending" ? { label: "Review", onClick: () => show("account_change", row) } : null} /> },
  ] : [
    { key: "profile", label: "Agent", render: (row) => <div>
      <div className="font-semibold">{agentName(row)}</div>
      <div className="type-caption text-text-secondary">{row.profile?.email}</div>
      {(row.reference_code || tab === "agents") && <div className="type-caption text-text-secondary">{row.reference_code || row.id.slice(0,8).toUpperCase()}</div>}
    </div> },
    { key: "status", label: tab === "agents" ? "Membership" : "Application", render: (row) => <AgentStatus state={row.status} /> },
    ...(tab === "agents" ? [
      { key:"account_type",label:"Account Type",render:row => (row.identity?.kind ?? row.profile?.kind) === "business" ? "Business"
        : (row.identity?.kind ?? row.profile?.kind) === "individual" ? "Individual" : "—" },
      { key: "tier_key", label: "Effective Rank", render: row => row.effective_rank?.name || "Unavailable" },
      { key: "consignment_approval", label: "Consignment", render: row => <div className="space-y-1">
        <AgentStatus state={row.consignment_approval} />
        {row.policy_consignment_limit_packs != null && <div className="type-caption text-text-secondary">
          {row.policy_consignment_limit_packs} pack rank limit
          {row.legacy_consignment_cap_packs != null ? ` · Legacy cap ${row.legacy_consignment_cap_packs}` : ""}
        </div>}
      </div> },
      { key: "accepted_agreement_version", label: "Agreement", render: (row) => row.accepted_agreement_version
        ? `Version ${row.accepted_agreement_version}${row.required_version !== row.accepted_agreement_version ? " (earlier)" : ""}` : "Awaiting acceptance" },
      { key: "customer_name", label: "Factory Customer", render: (row) => row.customer_name || "Link required" },
    ] : [{ key: "submitted_at", label: "Submitted", render: (row) => formatOperationalMoment(row.submitted_at) }]),
    { key: "actions", label: "Actions", align: "right", render: (row) => {
      const { primary, other } = manage && tab === "agents" ? decisions(row) : { other:[] };
      return <FactoryRowActions onView={() => show(tab === "applications" ? "review" : "view", row)}
        primaryAction={primary ? { label:actionLabels[primary],onClick:() => show(primary,row) } : undefined}
        secondaryActions={other.map(action => ({
          label:actionLabels[action],destructive:action==="terminate" || action==="consignment_decline",onClick:() => show(action,row),
        }))} />;
    } },
  ];

  return <div className="space-y-5">
    <PageHeader section="Agentship" title="Agents" description="Review applications and manage programme memberships." />
    <AdminUnderlineTabs tabs={manage || canReviewBanks ? tabs : tabs.filter(item => item.value !== "changes")} value={tab} ariaLabel="Agents sections"
      onChange={(value) => { setTab(value); setPage(1); setSearch(""); setNotice(""); }} />
    <AdminFilterToolbar compact
      search={<AdminSearchField label="Search" placeholder={tab === "changes" ? "Reference, agent or status" : "Reference, name or email"} maxLength={120} value={search}
        onChange={(value) => { setPage(1); setSearch(value); }} />}
      filters={<>
        <SelectField label="Programme" value={programmeId || ""}
          options={(result?.data?.programmes || []).map(item => ({ value:item.id,label:item.name }))}
          onChange={id => { setProgramme(id); setFilters(emptyFilters); setPage(1); setSearch(""); setNotice(""); }} />
        {tab === "agents" && <>
          <SelectField label="Membership" value={filters.membership} onChange={value=>changeFilter("membership",value)}
            options={[allFilterOption(""),...["active","pending_activation","suspended","terminated"].map(value=>({ value,label:labels[value] }))]} />
          <SelectField label="Rank" value={filters.rank} onChange={value=>changeFilter("rank",value)}
            options={[allFilterOption(""),...(data?.tiers ?? result?.data?.tiers ?? []).map(tier=>({ value:tier.key,label:tier.name })),
              { value:"unassigned",label:"Unavailable" }]} />
          <SelectField label="Consignment" value={filters.consignment} onChange={value=>changeFilter("consignment",value)}
            options={[allFilterOption(""),...["pending","approved","declined","suspended"].map(value=>({ value,label:labels[value] }))]} />
        </>}
      </>} />
    {tab === "agents" && <AdminSummaryGrid ariaLabel="Membership summary" variant="compact" mobileColumns={2}
      items={summaries.map(({ filters:summaryFilters, ...card }) => {
        const selected = { ...emptyFilters,...summaryFilters };
        const active = Object.keys(selected).every(key=>selected[key]===filters[key]) && !search;
        const count = (data ?? (result?.data?.programme_id === programmeId ? result?.data : null))?.summary?.[card.key];
        return { ...card,value:count,active,state:count!=null ? "ready" : loading ? "loading" : "unavailable",
          onClick:()=>{ setFilters(active ? emptyFilters : selected); setPage(1); setSearch(""); } };
      })} />}
    {notice && <p role="status" className="type-body-sm font-semibold">{notice}</p>}
    {readError ? <div role="alert" className={errorClass}>{readError} <button className="btn-secondary" type="button"
      onClick={() => setRefresh((current) => current + 1)}>Retry</button></div> : <FactoryDataSurface>
        <FactoryTable mobileLayout="stack" loading={loading} rows={rows} columns={columns} emptyDescription={search.trim() || (tab === "agents" && filterActive) ? "Try another search or filter." : null} emptyTitle={search.trim() || (tab === "agents" && filterActive) ? "No matching records" : tab === "changes" ? "No change requests" : tab === "agents" ? "No registered agents" : "No applications"} />
        <FactoryPagination compact page={page} total={data?.total} loading={loading} onPageChange={setPage} />
    </FactoryDataSurface>}
    {modal?.action === "account_change" && <MembershipChangeReview key={modal.record.id} programme={modal.programme}
      record={modal.record} today={data?.today} manage={canReviewChange(modal.record)} canRevealBank={canRevealBank} onClose={() => setModal(null)}
      onReviewed={action => {
        setModal(null);
        setNotice(action === "approve" ? "Account change approved." : action === "request_evidence" ? "Evidence requested." : "Account change rejected.");
        setRefresh(current => current + 1);
      }} />}
    {modal?.action === "review" && <ApplicationReview record={modal.record} programme={modal.programme} manage={manage}
      busy={busy} error={error} onClose={()=>setModal(null)} onSave={save} />}
    {modal?.action === "view" && <AgentDetails record={modal.record} programme={modal.programme} manage={manage} canIssueAgreement={canIssueAgreement} canRevealBank={canRevealBank} busy={busy} error={error}
      onClose={() => setModal(null)} onSave={save} onDecision={show} onIssueAgreement={() => show("issue_agreement", modal.record)} />}
    {modal?.action === "issue_agreement" && canIssueAgreement && <AgreementModal individual={modal.record} onClose={()=>setModal(null)} onSave={save} busy={busy} error={error}/>}
    {modal && !["view", "review", "issue_agreement", "account_change"].includes(modal.action) &&
      <DecisionModal key={modal.action+modal.record.id} record={modal.record} action={modal.action}
        onClose={() => setModal(null)} onSave={save} busy={busy} error={error} />}
  </div>;
}
