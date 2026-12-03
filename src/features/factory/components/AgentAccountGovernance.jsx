import { useEffect, useState } from "react";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import { AdminEvidenceDisclosure } from "../../../components/layout/AdminAnalyticalSurface.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { factoryService } from "../../../services/factoryService.js";
import { FactoryEvidenceGrid, FactoryEvidenceSection } from "./FactoryEvidencePresentation.jsx";

const extension = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };
const requestTypes = { identity: "Agent Profile", bank: "Payout bank account" };
export const accountChangeType = kind => requestTypes[kind] || "Account change";

export function AccountChangeBadge({ status, savedDirectly }) {
  const [label, tone] = { pending: ["Pending review", "amber"], approved: ["Approved", "green"], rejected: ["Rejected", "red"] }[status] || ["Unavailable", "gray"];
  return <StatusBadge status={status === "approved" && savedDirectly ? "Saved" : label} tone={tone} />;
}

function identityFields(identity) {
  return [
    { label: "Account Type", value: identity.kind === "business" ? "Business" : "Individual" },
    ...(identity.kind === "business" ? [
      { label: "Registered Business Name (as per SSM)", value: identity.business_name || identity.legal_name },
      { label: "Registration Number", value: identity.registration_number },
    ] : [{ label: "Legal Name (as per NRIC)", value: identity.legal_name }]),
  ];
}

export function bankFields(bank) {
  return [
    { label: "Bank", value: bank.bank_name },
    { label: "Account Holder", value: bank.account_holder },
    { label: "Account Number", value: "•••• " + bank.account_last4 },
  ];
}

