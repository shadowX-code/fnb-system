import { useEffect, useState } from "react";
import AdminFormField from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import { payrollService } from "../../../services/payrollService.js";

const prefix = "Payroll deduction ";
const reservedCode = /(^|_)(attendance|absence|unpaid|leave|lateness|late|early|fine|penalty|epf|socso|eis|pcb|lindung|statutory)(_|$)/;

export const manualDeductionComponent = component => component.component_type === "deduction" && !reservedCode.test(component.code || "");
export const operatorAdvance = component => component?.code === "salary_advance";
export const deductionTypeLabel = component => component?.code === "other_authorized_deduction" ? "Other Deduction" : component?.name;

function deductionEvidence(reason = "") {
  const payload = reason?.replace(/^Admin remark: /, "");
  if (!payload?.startsWith(prefix)) return {};
  try {
    return JSON.parse(payload.slice(prefix.length)) || {};
  } catch {
    return {};
  }
}

export function payrollComponentReason(reason) {
  const evidence = deductionEvidence(reason);
  if (evidence.verification_source === "payroll_operator" || evidence.reference_source === "payroll_internal") return evidence.reason;
  return evidence.reason ? `${evidence.reason} · Reference ${evidence.record}` : reason;
}

export function usePayrollDeductionAuthorization({ componentId, runId, employeeId, adjustmentId, profileId, effectiveFrom, amount }) {
  const key = componentId ? [componentId, runId, employeeId, adjustmentId, profileId, effectiveFrom].join("|") : "";
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [recorded, setRecorded] = useState(null);
  useEffect(() => {
    setRecorded(null);
    if (!key) {
      setResult(null);
      setSelection(null);
      return;
    }
    let current = true;
    setResult(null);
    setSelection(null);
    payrollService.readDeductionAuthorizations({ componentId, runId, employeeId, adjustmentId, profileId, effectiveFrom })
      .then(options => { if (current) setResult({ key, options }); })
      .catch(error => { if (current) setResult({ key, error: error.message || "Unable to check saved authorization." }); });
    return () => { current = false; };
  }, [key, componentId, runId, employeeId, adjustmentId, profileId, effectiveFrom, attempt]);

  const ready = key && result?.key === key && !result.error;
  const options = ready ? result.options.filter(item => Number(item.limit) >= Number(amount || 0)) : [];
  const selected = selection?.key === key ? selection.value : null;
  const newEvidence = recorded?.key === key && ready ? recorded.value : null;
  const evidence = newEvidence && Number(newEvidence.limit) >= Number(amount) ? newEvidence : null;
  const choice = newEvidence ? null : (options.find(item => item.id === selected)
    || options.find(item => item.id === adjustmentId)
    || (!selected && !adjustmentId && options.length === 1 ? options[0] : null));
  return {
    choice, options, evidence, newEvidence,
    record: value => setRecorded({ key, value }),
    hasSaved: Boolean(ready && result.options.length),
    loading: Boolean(key && result?.key !== key),
    error: result?.key === key ? result.error : null, retry: () => setAttempt(value => value + 1),
    choose: value => { setSelection({ key, value }); setRecorded(null); },
  };
}

const written = { value: "written_request_and_permission", label: "Written request and prior permission" };
const permit = { value: "director_general_permit", label: "Director General permit for this deduction" };
const legalBases = {
  salary_advance: [{ value: "interest_free_advance", label: "Interest-free wage advance under section 22" }],
  staff_loan_repayment: [written, permit, { value: "registered_cooperative_loan", label: "Registered co-operative loan" }],
  other_authorized_deduction: [permit, { value: "employer_overpayment", label: "Employer wage overpayment (previous three months)" }],
};

export function deductionSaveReason(reason, authorization, entityId) {
  return authorization.evidence
    ? prefix + JSON.stringify({ ...authorization.evidence, reason: reason.trim(), employer: entityId })
    : reason.trim();
}

