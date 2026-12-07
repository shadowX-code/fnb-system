import PayrollTimeEvidenceCell from "./PayrollTimeEvidenceCell.jsx";
import PayrollPhStatutory from "./PayrollPhStatutory.jsx";
import FoundationForm from "./PayrollCompensationForm.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Card from "../../../components/ui/Card.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import AdminFormField from "../../../components/forms/AdminFormField.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import PayrollEmployeeBankInfo from "./PayrollEmployeeBankInfo.jsx";
import { useEmployeeBankRead } from "./useEmployeeBankRead.js";
import { payrollService } from "../../../services/payrollService.js";
import PayrollPayableTimeReview from "./PayrollPayableTimeReview.jsx";
import PayrollMonthlyBasicBreakdown, { PayrollRecurringBreakdown } from "./PayrollMonthlyBasicBreakdown.jsx";
import PayrollPayslipAction from './PayrollPayslipAction.jsx';
import RecordViewAction from "../../../components/ui/RecordViewAction.jsx";
import { canonicalPathForRoute } from '../../../app/routeOwnership.js';
import { statutorySchemes, statutoryName, statutoryReviewSummary } from "./payrollStatutoryLabels.js";
import { statutorySchemeLabel } from "./PayrollStatutorySetup.jsx";
import { PayrollDeductionAuthorization, deductionSaveReason, deductionTypeLabel, manualDeductionComponent, operatorAdvance, payrollComponentReason, usePayrollDeductionAuthorization } from "./PayrollDeductionFields.jsx";
import { payComponentIsConfigured, payrollEmployeeResult, payrollReviewRows, payrollIssueLabel, payrollStatutoryCell, payrollTimeNeedsReview, payrollConfirmedUnpaidEvidence } from "./payrollRunPresentation.js";

const money = (value) => value == null ? "—" : new Intl.NumberFormat("en-MY", {
  style: "currency", currency: "MYR", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value));
