import useAdminLocation from "../../../app/useAdminLocation.js";
import { payrollCapabilities } from "./payrollCapabilities.js";
import RecordViewAction from "../../../components/ui/RecordViewAction.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Plus, Check, Minus, TriangleAlert, Clock } from "lucide-react";
import InfoTooltip from "../../../components/ui/InfoTooltip.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import Card from "../../../components/ui/Card.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import AdminFormField from "../../../components/forms/AdminFormField.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminSegmentedControl from "../../../components/forms/AdminSegmentedControl.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import MonthPickerField from "../../../components/forms/MonthPickerField.jsx";
import ToggleField from "../../../components/forms/ToggleField.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import { canEdit, hasPermission } from "../../../utils/accessControl.js";
import { payrollService } from "../../../services/payrollService.js";
import FoundationForm from "./PayrollCompensationForm.jsx";
export { default as FoundationForm } from "./PayrollCompensationForm.jsx";
import { effectivePay, effectivePayVersions } from "./payrollCompensationPresentation.js";
import PayrollPhProfile from "./PayrollPhProfile.jsx";
import PayrollEmploymentHistoryRequired from "./PayrollEmploymentHistoryRequired.jsx";
import PayrollFinalizationReadiness, { finalizationGates } from "./PayrollFinalizationReadiness.jsx";
import { useEmployeeBankRead } from "./useEmployeeBankRead.js";
import PayrollRunEmployeesPanel from "./PayrollRunEmployeesPanel.jsx";
import PayrollFinalizedRecord from "./PayrollFinalizedRecord.jsx";
import { payComponentIsConfigured, payrollEmployeeResult, payrollIssueLabel, payrollRunSummary, payrollReviewRows, payrollReviewSummary } from "./payrollRunPresentation.js";
import { usePayrollRunRead } from "./usePayrollRunRead.js";
import PayrollPayRulesPanel from "./PayrollPayRulesPanel.jsx";
import PayrollAnnualHolidays from "./PayrollAnnualHolidays.jsx";
import { PayrollPhPolicy } from "./PayrollPhWork.jsx";
import PayrollEmployeeComponents, { ComponentSummary, componentTimeline } from "./PayrollEmployeeComponents.jsx";
import { statutoryName } from "./payrollStatutoryLabels.js";
import PayrollStatutorySetup, { statutorySchemeLabel, statutorySetupHelp, statutoryCategories } from "./PayrollStatutorySetup.jsx";
import { MALAYSIA_STATES, malaysiaStateName } from "../../../constants/malaysiaStates.js";

const today = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const currentMonth = () => today().slice(0, 7);
const money = (value, currency = "MYR") => new Intl.NumberFormat("en-MY", {
  style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value || 0));
const effective = (versions, date = today()) =>
  effectivePay(versions, date);
