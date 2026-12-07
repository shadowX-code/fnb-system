import { useEffect, useState } from "react";
import Modal from "../../../components/feedback/Modal.jsx";
import { payrollService } from "../../../services/payrollService.js";

const prefix = "Payroll deduction ";
const reservedCode = /(^|_)(attendance|absence|unpaid|leave|lateness|late|early|fine|penalty|epf|socso|eis|pcb|lindung|statutory)(_|$)/;

export const manualDeductionComponent = component => component.component_type === "deduction" && !reservedCode.test(component.code || "");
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
  return evidence.reason ? `${evidence.reason} · Reference ${evidence.record}` : reason;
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
  const choice = options.find(item => item.id === selected)
    || options.find(item => item.id === adjustmentId)
    || (!selected && !adjustmentId && options.length === 1 ? options[0] : null);
  return {
    choice, options, hasSaved: Boolean(ready && result.options.length),
    loading: Boolean(key && result?.key !== key),
    error: result?.key === key ? result.error : null, retry: () => setAttempt(value => value + 1),
    choose: value => setSelection({ key, value }),
  };
}

const proofNeeded = {
  salary_advance: "Ask Payroll to verify the interest-free wage advance record and the amount owed.",
  staff_loan_repayment: "Ask Payroll to verify the loan terms and obtain any required written request and Labour Department permission.",
  hostel_deduction: "Ask Payroll to verify the accommodation certificate, permitted charge and any required written request and permission.",
  staff_purchase: "Ask Payroll to verify the purchase, the employee’s written request and prior Labour Department permission.",
};

export function PayrollDeductionAuthorization({ authorization, component }) {
  const [choosing, setChoosing] = useState(false);
  if (authorization.loading) return <p role="status" className="text-sm text-text-secondary">Checking saved authorization…</p>;
  if (authorization.error) return <p role="alert" className="text-sm text-rose-700">Could not check saved authorization.{" "}
    <button type="button" className="font-semibold underline" onClick={authorization.retry}>Retry</button></p>;
  const { choice, options, hasSaved } = authorization;
  if (!options.length) return <p role="status" className="text-sm text-amber-800">
    {hasSaved ? "Amount exceeds the saved authorization limit. Enter an amount within the approved limit."
      : <>No eligible authorization on file. {proofNeeded[component?.code]
        || "Ask Payroll to verify the lawful basis and obtain any required permission before deducting."}</>}
  </p>;
  return <>
    <p className="text-sm text-text-secondary">
      {choice && <>Using saved authorization <strong>{choice.reference}</strong> · up to {formatLimit(choice.limit)} per month.{" "}</>}
      {(!choice || options.length > 1) && <button type="button" className="font-semibold text-primary underline"
        onClick={() => setChoosing(true)}>Choose saved authorization</button>}
    </p>
    {choosing && <Modal title="Choose saved authorization" size="sm" onClose={() => setChoosing(false)}>
      <ul className="divide-y divide-border">
        {options.map(item => <li key={item.id}>
          <button type="button" className="w-full p-3 text-left font-semibold text-primary"
            onClick={() => { authorization.choose(item.id); setChoosing(false); }}>
            {item.reference} · up to {formatLimit(item.limit)}
          </button>
        </li>)}
      </ul>
    </Modal>}
  </>;
}

const formatLimit = value => new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(value);
