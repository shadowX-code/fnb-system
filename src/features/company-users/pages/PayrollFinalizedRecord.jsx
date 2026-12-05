import { useEffect, useState } from "react";
import PayrollPayableTimeReview from "./PayrollPayableTimeReview.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import Card from "../../../components/ui/Card.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import { ResultDetail } from "./PayrollRunCalculationPanel.jsx";
import PayrollEmployeeBankInfo from "./PayrollEmployeeBankInfo.jsx";
import PayrollPayslipAction from './PayrollPayslipAction.jsx';
import { useEmployeeBankRead } from "./useEmployeeBankRead.js";
import { usePayrollRunRead } from "./usePayrollRunRead.js";

const money = value => value == null ? "—" : new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" }).format(Number(value));
const deductionTotal = row => row.statutory ? Number(row.calculation?.non_statutory_deductions || 0) + (row.statutory.lines || []).reduce((sum, line) => sum + Number(line.employee_amount || 0), 0) : null;

// This surface deliberately receives no Employee master or draft read models.
export default function PayrollFinalizedRecord({ run, runRead, bankRead, commandHeader = false }) {
  const localRead = usePayrollRunRead({ ...run, status: run.status || "finalized" }, null, !runRead);
  const read = runRead || localRead;
  const record = read.data;
  const [viewTime, setViewTime] = useState(false);
  const [selected, setSelected] = useState(null);
  const localBankRead = useEmployeeBankRead(run.id, (record?.results || []).map(row => row.employee_id), !bankRead);
  const banks = bankRead || localBankRead;
  useEffect(() => {
    setSelected(null); setViewTime(false);
  }, [run.id]);
  if (read.error) return <Card className="p-5"><p role="alert">{read.error.message || "Unable to load Payroll record."}</p><button className="btn-secondary mt-3" onClick={() => read.refresh()}>Retry</button></Card>;
  if (!record) return <Card className="p-5">Loading finalized Payroll record…</Card>;
  const rows = record.results || [];
  const bankFor = row => banks.forEmployee(row.employee_id);
  const total = get => rows.length && rows.every(row => get(row) != null) ? money(rows.reduce((sum, row) => sum + Number(get(row)), 0)) : "—";
  const columns = [
    { key: "employee", header: "Employee", render: row => <strong>{row.employee_name}</strong> },
    { key: "basis", header: "Pay Basis", render: row => row.calculation?.pay_basis === "hourly" ? "Hourly" : row.calculation?.pay_basis === "monthly" ? "Monthly" : "—" },
    { key: "basic", header: "Basic / Hours", render: row => row.calculation?.basic_or_hours || "—" },
    { key: "gross", header: "Gross", align: "right", render: row => money(row.calculation?.gross_earnings) },
    { key: "deductions", header: "Deductions", align: "right", render: row => money(deductionTotal(row)) },
    { key: "statutory", header: "Statutory", render: row => row.statutory ? "Complete" : "Snapshot unavailable" },
    { key: "net", header: "Net Pay", align: "right", render: row => <strong>{money(row.statutory?.net_pay)}</strong> },
    { key: "bank", header: "Bank Info", render: row => <PayrollEmployeeBankInfo result={bankFor(row)} employeeName={row.employee_name} onRetry={banks.refresh} /> },
    { key: "status", header: "Status", render: () => <Badge tone="success">Finalized</Badge> },
    { key: "action", header: "Action", render: row => row.calculation && row.statutory ? <div className="inline-flex gap-1"><RecordViewAction label={`View finalized Payroll for ${row.employee_name}`} onClick={() => setSelected(row)} /><PayrollPayslipAction runId={run.id} employeeId={row.employee_id} /></div> : <span className="text-xs text-text-secondary">Financial snapshot unavailable</span> },
  ];
  return <div className="space-y-4">
    {!commandHeader && <Card className="p-5"><h3 className="text-lg font-bold">Payroll Record</h3>
      <p className="mt-1 text-sm text-text-secondary">Revision {record.run.revision} · Finalized {record.run.finalized_at ? new Date(record.run.finalized_at).toLocaleString() : "—"} · {record.finalized_by_name || "Authorized approver"}. Changes require a Correction Revision.</p>
      <dl className="mt-5 grid gap-4 sm:grid-cols-3 xl:grid-cols-5">
        {[["Employees", rows.length], ["Gross Payroll", total(row => row.calculation?.gross_earnings)], ["Employee Deductions", total(deductionTotal)], ["Employer Contributions", total(row => row.statutory?.employer_statutory_cost)], ["Net Payroll", total(row => row.statutory?.net_pay)]].map(([name, value]) => <div key={name}><dt className="text-xs text-text-secondary">{name}</dt><dd className="mt-1 font-bold tabular-nums">{value}</dd></div>)}
      </dl>
    </Card>}
    <Card className="overflow-hidden"><DataTable density="compact" columns={columns} rows={rows} getRowKey={row => row.employee_id} /></Card>
    {selected && !viewTime && <ResultDetail result={{ ...selected.calculation, employee_name: selected.employee_name }} statutory={selected.statutory}
      payslip={<PayrollPayslipAction runId={run.id} employeeId={selected.employee_id} />}
      bankInfo={<PayrollEmployeeBankInfo inline result={bankFor(selected)} employeeName={selected.employee_name} onRetry={banks.refresh} />}
      timeAction={<button type="button" className="font-semibold text-primary" onClick={() => setViewTime(true)}>View Time</button>}
      frozenPeriod={record.period.period_start.slice(0, 7)} onClose={() => setSelected(null)} />}
    {selected && viewTime && <PayrollPayableTimeReview employee={{name:selected.employee_name,time:selected.time || [],pay:selected.calculation?.inputs?.compensation_start,calculation:selected.calculation,result:{earningsAvailable:true}}} month={record.period.period_start.slice(0,7)} canManage={false} frozen onClose={() => setViewTime(false)} />}
  </div>;
}
import RecordViewAction from "../../../components/ui/RecordViewAction.jsx";