const label = (value) => String(value || "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const entityName = (entities, id) => entities.find((item) => item.id === id)?.display_name
  || entities.find((item) => item.id === id)?.name || "Legal Entity";
const treatmentOptions = [{ value: "included", label: "Included" }, { value: "excluded", label: "Excluded" }];
export const componentPeriodPolicies = [
  { value: "calendar_days", label: "Prorate by calendar days" },
  { value: "full_when_active", label: "Full amount when active in period" },
  { value: "next_full_period", label: "Start next full payroll period" },
];
function ComponentPeriodPolicy({ value, onChange }) {
  return <SelectField label="Recurring mid-period treatment" value={value || ""} onChange={onChange}
    options={[{ value: "", label: "Choose a policy" }, ...componentPeriodPolicies]}
    helper="Calendar-day proration uses the active days in the payroll month. Full amount pays once if active. Next full period applies the assignment in force at the start of a complete employment month." />;
}
function WageTreatment({ scheme, value, onChange }) {
  return <AdminFormField as="div" label={`${scheme.toUpperCase()} wage base`}><AdminSegmentedControl className="w-fit" label={`${scheme.toUpperCase()} wage base`} value={value} onChange={onChange} options={treatmentOptions} />{!["included", "excluded"].includes(value) && <p className="text-xs text-amber-700">Choose Included or Excluded.</p>}</AdminFormField>;
}

const registryDate = value => value ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value.slice(0,10)}T12:00:00`)) : "—";
export function lastPayChange(versions, date) {
  const history = effectivePayVersions(versions).filter(v => v.effective_from <= date).sort((a,b) => a.effective_from.localeCompare(b.effective_from));
  return history.filter((v,i) => !i || ["pay_basis", "basic_salary", "hourly_rate", "currency"].some(key => v[key] !== history[i-1][key])).at(-1)?.effective_from;
}
function RegistryScheme({ scheme, state }) {
  const scheduled = state?.state === "scheduled";
  const resolved = state?.state === "confirmed";
  const notApplicable = state?.state === "not_applicable" || (!scheduled && state?.applicable === false);
  const Icon = scheduled ? Clock : notApplicable ? Minus : resolved ? Check : TriangleAlert;
  const description = `${statutoryName(scheme)} — ${statutorySchemeLabel(scheme, state)}${scheduled ? ` · Scheduled · Effective ${registryDate(state.effective_from)}` : ""}`;
  return <InfoTooltip label={description}><Icon size={16} aria-hidden="true" className={scheduled ? "text-primary" : notApplicable ? "text-text-secondary" : resolved ? "text-emerald-700" : "text-amber-700"} /></InfoTooltip>;
}

export function ProfilesTab({ data, permissions = {}, reload, entityId, onEntityChanged }) {
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState("");
  const [setupEmployeeId, setSetupEmployeeId] = useState("");
  const [localEntity, setLocalEntity] = useState(data.legal_entities?.[0]?.id || "");
  const entityFilter = entityId ?? localEntity;
  const setEntityFilter = onEntityChanged || setLocalEntity;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [employmentFilter, setEmploymentFilter] = useState("all");
  const selected = data.profiles?.find((profile) => profile.employee_id === selectedId);
  const entities = data.legal_entities || [];
  const profiles = new Map((data.profiles || []).map(profile => [profile.employee_id, profile]));
  const rows = (data.employees || []).map(employee => {
    const employment = employee.registry_employment;
    const employer = employment?.state === "resolved" ? employment.legal_entity_id : employee.legal_entity_id;
    const history = employment?.verified_employer_ids ?? employee.legal_entity_ids;
    const historical = employer !== entityFilter && history?.includes(entityFilter);
    return { ...employee, profile: profiles.get(employee.id), legal_entity_id: employer,
      historical, inScope: employer === entityFilter || historical,
      workplace: employment?.state === "resolved" ? employment.workplace : employee.workplace,
      employment_status: historical ? (!employment && !employer && ["resigned", "terminated"].includes(employee.employment_status)
        ? employee.employment_status : "former_employer")
        : employment?.state === "resolved" ? employment.status : employment?.state || employee.employment_status,
      employment_end_date: historical && employment ? null : employment?.end_date ?? employee.employment_end_date };
  });
  const selectedEmployee = rows.find(row => row.id === selectedId && row.inScope);
  const currentPay = (row) => {
    if (row.historical || (row.registry_employment && row.employment_status !== "active")) return null;
    const pay = effective(row.profile?.compensation);
    return row.legal_entity_id && pay?.legal_entity_id === row.legal_entity_id ? pay : null;
  };
  const setupState = (row) => {
    if (row.historical || ["resigned", "terminated", "ended"].includes(row.employment_status)) return "Historical";
    if (row.registry_employment?.state === "unresolved") return "Employment Unverified";
    if (row.registry_employment?.state === "not_started") return "Not Started";
    if (!currentPay(row)) return "Setup Required";
    return row.profile.statutory_setup?.status === "Complete" ? "Ready" : row.profile.statutory_setup?.status || "Setup Required";
  };
  const visibleRows = rows.filter((row) => row.inScope
    && (employmentFilter === "all" || row.employment_status === employmentFilter)
    && (statusFilter === "all" || setupState(row) === statusFilter)
    && (!search.trim() || `${row.name} ${row.employee_code || ""}`.toLowerCase().includes(search.trim().toLowerCase())));
  const columns = [
    { key: "employee", header: "Employee", render: (row) => <div className="min-w-28 max-w-48"><strong>{row.name}</strong><div className="text-xs text-text-secondary">{[row.employee_code, !row.historical && row.workplace].filter(Boolean).join(" · ") || "—"}</div></div> },
    { key: "employment", header: "Employment Status", render: row => <div><Badge tone="neutral">{label(row.employment_status || "Unverified")}</Badge>{["resigned", "terminated", "ended"].includes(row.employment_status) && <small className="block text-text-secondary">{row.employment_end_date ? `Ended ${registryDate(row.employment_end_date)}` : "End date unverified"}</small>}</div> },
    { key: "joined", header: "Joined", className: "hidden 2xl:table-cell whitespace-nowrap", headerClassName: "hidden 2xl:table-cell", render: row => registryDate(row.joined_date) },
    { key: "basis", header: "Pay Basis", className: "hidden lg:table-cell", headerClassName: "hidden lg:table-cell", render: (row) => label(currentPay(row)?.pay_basis || "Not set") },
    { key: "rate", header: "Current Pay", align: "right", render: (row) => { const c = currentPay(row); return c ? <strong className="tabular-nums">{money(c.basic_salary || c.hourly_rate, c.currency)}{c.pay_basis === "hourly" ? " / hour" : ""}</strong> : "—"; } },
    ...["epf", "socso", "lindung", "eis", "pcb"].map(scheme => ({ key: scheme, header: statutoryName(scheme), className: "hidden xl:table-cell text-center", headerClassName: "hidden xl:table-cell text-center",
      render: row => row.historical ? "—" : <RegistryScheme scheme={scheme} state={row.profile?.statutory_setup?.display_schemes?.[scheme]} /> })),
    { key: "components", header: "Components", className: "hidden xl:table-cell", headerClassName: "hidden xl:table-cell", render: row => {
      if (row.historical) return "—";
      const active = [...new Set((row.profile?.recurring || []).map(v => v.component_id))].map(id => ({
        value: componentTimeline(row.profile.recurring.filter(v => v.component_id === id), today()).current,
        definition: data.components?.find(c => c.id === id),
      })).filter(c => c.value?.is_active);
      const deductions = active.filter(c => c.definition?.component_type === "deduction").length;
      const earnings = active.length - deductions;
      return active.length ? <InfoTooltip label={active.map(c => `${c.definition?.name || "Component"}: ${c.definition?.component_type === "deduction" ? "−" : "+"}${money(c.value.amount)}`).join("\n")}>
        <span className="whitespace-nowrap tabular-nums">{deductions ? `+${earnings} / −${deductions}` : `${active.length} active`}</span>
      </InfoTooltip> : <span className="text-text-secondary">None</span>;
    } },
    { key: "pay_change", header: "Last Pay Change", className: "hidden 2xl:table-cell whitespace-nowrap", headerClassName: "hidden 2xl:table-cell", render: row => row.historical ? "—" : registryDate(lastPayChange(row.profile?.compensation, today())) },
    { key: "status", header: "Status", render: (row) => <Badge tone={setupState(row) === "Ready" ? "success" : row.historical ? "neutral" : "warning"}>{setupState(row)}</Badge> },
    { key: "open", header: "Action", align: "right", render: (row) => <RecordViewAction label={`View ${row.name} payroll setup`} onClick={() => setSelectedId(row.id)} /> },
  ];
  const versions = selected?.compensation || [];
  const selectedRow = { ...selectedEmployee, profile: selected };
  const current = currentPay(selectedRow);
  const employerPayRequired = Boolean(selectedEmployee?.legal_entity_id && !selectedEmployee.historical
    && ["active", undefined].includes(selectedEmployee.employment_status) && effective(versions) && !current);
  const upcoming = versions.filter((item) => item.legal_entity_id === selectedEmployee?.legal_entity_id
    && item.effective_from > today()).sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  const statutory = selected?.statutory_setup;

  return <div className="space-y-4">
    <AdminFilterToolbar ariaLabel="Payroll employee filters"
      outlet={<SelectField label="Legal Entity" value={entityFilter} onChange={(value) => { setEntityFilter(value); setSelectedId(""); }} options={entities.map((item) => ({ value: item.id, label: item.display_name || item.name }))} />}
      search={<AdminSearchField label="Search" value={search} onChange={setSearch} placeholder="Employee name or code" />}
      filters={<><SelectField label="Employment Status" value={employmentFilter} onChange={setEmploymentFilter} options={[{value:"all",label:"All"}, ...["active", "resigned", "terminated", "ended", "former_employer", "not_started", "unresolved"].map(value=>({value,label:label(value)}))]} /><SelectField label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: "all", label: "All" }, ...["Ready", "Scheduled Change", "Confirmation Required", "Setup Required", "Historical", "Employment Unverified", "Not Started"].map((value) => ({ value, label: value }))]} /></>}
      primaryActions={permissions.setup && permissions.statutory && rows.some((row) => !row.profile) ? <button className="btn-primary" type="button" onClick={() => { setSetupEmployeeId(""); setForm("create"); }}><Plus size={16} /> Set Up Employee</button> : null} />
    <Card>{visibleRows.length ? <DataTable columns={columns} rows={visibleRows} getRowKey={(row) => row.id}
      density="compact" tableClassName="!min-w-0" onRowClick={(row) => setSelectedId(row.id)} /> : <div className="p-8 text-center text-sm text-text-secondary">No employees match these filters.</div>}</Card>
    <Drawer open={Boolean(selectedEmployee) && !form} title={selectedEmployee?.name} eyebrow="Payroll employee" description={selectedEmployee?.historical
      ? `${entityName(entities, entityFilter)} · Employment history`
      : `${entityName(entities, selectedEmployee?.legal_entity_id)} · ${selectedEmployee?.workplace || "Workplace not set"}`} onClose={() => setSelectedId("")}
      footer={selectedEmployee && !selectedEmployee.historical ? <div className="flex flex-wrap justify-end gap-2">{selected ? <>
        {permissions.setup && <button className="btn-secondary" type="button" onClick={() => setForm("compensation")}>{employerPayRequired ? "Confirm Employer Pay" : "Edit Pay"}</button>}
        {permissions.statutory && <button className="btn-secondary" type="button" onClick={() => setForm("statutory")}>Manage Statutory Setup</button>}
        {permissions.statutory && <details className="text-sm"><summary>Advanced compliance</summary><button className="btn-secondary" type="button" onClick={() => setForm("ph_profile")}>PH Pay Profile</button></details>}
        {permissions.setup && <button className="btn-primary" type="button" onClick={() => setForm("recurring")}>Manage Components</button>}
      </> : permissions.setup && permissions.statutory && <button className="btn-primary" type="button" onClick={() => { setSetupEmployeeId(selectedEmployee.id); setForm("create"); }}>Set Up Employee</button>}</div> : null}>
      {selectedEmployee && <div className="space-y-5">
      <Badge tone={setupState(selectedRow) === "Ready" ? "success" : "warning"}>{setupState(selectedRow)}</Badge>
      {employerPayRequired && <p className="text-sm text-text-secondary">Confirm pay for {entityName(entities, selectedEmployee.legal_entity_id)} from the verified effective date. Previous employer pay is available in History.</p>}
      {!selected && !selectedEmployee.historical && <p className="text-sm text-text-secondary">Pay has not been set up for this employee. Open Set Up Employee to create the first effective-dated profile.</p>}
      {selectedEmployee.historical && <p className="text-sm text-text-secondary">Historical employment at this Legal Employer. Current pay and setup are managed under the current employer.</p>}
      {selected && <>
      {!selectedEmployee.historical && <div className="grid gap-5 border-y border-border py-4 lg:grid-cols-2">
        <section><h4 className="font-bold">Employment & Pay</h4>
          <p className="mt-2 text-xl font-bold tabular-nums">{current ? money(current.basic_salary || current.hourly_rate, current.currency) : "Setup required"}</p>
          <p className="text-sm text-text-secondary">{current ? `${label(current.pay_basis)}${current.pay_basis === "hourly" ? " / hour" : ""} · from ${current.effective_from}` : "—"}</p>
          <p className="mt-2 text-xs text-text-secondary">Joined {registryDate(selectedEmployee.joined_date)} · Last Pay Change {registryDate(lastPayChange(versions, today()))}</p>
          {upcoming[0] && <p className="mt-2 text-sm text-text-secondary">Next change: {money(upcoming[0].basic_salary || upcoming[0].hourly_rate)} from {upcoming[0].effective_from}</p>}</section>
        <section><h4 className="font-bold">Statutory · Current Setup</h4>
          <div className="mt-2 flex flex-wrap gap-2">{["epf", "socso", "lindung", "eis", "pcb"].map((key) =>
            <Badge key={key} tone={["setup_required","confirmation_required"].includes(statutory?.display_schemes?.[key]?.state) ? "warning" : "neutral"}>
              {statutoryName(key)} — {statutorySchemeLabel(key,statutory?.display_schemes?.[key])}
              {statutory?.display_schemes?.[key]?.state === "scheduled" && <> · Effective {statutory.display_schemes[key].effective_from} · Scheduled</>}
            </Badge>)}</div>
          <p className="mt-2 text-xs text-text-secondary">{statutory?.status || "Setup Required"}</p>
          <p className="mt-2 text-xs text-text-secondary">Current setup as of {statutory?.effective_from || today()}. Historical Payroll Runs require statutory confirmation effective for their own payroll month.</p>
          {statutory?.display_schemes?.lindung?.issue && <p className="mt-2 text-xs text-amber-700">{payrollIssueLabel(statutory.display_schemes.lindung.issue)}</p>}
          {["epf","socso","eis"].filter(key=>statutory?.display_schemes?.[key]?.state === "setup_required").map(key=>
            <p key={key} className="mt-2 text-xs text-amber-700">{statutoryName(key)} · {statutorySetupHelp(statutory.display_schemes[key].issue,statutory.evidence)}</p>)}
        </section>
      </div>}
      <div className="grid gap-5 lg:grid-cols-2">
        <section><h4 className="mb-2 font-bold">History</h4>
          <div className="divide-y divide-border rounded-xl border border-border">{versions.filter(item => !selectedEmployee.historical || item.legal_entity_id === entityFilter).map((item) =>
            <div key={item.id} className="flex justify-between gap-3 px-3 py-2 text-sm"><span>{item.effective_from} · {label(item.pay_basis)}<small className="block text-text-muted">{entityName(entities, item.legal_entity_id)} · {item.reason}</small></span>
              <strong>{money(item.basic_salary || item.hourly_rate, item.currency)}{item.pay_basis === "hourly" ? " / hour" : ""}</strong></div>)}</div></section>
        {!selectedEmployee.historical && <section><h4 className="mb-2 font-bold">Recurring allowances & deductions</h4>
          <ComponentSummary profile={selected} components={data.components || []} date={today()} /></section>}
      </div>
      </>}
      </div>}
    </Drawer>
    {form === "ph_profile" ? <PayrollPhProfile employeeId={selectedEmployee.id} date={today()} onSaved={reload} onClose={() => setForm("")} />
      : form === "statutory" ? <PayrollStatutorySetup profile={selected} onSaved={reload} onClose={() => setForm("")} />
      : form === "recurring" ? <PayrollEmployeeComponents profile={selected} entityId={selectedEmployee.legal_entity_id} components={data.components || []} date={today()} onSaved={reload} onClose={() => setForm("")} />
      : form && <FoundationForm mode={form} profile={selected} initialEmployeeId={setupEmployeeId} confirmationEmployerId={employerPayRequired ? selectedEmployee.legal_entity_id : undefined} data={data} onClose={() => setForm("")} onSaved={async employeeId=>{await reload();if(employeeId)setSelectedId(employeeId);}} />}
  </div>;
}

const runSteps = ["Prepare", "Review", "Finalize"];

export function RunsTab({ data, permissions = {}, canViewLeave, canReviewLeave, canEditEmployee, canFinalize, reload, entityId, setEntityId, month, setMonth, step, setStep, openRunId, setOpenRunId, readiness, runRead }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingTransition, setPendingTransition] = useState(null);
  const [transitionReason, setTransitionReason] = useState("");
  const [focusEmployeeId, setFocusEmployeeId] = useState("");
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [statusFilter, setStatusFilter] = useState("all");
  useEffect(() => {
    if (!entityId || openRunId) return;
    let active = true;
    setHistory(null); setHistoryError("");
    payrollService.readRunHistory(entityId).then((rows) => { if (active) setHistory(rows); })
      .catch((cause) => { if (active) setHistoryError(cause.message || "Unable to read Payroll history."); });
    return () => { active = false; };
  }, [entityId, data, openRunId]);
  const period = (data.periods || []).find((item) => item.legal_entity_id === entityId && item.period_start?.slice(0, 7) === month);
  const runs = [...(period?.runs || [])].sort((a, b) => Number(b.revision) - Number(a.revision));
  const run = runs.find((item) => item.id === openRunId);
  const changeRunContext = (nextEntityId, nextMonth) => {
    const nextPeriod = (data.periods || []).find(item => item.legal_entity_id === nextEntityId && item.period_start?.slice(0, 7) === nextMonth);
    const nextRuns = [...(nextPeriod?.runs || [])].sort((a, b) => Number(b.revision) - Number(a.revision));
    const nextRun = nextRuns.find(item => ["draft", "review_required", "ready"].includes(item.status)) || nextRuns[0];
    setEntityId(nextEntityId);
    setMonth(nextMonth);
    setOpenRunId(nextRun?.id || "new");
    setStep(["finalized", "paid"].includes(nextRun?.status) ? 2 : 0);
    setReason(""); setError(""); setPendingTransition(null); setTransitionReason("");
    setFocusEmployeeId("");
  };
  const create = async (supersedesRunId = null) => {
    setBusy(true); setError("");
    try {
      const start = period?.period_start || `${month}-01`;
      const end = period?.period_end || new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
      const result = await payrollService.createRun({ legalEntityId: entityId,
        periodStart: start, periodEnd: end, reason, supersedesRunId });
      await reload(); setReason(""); setOpenRunId(result?.id || ""); setStep(0);
    } catch (cause) { setError(cause.message || "Unable to create run."); }
    finally { setBusy(false); }
  };
  const transition = async () => {
    if (!pendingTransition || !transitionReason.trim()) return;
    setBusy(true); setError("");
    try {
      if (pendingTransition.status === "finalized") await payrollService.finalizeRun(pendingTransition.runId, run.status, transitionReason.trim());
      else await payrollService.transitionRun(pendingTransition.runId, pendingTransition.status, transitionReason.trim());
      await reload();
      setPendingTransition(null);
      setTransitionReason("");
    }
    catch (cause) { setError(cause.message || "Unable to transition run."); await reload(); }
    finally { setBusy(false); }
  };
  const requestTransition = (runId, status) => {
    setError("");
    setTransitionReason("");
    setPendingTransition({ runId, status });
  };
  const state = readiness?.runId === run?.id ? readiness : null;
  const mutable = run && ["draft", "review_required", "ready"].includes(run.status);
  const employeeCount = history?.find((item) => item.run_id === run?.id)?.employee_count;
  const allReady = Boolean(!runRead?.calculating && !runRead?.data?.calculation?.results?.some(row=>row.is_stale) && !runRead?.data?.statutory?.results?.some(row=>row.is_stale) && state?.time?.ready && (run.foundation_only || (state?.calculation?.ready && state?.statutory?.ready)));
  const commandRows = useMemo(() => payrollReviewRows(runRead?.data, ["finalized", "paid"].includes(run?.status)), [runRead?.data, run?.status]);
  const bankRead = useEmployeeBankRead(run?.id, commandRows.map(row => row.employee_id), Boolean(run?.id));
  const remainingGates = finalizationGates(state, run?.foundation_only, runRead?.calculating).filter(gate => !gate.ready).length;
  const commandTotals = payrollReviewSummary(commandRows,runRead?.data?.totals);
  const readyCount = commandTotals.readyCount;
  const preparationReady = commandRows.length > 0 && readyCount === commandRows.length && !runRead?.calculating;
  const displayMoney = value => value == null ? "Pending" : money(value);
  const approverName = run?.finalized_by_name || runRead?.data?.finalized_by_name || (data.employees || []).find((item) => item.id === run?.finalized_by_employee_id)?.name || "Authorized approver";
  const yearOptions = [...new Set([String(new Date().getFullYear()), ...(history || []).map((item) => item.period_start?.slice(0, 4)).filter(Boolean)])]
    .sort((a, b) => Number(b) - Number(a)).map((value) => ({ value, label: value }));
  const historyRows = (history || []).filter((item) => item.period_start?.startsWith(year)
    && (statusFilter === "all" || item.status === statusFilter));
  if (!openRunId) return <div className="space-y-4">
    <AdminFilterToolbar ariaLabel="Payroll Run history filters"
      outlet={<SelectField label="Legal Entity" value={entityId} onChange={(value) => { setOpenRunId(""); setEntityId(value); }} options={(data.legal_entities || []).map((item) => ({ value: item.id, label: item.display_name || item.name }))} />}
      filters={<><SelectField label="Year" value={year} onChange={setYear} options={yearOptions} />
        <SelectField label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: "all", label: "All" }, ...["draft", "review_required", "ready", "finalized", "paid"].map((value) => ({ value, label: label(value) }))]} /></>}
      primaryActions={permissions.prepare ? <button className="btn-primary" type="button" onClick={() => setOpenRunId("new")}><Plus size={16} /> Start Payroll</button> : null} />
    {historyError && <p role="alert" className="text-sm text-rose-700">{historyError}</p>}
    <Card>{!history && !historyError ? <p className="p-6 text-sm text-text-secondary">Loading Payroll history…</p>
      : historyRows.length ? <DataTable density="compact" rows={historyRows} getRowKey={(row) => row.run_id} columns={[
        { key: "period", header: "Period", render: (row) => <strong>{row.period_start.slice(0, 7)}</strong> },
        { key: "employees", header: "Employees", align: "right", render: (row) => row.employee_count || "—" },
        { key: "gross", header: "Gross", align: "right", render: (row) => <span className="tabular-nums">{row.gross == null ? "—" : money(row.gross)}</span> },
        { key: "net", header: "Net Pay", align: "right", render: (row) => <span className="tabular-nums">{row.net_pay == null ? "—" : money(row.net_pay)}</span> },
        { key: "revision", header: "Revision", render: (row) => <span>v{row.revision}{row.status === "finalized" && !row.current ? <small className="block text-text-secondary">Superseded</small> : row.current ? <small className="block text-primary">Current</small> : null}</span> },
        { key: "status", header: "Status", render: (row) => <Badge tone={row.status === "finalized" ? "success" : "warning"}>{label(row.status)}</Badge> },
        { key: "finalized", header: "Finalized Date", render: (row) => row.finalized_at?.slice(0, 10) || "—" },
        { key: "action", header: "Action", render: (row) => row.status === "finalized" ? <RecordViewAction label={`View ${row.period_start.slice(0, 7)} Payroll revision ${row.revision}`} onClick={() => { setMonth(row.period_start.slice(0, 7)); setOpenRunId(row.run_id); setStep(2); }} /> : <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => { setMonth(row.period_start.slice(0, 7)); setOpenRunId(row.run_id); setStep(0); }}>Continue</button> },
      ]} /> : <p className="p-6 text-sm text-text-secondary">No Payroll Runs match these filters.</p>}</Card>
  </div>;
  return <div className="space-y-4">
    <section aria-label="Payroll Run context" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2">
      <button type="button" className="h-9 whitespace-nowrap text-sm font-semibold text-primary hover:underline" onClick={() => setOpenRunId("")}>‹ Payroll Runs</button>
      <div aria-hidden="true" className="hidden h-8 border-l border-border sm:block" />
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <SelectField className="w-full sm:w-[230px]" buttonClassName="!h-9 !min-h-9" ariaLabel="Legal Entity" value={entityId} onChange={value => changeRunContext(value, month)} options={(data.legal_entities || []).map(item => ({ value: item.id, label: item.display_name || item.name }))} />
      <MonthPickerField className="w-full sm:w-[180px]" ariaLabel="Pay Period" value={month} onChange={value => changeRunContext(entityId, value)} />
      </div>
    </section>
    <section aria-label="Payroll Run Header"><Card className="space-y-3 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-bold">{new Date(`${month}-01T12:00:00`).toLocaleDateString("en-MY", { month: "long", year: "numeric" })} Payroll</h2>
      {run && <p className="text-sm text-text-secondary">Revision {run.revision}{run.supersedes_run_id ? " · Correction" : ""}</p>}
      {run && <div className="mt-2 flex flex-wrap items-center gap-3 text-sm"><Badge tone={["ready", "finalized", "paid"].includes(run.status) ? "success" : "warning"}>{label(run.status)}</Badge>{["finalized", "paid"].includes(run.status) && <span>{`${employeeCount ?? (commandRows.length || "—")} employees`}</span>}
        {!["finalized", "paid"].includes(run.status) && <span>{commandRows.length ? `Employee readiness: ${readyCount} / ${commandRows.length} ready` : "Checking employee preparation…"}</span>}
        {mutable && step !== 2 && <span className="font-semibold">Run readiness: {allReady ? "Ready" : `${remainingGates || 1} blocker${remainingGates === 1 ? "" : "s"} remaining`}</span>}</div>}</div>
      <div className="flex flex-wrap gap-2">
        {runs.length > 1 && <SelectField ariaLabel="Payroll revision" value={run?.id || ""} onChange={(value) => { setOpenRunId(value); setStep(runs.find((item) => item.id === value)?.status === "finalized" ? 2 : 0); }} options={runs.map((item) => ({ value: item.id, label: `Revision ${item.revision} · ${label(item.status)}` }))} />}
      </div></div>
      {step !== 2 && state?.calculation?.employment_issue && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><PayrollEmploymentHistoryRequired issue={state.calculation.employment_issue} preparation={runRead?.data?.preparation} employees={data.employees} canEditEmployee={canEditEmployee} /></div>}
      {run && step !== 2 && <><dl className="grid grid-cols-2 gap-4 border-t border-border pt-3 lg:grid-cols-4">{[["Gross Payroll", commandTotals.gross], ["Employee Deductions", commandTotals.deductions], ["Net Payroll", commandTotals.net], ["Employer Cost", commandTotals.employerCost]].map(([name, value]) => <div key={name}><dt className="text-xs text-text-secondary">{name}</dt><dd className="mt-1 font-bold tabular-nums">{displayMoney(state?.calculation?.employment_issue || runRead?.calculating ? null : value)}</dd></div>)}</dl>
        {["finalized", "paid"].includes(run.status) ? <p className="text-xs text-text-secondary">Finalized {run.finalized_at ? new Date(run.finalized_at).toLocaleString() : "—"} · {approverName}. Read-only; changes require a Correction Revision.</p> : !allReady && <p className="text-xs text-text-secondary">Totals remain pending until required evidence is resolved.</p>}</>}
      {run && !["finalized", "paid"].includes(run.status) && <nav aria-label="Payroll Run stages" className="border-t border-border pt-3"><ol className="flex items-center gap-2 sm:gap-4">{runSteps.map((name, index) => {
        const complete = index === 0 ? preparationReady : index === 1 ? allReady : false;
        const current = step === index;
        const status = current ? "Current" : complete ? "Completed" : "Pending";
        return <li key={name} className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4"><button type="button" aria-current={current ? "step" : undefined} aria-label={`${name} · ${status}`} onClick={() => setStep(index)}
          className={`flex items-center gap-2 rounded-md px-1 py-1 text-left text-sm ${current ? "font-bold text-primary" : complete ? "text-primary" : "text-text-secondary"}`}>
          <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${current ? "border-primary bg-primary/10" : complete ? "border-primary" : "border-border"}`}>{complete && !current ? <Check size={14} /> : index + 1}</span>
          <span><span className="block text-base font-bold leading-tight">{name}</span><small className="mt-0.5 block text-xs font-normal text-text-secondary">{status}</small></span></button>{index < 2 && <span aria-hidden="true" className="h-px flex-1 bg-border" />}</li>;
      })}</ol></nav>}
    </Card></section>
    {!run && <Card className="grid gap-4 p-5 sm:grid-cols-2">
      {!runs.length && <p className="text-sm text-text-secondary sm:col-span-2">No Payroll Run exists for this Legal Entity and pay period.</p>}
      {runs.length ? <div className="sm:col-span-2"><p className="text-sm text-text-secondary">This period already has a Payroll Run. Continue its current revision instead of creating a duplicate.</p>
        <button className="btn-primary mt-3" type="button" onClick={() => { setOpenRunId(runs.find((item) => ["draft", "review_required", "ready"].includes(item.status))?.id || runs[0].id); setStep(0); }}>Open existing run</button></div>
        : permissions.prepare ? <><AdminFormField label="Start reason" required><input className="control" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Monthly payroll preparation" /></AdminFormField>
          <div className="flex items-end"><button className="btn-primary" type="button" disabled={busy || !reason.trim() || !entityId} onClick={() => create()}><Plus size={15} /> Start Payroll</button></div></> : <p className="text-sm text-text-secondary">An authorized Payroll manager can prepare this period.</p>}</Card>}
    {run?.status === "finalized" && permissions.prepare && !runs.some((item) => ["draft", "review_required", "ready"].includes(item.status)) && <Card className="flex flex-wrap items-end gap-3 p-4"><AdminFormField label="Correction reason" required><input className="control" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Historical entitlement correction" /></AdminFormField>
      <button className="btn-secondary" type="button" disabled={busy || !reason.trim()} onClick={() => create(period.current_finalized_run_id || run.id)}>Create Correction Draft</button></Card>}
    {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    {state?.error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">Readiness could not be checked. Reload before changing Run status.</p>}
    {run && ["finalized", "paid"].includes(run.status) && <PayrollFinalizedRecord run={run} runRead={runRead} bankRead={runRead ? bankRead : undefined} commandHeader />}
    {run && !["finalized", "paid"].includes(run.status) && <>
      {step !== 2 && <>
        <PayrollRunEmployeesPanel run={run} data={data} entityId={entityId} month={month} permissions={permissions} canViewLeave={canViewLeave} canReviewLeave={canReviewLeave} canEditEmployee={canEditEmployee} bankRead={bankRead} onChanged={reload} runRead={runRead} focusEmployeeId={focusEmployeeId} stage={step === 1 ? "review" : "prepare"} />
        {step === 0 && <div className="flex justify-end">
          <button className={preparationReady ? "btn-primary" : "btn-secondary"} type="button" onClick={() => setStep(1)}>{preparationReady ? "Review Payroll" : "Continue to Review"} <ChevronRight size={16} /></button></div>}
      </>}
      {step === 2 && <PayrollFinalizationReadiness employees={data.employees} canEditEmployee={canEditEmployee} run={run} read={runRead} readiness={state} allReady={allReady} canFinalize={canFinalize && (run.status === "ready" || (permissions.prepare && ["draft", "review_required"].includes(run.status)))} busy={busy} onResolve={setStep} onFinalize={() => requestTransition(run.id, "finalized")} bankRead={bankRead} />}

    </>}
    {pendingTransition && <Modal title={`${label(pendingTransition.status)} Payroll Run`}
      description="Record why this run is changing status. Ready and Finalize require complete time, pay and statutory evidence; no payment occurs."
      onClose={() => !busy && setPendingTransition(null)}
      footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={() => setPendingTransition(null)}>Cancel</button>
        <button className="btn-primary" type="button" disabled={busy || !transitionReason.trim()} onClick={transition}>{busy ? "Saving..." : "Confirm"}</button></>}>
      {pendingTransition.status === "finalized" && <div className="mb-4 space-y-2 text-sm"><p className="font-semibold">{employeeCount ?? commandRows.length} employees · {month}</p>{[["Gross Payroll", commandTotals.gross], ["Employee Deductions", commandTotals.deductions], ["Net Payroll", commandTotals.net], ["Employer Cost", commandTotals.employerCost]].map(([name, value]) => <div key={name} className="flex justify-between gap-3"><span>{name}</span><strong className="tabular-nums">{displayMoney(value)}</strong></div>)}</div>}
      <AdminFormField label="Reason" required><input className="control" value={transitionReason}
        onChange={(event) => setTransitionReason(event.target.value)} placeholder="Reason for this run transition" /></AdminFormField>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p>}
    </Modal>}
  </div>;
}

