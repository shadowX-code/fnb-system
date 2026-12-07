import AdminFormField from "../../../components/forms/AdminFormField.jsx";

const prefix = "Payroll deduction ";
const reservedCode = /(^|_)(attendance|absence|unpaid|leave|lateness|late|early|fine|penalty|epf|socso|eis|pcb|lindung|statutory)(_|$)/;

export const manualDeductionComponent = component => component.component_type === "deduction" && !reservedCode.test(component.code || "");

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
    <label className="flex items-start gap-2 text-sm">
      <input className="mt-1" type="checkbox" checked={Boolean(evidence.confirmed)} onChange={event => onChange("confirmed", event.target.checked)} />
      <span>{component?.code === "salary_advance"
        ? "I verified this is an interest-free wage advance under section 22. The amount is owed and does not duplicate an attendance or leave deduction."
        : "I verified the supporting documents, amount owed and permitted charge. This does not duplicate an attendance or leave deduction."}</span>
    </label>
  </fieldset>;
}
