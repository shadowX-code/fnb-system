import { useState } from "react";
import Modal from "../../../components/feedback/Modal.jsx";
import AdminFormField from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { payrollService } from "../../../services/payrollService.js";

const titleCase = (value) => String(value || "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const duration = (minutes) => minutes == null ? "—" : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
const time = (value) => value ? new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", minute: "2-digit", hour12: false,
}).format(new Date(value)) : "—";

export function publishedRosterLabel(roster) {
  if (roster.entry_type === "working") return `${roster.start_time ?? "—"} – ${roster.end_time ?? "—"}`;
  return roster.entry_type ? titleCase(roster.entry_type) : "No roster entry";
}

export function LatestPublishedRoster({ roster, forProposal = false }) {
  if (!roster) return null;
  const schedule = publishedRosterLabel(roster);
  return <small className="mt-1 block text-text-secondary">
    <strong>Latest published roster · Rev {roster.revision}</strong><br />
    {schedule}{roster.entry_type === "working" && roster.break_minutes != null && ` · ${roster.break_minutes}m unpaid break`}<br />
    {forProposal ? 'Used for the current proposal. Existing decisions are preserved.'
      : 'For comparison. Existing payable-time decisions are preserved.'}
  </small>;
}

// Describe the owning evidence; a zero-hour decision never creates Leave.
export function timeTreatment(row) {
  if (row.classification !== 'non_payable') return titleCase(row.classification);
  if (row.evidence?.leave_id && row.evidence.leave_type === 'unpaid') return 'Non Payable · Approved unpaid leave';
  if (['approved_manual', 'non_payable'].includes(row.status) && Number(row.approved_minutes) === 0)
    return 'Non Payable · Unpaid absence';
  return 'Non Payable';
}

const currentTimeFields = new Set(['attendance_id', 'clock_in_at', 'clock_out_at', 'actual_minutes', 'leave_id', 'leave_type', 'holiday_id']);

export function timeReviewEvidence(row, sourceState = row.source_state) {
  const saved = {...row.evidence, actual_minutes: row.actual_minutes, scheduled_minutes: row.scheduled_minutes};
  if (!sourceState?.current_roster_proposal) return saved;
  const changes = Object.fromEntries((sourceState.changes || [])
    .filter(change => currentTimeFields.has(change.field))
    .map(change => [change.field, change.after]));
  return {...saved, ...sourceState.current_roster_proposal, ...changes};
}

export function sourceChanges(changes = []) {
  const labels = { classification: 'Classification', issue_codes: 'Review', scheduled_minutes: 'Roster payable time',
    roster_break_minutes: 'Roster break', clock_in_at: 'Clock in', clock_out_at: 'Clock out',
    attendance_id: 'Attendance record', leave_type: 'Leave', outlet_id: 'Workplace evidence',
    compensation_version_id: 'Pay evidence', roster_publication_id: 'Published roster version',
    scheduled_start_at: 'Roster start', scheduled_end_at: 'Roster end' };
  const value = (field, v) => v == null ? 'None' : field.endsWith('_at') ? time(v) : Array.isArray(v) ? v.map(titleCase).join(' + ') : field.includes('minutes') ? duration(v) : titleCase(v);
  const policy = changes.find(c => c.field === 'paid_holiday_policy');
  const holiday = p => p?.holidays?.map(h => h.holiday?.name || 'Published holiday').join(', ') || 'None';
  const result = policy ? [`Holiday: ${holiday(policy.before)} → ${holiday(policy.after)}`] : [];
  for (const c of changes) {
    if (['source_fingerprint', 'paid_holiday_policy'].includes(c.field) || (policy && c.field === 'holiday_id')) continue;
    if (c.before == null && c.after == null) continue;
    result.push(`${labels[c.field] || titleCase(c.field)}: ${value(c.field, c.before)} → ${value(c.field, c.after)}`);
  }
  if (policy) result.push('Published holiday calendar/policy evidence updated');
  return result;
}