export function Overview({ data, permissions = {}, canEditEmployee, entityId, month, run, readiness, onOpenRun, onOpenEmployees, runRead }) {
  const [history, setHistory] = useState(null);
  const localRead = usePayrollRunRead(run, data, !runRead, permissions.recalculate);
  const sharedRead = runRead || localRead;
  const details = sharedRead.data;
  const detailError = (runRead || localRead).error;
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    if (!entityId) return;
    let active = true;
    setHistory(null); setHistoryError(false);
    payrollService.readRunHistory(entityId).then((rows) => { if (active) setHistory({ entityId, rows }); }).catch(() => { if (active) setHistoryError(true); });
    return () => { active = false; };
  }, [entityId, data]);
  const finalized = ["finalized", "paid"].includes(run?.status);
  const periodTitle = new Intl.DateTimeFormat("en-MY", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const rows = details ? payrollReviewRows(details, finalized) : null;
  const summary = rows ? payrollReviewSummary(rows,details.totals) : null;
  const employmentIssue = !finalized && readiness?.calculation?.employment_issue;
  const employees = (data.employees || []).filter((item) => item.legal_entity_id === entityId);
  const withoutProfile = employees.filter((item) => !(data.profiles || []).some((profile) => profile.employee_id === item.id));
  const readyCount = rows?.length ? summary.readyCount : null;
  const employeeCount = summary?.employeeCount ?? employees.length;
  const needCount = summary?.needCount ?? null;
  const countCopy = (count, action) => `${count} employee${count === 1 ? " needs" : "s need"} ${action}`;
  const timeCount = summary?.timeCount || 0;
  const payCount = summary?.payCount || 0;
  const statutoryCount = summary?.statutoryCount || 0;
  const attention = finalized ? [] : [
    (timeCount || (readiness?.time && !readiness.time.ready)) && { group: "Time & Attendance", label: timeCount ? countCopy(timeCount, "time reconciliation") : "Review time readiness for this period", open: () => onOpenRun(0) },
    (payCount || (!run && withoutProfile.length) || (readiness?.calculation && !readiness.calculation.ready)) && { group: "Payroll Calculation", label: payCount ? countCopy(payCount, "payroll review") : !run && withoutProfile.length ? countCopy(withoutProfile.length, "pay setup") : "Review employee calculations", open: !run ? onOpenEmployees : () => onOpenRun(0) },
    (statutoryCount || (readiness?.statutory && !readiness.statutory.ready)) && { group: "Statutory", label: statutoryCount ? countCopy(statutoryCount, "statutory review") : "Review statutory readiness", open: () => onOpenRun(1) },
  ].filter(Boolean);
  const historyRows = history?.entityId === entityId ? history.rows : [];
  const recent = [...new Set(historyRows.map(item => item.period_start))].sort().reverse().slice(0, 5).map(date => {
    const versions = historyRows.filter(item => item.period_start === date);
    return versions.find(item => item.current) || versions.sort((a, b) => Number(b.revision) - Number(a.revision))[0];
  });
  const value = amount => employmentIssue || sharedRead.calculating || amount == null ? run ? "Pending" : "—" : money(amount);
  const metrics = [["Gross Payroll", value(summary?.gross)], ["Employee Deductions", value(summary?.deductions)],
    ["Net Payroll", value(summary?.net)], ["Employer Cost", value(summary?.employerCost)]];
  return <div className="space-y-4">
    <Card className="p-5 sm:p-6"><div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0"><h2 className="text-xl font-bold text-text-primary">{periodTitle} Payroll</h2><p className="mt-1 text-sm text-text-secondary">{entityName(data.legal_entities || [], entityId)}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><Badge tone={finalized || run?.status === "ready" ? "success" : run ? "warning" : "neutral"}>{run ? label(run.status) : "Not started"}</Badge><span>{`${employeeCount} employees`}</span></div></div>
      <button className="btn-primary" type="button" disabled={!permissions.prepare && !run} onClick={() => onOpenRun(finalized ? 2 : 0)}>{finalized ? "View Finalized Payroll" : run ? "Continue Payroll" : "Start Payroll"} <ChevronRight size={16} /></button></div>
      {employmentIssue && <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><PayrollEmploymentHistoryRequired issue={employmentIssue} preparation={details?.preparation} employees={data.employees} canEditEmployee={canEditEmployee} /></div>}
      <div className="mt-4 border-t border-border pt-3"><p className="text-sm font-semibold" aria-live="polite">{readyCount != null ? `${readyCount} Ready · ${needCount} Need Attention` : detailError || readiness?.error ? "Readiness unavailable · Open Payroll to retry" : run ? "Checking employee readiness…" : "Start Payroll to assess employee readiness"}</p>
        {employeeCount > 0 && readyCount != null && <progress className="mt-2 h-1.5 w-full accent-primary" aria-label="Payroll employee readiness" value={readyCount} max={employeeCount} />}</div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 sm:grid-cols-4">{metrics.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs text-text-secondary">{name}</dt><dd className="mt-1 break-words text-lg font-bold tabular-nums">{value}</dd></div>)}</dl>
    </Card>
    {permissions.recalculate && Object.entries(sharedRead.calculationErrors || {}).map(([id, message]) => <div key={id} role="alert" className="text-sm text-rose-700">{data.employees?.find(employee => employee.id === id)?.name || 'Employee'}: {message} <button className="btn-secondary" type="button" disabled={sharedRead.calculating} onClick={() => sharedRead.retryCalculation(id)}>Retry Calculation</button></div>)}
    <Card title="Needs Attention"><div className="divide-y divide-border px-4">{attention.length ? attention.map(item => <div key={item.group} className="flex items-center justify-between gap-4 py-3 text-sm"><div className="min-w-0"><h3 className="font-semibold">{item.group}</h3><p className="mt-0.5 text-text-secondary">{item.label}</p></div><button className="btn-secondary shrink-0" type="button" aria-label={`Review ${item.group}`} onClick={item.open}>Review <ChevronRight size={14} /></button></div>) : <p className="py-4 text-sm text-text-secondary">{finalized ? "Payroll finalized. The current revision is read-only; any correction creates a new revision." : detailError || readiness?.error ? "Unable to check readiness. Open Payroll to review." : run && !rows ? "Checking items needing attention…" : run ? "No known blockers for this period. Review the run before finalization." : "Start a run to assess payable time, calculations and statutory readiness."}</p>}</div></Card>
    <Card title="Recent Payroll Runs">{historyError ? <p role="alert" className="p-4 text-sm">Unable to load recent Payroll Runs.</p> : history === null ? <p className="p-4 text-sm text-text-secondary">Loading recent runs…</p> : recent.length ? <DataTable density="compact" columns={[
      { key: "period", header: "Period", render: item => <strong>{new Intl.DateTimeFormat("en-MY", {month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(`${item.period_start}T00:00:00Z`))}</strong> },
      { key: "status", header: "Status", render: item => <Badge tone={["finalized","paid","ready"].includes(item.status) ? "success" : "neutral"}>{label(item.status)}</Badge> },
      { key: "net", header: "Net Pay", align: "right", render: item => item.net_pay == null ? "—" : money(item.net_pay) },
      { key: "action", header: "Action", render: item => <RecordViewAction label={`View ${item.period_start.slice(0, 7)} Payroll revision ${item.revision}`} onClick={() => onOpenRun(["finalized","paid"].includes(item.status) ? 2 : 0, {legal_entity_id:entityId,period_start:item.period_start}, item.run_id)} /> },
    ]} rows={recent} getRowKey={item => item.run_id} /> : <p className="p-4 text-sm text-text-secondary">No previous runs for this Legal Entity.</p>}</Card>
  </div>;
}