function RecordDeductionEvidence({ component, amount, recurring, onRecord, onClose }) {
  const basisOptions = (legalBases[component.code] || [written])
    .filter(option => !recurring || option.value !== "employer_overpayment");
  const [basis, setBasis] = useState(basisOptions.length === 1 ? basisOptions[0].value : "");
  const [proof, setProof] = useState({});
  const permitBasis = basis === permit.value;
  const needsPermission = basis === written.value || permitBasis;
  const needsRequest = basis === written.value || basis === "registered_cooperative_loan"
    || (permitBasis && proof.permit_requires_request === "yes");
  const hostel = component.code === "hostel_deduction";
  const overpayment = basis === "employer_overpayment";
  const valid = basis && proof.confirmed && Number(amount) > 0
    && (!needsPermission || proof.permission?.trim()) && (!needsRequest || proof.request?.trim())
    && (!permitBasis || proof.permit_requires_request)
    && (!hostel || proof.certificate?.trim()) && (!overpayment || proof.overpaid_on);
  const change = (key, value) => setProof(previous => ({ ...previous, [key]: value }));
  const referenceField = (key, label, required = true) => <AdminFormField label={label} required={required}>
    <input className="control" value={proof[key] || ""} onChange={event => change(key, event.target.value)} />
  </AdminFormField>;
  const useProof = () => {
    const evidence = { legal_basis: basis, limit: Number(amount), confirmed: true };
    if (proof.record?.trim()) evidence.record = proof.record.trim();
    if (needsPermission) evidence.permission = proof.permission.trim();
    if (needsRequest) evidence.request = proof.request.trim();
    if (permitBasis) evidence.permit_requires_request = proof.permit_requires_request === "yes";
    if (hostel) evidence.certificate = proof.certificate.trim();
    if (overpayment) evidence.overpaid_on = proof.overpaid_on;
    if (!overpayment && proof.authorization_through) evidence.authorization_through = proof.authorization_through;
    onRecord(evidence);
  };
  return <Modal title="Record supporting evidence" onClose={onClose}
    footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={!valid} onClick={useProof}>Use this evidence</button></>}>
    <div className="space-y-3">
      {basisOptions.length > 1 ? <SelectField label="Lawful basis" required value={basis}
        options={basisOptions} onChange={value => { setBasis(value); setProof({}); }} />
        : <p className="text-sm text-text-secondary">{basisOptions[0].label}</p>}
      {basis && <>
        {referenceField("record", overpayment ? "Original payroll payment reference"
          : basis === "interest_free_advance" ? "Wage advance record reference" : "Charge or obligation reference", false)}
        {overpayment && <DatePickerField label="Date wages were overpaid" required
          value={proof.overpaid_on || ""} onChange={value => change("overpaid_on", value)} />}
        {needsPermission && referenceField("permission", "Prior Labour Department permission reference")}
        {permitBasis && <SelectField label="Does the permit require a written employee request?" required
          value={proof.permit_requires_request || ""} onChange={value => change("permit_requires_request", value)}
          options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />}
        {needsRequest && referenceField("request", "Employee written request reference")}
        {hostel && referenceField("certificate", "Accommodation certificate reference")}
        {!overpayment && <DatePickerField label="Documented repeat coverage through (optional)"
          value={proof.authorization_through || ""} onChange={value => change("authorization_through", value)} />}
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" checked={Boolean(proof.confirmed)}
            onChange={event => change("confirmed", event.target.checked)} />
          <span>{overpayment ? "I verified the employer’s payroll error and that this amount is still owed."
            : "I verified the original evidence and any conditions for this deduction."}{" "}
            {recurring ? "The documents cover this recurring amount for each applicable pay period." : "The amount is authorized for this deduction."}</span>
        </label>
      </>}
    </div>
  </Modal>;
}

export function PayrollDeductionAuthorization({ authorization, component, amount, recurring = false, operatorAllowed = false }) {
  const [modal, setModal] = useState(null);
  if (authorization.loading) return <p role="status" className="text-sm text-text-secondary">Checking saved authorization…</p>;
  if (authorization.error) return <p role="alert" className="text-sm text-rose-700">Could not check saved authorization.{" "}
    <button type="button" className="font-semibold underline" onClick={authorization.retry}>Retry</button></p>;
  const { choice, options, evidence, newEvidence, hasSaved } = authorization;
  return <>
    <p className="text-sm text-text-secondary">
      {evidence ? <>Evidence ready · <strong>{evidence.record || "Confirmed for this deduction"}</strong>.{" "}</>
        : choice ? <>Using saved authorization <strong>{choice.reference}</strong> · up to {formatLimit(choice.limit)} per month.{" "}</>
          : operatorAllowed ? "Saving confirms an interest-free wage advance under section 22 and that this amount is owed. "
          : newEvidence || (hasSaved && !options.length) ? "Amount exceeds the verified limit. Adjust the amount or record supporting evidence. "
            : options.length ? "Select the authorization that covers this charge. "
              : "No eligible evidence on file. "}
      {options.length > 0 && (!choice || options.length > 1) && <button type="button"
        className="mr-2 font-semibold text-primary underline" onClick={() => setModal("saved")}>Choose saved authorization</button>}
      <button type="button" className="font-semibold text-primary underline" onClick={() => setModal("record")}
        disabled={!Number.isFinite(Number(amount)) || Number(amount) <= 0}>
        {evidence ? "Replace evidence" : operatorAllowed ? "Add optional supporting reference" : "Record supporting evidence"}
      </button>
    </p>
    {modal === "saved" && <Modal title="Choose saved authorization" onClose={() => setModal(null)}>
      <ul className="divide-y divide-border">
        {options.map(item => <li key={item.id}>
          <button type="button" className="w-full p-3 text-left font-semibold text-primary"
            onClick={() => { authorization.choose(item.id); setModal(null); }}>
            {item.reference} · up to {formatLimit(item.limit)}
          </button>
        </li>)}
      </ul>
    </Modal>}
    {modal === "record" && <RecordDeductionEvidence component={component} amount={amount} recurring={recurring}
      onRecord={value => { authorization.record(value); setModal(null); }} onClose={() => setModal(null)} />}
  </>;
}

const formatLimit = value => new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(value);
