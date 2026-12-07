import { useEffect, useState } from "react";
import AdminFormField from "../../../components/forms/AdminFormField.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { payrollService } from "../../../services/payrollService.js";

const prefix = "Payroll deduction ";
const reservedCode = /(^|_)(attendance|absence|unpaid|leave|lateness|late|early|fine|penalty|epf|socso|eis|pcb|lindung|statutory)(_|$)/;

export const manualDeductionComponent = component => component.component_type === "deduction" && !reservedCode.test(component.code || "");
export const deductionTypeLabel = component => component?.code === "other_authorized_deduction" ? "Other Deduction" : component?.name;

export function deductionEvidence(reason = "") {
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
  return evidence.reason ? `${evidence.reason} · Reference ${evidence.record}` : reason;
}

export const serializeDeductionReason = (reason, evidence, entityId) =>
  prefix + JSON.stringify({ ...evidence, reason: reason.trim(), employer: entityId });

export function deductionEvidenceComplete(evidence = {}, component, amount) {
  return Boolean(evidence.record?.trim() && evidence.confirmed
    && /^[0-9]{1,11}(\.\d{1,2})?$/.test(String(evidence.limit || ""))
    && Number(evidence.limit) >= Number(amount)
    && (component?.code === "salary_advance" || (evidence.request?.trim() && evidence.permission?.trim()))
    && (component?.code !== "hostel_deduction" || evidence.certificate?.trim()));
}

export function usePayrollDeductionAuthorization({ componentId, runId, employeeId, adjustmentId, profileId, effectiveFrom, amount }) {
  const key = componentId ? [componentId, runId, employeeId, adjustmentId, profileId, effectiveFrom].join("|") : "";
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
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
  const choice = selected === "new" ? null : options.find(item => item.id === selected) || (options.length === 1 ? options[0] : null);
  const needsEvidence = Boolean(ready && (selected === "new" || options.length === 0));
  return {
    choice, options, needsEvidence, loading: Boolean(key && result?.key !== key),
    error: result?.key === key ? result.error : null, retry: () => setAttempt(value => value + 1),
    choose: value => setSelection({ key, value }),
  };
}

export function PayrollDeductionAuthorization({ authorization, component, evidence, onChange }) {
  if (authorization.loading) return <p role="status" className="text-sm text-text-secondary">Checking saved authorization…</p>;
  if (authorization.error) return <p role="alert" className="text-sm text-rose-700">{authorization.error}{" "}
    <button type="button" className="font-semibold underline" onClick={authorization.retry}>Retry</button></p>;
  if (authorization.needsEvidence) return <>
    {authorization.options.length > 0 && <button type="button" className="text-sm font-semibold text-primary"
      onClick={() => authorization.choose(null)}>Use saved authorization</button>}
    <PayrollDeductionFields component={component} evidence={evidence} onChange={onChange} />
  </>;
  const { choice, options } = authorization;
  if (!options.length) return null;
  return <div className="space-y-1">
    {options.length === 1 ? <p className="text-sm text-text-secondary">Using saved authorization
      {" "}<strong>{choice.reference}</strong> · Up to {formatLimit(choice.limit)} per month.</p>
      : <SelectField label="Saved authorization" required value={choice?.id || ""} onChange={authorization.choose}
        options={options.map(item => ({ value: item.id, label: `${item.reference} · up to ${formatLimit(item.limit)}` }))} />}
    <button type="button" className="text-sm font-semibold text-primary" onClick={() => authorization.choose("new")}>Use a different authorization</button>
  </div>;
}

const formatLimit = value => new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(value);

export default function PayrollDeductionFields({ component, evidence = {}, onChange }) {
  const field = (key, label) => <AdminFormField label={label} required>
    <input className="control" value={evidence[key] || ""} onChange={event => onChange(key, event.target.value)} />
  </AdminFormField>;
  return <fieldset className="space-y-3 rounded-lg border border-border p-3">
    <legend className="px-1 text-sm font-semibold">Deduction authorization</legend>
    {field("record", component?.code === "salary_advance" ? "Interest-free wage advance record" : "Debt or charge reference")}
    {component?.code !== "salary_advance" && <>
      {field("request", "Employee written request reference")}
      {field("permission", "Labour Department written permission reference")}
    </>}
    {component?.code === "hostel_deduction" && field("certificate", "Valid accommodation certificate reference")}
    <AdminFormField label="Authorized monthly amount (RM)" required>
      <input className="control" type="number" min="0.01" step="0.01" value={evidence.limit || ""} onChange={event => onChange("limit", event.target.value)} />
    </AdminFormField>
    <DatePickerField label="Repeat authorization valid through" value={evidence.authorization_through || ""}
      onChange={value => onChange("authorization_through", value || undefined)} />
    <p className="text-xs text-text-secondary">Enter a date only if the supporting documents authorize repeat deductions for this charge through that date.</p>
    <label className="flex items-start gap-2 text-sm">
      <input className="mt-1" type="checkbox" checked={Boolean(evidence.confirmed)} onChange={event => onChange("confirmed", event.target.checked)} />
      <span>{component?.code === "salary_advance"
        ? "I verified this is an interest-free wage advance under section 22. The amount is owed and does not duplicate an attendance or leave deduction."
        : "I verified the supporting documents, amount owed and permitted charge. This does not duplicate an attendance or leave deduction."}</span>
    </label>
  </fieldset>;
}