function SettingsTab({ data, permissions = {}, reload, entityId, onEntityChanged }) {

  const [schedules, setSchedules] = useState(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const canManageComponents = permissions.configure && data.settings_authority?.components === true;
  const canManageHolidays = permissions.configure_holidays && data.settings_authority?.holidays === true;
  const [mode, setMode] = useState("rules");
  const [adding, setAdding] = useState(false);
  const [editingHolidayId, setEditingHolidayId] = useState("");
  const [selectedComponentId, setSelectedComponentId] = useState("");
  const [editingComponent, setEditingComponent] = useState(false);
  const [componentEditDraft, setComponentEditDraft] = useState(null);
  const [componentHistory, setComponentHistory] = useState(null);
  const [selectedHolidayId, setSelectedHolidayId] = useState("");
  const [holidayApplicability, setHolidayApplicability] = useState(null);
  const [holidayHistory, setHolidayHistory] = useState(null);
  const [draft, setDraft] = useState({ code: "", name: "", type: "allowance", epf: "undetermined", socso: "undetermined", eis: "undetermined", pcb: "undetermined", midPeriodPolicy: "",
    date: today(), scope: "national", stateCode: "", outletId: "", sourceNote: "", reason: "", active: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!selectedComponentId) { setComponentHistory(null); return; }
    let active = true;
    setComponentHistory(null);
    payrollService.readComponentHistory(selectedComponentId)
      .then((history) => { if (active) setComponentHistory(history); })
      .catch(() => { if (active) setComponentHistory({ error: true }); });
    return () => { active = false; };
  }, [selectedComponentId]);
  useEffect(() => {
    if (!selectedHolidayId) { setHolidayApplicability(null); setHolidayHistory(null); return; }
    let active = true;
    setHolidayApplicability(null); setHolidayHistory(null);
    Promise.all([payrollService.readHolidayApplicability(selectedHolidayId), payrollService.readHolidayHistory(selectedHolidayId)])
      .then(([applicability, history]) => { if (active) { setHolidayApplicability(applicability); setHolidayHistory(history); } })
      .catch(() => { if (active) { setHolidayApplicability({ error: true }); setHolidayHistory({ error: true }); } });
    return () => { active = false; };
  }, [selectedHolidayId]);
  const patch = (key, value) => setDraft((previous) => ({ ...previous, [key]: value }));
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (mode === "components") {
        const code = draft.code.trim() || draft.name.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "");
        await payrollService.createComponent({ ...draft, code: code || `component_${crypto.randomUUID().replaceAll("-", "")}` });
      }
      else if (editingHolidayId) await payrollService.updateHoliday({ ...draft, id: editingHolidayId });
      else await payrollService.addHoliday(draft);
      await reload();
      setDraft((previous) => ({ ...previous, code: "", name: "", sourceNote: "", reason: "" }));
      setAdding(false); setEditingHolidayId("");
      if (mode === "holidays") setSelectedHolidayId("");
    } catch (cause) { setError(cause.message || "Unable to save setting."); }
    finally { setBusy(false); }
  };
  const selectedHoliday = (data.holidays || []).find((item) => item.id === selectedHolidayId);
  const beginHolidayEdit = (item) => {
    setDraft((previous) => ({ ...previous, date: item.holiday_date, name: item.name, scope: item.scope,
      stateCode: item.state_code || "", outletId: item.outlet_id || "", sourceNote: item.source_note,
      active: item.is_active, reason: "" }));
    setEditingHolidayId(item.id); setAdding(true); setError("");
  };
  const components = data.components || [];
  const selectedComponent = components.find((item) => item.id === selectedComponentId);
  const beginComponentEdit = () => {
    if (!selectedComponent) return;
    setComponentEditDraft({ id: selectedComponent.id, name: selectedComponent.name,
      midPeriodPolicy: selectedComponent.mid_period_policy || "",
      epf: selectedComponent.epf_treatment, socso: selectedComponent.socso_treatment,
      eis: selectedComponent.eis_treatment, pcb: selectedComponent.pcb_treatment,
      active: selectedComponent.is_active, sourceNote: "", reason: "" });
    setError(""); setEditingComponent(true);
  };
  const saveComponentEdit = async () => {
    setBusy(true); setError("");
    try {
      await payrollService.updateComponent(componentEditDraft);
      await reload();
      setEditingComponent(false);
      setComponentHistory(await payrollService.readComponentHistory(componentEditDraft.id));
    } catch (cause) { setError(cause.message || "Unable to update Pay Component."); }
    finally { setBusy(false); }
  };
  const undetermined = (item) => !payComponentIsConfigured(item) || !item.mid_period_policy;
  return <div className="space-y-4">
    <AdminFilterToolbar compact ariaLabel="Payroll settings context" outlet={<SelectField label="Legal Entity" value={entityId} onChange={onEntityChanged} options={(data.legal_entities || []).map(item=>({value:item.id,label:item.display_name || item.name}))} />} />
    <AdminUnderlineTabs value={mode} onChange={(value) => { setMode(value); setAdding(false); setError(""); }}
      tabs={[["rules", "Statutory & Pay Rules"], ["holidays", "Public Holidays"], ["components", "Pay Components"]].map(([value, text]) => ({ value, label: text }))} ariaLabel="Payroll settings" />
    {mode === "rules" ? <div className="space-y-4"><Card className="p-5"><h3 className="text-lg font-bold">Statutory & Pay Rules</h3><p className="mt-1 text-sm text-text-secondary">Current calculation methods. Each run retains the applicable versions and source evidence.</p>
      <div className="mt-4 divide-y divide-border">{[["EPF", "Automatic", "Automatic calculation · employee category required"], ["SOCSO", "Automatic", "Automatic calculation · employee category required"], ["EIS", "Automatic", "Automatic calculation · employee category required"], ["PCB / MTD", "Manual confirmation", "Confirmed by an authorized Admin per employee and pay period"]].map(([name, method, note]) =>
        <div key={name} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><strong>{name}</strong><small className="block text-text-secondary">{note}</small></div><Badge tone={method === "Automatic" ? "success" : "warning"}>{method}</Badge></div>)}</div></Card>
      <button className="font-semibold text-primary" onClick={async()=>{ setScheduleOpen(true);setScheduleError("");try {setSchedules(await payrollService.readStatutorySchedules());}catch(e){setScheduleError(e.message);} }}>View Calculation Basis / Schedule</button>
      <PayrollPayRulesPanel canManage={permissions.configure} /></div>
      : mode === "components" ? <Card className="overflow-hidden"><div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4"><div><h3 className="text-lg font-bold">Allowances & Deductions</h3><p className="text-sm text-text-secondary">Statutory wage treatment must be explicit before a run is ready.</p></div>
        {canManageComponents && <button className="btn-primary" type="button" onClick={() => { setEditingHolidayId(""); setAdding(true); }}><Plus size={16} /> Add Component</button>}</div>
        {components.length ? <DataTable density="compact" columns={[
          { key: "name", header: "Component", render: (item) => <strong>{item.name}</strong> },
          { key: "type", header: "Type", render: (item) => label(item.component_type) },
          ...["epf", "socso", "eis", "pcb"].map((scheme) => ({ key: scheme, header: scheme.toUpperCase(), render: (item) => {
            const value = item[`${scheme}_treatment`]; const Icon = value === "included" ? Check : value === "excluded" ? Minus : TriangleAlert;
            return <InfoTooltip label={`${scheme.toUpperCase()} wage base: ${value === "included" ? "Included" : value === "excluded" ? "Excluded" : "Setup required"}`}><Icon size={16} aria-hidden="true" className={value === "included" ? "text-emerald-700" : value === "excluded" ? "text-text-secondary" : "text-amber-700"} /></InfoTooltip>;
          } })),
          { key: "status", header: "Status", render: (item) => <Badge tone={!item.is_active ? "neutral" : undetermined(item) ? "warning" : "success"}>{!item.is_active ? "Inactive" : undetermined(item) ? "Setup Required" : "Active"}</Badge> },
          { key: "actions", header: "Actions", render: (item) => <RecordViewAction label={`View ${item.name} pay component`} onClick={() => setSelectedComponentId(item.id)} /> },
        ]} rows={components} getRowKey={(item) => item.id} onRowClick={(item) => { setSelectedComponentId(item.id); setEditingComponent(false); }} /> : <p className="p-6 text-sm text-text-secondary">No pay components configured.</p>}</Card>
      : <div className="space-y-4"><PayrollAnnualHolidays data={data} canManage={canManageHolidays} canPublish={permissions.publish_holidays} selectedCompany={entityId} onCompanyChanged={onEntityChanged} onChanged={reload}
        onAddHoliday={() => { setEditingHolidayId(""); setAdding(true); }} onViewHoliday={setSelectedHolidayId} />
        <PayrollPhPolicy entities={data.legal_entities || []} canManage={permissions.configure && data.settings_authority?.components && data.settings_authority?.ph_default} selectedCompany={entityId} onCompanyChanged={onEntityChanged} onChanged={reload} /></div>}
    {adding && <Modal title={mode === "components" ? "Add Pay Component" : editingHolidayId ? "Edit Public Holiday" : "Add Public Holiday"} size="lg" onClose={() => !busy && setAdding(false)} footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={() => setAdding(false)}>Cancel</button><button className="btn-primary" type="button" disabled={busy || !draft.name || (mode === "components" ? ["epf", "socso", "eis", "pcb"].some((key) => draft[key] === "undetermined") : !draft.sourceNote || (editingHolidayId && !draft.reason) || (draft.scope === "state" && !draft.stateCode) || (draft.scope === "outlet" && !draft.outletId))} onClick={save}>{busy ? "Saving…" : mode === "components" ? "Add Component" : editingHolidayId ? "Save Changes" : "Add Holiday"}</button></>}>
      {mode === "components" ? <div className="grid gap-3 sm:grid-cols-2">
        <h3 className="sm:col-span-2 text-sm font-bold">Basic Information</h3>
        <AdminFormField label="Name"><input className="control" value={draft.name} onChange={(event) => patch("name", event.target.value)} /></AdminFormField>
        <SelectField label="Type" value={draft.type} onChange={(value) => patch("type", value)} options={["earning", "allowance", "deduction", "reimbursement"].map((value) => ({ value, label: label(value) }))} />
        <div className="sm:col-span-2"><h3 className="text-sm font-bold">Statutory Wage Treatment</h3><p className="text-xs text-text-secondary">Included means this component forms part of the scheme's wage base, not that the employee participates. Resolve all four treatments before use.</p></div>
        {["epf", "socso", "eis", "pcb"].map((key) => <WageTreatment key={key} scheme={key} value={draft[key]} onChange={(value) => patch(key, value)} />)}
        <div className="sm:col-span-2"><ComponentPeriodPolicy value={draft.midPeriodPolicy} onChange={value => patch("midPeriodPolicy", value)} /></div>
        <ToggleField label="Available for use" checked={draft.active} onChange={(value) => patch("active", value)} />
        <AdminFormField label="Remark (Optional)"><input className="control" value={draft.reason} onChange={(event) => patch("reason", event.target.value)} /></AdminFormField>
        </div>
        : <div className="grid gap-3 sm:grid-cols-2">
          <DatePickerField label="Date" required value={draft.date} onChange={(value) => patch("date", value)} />
          <AdminFormField label="Holiday Name"><input className="control" value={draft.name} onChange={(event) => patch("name", event.target.value)} /></AdminFormField>
          <SelectField label="Scope" value={draft.scope} onChange={(value) => patch("scope", value)} options={[{ value: "national", label: "National" }, { value: "state", label: "State" }, { value: "outlet", label: "Outlet override" }]} />
          {draft.scope === "state" && <SelectField label="State" value={draft.stateCode} onChange={(value) => patch("stateCode", value)} options={[{ value: "", label: "Select state" }, ...MALAYSIA_STATES.map(([value, name]) => ({ value, label: name }))]} />}
          {draft.scope === "outlet" && <SelectField label="Outlet" value={draft.outletId} onChange={(value) => patch("outletId", value)} options={[{ value: "", label: "Select outlet" }, ...(data.outlets || []).map((outlet) => ({ value: outlet.id, label: outlet.name }))]} />}
          <AdminFormField label="Source"><input className="control" value={draft.sourceNote} onChange={(event) => patch("sourceNote", event.target.value)} placeholder="Gazette / approved calendar" /></AdminFormField>
          <div className="sm:col-span-2 rounded-xl bg-surface-muted p-3 text-sm text-text-secondary">Applies to {draft.scope === "national" ? "Malaysia workplaces" : draft.scope === "state" ? malaysiaStateName(draft.stateCode) || "the selected state" : data.outlets?.find((outlet) => outlet.id === draft.outletId)?.name || "the selected outlet"}. Payroll resolves each employee's workplace on the holiday date.</div>
          {editingHolidayId && <><ToggleField label="Active" checked={draft.active} onChange={(checked) => patch("active", checked)} />
            <AdminFormField label="Edit reason" required><input className="control" value={draft.reason} onChange={(event) => patch("reason", event.target.value)} /></AdminFormField></>}</div>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    </Modal>}
    {selectedHoliday && !adding && <Modal title={selectedHoliday.name} description={`${selectedHoliday.holiday_date} · Public Holiday`} onClose={() => setSelectedHolidayId("")}
      footer={<><button className="btn-secondary" type="button" onClick={() => setSelectedHolidayId("")}>Close</button>{canManageHolidays && holidayHistory?.editable && <button className="btn-primary" type="button" onClick={() => beginHolidayEdit(selectedHoliday)}>Edit Holiday</button>}</>}>
      {selectedHoliday && <div className="space-y-5 text-sm"><section><h3 className="font-bold">Applicability</h3><p className="mt-1 text-text-secondary">{selectedHoliday.scope === "national" ? "National · Malaysia" : selectedHoliday.scope === "state" ? `State · ${malaysiaStateName(selectedHoliday.state_code)}` : "Outlet override"}</p>
        {selectedHoliday.legal_entity_id && <p className="mt-2 text-amber-700">Historical Legal Entity override: {entityName(data.legal_entities || [], selectedHoliday.legal_entity_id)}</p>}
        <p className="mt-2 font-semibold">Affected outlets in your access</p><p className="text-text-secondary">{holidayApplicability?.error ? "Unable to load applicability." : holidayApplicability ? holidayApplicability.outlets?.map((outlet) => outlet.name).join(", ") || "None resolved; confirm Outlet state where applicable." : "Resolving…"}</p>
        <p className="mt-2 font-semibold">Linked Legal Entities</p><p className="text-text-secondary">{holidayApplicability?.error ? "Unable to load applicability." : holidayApplicability ? holidayApplicability.legal_entities?.map((entity) => entity.name).join(", ") || "No current employee workplace link in your access." : "Resolving…"}</p>
        <p className="mt-2 text-xs text-text-muted">Current workplace links are indicative; each Payroll shift uses its pinned date-effective evidence.</p></section>
        <section><h3 className="font-bold">Evidence & History</h3><p className="mt-1 text-text-secondary">{selectedHoliday.source_note}</p><p className="mt-2 text-xs text-text-muted">Created {selectedHoliday.created_at?.slice(0, 10)} · {selectedHoliday.is_active ? "Active" : "Inactive"}</p>
          {holidayHistory?.events?.map((event) => <p key={event.id} className="border-t border-border py-2 text-text-secondary">{label(event.event_type)} · {event.occurred_at?.slice(0, 16).replace("T", " ")} · {event.actor_name}{event.reason ? ` · ${event.reason}` : ""}</p>)}
          {holidayHistory?.editable === false && <p className="mt-2 text-text-muted">Historical or consumed holiday evidence is read-only.</p>}</section></div>}
    </Modal>}
    {!adding && error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    {selectedComponent && !editingComponent && <Modal title={selectedComponent.name} description={`${label(selectedComponent.component_type)} · ${selectedComponent.is_active ? "Active" : "Inactive"}`}
      onClose={() => { setSelectedComponentId(""); setEditingComponent(false); }}
      footer={<><button className="btn-secondary" type="button" onClick={() => setSelectedComponentId("")}>Close</button>{canManageComponents && <button className="btn-primary" type="button" onClick={beginComponentEdit}>{undetermined(selectedComponent) ? "Complete Setup" : "Edit Component"}</button>}</>}>
      {selectedComponent && <div className="space-y-5 text-sm">
        <section><h3 className="font-bold">Recurring mid-period treatment</h3><p className="mt-1 text-text-secondary">{componentPeriodPolicies.find(p => p.value === selectedComponent.mid_period_policy)?.label || "Setup Required · choose a component policy before recurring Payroll use"}</p></section>
        <section><h3 className="font-bold">Statutory Treatment</h3><div className="mt-2 divide-y divide-border rounded-xl border border-border">{["epf", "socso", "eis", "pcb"].map((scheme) => <div key={scheme} className="flex justify-between px-3 py-2"><span>{scheme.toUpperCase()}</span><Badge tone={selectedComponent[`${scheme}_treatment`] === "undetermined" ? "warning" : "neutral"}>{selectedComponent[`${scheme}_treatment`] === "undetermined" ? "Not configured" : label(selectedComponent[`${scheme}_treatment`])}</Badge></div>)}</div></section>
        <details><summary className="cursor-pointer text-text-secondary">History</summary><p className="mt-1 text-text-secondary">Created {selectedComponent.created_at?.slice(0, 10) || "—"}.</p>
          {Array.isArray(componentHistory) ? <div className="mt-2 divide-y divide-border">{componentHistory.map((event, index) => <div key={`${event.occurred_at}-${index}`} className="py-2"><strong>{label(event.event_type)}</strong><span className="ml-2 text-text-muted">{event.occurred_at?.slice(0, 16).replace("T", " ")} · {event.actor_name}</span><p className="text-text-secondary">{event.reason || event.details?.source || "—"}</p></div>)}</div> : <p className="mt-2 text-text-secondary">{componentHistory?.error ? "History could not be loaded." : "Loading history…"}</p>}</details>
      </div>}
    </Modal>}
    {editingComponent && componentEditDraft && <Modal title={`Edit ${selectedComponent?.name || "Pay Component"}`} description="Changes are audited. A component used by finalized Payroll cannot change its name or wage treatment; create a successor component instead." size="lg" onClose={() => !busy && setEditingComponent(false)}
      footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={() => setEditingComponent(false)}>Cancel</button><button className="btn-primary" type="button" disabled={busy || !componentEditDraft.name.trim() || ["epf", "socso", "eis", "pcb"].some((key) => componentEditDraft[key] === "undetermined")} onClick={saveComponentEdit}>{busy ? "Saving…" : "Save Changes"}</button></>}>
      <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2"><AdminFormField label="Name" required><input className="control" value={componentEditDraft.name} onChange={(event) => setComponentEditDraft((current) => ({ ...current, name: event.target.value }))} /></AdminFormField><AdminFormField label="Type"><p className="control flex items-center bg-surface-muted text-text-secondary">{label(selectedComponent?.component_type)}</p></AdminFormField></div>
        <div><h3 className="mb-1 text-sm font-bold">Statutory Wage Treatment</h3><p className="mb-3 text-xs text-text-secondary">Included means this component forms part of the scheme's wage base, not that the employee participates. Resolve all four treatments before use.</p><div className="grid gap-3 sm:grid-cols-2">{["epf", "socso", "eis", "pcb"].map((scheme) => <WageTreatment key={scheme} scheme={scheme} value={componentEditDraft[scheme]} onChange={(value) => setComponentEditDraft((current) => ({ ...current, [scheme]: value }))} />)}</div></div>
        <ToggleField label="Available for use" checked={componentEditDraft.active} onChange={(checked) => setComponentEditDraft((current) => ({ ...current, active: checked }))} />
        <ComponentPeriodPolicy value={componentEditDraft.midPeriodPolicy} onChange={value => setComponentEditDraft(current => ({ ...current, midPeriodPolicy: value }))} />
        <p className="text-xs text-text-secondary">Unavailable components cannot be newly assigned. Historical Payroll evidence is retained.</p>
        <AdminFormField label="Remark (Optional)"><input className="control" value={componentEditDraft.reason} onChange={(event) => setComponentEditDraft((current) => ({ ...current, reason: event.target.value }))} /></AdminFormField>
        {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
      </div>
    </Modal>}
    {scheduleOpen && <Modal title="Calculation Basis / Schedule" size="xl" onClose={()=>setScheduleOpen(false)} footer={<button className="btn-secondary" onClick={()=>setScheduleOpen(false)}>Close</button>}>
      <p className="mb-4 text-sm text-text-secondary">Canonical schedule versions active today. Historical Runs retain the version actually used.</p>
      {scheduleError ? <p role="alert">{scheduleError}</p> : schedules === null ? <p>Loading schedules…</p> : <div className="divide-y divide-border">{schedules.filter(s=>s.effective_from<=today() && (!s.effective_to || s.effective_to>=today())).map(s=><section key={s.id} className="py-3 text-sm"><h3 className="font-bold">{s.scheme.toUpperCase()} · {label(s.category)}</h3><p>{s.source_version} · effective {s.effective_from}</p><a className="text-primary underline" href={s.source_url} target="_blank" rel="noreferrer">Official schedule source</a></section>)}</div>}
    </Modal>}
  </div>;
}