export function PayoutDestinationDetails({ programme, bank, version }) {
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reveal() {
    if (number) { setNumber(""); return; }
    setBusy(true);
    setError("");
    try {
      const result = await factoryService.factoryAgentshipAccount(programme, "bank_number", { id: version });
      setNumber(result.account_number);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return <FactoryEvidenceSection headingAs="h3" title="Payout Bank Account">
    <FactoryEvidenceGrid items={[...bankFields(bank), { label: "Verification", value: bank.ownership_verified_at ? "Ownership verified" : bank.recipient_reconciled_at ? "Recipient reconciled" : "Recipient reconciliation required" }]} />
    {version && <button type="button" className="btn-secondary" disabled={busy} onClick={reveal}>
      {busy ? "Loading…" : number ? "Hide Account Number" : "Reveal Account Number"}
    </button>}
    {number && <p className="type-body-sm font-semibold tabular-nums" aria-live="polite">{number}</p>}
    {error && <p className="type-body-sm text-danger" role="alert">{error}</p>}
  </FactoryEvidenceSection>;
}

export function MembershipChangeReview({ record, programme, today, manage, canRevealBank, onClose, onReviewed }) {
  const [effective, setEffective] = useState(today);
  const [checked, setChecked] = useState(false);
  const [sameParty, setSameParty] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const canDecide = manage && record.status === "pending";
  const isIdentity = record.kind === "identity";

  async function download() {
    setBusy(true);
    setError("");
    try {
      const file = await factoryService.factoryAgentshipAccount(programme, "evidence", { id: record.id });
      if (!extension[file.mime]) throw Error("Supporting document is unavailable.");
      const data = Uint8Array.from(atob(file.data), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
      Object.assign(document.createElement("a"), { href: url, download: "agent-account-evidence." + extension[file.mime] }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDownloaded(true);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function decide(action) {
    setBusy(true);
    setError("");
    try {
      await factoryService.factoryAgentshipAccount(programme, action, {
        id: record.id, reason: reason.trim(), evidence_verified: checked, same_party: sameParty, effective_from: effective,
      });
      onReviewed(action);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return <Drawer width="md" title={accountChangeType(record.kind)} description={[record.reference_code, record.name].filter(Boolean).join(" · ") || "Agent"}
    status={<AccountChangeBadge status={record.status} savedDirectly={record.saved_directly} />} onClose={busy ? undefined : onClose}
    footer={canDecide && <>
      <button className="btn-secondary" type="button" disabled={busy || !reason.trim()} onClick={() => void decide("reject")}>Reject</button>
      {!record.has_evidence && <button className="btn-secondary" type="button" disabled={busy || !reason.trim()}
        onClick={() => void decide("request_evidence")}>Request Evidence</button>}
      <button className="btn-primary" type="button" disabled={busy || ((record.has_evidence || record.evidence_request_note) && !checked) || (isIdentity && (!sameParty || !effective))}
        onClick={() => void decide("approve")}>{busy ? "Working…" : "Approve"}</button>
    </>}>
    {isIdentity ? <>
      {record.previous_identity && <FactoryEvidenceSection headingAs="h3" title="Current Identity at Request">
        <FactoryEvidenceGrid items={identityFields(record.previous_identity)} />
      </FactoryEvidenceSection>}
      <FactoryEvidenceSection headingAs="h3" title="Proposed Identity">
        <FactoryEvidenceGrid items={identityFields(record.proposed)} />
      </FactoryEvidenceSection>
    </> : manage && canDecide ? <PayoutDestinationDetails programme={programme} bank={record.proposed} version={canRevealBank ? record.id : null} />
      : <FactoryEvidenceSection headingAs="h3" title="Requested Account"><FactoryEvidenceGrid items={bankFields(record.proposed)} /></FactoryEvidenceSection>}
    <FactoryEvidenceSection headingAs="h3" title="Review Evidence">
      <FactoryEvidenceGrid items={[
        { label: "Requested", value: formatOperationalMoment(record.requested_at) },
        ...(record.reviewed_at ? [{ label: "Reviewed", value: formatOperationalMoment(record.reviewed_at) }] : []),
        ...(record.effective_from ? [{ label: "Effective Date", value: record.effective_from }] : []),
      ]} />
      {record.evidence_request_note && <p className="type-body-sm text-text-secondary">Evidence requested: {record.evidence_request_note}</p>}
      {manage && record.has_evidence && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void download()}>Download Supporting Document</button>}
      {canDecide && <div className="space-y-3 type-body-sm">
        {record.has_evidence && <label className="flex items-start gap-2"><input type="checkbox" disabled={!downloaded || busy} checked={checked}
          onChange={event => setChecked(event.target.checked)} />{isIdentity ? "I verified the supporting document." : "I verified ownership of this bank account against the applicant or current membership identity."}</label>}
        {isIdentity && <>
          <label className="flex items-start gap-2"><input type="checkbox" disabled={busy} checked={sameParty}
            onChange={event => setSameParty(event.target.checked)} />I verified this is the same legal party. The Factory Customer, liabilities, inventory custody and rewards stay with this membership.</label>
          <DatePickerField label="Effective Date" minDate={today} value={effective} onChange={setEffective} disabled={busy} />
        </>}
        <Field label="Decision Note" helper="Required when requesting evidence or rejecting. The Agent can see this note.">
          <textarea className="control w-full" maxLength={500} disabled={busy} value={reason} onChange={event => setReason(event.target.value)} />
        </Field>
      </div>}
      {!canDecide && record.decision_note && <p className="type-body-sm">{record.decision_note}</p>}
      {error && <p className="type-body-sm text-danger" role="alert">{error}</p>}
    </FactoryEvidenceSection>
  </Drawer>;
}

export function AgentAccountHistory({ programme, agent, agentCode, manage, refresh }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    factoryService.factoryAgentshipAccount(programme, "history", { agent_id: agent }).then(payload => {
      if (current) { setData(payload); setError(""); }
    }, cause => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, [programme, agent, refresh]);

  return <>
    <FactoryEvidenceSection headingAs="h3" title="Agent Profile">
      {error ? <p className="type-body-sm text-danger" role="alert">{error}</p> : data?.identity ?
        <FactoryEvidenceGrid items={[{ label: "Agent ID", value: agentCode }, ...identityFields(data.identity)]} /> :
        <p className="type-body-sm text-text-secondary">{data ? "No approved identity yet." : "Loading membership identity…"}</p>}
    </FactoryEvidenceSection>
    {data?.bank ? <PayoutDestinationDetails key={data.bank.version_id} programme={programme} bank={data.bank}
      version={manage ? data.bank.version_id : null} />
      : <FactoryEvidenceSection headingAs="h3" title="Payout Bank Account">
        <p className="type-body-sm text-text-secondary">{data ? "No payout bank account for this profile." : "Loading bank status…"}</p>
      </FactoryEvidenceSection>}
    <FactoryEvidenceSection headingAs="h3" title="Account Change History">
      {data?.history.length ? data.history.map(request => <AdminEvidenceDisclosure key={request.id} variant="accordion"
        label={<span className="flex flex-wrap items-center gap-2">{accountChangeType(request.kind)} {request.reference_code && <span>{request.reference_code}</span>} <AccountChangeBadge status={request.status} savedDirectly={request.saved_directly} /></span>}>
        <FactoryEvidenceGrid items={[
          ...(request.kind === "identity" ? identityFields(request.proposed) : bankFields(request.proposed)),
          { label: "Requested", value: formatOperationalMoment(request.requested_at) },
          { label: "Effective Date", value: request.effective_from },
          { label: "Decision Note", value: request.decision_note },
        ]} />
      </AdminEvidenceDisclosure>) : <p className="type-body-sm text-text-secondary">{data ? "No account changes recorded." : "Loading account history…"}</p>}
    </FactoryEvidenceSection>
  </>;
}