export function DecisionModal({ row, onClose, onSaved, progress, saveLabel = 'Record Decision', onPrevious, onNext, onReconciled, runId, correction = false }) {
  const evidence = row.evidence || {};
  const [sourceState, setSourceState] = useState(row.source_state);
  const current = sourceState?.current_roster_proposal;
  const attendance = timeReviewEvidence(row, sourceState);
  const clocksChanged = current && (evidence.clock_in_at !== attendance.clock_in_at || evidence.clock_out_at !== attendance.clock_out_at);
  const hasProposal = row.proposed_minutes != null;
  const rosterClassification = evidence.classification || row.classification;
  const rosterAvailable = row.issue_codes?.some(code => ['missing_punch', 'missing_clock_in', 'missing_clock_out'].includes(code))
    && evidence.roster_publication_id && evidence.roster_entry_id && evidence.roster_entry_type === 'working'
    && row.scheduled_minutes != null && ['regular', 'rest_day', 'public_holiday'].includes(rosterClassification);
  const reviewed = row.status !== 'review_required';
  const editing = !reviewed || correction;
  const [requestId] = useState(() => crypto.randomUUID());
  const [action, setAction] = useState(correction ? "adjust" : hasProposal ? "approve" : "adjust");
  const [minutes, setMinutes] = useState(reviewed ? row.approved_minutes ?? "" : row.proposed_minutes ?? "");
  const [extra, setExtra] = useState(reviewed ? row.approved_extra_minutes || 0 : 0);
  const [classification, setClassification] = useState(row.classification);
  const [reason, setReason] = useState(reviewed && !correction ? row.decision_reason || "" : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recorded, setRecorded] = useState(false);
  const [savedResult, setSavedResult] = useState(null);
  const [pendingIntent, setPendingIntent] = useState(null);
  const save = async () => {
    setBusy(true); setError("");
    try {
      if (!recorded) { const intent = pendingIntent || { id: row.id, runId, requestId, correction: correction && reviewed, action: action === "roster" ? "adjust" : action,
        approvedMinutes: action === "reject" ? 0 : Number(minutes),
        extraMinutes: action === "reject" ? 0 : Number(extra),
        classification: action === "reject" ? "non_payable" : classification, reason };
        setPendingIntent(intent);
        const result = await payrollService.decideTime(intent);
        setSavedResult(result); setRecorded(true); setPendingIntent(null);
        await onSaved(result);
      } else await onSaved(savedResult);
      if (!progress) onClose();
    } catch (cause) {
      if (!cause.saveUncertain) setPendingIntent(null);
      setError(cause.message || "Unable to confirm payable time.");
      if (!cause.saveUncertain && /Source work evidence changed/.test(cause.message || '')) {
        try { setSourceState(await payrollService.readTimeSource(row.id)); } catch { /* Keep the error; never bypass the source guard. */ }
      }
    }
    finally { setBusy(false); }
  };
  const reconcileSource = async () => {
    setBusy(true); setError('');
    try { await onReconciled(await payrollService.reconcileTimeSource(runId, row.id, sourceState.fingerprint)); }
    catch (cause) {
      setError(cause.message || 'Unable to reconcile source evidence.');
      try { setSourceState(await payrollService.readTimeSource(row.id)); } catch { /* Keep the original error. */ }
    } finally { setBusy(false); }
  };
  const chooseAction = value => {
    setAction(value);
    setExtra(0);
    setClassification(row.classification);
    if (value === 'roster') { setMinutes(row.scheduled_minutes); setClassification(rosterClassification); }
    else if (value === 'approve') setMinutes(row.proposed_minutes);
    else if (value === 'reject') setMinutes(0);
  };
  const shortcuts = [
    ['Attendance confirmed', 'Missing punch reviewed; attendance confirmed using supporting evidence.'],
    ['Roster hours verified', 'Published roster hours approved after attendance verification.'],
    ['Clock evidence reviewed', 'Payable time adjusted after reviewing clock evidence.'],
    ['Absence confirmed', 'Non-payable: absence confirmed after evidence review.'],
  ];
  return <Modal title={`${row.employee_name} · ${row.work_date}`} description="Approve Payroll time only. Original Roster, Attendance and Leave evidence is never edited."
    size="lg" onClose={() => !busy && !pendingIntent && onClose()}
    footer={<><button className="btn-secondary" type="button" onClick={onClose} disabled={busy || !!pendingIntent}>{progress ? 'Back to Employee Review' : 'Cancel'}</button>
      {onPrevious && <button className="btn-secondary" type="button" disabled={busy || recorded || !!pendingIntent} onClick={onPrevious}>Previous</button>}
      {sourceState?.updated ? <button className="btn-primary" type="button" disabled={busy || !!pendingIntent || !sourceState.fingerprint || !onReconciled} onClick={reconcileSource}>{busy ? 'Reconciling…' : 'Reconcile & Review'}</button> : !editing ? <button className="btn-primary" type="button" onClick={onNext}>Next unresolved exception</button> :
      <button className="btn-primary" type="button" onClick={save} disabled={busy || (!recorded && (!reason.trim() || (action !== "reject" && (minutes === "" || !Number.isInteger(Number(minutes)) || !Number.isInteger(Number(extra)) || Number(minutes) < 0 || Number(extra) < 0 || Number(minutes) + Number(extra) > 1440))))}>{busy ? "Saving..." : recorded ? "Refresh Review" : pendingIntent ? "Verify / Retry Decision" : saveLabel}</button>}</>}>
    <div className="space-y-4 text-sm">
      {sourceState?.updated && <section role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3">
        <strong>Source Updated</strong>
        {sourceState.employer_changed && <p className="mt-1">The previous review belongs to a different Legal Employer. Reconcile this date under the verified employer before recording a decision.</p>}
        <p className="mt-1">Review the changes, then reconcile this date. Previous decisions and evidence remain in history; no hours are approved automatically.</p>
        <ul className="mt-2 space-y-1">{sourceChanges(sourceState.changes).map((change, index) => <li key={index}>{change}</li>)}</ul>
      </section>}
      {progress && <p role="status" className="font-semibold">{progress}</p>}
      {correction && <p role="status">Correct Decision · The prior decision is retained. A new reason is required.</p>}
      {reviewed && <p role="status">Decision already recorded · {duration(row.approved_minutes)} · {timeTreatment(row)}</p>}
      {recorded && <p role="status">Decision recorded. Refresh the review to restore the latest payroll result; this will not submit another decision.</p>}
      <div className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2">
        <div><strong>{current ? "Roster in saved review" : row.latest_published_roster ? "Roster used for this review" : "Published Roster"}</strong><p>{evidence.roster_entry_type && evidence.roster_entry_type !== "working" ? titleCase(evidence.roster_entry_type) : `${time(evidence.scheduled_start_at)} – ${time(evidence.scheduled_end_at)} · ${evidence.roster_break_minutes ?? "—"}m unpaid break`}</p><small className="text-text-muted">Entry {evidence.roster_entry_id || "None"}</small><LatestPublishedRoster roster={row.latest_published_roster} forProposal={!!current} /></div>
        <div><strong>{current ? 'Current attendance' : 'Attendance'}</strong>
          <p>{time(attendance.clock_in_at)} – {time(attendance.clock_out_at)} · {duration(attendance.actual_minutes)}</p>
          <small className="text-text-muted">Record {attendance.attendance_id || "None"}</small>
          {clocksChanged && <p className="mt-1 text-text-secondary">Clocks in saved review · {time(evidence.clock_in_at)} – {time(evidence.clock_out_at)}</p>}
        </div>
        <div><strong>Leave / Holiday</strong><p>{titleCase(attendance.leave_type) || "No approved leave"} · {attendance.holiday_id ? "Public holiday" : "No matching public holiday"}</p></div>
        <div><strong>{current ? 'Current proposed payable' : 'Proposed Payable'}</strong><p>{current
          ? `${duration(current.proposed_minutes)} · extra candidate ${duration(current.extra_candidate_minutes)}`
          : `${duration(row.proposed_minutes)} · extra candidate ${duration(evidence.extra_candidate_minutes)}`}</p></div>
      </div>
      <div><strong>Issues requiring review</strong><p className="text-text-secondary">{(current?.issue_codes || row.issue_codes)?.map(titleCase).join(" · ") || "—"}</p></div>
      <fieldset disabled={sourceState?.updated || busy || recorded || !!pendingIntent || !editing} className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Decision" value={action} onChange={chooseAction} options={[
          ...(hasProposal ? [{ value: "approve", label: "Approve proposed time" }] : []), ...(rosterAvailable ? [{ value: "roster", label: "Approve Roster Hours" }] : []), { value: "adjust", label: "Adjust Payable Time" }, { value: "reject", label: "Reject / Non-payable" },
        ]} />
        {action !== "reject" && <SelectField label="Classification" value={classification} onChange={setClassification}
          options={["regular", "overtime", "rest_day", "public_holiday", "public_holiday_ot", "leave", "non_payable"].map((value) => ({ value, label: titleCase(value) }))} />}
        {action !== "reject" && <AdminFormField label="Approved payable minutes" required><input className="control" type="number" readOnly={action !== "adjust"} min="0" max="1440" step="1" value={minutes} onChange={(event) => setMinutes(event.target.value)} /></AdminFormField>}
        {action !== "reject" && <AdminFormField label="Approved extra / OT minutes"><input className="control" type="number" min="0" max="1440" step="1" value={extra} onChange={(event) => setExtra(event.target.value)} /></AdminFormField>}
      </fieldset>
      {action === 'roster' && <p className="text-xs text-text-secondary">Roster hours are a schedule, not proof of attendance. Confirm supporting evidence before saving.</p>}
      {editing && <div className="flex flex-wrap gap-2" aria-label="Reason shortcuts">{shortcuts.map(([label, text]) => <button key={label} type="button" className="btn-secondary text-xs" disabled={busy || recorded || !!pendingIntent} onClick={() => setReason(text)}>{label}</button>)}</div>}
      <AdminFormField label={correction ? "Correction reason" : "Decision reason"} required><textarea disabled={busy || recorded || !!pendingIntent || !editing} className="control min-h-20" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain the evidence and any manual adjustment" /></AdminFormField>
      {!!row.history?.length && <details><summary className="font-semibold">Decision history ({row.history.length})</summary>
        <div className="mt-2 divide-y divide-border rounded-xl border border-border">{row.history.map((item) => <p key={item.id} className="p-2">v{item.revision} · {titleCase(item.status)} · {duration(item.approved_minutes)} · {item.reason || "Automatic reconciliation"}</p>)}</div>
      </details>}
      {error && <p role="alert" className="font-semibold text-rose-700">{error}</p>}
    </div>
  </Modal>;
}