export default function PayrollPage({ auth }) {
  const target = useAdminLocation()?.query || {};
  const appliedTarget = useRef(null);
  const initialRunId = useRef(target.run);
  const initialRunEntry = useRef(null);
  const [tab, setTab] = useState(target.run ? "runs" : "overview");
  const [entityId, setEntityId] = useState(target.company || "");
  const [month, setMonth] = useState(/^\d{4}-(0[1-9]|1[0-2])$/.test(target.period || "") ? target.period : currentMonth());
  const [runStep, setRunStep] = useState(0);
  const [openRunId, setOpenRunId] = useState(target.run || "");

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const canView = hasPermission(auth, "payroll.view");
  const permissions = payrollCapabilities(code => hasPermission(auth, code));
  const canFinalize = hasPermission(auth, "payroll.finalize");
  const reload = useCallback(async () => {
    setLoading(true); setError("");
    try { const result = await payrollService.read(); setData(result); setEntityId((value) => result.legal_entities?.some(entity => entity.id === value) ? value : result.legal_entities?.[0]?.id || ""); }
    catch (cause) { setError(cause.message || "Unable to load Payroll."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    if (!canView) { setLoading(false); return; }
    const runId = initialRunId.current;
    if (!initialRunEntry.current && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(runId || "")) {
      initialRunEntry.current = { runId, response: payrollService.readRunEntry(runId).catch(() => null) };
      initialRunId.current = null;
    }
    reload();
  }, [canView, reload]);
  useEffect(() => {
    if (!target.company) { appliedTarget.current = null; return; }
    if (!data) return;
    const targetKey = JSON.stringify([target.company, target.period, target.run]);
    if (appliedTarget.current === targetKey) return;
    if (!data.legal_entities?.some(entity=>entity.id===target.company)) return;
    appliedTarget.current = targetKey;
    setEntityId(target.company);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(target.period || "")) setMonth(target.period);
    const targetPeriod = data.periods?.find(period=>period.legal_entity_id===target.company && period.period_start?.slice(0,7)===target.period);
    if (targetPeriod?.runs?.some(run=>run.id===target.run)) { setOpenRunId(target.run); setTab("runs"); setRunStep(0); }
  }, [data, target.company, target.period, target.run]);
  const period = useMemo(() => (data?.periods || []).find((item) => item.legal_entity_id === entityId && item.period_start?.slice(0, 7) === month), [data, entityId, month]);
  const activeRun = useMemo(() => (period?.runs || []).find((item) => item.id === openRunId)
    || (period?.runs || []).find((item) => ["draft", "review_required", "ready"].includes(item.status))
    || [...(period?.runs || [])].sort((a, b) => Number(b.revision) - Number(a.revision))[0], [period, openRunId]);
  const runRead = usePayrollRunRead(activeRun, data, tab === "overview" || (tab === "runs" && Boolean(openRunId)), permissions.recalculate,
    tab === "runs" && Boolean(openRunId) && runStep === 0 && permissions.prepare, initialRunEntry);
  const readiness = activeRun?.id && runRead.data?.readiness
    ? {...runRead.data.readiness, runId:activeRun.id} : runRead.error ? {runId:activeRun?.id,error:true} : null;
  const changeEntity = value => {
    if (!data?.legal_entities?.some(entity => entity.id === value)) return;
    setEntityId(value); setOpenRunId("");
  };
  const openRun = (step = 0, targetPeriod, runId) => {
    if (targetPeriod) { setEntityId(targetPeriod.legal_entity_id); setMonth(targetPeriod.period_start.slice(0, 7)); }
    setOpenRunId(runId || activeRun?.id || "new"); setRunStep(step); setTab("runs");
  };
  return <div className="space-y-4">
    <PageHeader section="People" title="Payroll Control Center" description="Prepare, review and finalize each pay period with clear evidence and resolution steps." />
    {!canView ? <Card className="p-8 text-center text-sm text-text-secondary">Payroll permission is required. Employee access alone does not reveal compensation.</Card>
      : loading && !data ? <Card className="p-8 text-center text-sm text-text-secondary">Loading Payroll...</Card>
        : error && !data ? <Card className="p-8 text-sm font-semibold text-rose-700" role="alert">{error}<button className="btn-secondary ml-3" type="button" onClick={reload}>Retry</button></Card>
          : <>{error && <p role="alert" className="text-rose-700">{error}<button className="btn-secondary ml-3" type="button" onClick={reload}>Retry</button></p>}<AdminUnderlineTabs ariaLabel="Payroll sections" value={tab} onChange={key => { if (key === "runs") setOpenRunId(""); setTab(key); }}
            tabs={[["overview","Overview"],["employees","Payroll Profiles"],["runs","Payroll Runs"],["settings","Settings"]].map(([value,text]) => ({value,label:text}))} />
          {tab === "overview" && <AdminFilterToolbar compact ariaLabel="Payroll context"
            outlet={<SelectField label="Legal Entity" value={entityId} onChange={changeEntity} options={(data.legal_entities || []).map((item) => ({ value: item.id, label: item.display_name || item.name }))} />}
            period={<MonthPickerField label="Pay Period" value={month} onChange={(value) => { setMonth(value); setOpenRunId(""); }} />} />}
          {tab === "overview" && <Overview data={data} permissions={permissions} canEditEmployee={canEdit(auth, "employees")} entityId={entityId} month={month} run={activeRun} readiness={readiness?.runId === activeRun?.id ? readiness : null} onOpenRun={openRun} onOpenEmployees={() => setTab("employees")} runRead={runRead} />}
          {tab === "employees" && <ProfilesTab data={data} permissions={permissions} reload={reload} entityId={entityId} onEntityChanged={changeEntity} />}
          {tab === "runs" && <RunsTab data={data} permissions={permissions} canViewLeave={hasPermission(auth, "crew_leave.view")} canReviewLeave={hasPermission(auth, "crew_leave.review")} canEditEmployee={canEdit(auth, "employees")} canFinalize={canFinalize} reload={reload} entityId={entityId} setEntityId={changeEntity} month={month} setMonth={setMonth} step={runStep} setStep={setRunStep} openRunId={openRunId} setOpenRunId={setOpenRunId} readiness={readiness} runRead={runRead} />}
          {tab === "settings" && <SettingsTab data={data} permissions={permissions} reload={reload} entityId={entityId} onEntityChanged={changeEntity} />}
        </>}
  </div>;
}