const periodEnd = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const human = (value) => String(value || "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const hours = (minutes) => minutes == null ? "—" : `${(Number(minutes) / 60).toFixed(2)} h`;
const signedMoney = (amount) => `${amount < 0 ? "−" : "+"}${money(Math.abs(amount))}`;
const signedAdjustments = (items) => signedMoney(items.reduce((sum, item) => sum + Number(item.amount) * (item.component_type === "deduction" ? -1 : 1), 0));

export default function PayrollRunEmployeesPanel({ run, data, entityId, month, permissions = {}, canViewLeave = false, canReviewLeave = false, canEditEmployee = false, bankRead, onChanged, focusEmployeeId = "", stage = "prepare", onSnapshot, runRead }) {
  const [unpaidLeave, setUnpaidLeave] = useState(null);
  const [evidence, setEvidence] = useState(() => runRead?.data ? { ...runRead.data, scope: `${run.id}:${entityId}:${month}` } : null);
  const [error, setError] = useState("");
  const [calculationFailures, setCalculationFailures] = useState({});
  const [busy, setBusy] = useState(false);
  const [employeeId, setEmployeeId] = useState("");
  const [reviewHours, setReviewHours] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailRevision, setDetailRevision] = useState(0);
  const [returningFromSave, setReturningFromSave] = useState(false);
  const [showPh, setShowPh] = useState(false);
  const savedTime = useRef(false);
  const [paySetup, setPaySetup] = useState(null);
  const [pcbDraft, setPcbDraft] = useState(null);
  const [adjustment, setAdjustment] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [basisFilter, setBasisFilter] = useState("all");
  const [workplaceFilter, setWorkplaceFilter] = useState("all");
  const [search, setSearch] = useState("");
  const requests = useRef(0);
  const syncButton = useRef(null);
  const scope = `${run.id}:${entityId}:${month}`;
  const usesSummary = runRead?.data?.summary === true;
  const detailKey = `${scope}:${employeeId}:${reviewHours}`;
  const detailFingerprint = reviewHours ? undefined : runRead?.data?.fingerprints?.[employeeId];
  useEffect(() => () => runRead?.setTimeReviewActive?.(false), [scope, runRead?.setTimeReviewActive]);
  const load = useCallback(async () => {
    const request = ++requests.current;
    if (runRead) {
      if (runRead.data) setEvidence({...runRead.data, scope});
      return runRead.data?.time;
    }
    try {
      const [time, calculation, statutory, pcb, preparation] = await Promise.all([
        payrollService.readTime(entityId, `${month}-01`, periodEnd(month)),
        payrollService.readCalculation(run.id),
        payrollService.readStatutory(run.id), payrollService.readPcb(run.id),
        payrollService.readPreparation(run.id),
      ]);
      if (requests.current !== request) return;
      setEvidence({ scope, time, calculation, statutory, pcb, preparation }); setError("");
      return time;
    } catch (cause) { if (requests.current === request) setError(cause.message || "Unable to load employee payroll evidence."); throw cause; }
  }, [entityId, month, run.id, runRead?.data]);
  useEffect(() => { setEvidence(runRead?.data ? {...runRead.data, scope} : null); setEmployeeId(""); setReviewHours(false); setDetail(null); setReturningFromSave(false); setPaySetup(null); setCalculationFailures({}); }, [scope]);
  useEffect(() => { if (!reviewHours && (!runRead || runRead.data)) load().catch(() => {}); return () => { ++requests.current; }; }, [load, reviewHours]);
  useEffect(() => { if (focusEmployeeId) setEmployeeId(focusEmployeeId); }, [focusEmployeeId]);
  useEffect(() => { setShowPh(false); }, [scope,employeeId]);
  useEffect(() => {
    if (!usesSummary || !employeeId) { setDetail(null); return; }
    if (returningFromSave) return;
    let active = true;
    payrollService.readRunEmployeeEvidence(run.id,employeeId,reviewHours)
      .then(data => { if (active) setDetail({key:detailKey,revision:detailRevision,fingerprint:detailFingerprint,data}); })
      .catch(error => { if (active) setDetail({key:detailKey,revision:detailRevision,error}); });
    return () => { active = false; };
  }, [usesSummary, run.id, employeeId, reviewHours, detailKey, detailFingerprint, detailRevision, returningFromSave]);
  const rows = useMemo(() => (evidence?.scope === scope ? payrollReviewRows(evidence) : []).map((member) => {
    const employee = (data.employees || []).find((item) => item.id === member.employee_id)
      || { id: member.employee_id, name: evidence?.calculation?.results?.find((item) => item.employee_id === member.employee_id)?.employee_name || "Employee", employee_code: "" };
    const profile = (data.profiles || []).find((item) => item.employee_id === employee.id);
    const time = (evidence?.time || []).filter((item) => item.employee_id === employee.id);
    const calculation = evidence?.calculation?.results?.find((item) => item.employee_id === employee.id);
    const statutory = evidence?.statutory?.results?.find((item) => item.employee_id === employee.id);
    const pcb = evidence?.pcb?.results?.find(item => item.employee_id === employee.id);
    const preparation = evidence?.preparation?.results?.find((item) => item.employee_id === employee.id);
    const periodAssignment = preparation?.employment?.identity;
    const projection = preparation?.projection;
    const adjustments = (evidence?.calculation?.adjustments || []).filter((item) => item.employee_id === employee.id);
    const periodPay = projection?.inputs?.compensation_start?.id ? projection.inputs.compensation_start : projection?.inputs?.compensation_end;
    const employerPayRequired = projection?.issues?.includes("legal_employer_change_requires_review");
    const pay = periodPay?.id && !employerPayRequired ? periodPay : null;
    const recordedAttendance = preparation?.recorded_attendance ?? time.filter(item => item.status === "attendance_only").length;
    const approvedMinutes = preparation?.approved_minutes ?? time.filter(item => item.review_state?.state !== "ph_review")
      .reduce((sum,item) => sum + Number(item.approved_minutes || 0),0);
    const timeRelevant = preparation?.time_relevant === true;
    const timeExceptionCount = preparation?.time_exception_count ?? time.filter(payrollTimeNeedsReview).length;
    const timeNeedsReview = timeExceptionCount > 0;
    const needsReview = member.needsReview;
    return { ...employee,
      // Current Employee is an identity fallback only; open-run assignment comes from People as-of evidence.
      workplace: periodAssignment?.workplace || "",
      position: periodAssignment?.position || "",
      employment_type: periodAssignment?.employment_type || "",
      legal_entity_id: periodAssignment?.legal_entity_id || null,
      profile, time, approvedMinutes, calculation, statutory, result: payrollEmployeeResult(calculation, statutory), pcb,
      adjustments, pay, preparation, projection, timeRelevant, timeNeedsReview, timeExceptionCount, needsReview, employerPayRequired, recordedAttendance };
  }), [data, entityId, evidence, month, scope]);
  useEffect(() => { if (evidence) onSnapshot?.({ runId: run.id, rows }); }, [evidence, rows, run.id, onSnapshot]);
  const localBanks = useEmployeeBankRead(run.id, rows.map(row => row.id), !bankRead);
  const bankAuthority = bankRead || localBanks;
  const bankFor = row => bankAuthority.forEmployee(row.id);
  const visible = rows.filter(row => (stage !== "review" || (
    (statusFilter === "all" || (statusFilter === "attention" ? row.needsReview : !row.needsReview))
    && (basisFilter === "all" || row.pay?.pay_basis === basisFilter)
    && (workplaceFilter === "all" || row.workplace === workplaceFilter)
    && `${row.name} ${row.employee_code || ""} ${row.workplace || ""}`.toLowerCase().includes(search.toLowerCase().trim()))))
    .sort((a, b) => Number(b.needsReview) - Number(a.needsReview) || a.name.localeCompare(b.name));
  const selectedSummary = rows.find((row) => row.id === employeeId);
  const employeeDetail = detail?.key === detailKey ? detail : null;
  const detailData = employeeDetail?.data;
  const reloadEmployeeEvidence = () => { setDetail(null); setDetailRevision(value => value + 1); };
  const selected = selectedSummary && detailData ? (() => {
    const preparation = detailData.preparation?.results?.[0];
    const projection = preparation?.projection;
    const stale = (row,summary) => row && (summary?.is_stale || employeeDetail.revision !== detailRevision ||
      employeeDetail.fingerprint !== detailFingerprint)
      ? {...row,is_stale:true} : row;
    const calculation = stale(detailData.calculation?.results?.[0],selectedSummary.calculation);
    const statutory = stale(detailData.statutory?.results?.[0],selectedSummary.statutory);
    const current = payrollReviewRows(detailData)[0];
    const timeExceptionCount = preparation?.time_exception_count ?? selectedSummary.timeExceptionCount;
    const employerPayRequired = projection?.issues?.includes('legal_employer_change_requires_review');
    const periodPay = projection?.inputs?.compensation_start?.id ? projection.inputs.compensation_start : projection?.inputs?.compensation_end;
    return {...selectedSummary, preparation, projection, calculation, statutory, timeExceptionCount,
      timeNeedsReview:timeExceptionCount > 0, needsReview:current?.needsReview || calculation?.is_stale || statutory?.is_stale,
      employerPayRequired, pay:periodPay?.id && !employerPayRequired ? periodPay : null,
      result:payrollEmployeeResult(calculation,statutory),time:detailData.time || [],
      pcb:detailData.pcb?.results?.[0],adjustments:detailData.calculation?.adjustments || []};
  })() : selectedSummary;
  const openAdjustment = (kind) => setAdjustment({ requestId: crypto.randomUUID(), kind, componentId: "", amount: "", reason: "" });
  const adjustmentComponent = (data.components || []).find((item) => item.id === adjustment?.componentId);
  const active = ["draft", "review_required"].includes(run.status);
  const showPcbEvidence = active || run.status === "ready";
  const adjustmentTitle = adjustment && `${human(adjustment.action || "add")} ${human(adjustment.kind)}`;
  const isDeduction = adjustment?.kind === "deduction";
  const authorization = usePayrollDeductionAuthorization({
    componentId: isDeduction && adjustment.action !== "remove" ? adjustmentComponent?.id : null,
    runId: run.id, employeeId: selected?.id, adjustmentId: adjustment?.adjustmentId, amount: adjustment?.amount,
  });
  const canConfirmAdvance = operatorAdvance(adjustmentComponent)
    && !authorization.loading && !authorization.error && !authorization.newEvidence;
  const adjustmentActions = (item) => active && permissions.adjust && <span className="ml-3 inline-flex gap-3">
    {["edit", "remove"].map(action => <button key={action} type="button" className="font-semibold text-primary" disabled={busy}
      onClick={() => setAdjustment({ requestId: crypto.randomUUID(), action, kind: ['deduction', 'reimbursement'].includes(item.component_type) ? item.component_type : 'earning',
        adjustmentId: item.id, componentId: item.component_id, amount: String(item.amount), reason: "" })}>{human(action)}</button>)}
  </span>;
  const financialLine = (line, index, detailed = false) => {
    const saved = selected.adjustments.find(item => item.id === line.source?.run_adjustment_id);
    return <div key={`${line.code}-${index}`} className="py-2"><div className="flex justify-between gap-3"><span>{line.code === "monthly_basic" && !line.presentation_model ? "Payable Basic Salary" : line.code === "other_authorized_deduction" ? "Other Deduction" : line.label}
      <small className="block text-text-secondary">{payrollConfirmedUnpaidEvidence(line) || (saved ? `This period adjustment · ${payrollComponentReason(saved.reason)}` : line.minutes != null ? `${hours(line.minutes)}${line.rate != null ? ` · ${money(line.rate)}/hour` : ""}${line.multiplier != null ? ` · ${line.multiplier}×` : ""}` : line.units ? line.units : line.kind === "deduction" && line.source?.recurring_period ? "Recurring deduction" : line.source?.effective_from ? `Effective ${line.source.effective_from}` : "Approved period evidence")}</small></span>
      <span className="shrink-0 text-right"><strong className="tabular-nums">{(selected.result.earningsAvailable || saved && line.kind === "deduction") ? line.amount == null ? payrollConfirmedUnpaidEvidence(line) ? "Amount pending" : "Review Required" : `${line.kind === "deduction" ? "−" : ""}${money(line.amount)}` : "Pending review"}</strong>
        {saved && adjustmentActions(saved)}</span></div>
      {selected.result.earningsAvailable && <PayrollMonthlyBasicBreakdown line={line} />}
      <PayrollRecurringBreakdown line={line} detailed={detailed} /></div>;
  };
  const refresh = async () => {
    if (runRead) {
      await runRead.refresh({ throwOnError: true });
      if (usesSummary) setDetailRevision(value => value + 1);
      return;
    }
    await load();
    await onChanged?.();
  };
  const updateCalculation = async id => {
    try {
      if (runRead?.recalculateEmployee) await runRead.recalculateEmployee(id);
      else await payrollService.recalculateEmployee(run.id, id);
      setCalculationFailures(previous => { const next = {...previous}; delete next[id]; return next; });
    } catch (cause) {
      setCalculationFailures(previous => ({...previous, [id]: cause.message || 'Unable to calculate Payroll.'}));
      throw cause;
    }
  };
  const calculationErrors = {...runRead?.calculationErrors, ...calculationFailures};
  const retryCalculation = async id => {
    setBusy(true);
    try {
      if (calculationFailures[id]) { await updateCalculation(id); await refresh(); }
      else { await runRead.retryCalculation(id); }
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };
  const unsynchronizedDays = runRead?.data?.readiness?.time?.unreconciled || 0;
  const synchronizationError = runRead?.timeSyncError;
  const evidenceReadError = runRead?.error || (!runRead && !evidence && error);
  const retryEvidence = async () => {
    setBusy(true); setError("");
    try {
      if (runRead && evidenceReadError) {
        await runRead.refresh({ skipAutomatic: true, throwOnError: true });
      } else if (unsynchronizedDays > 0 || synchronizationError) {
        if (runRead?.retryTimeSync) {
          await runRead.retryTimeSync();
        } else { await payrollService.prepareRunTime(run.id); await refresh(); }
      } else await refresh();
    } catch (cause) { setError(cause.message || "Unable to reconcile time evidence."); }
    finally { setBusy(false); }
  };
  const savePcb = async () => {
    setBusy(true); setError("");
    try { await payrollService.confirmPcb({ ...pcbDraft, runId: run.id, reason: pcbDraft.reason.trim() });
      setPcbDraft(null);
      if (runRead?.invalidateEmployee) runRead.invalidateEmployee(pcbDraft.employeeId);
      else await updateCalculation(pcbDraft.employeeId);
      await refresh(); }
    catch (cause) { await refresh(); setError(cause.message || "Unable to confirm PCB / MTD."); }
    finally { setBusy(false); }
  };
  const saveAdjustment = async () => {
    setBusy(true); setError("");
    try {
      const reason = deductionSaveReason(adjustment.reason, authorization, entityId);
      await payrollService.saveDraftAdjustment({ ...adjustment, runId: run.id, employeeId: selected.id, reason, authorizationId: authorization.choice?.id });
      setAdjustment(null);
      if (runRead?.invalidateEmployee) runRead.invalidateEmployee(selected.id);
      else await updateCalculation(selected.id);
      await refresh(); }
    catch (cause) { await refresh(); setError(cause.message || "Unable to save adjustment or refresh payroll. Review saved evidence and retry the failed calculation."); }
    finally { setBusy(false); }
  };
  const saveUnpaidLeave = async () => {
    setBusy(true); setError("");
    try {
      await payrollService.recordUnpaidLeave({ ...unpaidLeave, reason: unpaidLeave.reason.trim(), runId: run.id, employeeId: selected.id });
      setUnpaidLeave(null);
      if (runRead?.invalidateEmployee) runRead.invalidateEmployee(selected.id);
      else await updateCalculation(selected.id);
      await refresh();
    } catch (cause) {
      setError(cause.message || "Unable to record unpaid leave.");
    } finally { setBusy(false); }
  };
  const pendingAdjustments = kind => (selected?.adjustments || []).filter(item =>
    (kind === "deduction" ? item.component_type === "deduction" : item.component_type !== "deduction")
    && !selected.calculation?.lines?.some(line => line.source?.run_adjustment_id === item.id));
  const pendingAdjustmentLines = kind => pendingAdjustments(kind).map(item => <div key={item.id} className="flex justify-between gap-3 py-2">
    <span>{deductionTypeLabel((data.components || []).find(component => component.id === item.component_id)) || item.component_name}<small className="block text-text-secondary">Awaiting calculation · {payrollComponentReason(item.reason)}</small></span>
    <span className="shrink-0 text-right"><strong>{kind === "deduction" && "−"}{money(item.amount)}</strong>{adjustmentActions(item)}</span>
  </div>);
  const timeDecisionSaved = async result => {
    if (result?.row) {
      const currentTime = usesSummary ? detailData?.time || [] : evidence.time;
      const updated = currentTime.map(row => row.employee_id === result.row.employee_id && row.work_date === result.row.work_date ? result.row : row);
      const stale = data => data && {...data, results: data.results?.map(row => row.employee_id === selected.id ? {...row,is_stale:true} : row)};
      if (usesSummary) setDetail(previous => ({...previous,data:{...previous.data,time:updated,
        calculation:stale(previous.data.calculation),statutory:stale(previous.data.statutory)}}));
      else setEvidence(previous => ({...previous,time:updated,calculation:stale(previous.calculation),statutory:stale(previous.statutory)}));
      savedTime.current = true;
      runRead?.invalidateEmployee?.(selected.id);
      return updated.filter(row => row.employee_id === selected.id);
    }
    throw new Error('Unsupported decision response. Do not submit another decision; return to Employee Review to reload the saved evidence.');
  };
  const openTimeReview = () => { savedTime.current = false; runRead?.setTimeReviewActive?.(true); setReviewHours(true); };
  const closeTimeReview = () => {
    setReviewHours(false);
    const needsRefresh = runRead?.setTimeReviewActive?.(false);
    if (usesSummary && !savedTime.current && !needsRefresh) return;
    if (usesSummary) setReturningFromSave(true);
    (runRead ? runRead.refresh({throwOnError:true}) : updateCalculation(selected.id).then(refresh))
      .catch(cause => setError(cause.message)).finally(() => setReturningFromSave(false));
  };
  const openEvidenceSync = () => {
    setReviewHours(false);
    setEmployeeId("");
    runRead?.setTimeReviewActive?.(false);
    requestAnimationFrame(() => syncButton.current?.focus());
  };
  const statutoryCell = (row, scheme) => {
    const value = payrollStatutoryCell(row, scheme, { showPcbEvidence });
    return ['calculated', 'confirmed'].includes(value.state) ? <div className="whitespace-nowrap tabular-nums">
      <div>{scheme !== 'pcb' && 'EE '}{money(value.employee)}</div>
      {scheme !== 'pcb' && <small className="block text-text-secondary">ER {money(value.employer)}</small>}
      {value.state === 'confirmed' && <small className="block text-text-secondary">Confirmed</small>}
    </div> : value.state;
  };
  const reviewColumns = [
    { key: "employee", header: "Employee", sticky: true, render: row => <div className="min-w-28 max-w-48"><strong>{row.name}</strong><small className="block text-text-secondary">{row.workplace || "Workplace not set"}</small></div> },
    { key: "basis", header: "Pay Basis", render: row => row.pay ? human(row.pay.pay_basis) : "—" },
    { key: "basic", header: "Basic / Hours", render: row => row.pay?.pay_basis === "monthly" ? money(row.pay.basic_salary) : <span>{row.calculation?.basic_or_hours || "—"}<small className="block text-text-secondary">{row.pay ? `${money(row.pay.hourly_rate)} / hour` : "Pay setup required"}</small></span> },
    { key: "gross", header: "Gross", align: "right", render: row => <span className="tabular-nums">{money(row.result.gross)}</span> },
    ...statutorySchemes.map(scheme => ({key:scheme,header:scheme === "pcb" ? "PCB" : statutoryName(scheme),align:"right",render:row=>statutoryCell(row,scheme)})),
    { key: "deductions", header: "Deductions", align: "right", render: row => <span className="tabular-nums">{row.result.deductions == null ? "Pending" : money(row.result.deductions)}</span> },
    { key: "net", header: "Net Pay", align: "right", render: row => <strong className="tabular-nums">{row.result.net == null ? "Pending" : money(row.result.net)}</strong> },
    { key: "employer", header: "Employer Cost", align: "right", render: row => <span className="tabular-nums">{row.result.statutoryCurrent ? money(row.statutory.total_employer_cost) : 'Pending'}</span> },
    { key: "bank", header: "Bank", render: row => <PayrollEmployeeBankInfo result={bankFor(row)} employeeName={row.name} canEdit={canEditEmployee} onRetry={bankAuthority.refresh} /> },
    { key: "status", header: "Status", render: row => <Badge tone={row.needsReview ? "warning" : "success"}>{row.needsReview ? "Pending Review" : "Ready"}</Badge> },
    { key: "action", header: "Actions", width: "1%", className: "whitespace-nowrap", render: row => <div className="inline-flex items-center gap-2 whitespace-nowrap"><RecordViewAction label={`View Payroll for ${row.name}`} title="View Payroll" onClick={event => { event.stopPropagation(); setEmployeeId(row.id); }} /><PayrollPayslipAction runId={run.id} employeeId={row.id} draft /></div> },
  ];
  const columns = stage === "review" ? reviewColumns : [
    { key: "employee", header: "Employee", render: (row) => <div><strong>{row.name}</strong><small className="block text-text-secondary">{row.employee_code || "—"}</small></div> },
    { key: "pay", header: "Pay", render: (row) => row.pay ? <span>{human(row.pay.pay_basis)}<small className="block text-text-secondary">{money(row.pay.basic_salary || row.pay.hourly_rate)}{row.pay.pay_basis === "hourly" ? " / hour" : ""}</small></span> : <Badge tone="warning">Setup required</Badge> },
    { key: "time", header: "Time & Attendance", render: row => <PayrollTimeEvidenceCell employeeName={row.name} needsReview={row.timeNeedsReview} exceptionCount={row.timeExceptionCount}
      paySetupRequired={row.employerPayRequired || row.recordedAttendance > 0}
      summary={row.recordedAttendance ? `${row.recordedAttendance} recorded clock entries` : row.pay?.pay_basis === "hourly" ? `${hours(row.approvedMinutes)} approved Regular / non-PH time` : row.pay ? "Monthly attendance evidence" : null}
      onOpen={() => { setEmployeeId(row.id); openTimeReview(); }} /> },
    { key: "adjustments", header: "Adjustments", render: (row) => row.adjustments.length ? `${row.adjustments.length} adjustment${row.adjustments.length === 1 ? "" : "s"} · ${signedAdjustments(row.adjustments)}` : "None" },
    { key: "statutory", header: "Statutory", render: (row) => {
      const schemes = row.preparation?.statutory_setup?.schemes || {};
      const issues = statutorySchemes.filter((scheme) =>
        !schemes[scheme] || !["confirmed", "not_applicable"].includes(schemes[scheme].state)
        || (scheme === "pcb" && schemes.pcb.applicable && !row.pcb?.confirmation));
      const applicable = ["epf", "socso", "lindung", "eis"].filter((scheme) => schemes[scheme]?.applicable).map((scheme) => statutoryName(scheme));
      return <div className="space-y-1 text-xs">
        {issues.length ? <>
          {issues.map(scheme => <p key={scheme} className="text-text-primary">{statutoryReviewSummary(scheme, schemes[scheme], Boolean(row.pcb?.confirmation))}</p>)}
          <button type="button" className="font-semibold text-primary hover:underline" aria-label={`Resolve statutory issues for ${row.name}`} onClick={() => setEmployeeId(row.id)}>Resolve →</button>
        </> : <><strong>Ready</strong><small className="block text-text-secondary">{applicable.join(" / ") || "Not Applicable"}{schemes.pcb?.applicable === false ? " · PCB N/A" : " · PCB confirmed"}</small></>}
        {row.statutory?.is_stale && <small className="block text-text-secondary">Calculation pending</small>}</div>;
    } },
    { key: "status", header: "Status", render: (row) => <Badge tone={row.needsReview ? "warning" : "success"}>{row.needsReview ? "Need Attention" : "Ready"}</Badge> },
    { key: "action", header: "Action", render: (row) => <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setEmployeeId(row.id)}>Review</button> },
  ];
  return <div className="space-y-3">
    {(evidenceReadError || synchronizationError || unsynchronizedDays > 0) && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      <p>{evidenceReadError ? "Payroll evidence could not be loaded." : synchronizationError ? "Payroll evidence could not be synchronized." : `${unsynchronizedDays} day${unsynchronizedDays === 1 ? "" : "s"} of time evidence need synchronization.`}</p>
      {(evidenceReadError || (active && permissions.syncTime)) && <button ref={syncButton} type="button" className="btn-secondary" disabled={busy || runRead?.calculating} onClick={retryEvidence}>{evidenceReadError ? "Retry Evidence Refresh" : busy || runRead?.calculating ? "Synchronizing…" : synchronizationError ? "Retry Evidence Sync" : "Synchronize Evidence"}</button>}
    </div>}
    {runRead?.timeSyncSummary && !runRead?.calculating && <p role="status" className="text-sm text-text-secondary">
      Evidence Sync · {runRead.timeSyncSummary.synchronized} synchronized · {runRead.timeSyncSummary.skipped} skipped · {runRead.timeSyncSummary.unresolved} still need review
    </p>}
    {stage === "review" && <AdminFilterToolbar ariaLabel="Payroll review filters" compact denseFields searchAfterFilters
      filters={<><SelectField label="Status" ariaLabel="Review status" value={statusFilter} onChange={setStatusFilter} options={[{ value: "all", label: "All" }, { value: "ready", label: "Ready" }, { value: "attention", label: "Need Attention" }]} />
        <SelectField label="Pay Basis" ariaLabel="Review pay basis" value={basisFilter} onChange={setBasisFilter} options={[{ value: "all", label: "All" }, { value: "monthly", label: "Monthly" }, { value: "hourly", label: "Hourly" }]} />
        <SelectField label="Workplace" ariaLabel="Review workplace" value={workplaceFilter} onChange={setWorkplaceFilter} options={[{ value: "all", label: "All" }, ...[...new Set(rows.map(row => row.workplace).filter(Boolean))].sort().map(value => ({ value, label: value }))]} /></>}
      search={<AdminSearchField label="Search Employee" value={search} onChange={setSearch} placeholder="Name or employee code" />} />}
    {runRead?.calculating && <p role="status" className="text-sm text-text-secondary">Updating changed calculations…</p>}
    {active && permissions.recalculate && Object.entries(calculationErrors).map(([id, message]) => <div role="alert" key={id} className="text-sm text-rose-700">{rows.find(row => row.id === id)?.name || 'Employee'}: {message} <button type="button" className="btn-secondary" disabled={busy} onClick={() => retryCalculation(id)}>Retry Calculation</button></div>)}
    {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    {!runRead && evidence?.preparation?.employment_issue && <p role="alert" className="text-sm font-semibold text-amber-800">
      {`${payrollIssueLabel(evidence.preparation.employment_issue)}. This open period cannot be finalized until verified People employment history is available.`}
    </p>}
    <Card>{!evidence && !error ? <p className="p-6 text-sm text-text-secondary">Loading monthly employee evidence…</p>
      : visible.length ? <DataTable columns={columns} rows={visible} getRowKey={(row) => row.id} density="compact" columnSpacing={stage === "review" ? "compact" : "normal"} onRowClick={(row) => setEmployeeId(row.id)} />
        : <p className="p-6 text-sm text-text-secondary">{rows.length ? "No employees match these review filters." : evidence?.preparation?.employment_issue ? "Employment evidence is unresolved; no employee list is authoritative yet." : "No employees included in this payroll revision."}</p>}</Card>
    {selected && usesSummary && !detailData && !pcbDraft && !adjustment && !unpaidLeave && !paySetup && <Modal
      title={reviewHours ? `Time & Attendance · ${selected.name}` : selected.name}
      onClose={reviewHours ? closeTimeReview : () => setEmployeeId("")}>
      {employeeDetail?.error ? <div role="alert"><p>{employeeDetail.error.message || 'Unable to load employee evidence.'}</p>
        <button className="btn-secondary mt-3" type="button" onClick={reloadEmployeeEvidence}>Retry</button></div>
        : <p role="status">{returningFromSave ? 'Updating saved Payroll evidence…' : 'Loading employee evidence…'}</p>}
    </Modal>}
    {selected && (!usesSummary || detailData) && !reviewHours && !pcbDraft && !adjustment && !unpaidLeave && !paySetup && <Modal title={selected.name} description={`${month} · Monthly Payroll review. Pay changes use effective-dated Payroll compensation history.`}
      size="xl" onClose={() => setEmployeeId("")} footer={<button className="btn-secondary" type="button" onClick={() => setEmployeeId("")}>Close</button>}>
      <div className="space-y-5 text-sm">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <span>{month}-01 – {periodEnd(month)}</span><Badge tone={selected.needsReview ? "warning" : "success"}>{selected.needsReview ? "Need Attention" : "Ready"}</Badge>
        </div>
        {(selected.calculation?.is_stale || selected.statutory?.is_stale) && <p role="status">Updating calculation… Saved payable-time decisions are retained.</p>}
        {selected.needsReview && <section aria-label="Review blockers" className="rounded-lg border border-border bg-surface-muted p-3"><h4 className="font-semibold">Needs Attention</h4>
          <ul className="mt-2 list-disc space-y-1 pl-5">{[...new Set([...(selected.projection?.issues || []), ...(selected.calculation?.issues || []), ...(selected.statutory?.issues || []), ...(selected.preparation?.statutory_setup?.schemes?.lindung?.issue ? [selected.preparation.statutory_setup.schemes.lindung.issue] : [])])].map(issue => <li key={issue}>{payrollIssueLabel(issue, { components: data.components, statutory: selected.statutory })}{issue === "monthly_proration_jurisdiction_requires_review" && active && canEditEmployee && <a className="ml-2 font-semibold text-primary hover:underline" href={`${canonicalPathForRoute("employees")}?employee=${selected.id}&section=employment`} target="_blank" rel="noreferrer" aria-label={`Resolve People employment jurisdiction for ${selected.name}`}>Resolve →</a>}</li>)}</ul>
          {selected.pcb?.applicable && !selected.pcb?.confirmation && <p className="mt-2">PCB amount required</p>}
          {(selected.calculation?.is_stale || selected.statutory?.is_stale) && <p className="mt-2">Inputs changed. Calculation is updating from current evidence.</p>}
          {!selected.calculation && <p className="mt-2">Calculate Payroll after completing employee setup.</p>}
        </section>}
        <dl className="grid grid-cols-3 gap-3 rounded-xl bg-surface-muted p-4">
          {[["Gross Earnings", selected.result.gross], ["Total Deductions", selected.result.deductions], ["Net Pay", selected.result.net]].map(([label, value]) =>
            <div key={label}><dt className="text-xs text-text-secondary">{label}</dt><dd className="mt-1 text-lg font-bold tabular-nums">{value == null ? "Pending" : money(value)}</dd></div>)}
        </dl>
        <section className="border-b border-border pb-4"><div className="flex items-center justify-between gap-3"><h4 className="font-bold">Compensation</h4>{active && permissions.setup && (selected.profile || permissions.statutory) && (!selected.pay?.id || selected.projection?.issues?.some(issue=>issue.startsWith("compensation_history_missing") || issue === "missing_effective_compensation_or_proration_policy")) && <button type="button" className="btn-secondary" onClick={()=>setPaySetup({ employeeId: selected.id, profile: selected.profile, confirmationEmployerId: selected.employerPayRequired ? entityId : undefined, effectiveFrom: selected.joined_date && selected.joined_date > `${month}-01` && selected.joined_date <= periodEnd(month) ? selected.joined_date : `${month}-01` })}>{selected.employerPayRequired ? "Confirm Employer Pay" : "Set up pay"}</button>}</div><dl className="mt-2 grid gap-3 sm:grid-cols-3">{[["Pay Basis", selected.pay ? human(selected.pay.pay_basis) : "Setup required"], [selected.pay?.pay_basis === "hourly" ? "Hourly Rate" : "Basic Salary", money(selected.pay?.pay_basis === "hourly" ? selected.pay?.hourly_rate : selected.pay?.basic_salary)], ["Effective From", selected.pay?.effective_from || "—"]].map(([name, value]) => <div key={name}><dt className="text-xs text-text-secondary">{name}</dt><dd className="font-semibold">{value}</dd></div>)}</dl>
          <p className="mt-3 text-xs text-text-secondary">Recurring components</p><p>{(selected.projection?.lines || selected.calculation?.lines || []).filter(line => line.source?.recurring_period).map(line => line.label).join(" · ") || "None resolved for this period"}</p></section>
        <section className="border-b border-border pb-4"><div className="flex items-center justify-between gap-3"><h4 className="text-lg font-bold">Earnings</h4>
          {active && permissions.adjust && <div className="flex flex-wrap gap-3">
            {canReviewLeave && selected.pay?.pay_basis === "monthly" && <button className="font-semibold text-primary" type="button" disabled={busy}
              onClick={() => { setError(""); setUnpaidLeave({ requestId: crypto.randomUUID(), workDate: "", reason: "" }); }}>Record Unpaid Leave</button>}
            <button className="font-semibold text-primary" type="button" disabled={busy} onClick={() => openAdjustment("earning")}>Add Earning</button>
          </div>}</div>
          <p className="mt-1 text-xs text-text-secondary">{selected.pay ? `${human(selected.pay.pay_basis)} · Pay effective ${selected.pay.effective_from}` : "Complete Employee pay setup"}</p>
          <div className="mt-2 divide-y divide-border">{(selected.calculation?.earning_groups || []).map((line,index) => financialLine(line,index))}
            {!selected.calculation?.lines?.some((line) => line.kind === "earning") && <p className="py-2 text-text-secondary">No earning lines are resolved yet. Review the blockers above.</p>}
          </div>
          <details className="mt-3 text-xs text-text-secondary"><summary>Calculation details</summary>{(selected.calculation?.lines || []).filter(line => line.kind === "earning").map((line,index) => <div key={`daily-${index}`}><p className="mt-2 font-semibold">{line.source?.work_date || "Period evidence"}</p>{financialLine(line,index,true)}</div>)}</details>
          {selected.calculation?.status !== "ready" && <p className="mt-2 text-xs text-amber-800">Resolved earning lines are shown. Gross and Net remain pending until independent blockers are resolved.</p>}
        </section>
        <div className="flex justify-between border-t border-border pt-3 font-bold"><span>Gross Earnings</span><span className="tabular-nums">{money(selected.result.gross)}</span></div>
        {(selected.calculation?.lines?.some(line => line.kind === "reimbursement") || (active && permissions.adjust
          && data.components?.some(item => item.is_active && item.component_type === "reimbursement"))) && <section>
          <div className="flex items-center justify-between gap-3"><h4 className="font-semibold">Business Reimbursements</h4>
            {active && permissions.adjust && <button type="button" className="font-semibold text-primary" onClick={() => openAdjustment("reimbursement")}>Add Reimbursement</button>}
          </div>
          <p className="text-xs text-text-secondary">Outside Gross Earnings; added to employee payment.</p>
          <div className="divide-y divide-border">{(selected.calculation?.lines || []).filter(line => line.kind === "reimbursement").map((line,index) => financialLine(line,index))}</div>
        </section>}
        {pendingAdjustments("earning").length > 0 && <section><h4 className="font-semibold">Awaiting Calculation</h4>{pendingAdjustmentLines("earning")}</section>}
        <section className="border-t border-border pt-4"><div className="flex items-center justify-between"><h4 className="font-bold">Time & Attendance — {selected.timeNeedsReview ? "Review Required" : selected.recordedAttendance ? "Pay Setup Required" : "Ready"}</h4><button type="button" className="font-semibold text-primary" onClick={openTimeReview}>{selected.timeNeedsReview ? "Review Time" : "View Time"}</button></div><p className="mt-1 text-text-secondary">{selected.timeNeedsReview ? `${selected.timeExceptionCount} pay-impacting exception${selected.timeExceptionCount === 1 ? "" : "s"} require review.` : selected.recordedAttendance ? "Recorded attendance is available. Confirm pay for this employer before reviewing payable time." : selected.pay?.pay_basis === "monthly" ? "Normal attendance does not require daily hours approval. Approved leave and period employment use their canonical pay rules." : "Approved payable hours determine Regular Pay."} Public Holiday treatment is reviewed separately.</p></section>
        <details className="border-t border-border pt-4" open={showPh} onToggle={event => setShowPh(event.currentTarget.open)}>
          <summary className="cursor-pointer font-semibold">Public Holiday treatment</summary>
          {showPh && <PayrollPhStatutory runId={run.id} employeeId={selected.id} canManage={active && permissions.treat_ph} canReviewTime={active && permissions.review_time} onChanged={async () => {
            runRead?.invalidateEmployee?.(selected.id);
            await refresh();
          }} />}
        </details>
        <section className="border-t border-border pt-4"><div className="flex justify-between gap-3"><h4 className="text-base font-bold">Employee Deductions</h4>{active && permissions.statutory && selected.pcb?.applicable && <button className="font-semibold text-primary" type="button"
          onClick={() => setPcbDraft({ requestId: crypto.randomUUID(), employeeId: selected.id, correcting: Boolean(selected.pcb?.confirmation), amount: selected.pcb?.confirmation?.amount == null ? "" : String(selected.pcb.confirmation.amount), sourceReference: "", note: "", reason: "" })}>{selected.pcb.confirmation ? "Correct PCB" : "Confirm PCB"}</button>}</div>
          <h5 className="mt-3 text-xs font-semibold text-text-secondary">Statutory Deductions</h5>
          <div className="mt-2 divide-y divide-border">{statutorySchemes.filter(scheme => active || scheme !== "lindung" || selected.statutory?.lines?.some(line => line.scheme === scheme)).map((scheme) => {
            const line = selected.statutory?.lines?.find((item) => item.scheme === scheme);
            const setup = scheme === "lindung" && !active ? line && { ...line, state: line.applicable ? "confirmed" : "not_applicable", status: line.participation_status } : selected.preparation?.statutory_setup?.schemes?.[scheme];
            const notApplicable = setup?.applicable === false;
            const pcbEvidence = scheme === "pcb" && payrollStatutoryCell(selected, scheme, { showPcbEvidence });
            const employeeAmount = pcbEvidence?.state === "confirmed" ? pcbEvidence.employee
              : selected.result.statutoryCurrent ? line?.employee_amount : null;
            return <div key={scheme} className="flex items-center justify-between gap-4 py-2"><span><strong>{scheme === "pcb" ? "PCB / MTD" : statutoryName(scheme)}</strong>
              <small className="block text-text-secondary">{notApplicable ? "Not Applicable" : scheme === "pcb" ? selected.pcb?.confirmation ? "Confirmed" : "Confirmation required"
                : setup ? statutorySchemeLabel(scheme, setup) : "Period setup required"}</small></span>
              <strong className="tabular-nums">{notApplicable ? "N/A" : employeeAmount != null ? money(employeeAmount) : "Pending review"}</strong></div>;
          })}</div>
          <div className="mt-4 flex items-center justify-between gap-3"><h5 className="font-semibold">Manual Deductions</h5>
            {active && permissions.adjust && <button type="button" className="font-semibold text-primary" disabled={busy} onClick={() => openAdjustment("deduction")}>Add Deduction</button>}
          </div>
          <div className="mt-2 divide-y divide-border">{(selected.calculation?.lines || []).filter(line =>
            line.kind === "deduction" && line.source?.component_definition_id).map((line,index) => financialLine(line,index))}{pendingAdjustmentLines("deduction")}</div>
          {(selected.calculation?.lines || []).some(line => line.kind === "deduction" && !line.source?.component_definition_id) && <>
            <h5 className="mt-4 text-xs font-semibold text-text-secondary">Payable-time deductions</h5>
            <div className="divide-y divide-border">{selected.calculation.lines.filter(line => line.kind === "deduction" && !line.source?.component_definition_id).map((line,index) => financialLine(line,index))}</div>
          </>}
          <div className="flex justify-between border-t border-border pt-3 font-bold"><span>Total Deductions</span><span className="tabular-nums">{selected.result.deductions == null ? "Pending" : money(selected.result.deductions)}</span></div>
        </section>
        <section className="rounded-xl bg-primary/5 p-4"><h4 className="text-lg font-bold">Net Pay</h4><div className="mt-2 divide-y divide-border">
          <div className="flex justify-between py-2"><span>Gross Earnings</span><strong className="tabular-nums">{money(selected.result.gross)}</strong></div>
          <div className="flex justify-between py-2"><span>− Total Deductions</span><strong className="tabular-nums">{selected.result.deductions == null ? "Pending" : money(selected.result.deductions)}</strong></div>
          {Number(selected.calculation?.reimbursements) > 0 && <div className="flex justify-between py-2"><span>+ Reimbursements · outside gross</span><span className="tabular-nums">{selected.result.earningsCurrent ? money(selected.calculation.reimbursements) : "Pending review"}</span></div>}
          <div className="flex justify-between py-3 text-xl font-bold"><span>= Net Pay</span><span className="tabular-nums">{selected.result.net == null ? "Pending review" : money(selected.result.net)}</span></div>
        </div></section>
        <section className="border-t border-border pt-4 text-text-secondary"><h4 className="font-semibold">Employer Contributions</h4><div className="mt-2 divide-y divide-border">
          {["epf", "socso", "eis"].map((scheme) => { const line = selected.statutory?.lines?.find((item) => item.scheme === scheme);
            return <div key={scheme} className="flex justify-between gap-3 py-2"><span>{statutoryName(scheme)}</span><strong className="tabular-nums">
              {selected.preparation?.statutory_setup?.schemes?.[scheme]?.applicable === false ? "N/A" : selected.result.statutoryCurrent ? money(line?.employer_amount) : "Pending review"}</strong></div>;
          })}
          {selected.result.statutoryCurrent && selected.statutory?.lines?.some((line) => Number(line.remittance_rounding) > 0) &&
            <div className="flex justify-between py-2"><span>Employer-funded remittance rounding</span><strong className="tabular-nums">{money(selected.statutory.lines.reduce((sum, line) => sum + Number(line.remittance_rounding || 0), 0))}</strong></div>}
          <div className="flex justify-between py-2 font-semibold"><span>Total Employer Contributions</span><span className="tabular-nums">{selected.result.statutoryCurrent ? money(selected.statutory.employer_statutory_cost) : "Pending review"}</span></div>
          <div className="flex justify-between py-2 font-semibold"><span>Total Employer Cost</span><span className="tabular-nums">{selected.result.statutoryCurrent ? money(selected.statutory.total_employer_cost) : "Pending review"}</span></div>
        </div><p className="text-xs text-text-secondary">Employer contributions do not reduce employee Net Pay.</p></section>
        <section className="border-t border-border pt-4"><h4 className="font-bold">Bank Information</h4><PayrollEmployeeBankInfo inline result={bankFor(selected)} employeeName={selected.name} canEdit={canEditEmployee} onRetry={bankAuthority.refresh} /><p className="mt-1 text-xs text-text-secondary">Missing details do not block Payroll finalization or change Net Pay.</p></section>
        <details className="border-t border-border pt-3 text-xs text-text-secondary"><summary className="cursor-pointer">Calculation basis & source evidence</summary><p className="mt-2">Pay effective {selected.pay?.effective_from || "not established"} · Calculation {selected.calculation?.revision || "not available"}</p>{(selected.statutory?.lines || []).map(line => <p className="mt-2" key={line.scheme}>{statutoryName(line.scheme)} · {line.applicable === false ? "Not Applicable" : line.source_row || line.source_version || line.method || "Source review required"}{line.wage_base != null ? ` · Wage base ${money(line.wage_base)}` : ""}</p>)}</details>
        {active && permissions.recalculate && calculationErrors[selected.id] && <div role="alert" className="text-rose-700">{calculationErrors[selected.id]} <button className="btn-secondary" type="button" disabled={busy} onClick={() => retryCalculation(selected.id)}>Retry Calculation</button></div>}
        {error && <p role="alert" className="text-rose-700">{error}</p>}
      </div></Modal>}
    {selected && reviewHours && (!usesSummary || detailData) && <PayrollPayableTimeReview employee={selected} runId={run.id} month={month} canManage={active && permissions.review_time} canViewLeave={canViewLeave} onClose={closeTimeReview} onDecisionSaved={timeDecisionSaved}
      onReloadEvidence={usesSummary ? reloadEmployeeEvidence : undefined} onOpenSynchronization={active && permissions.syncTime && unsynchronizedDays > 0 ? openEvidenceSync : undefined} />}
    {pcbDraft && <Modal title={pcbDraft.correcting ? "Correct PCB / MTD" : "Confirm PCB / MTD"} description="The confirmed amount is statutory evidence for this employee and period." onClose={() => !busy && setPcbDraft(null)}
      footer={<><button className="btn-secondary" type="button" onClick={() => setPcbDraft(null)}>Cancel</button><button className="btn-primary" type="button" disabled={busy || pcbDraft.amount === "" || Number(pcbDraft.amount) < 0 || !pcbDraft.reason.trim()} onClick={savePcb}>{pcbDraft.correcting ? "Save correction" : "Confirm PCB"}</button></>}>
      <div className="space-y-3"><AdminFormField label="Confirmed PCB (RM)" required><input className="control" type="number" min="0" step="0.01" value={pcbDraft.amount} onChange={(event) => setPcbDraft((old) => ({ ...old, amount: event.target.value }))} /></AdminFormField>
        <AdminFormField label="Source / reference"><input className="control" value={pcbDraft.sourceReference} onChange={(event) => setPcbDraft((old) => ({ ...old, sourceReference: event.target.value }))} /></AdminFormField>
        <AdminFormField label="Reason" required><input className="control" value={pcbDraft.reason} onChange={(event) => setPcbDraft((old) => ({ ...old, reason: event.target.value }))} /></AdminFormField></div></Modal>}
    {unpaidLeave && selected && <Modal title="Record Unpaid Leave"
      description="Record a full day of unpaid leave already agreed with the employee. Payroll will prorate Monthly Basic Salary using the verified leave date."
      onClose={() => !busy && setUnpaidLeave(null)}
      footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={() => setUnpaidLeave(null)}>Cancel</button>
        <button className="btn-primary" type="button" disabled={busy || !unpaidLeave.workDate || unpaidLeave.workDate < `${month}-01` || unpaidLeave.workDate > periodEnd(month) || unpaidLeave.reason.trim().length < 3}
          onClick={saveUnpaidLeave}>{busy ? "Recording…" : "Confirm Unpaid Leave"}</button></>}>
      <div className="space-y-3">
        <DatePickerField label="Unpaid Leave Date" required value={unpaidLeave.workDate} minDate={`${month}-01`}
          onChange={workDate => setUnpaidLeave(previous => ({ ...previous, workDate }))} />
        <AdminFormField label="Reason" required><input className="control" value={unpaidLeave.reason}
          onChange={event => setUnpaidLeave(previous => ({ ...previous, reason: event.target.value }))} /></AdminFormField>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      </div>
    </Modal>}
    {adjustment && selected && <Modal title={`${adjustmentTitle} · ${selected.name}`} description="This change applies to this Draft Payroll Run." onClose={() => !busy && setAdjustment(null)}
      footer={<><button className="btn-secondary" type="button" disabled={busy} onClick={() => setAdjustment(null)}>Cancel</button>
        <button className="btn-primary" type="button" disabled={busy || (isDeduction && !adjustment.reason.trim())
          || (adjustment.action !== "remove" && (!adjustment.componentId || !Number.isFinite(Number(adjustment.amount))
          || Number(adjustment.amount) <= 0 || (isDeduction && !(authorization.choice || authorization.evidence || canConfirmAdvance))))} onClick={saveAdjustment}>
          {busy ? "Saving…" : adjustmentTitle}</button></>}>
      <div className="space-y-3">{adjustment.action !== "remove" && <><SelectField label={isDeduction ? "Deduction Type" : "Pay Component"} searchable required value={adjustment.componentId}
        onChange={componentId => setAdjustment(old => ({ ...old, componentId }))}
        options={(data.components || []).filter(item => item.is_active && (isDeduction
          ? manualDeductionComponent(item) && item.code !== "recurring_deduction"
          : adjustment.kind === "reimbursement" ? item.component_type === "reimbursement" : ["earning", "allowance"].includes(item.component_type)))
          .map(item => ({ value: item.id, label: `${deductionTypeLabel(item)}${payComponentIsConfigured(item) ? "" : " · Setup required"}`, disabled: !payComponentIsConfigured(item) }))} />
        <AdminFormField label="Amount (RM)" required><input className="control" type="number" min="0.01" step="0.01" value={adjustment.amount} onChange={event => setAdjustment(old => ({ ...old, amount: event.target.value }))} /></AdminFormField></>}
        {adjustment.action === "remove" && <p>Remove this item from the current Draft? Its history will be retained.</p>}
        <AdminFormField label={isDeduction ? "Reason" : "Remark (Optional)"} required={isDeduction}><input className="control" value={adjustment.reason} onChange={event => setAdjustment(old => ({ ...old, reason: event.target.value }))} /></AdminFormField>
        {isDeduction && adjustment.action !== "remove" && adjustmentComponent && <PayrollDeductionAuthorization key={adjustmentComponent.id} authorization={authorization} component={adjustmentComponent} amount={adjustment.amount} operatorAllowed={canConfirmAdvance} />}
        {error && <p role="alert" className="text-rose-700">{error}</p>}
      </div>
    </Modal>}
    {paySetup && <FoundationForm mode={paySetup.profile ? "compensation" : "pay"} profile={paySetup.profile} initialEmployeeId={paySetup.employeeId} initialEffectiveFrom={paySetup.effectiveFrom} confirmationEmployerId={paySetup.confirmationEmployerId} payrollMonth={month} data={data} onClose={()=>setPaySetup(null)} onSaved={async ()=>{
      if (usesSummary && onChanged) {
        runRead.invalidateEmployee(paySetup.employeeId);
        await onChanged();
      } else {
        if (runRead) await runRead.refresh({retryEmployeeId: paySetup.employeeId});
        else { await updateCalculation(paySetup.employeeId); await load(); }
        await onChanged?.();
      }
    }} />}
  </div>;
}
