import { canonicalPathForRoute } from '../../../app/routeOwnership.js';
import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import Modal from '../../../components/feedback/Modal.jsx';
import DataTable from '../../../components/tables/DataTable.jsx';
import SelectField from '../../../components/forms/SelectField.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import { payrollTimeNeedsReview } from './payrollRunPresentation.js';
import PayrollPhStatutory from './PayrollPhStatutory.jsx';
import { DecisionModal, LatestPublishedRoster, publishedRosterLabel, timeReviewEvidence, timeTreatment } from './PayrollTimeExceptionsTab.jsx';

const hours = value => value == null ? '—' : `${(Number(value) / 60).toFixed(2)} h`;
const money = value => new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' }).format(value);
const human = value => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
const time = value => value ? new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : '—';
const interval = (start, end) => `${time(start)} – ${time(end)}`;
const dateTime = value => value ? new Intl.DateTimeFormat('en-MY', {
  timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value)) : '—';
const attendanceOnly = row => row.status === 'attendance_only';
const evidenceOnly = row => ['attendance_only', 'source_only', 'roster_only'].includes(row.status);
const needsEmployerCorrection = row => row.source_state?.employer_changed && !row.source_state.can_rebind;
const differences = {
  late_arrival: 'Late arrival', early_departure: 'Early departure',
  missing_clock_in: 'Missing clock in', missing_clock_out: 'Missing clock out',
  missing_punch: 'Missing clock evidence',
  extra_time: 'Extra time / OT candidate',
};

export default function PayrollPayableTimeReview({ employee, month, canManage, canTreatPh, canViewLeave = false, frozen = false, onClose, onDecisionSaved, onPhSaved, onOpenSynchronization, onReloadEvidence, runId }) {
  const [decisionDate, setDecisionDate] = useState(null);
  const [phDate, setPhDate] = useState(null);
  const [correcting, setCorrecting] = useState(false);
  const [queue, setQueue] = useState([]);
  const [latestRows, setLatestRows] = useState(null);
  const [issueFilter, setIssueFilter] = useState('');
  const [filter, setFilter] = useState('All');
  const [expandedId, setExpandedId] = useState(null);
  const [dateDirection, setDateDirection] = useState('asc');
  const toggleDateDirection = () => setDateDirection(direction => direction === 'asc' ? 'desc' : 'asc');
  const isUnsynchronized = row => row.review_state?.state === 'unreconciled';
  const isPh = row => row.review_state?.state === 'ph_review';
  const needsReview = row => payrollTimeNeedsReview(row)
    || (isPh(row) && (row.source_state?.updated || row.status === 'review_required'));
  const rows = latestRows || employee.time;
  const exceptions = rows.filter(needsReview);
  const syncRows = exceptions.filter(isUnsynchronized);
  const canReview = row => !isPh(row) && !isUnsynchronized(row) && !evidenceOnly(row) && !needsEmployerCorrection(row);
  const actionable = exceptions.filter(canReview).sort((a, b) => a.work_date.localeCompare(b.work_date));
  const workflowStatus = row => isUnsynchronized(row) ? 'Needs Sync'
    : row.review_state?.state === 'pay_setup_required' ? 'Pay Setup Required'
    : isPh(row) && needsReview(row) ? 'Needs Review'
    : isPh(row) && evidenceOnly(row) ? 'PH Review'
    : row.review_state?.state === 'no_work_recorded' ? 'No work recorded'
    : row.review_state?.state === 'scheduled_only' ? 'Roster only'
    : needsReview(row) ? 'Needs Review'
    : ['approved_auto', 'approved_manual'].includes(row.status) ? 'Approved'
    : row.review_state?.automatic ? 'Resolved automatically' : human(row.status);
  const reasons = row => [
    ...(row.source_state?.employer_changed ? ['Employer attribution changed'] : []),
    ...(row.source_state?.updated ? ['Source Updated'] : []),
    ...new Set(((!frozen && row.source_state?.current_roster_proposal?.issue_codes) || row.issue_codes || [])
      .map(issue => differences[issue] || human(issue))),
  ];
  const issueOptions = [...new Set(rows.flatMap(reasons))].sort();
  const matchingRows = issueFilter ? rows.filter(row => reasons(row).includes(issueFilter)) : rows;
  const groups = {
    All: matchingRows,
    'Needs Review': matchingRows.filter(row => workflowStatus(row) === 'Needs Review'),
    Approved: matchingRows.filter(row => workflowStatus(row) === 'Approved'),
    'Needs Sync': matchingRows.filter(row => workflowStatus(row) === 'Needs Sync'),
  };
  const priority = row => isUnsynchronized(row) ? 1 : needsReview(row) ? 0 : 2;
  const visibleRows = [...groups[filter]].sort((a, b) =>
    priority(a) - priority(b) || (dateDirection === 'asc' ? 1 : -1) * a.work_date.localeCompare(b.work_date));
  const startReview = row => {
    setCorrecting(false);
    setLatestRows(rows);
    setQueue(actionable.map(item => item.work_date));
    setDecisionDate(row.work_date);
  };
  const evidenceIncomplete = !latestRows && (employee.timeExceptionCount ?? 0) > exceptions.length;
  const nonHolidayRows = rows.filter(row => row.review_state?.state !== 'ph_review');
  const evidenceById = new Map(rows.map(row => [row.id, timeReviewEvidence(row, frozen ? null : row.source_state)]));
  const minutes = (row, key) => ['scheduled_minutes', 'actual_minutes'].includes(key) ? evidenceById.get(row.id)?.[key] : row[key];
  const sum = (key, items = nonHolidayRows) => items.reduce((total, row) => total + Number(minutes(row, key) ?? 0), 0);
  const longSpans = nonHolidayRows.filter(row => minutes(row, 'actual_minutes') >= 1440);
  const recorded = key => nonHolidayRows.some(row => minutes(row, key) != null) ? hours(sum(key)) : '—';
  const regular = (employee.calculation?.lines || []).filter(line => line.kind === 'earning' && line.code === 'regular');
  const rates = employee.result.earningsCurrent ? [...new Set(regular.filter(line => line.rate_per_minute != null).map(line => Number(line.rate_per_minute) * 60).filter(Number.isFinite).map(rate => money(rate)))] : [];
  const rate = rates.length ? rates.join(' / ') : employee.pay?.hourly_rate != null ? money(employee.pay.hourly_rate) : '—';
  const rosterLabel = row => row.evidence?.roster_entry_type && row.evidence.roster_entry_type !== 'working'
    ? human(row.evidence.roster_entry_type) : interval(row.evidence?.scheduled_start_at, row.evidence?.scheduled_end_at);
  const canDecide = canManage && !frozen;
  const columns = [
    { key: 'date', header: 'Date', onSort: toggleDateDirection, sortDirection: dateDirection, render: row => {
      const expanded = expandedId === row.id;
      const Chevron = expanded ? ChevronDown : ChevronRight;
      return <button type="button" className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded-md px-1 text-left font-semibold focus-visible:outline focus-visible:outline-primary md:min-h-8"
        aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} details for ${row.work_date}`} onClick={() => setExpandedId(expanded ? null : row.id)}>
        <Chevron size={16} aria-hidden="true" />{row.work_date}
      </button>;
    } },
    { key: 'roster', header: 'Roster', render: row => {
      const latest = frozen ? null : row.latest_published_roster;
      const historical = rosterLabel(row);
      const published = latest ? publishedRosterLabel(latest) : historical;
      const changed = latest && (
        latest.entry_type !== (row.evidence?.roster_entry_type ?? null)
        || published !== historical
        || (latest.break_minutes ?? null) !== (row.evidence?.roster_break_minutes ?? null)
      );
      return <div className="whitespace-nowrap">{published}
        {changed && <small className="block text-text-secondary">Roster changed</small>}
      </div>;
    } },
    { key: 'clock', header: 'Clock / Actual', render: row => {
      const evidence = evidenceById.get(row.id);
      const format = attendanceOnly(row) ? dateTime : time;
      return <div className="tabular-nums">{format(evidence.clock_in_at)} – {format(evidence.clock_out_at)}
        {evidence.outlet_name && <small className="block text-text-secondary">{evidence.outlet_name}</small>}
        {evidence.actual_minutes != null && <small className="block text-text-secondary">{hours(evidence.actual_minutes)}{evidence.actual_minutes >= 1440 ? ' · 24h+ span' : ''}</small>}</div>;
    } },
    { key: 'leave', header: 'Leave', render: row => {
      const evidence = evidenceById.get(row.id);
      return evidence.leave_id ? `Approved ${human(evidence.leave_type)} Leave` : '—';
    } },
    { key: 'payable', header: 'Payable', render: row => <strong className="whitespace-nowrap tabular-nums">{row.approved_minutes != null
      ? hours(Number(row.approved_minutes) + Number(row.approved_extra_minutes || 0))
      : row.review_state?.state === 'pay_setup_required' ? 'Pending pay setup'
        : isUnsynchronized(row) ? 'Pending sync' : row.review_state?.automatic ? 'Monthly / Leave rules'
        : evidenceOnly(row) ? '—' : 'Pending review'}</strong> },
    { key: 'issue', header: 'Issue', render: row => {
      const [first, second, ...more] = reasons(row);
      return first ? <div>{first}{second && <small className="block text-text-secondary">{second}{more.length > 0 && ` +${more.length}`}</small>}</div> : '—';
    } },
    { key: 'status', header: 'Status', render: row => <Badge tone={row.review_state?.state === 'pay_setup_required' || needsReview(row) ? 'warning' : evidenceOnly(row) ? 'neutral' : 'success'}>
      {workflowStatus(row)}
    </Badge> },
    { key: 'action', header: 'Action', render: row => {
      if (needsEmployerCorrection(row)) return <span className="text-text-secondary">Payroll correction required</span>;
      if (isPh(row)) return !frozen && canTreatPh
        ? <button type="button" className="btn-secondary btn-sm min-h-11 md:min-h-0" onClick={() => setPhDate(row.work_date)}>
          {row.source_state?.updated ? 'Reconcile & Review PH' : 'Review PH'}
        </button> : '—';
      if (evidenceOnly(row)) return '—';
      if (isUnsynchronized(row)) return onOpenSynchronization && !frozen
        ? <button type="button" className="btn-secondary btn-sm min-h-11 whitespace-nowrap md:min-h-0" onClick={onOpenSynchronization}>Evidence Sync</button> : '—';
      if (!canDecide) return '—';
      if (payrollTimeNeedsReview(row)) return <button type="button" className="btn-secondary btn-sm min-h-11 md:min-h-0"
        aria-label={row.source_state?.updated ? 'Review source changes' : 'Review exception'} onClick={() => startReview(row)}>{row.source_state?.updated ? 'Review changes' : 'Review'}</button>;
      if (row.evidence?.leave_id) return '—';
      return <button type="button" className="btn-secondary btn-sm min-h-11 whitespace-nowrap md:min-h-0" onClick={() => {
        setCorrecting(true); setLatestRows(rows); setDecisionDate(row.work_date);
      }}>{row.status === 'review_required' ? 'Adjust Payable Time' : 'Correct Decision'}</button>;
    } },
  ];
  const renderExpandedRow = row => {
    if (expandedId !== row.id) return null;
    const current = frozen ? null : row.source_state?.current_roster_proposal;
    const evidence = evidenceById.get(row.id);
    const clocksChanged = current && (row.evidence?.clock_in_at !== evidence.clock_in_at || row.evidence?.clock_out_at !== evidence.clock_out_at);
    return <div className="grid gap-4 py-2 text-sm md:grid-cols-3">
      <section>
        <h3 className="font-semibold">Roster comparison</h3>
        {!frozen && <LatestPublishedRoster roster={row.latest_published_roster} forProposal={!!current} />}
        <p className="mt-2 text-xs text-text-secondary">{current ? 'Roster in saved review'
          : evidenceOnly(row) || row.source_state?.employer_changed ? 'Published roster evidence' : 'Roster used for Payroll review'}</p>
        <p>{rosterLabel(row)}{row.evidence?.roster_break_minutes != null ? ` · ${row.evidence.roster_break_minutes}m unpaid break` : ''}</p>
        {row.scheduled_minutes != null && <p className="text-text-secondary">{hours(row.scheduled_minutes)} scheduled payable</p>}
      </section>
      <section>
        <h3 className="font-semibold">Payroll review</h3>
        <p className="mt-1">{timeTreatment(row) || 'Classification unavailable'}</p>
        {reasons(row).length > 0 && <p className="text-text-secondary">{reasons(row).join(' · ')}</p>}
        {current ? <>
          <p>Current proposal {hours(current.proposed_minutes)} · {human(current.classification)}</p>
          {current.extra_candidate_minutes > 0 && <p>Current extra candidate {hours(current.extra_candidate_minutes)}</p>}
        </> : <>
          {row.proposed_minutes != null && <p>Proposed {hours(row.proposed_minutes)}</p>}
          {row.evidence?.extra_candidate_minutes > 0 && <p>Extra candidate {hours(row.evidence.extra_candidate_minutes)}</p>}
        </>}
        {row.approved_extra_minutes > 0 && <p>Approved OT {hours(row.approved_extra_minutes)}</p>}
        {needsEmployerCorrection(row) ? <p>Check the prior employer’s payroll and use the correction workflow for previously approved or finalized time.</p>
          : row.review_state?.state === 'pay_setup_required' ? <p>Confirm pay for this Legal Employer in Employee Review. The roster and clocks are available for reference.</p>
          : row.review_state?.state === 'ph_review' ? <p>Review PH treatment separately in Employee Review.</p>
          : isUnsynchronized(row) ? <p>Synchronize evidence before recording a Payroll decision.</p>
          : row.source_state?.updated ? <p>Review source changes before recording a new decision.</p>
          : payrollTimeNeedsReview(row) && <p>Review the exception before recording payable time.</p>}
        {row.evidence?.leave_id && canManage && canViewLeave && <a className="inline-flex min-h-11 items-center font-semibold text-primary"
          href={canonicalPathForRoute('crew_leave')} target="_blank" rel="noopener noreferrer">View in Leave</a>}
      </section>
      <section>
        <h3 className="font-semibold">Evidence / History</h3>
        {clocksChanged && <p className="mt-1 text-text-secondary">Clocks in saved review · {interval(row.evidence?.clock_in_at, row.evidence?.clock_out_at)}</p>}
        {evidence.actual_minutes >= 1440 && <p className="mt-1 text-text-secondary">Recorded clock span of {hours(evidence.actual_minutes)}. This span is included in the clock total.</p>}
        {row.history?.length ? <ul className="mt-1 space-y-1 text-text-secondary">{row.history.map(version => <li key={version.id}>
          {human(version.status)} · {hours(version.approved_minutes)}{version.reason ? ` · ${version.reason}` : ''}{version.at ? ` · ${new Date(version.at).toLocaleString()}` : ''}
          {version.roster && <small className="block">{rosterLabel({ evidence: version.roster })}{version.roster.roster_break_minutes != null ? ` · ${version.roster.roster_break_minutes}m unpaid break` : ''}</small>}
        </li>)}</ul> : <p className="mt-1 text-text-secondary">No decision history recorded.</p>}
      </section>
    </div>;
  };
  const decision = rows.find(row => row.work_date === decisionDate && canReview(row));
  const phRow = rows.find(row => row.work_date === phDate);
  const index = queue.indexOf(decisionDate);
  const advance = (updated, savedDate) => {
    const unresolved = updated.filter(row => payrollTimeNeedsReview(row) && canReview(row)).sort((a, b) => a.work_date.localeCompare(b.work_date));
    const next = unresolved.find(row => row.work_date > savedDate) || unresolved[0];
    if (next) {
      setQueue(previous => [...new Set([...previous, ...unresolved.map(row => row.work_date)])].sort());
      setDecisionDate(next.work_date);
    } else onClose();
  };
  if (phRow && canTreatPh && !frozen) return <PayrollPhStatutory runId={runId} employeeId={employee.id}
    canManage canReviewTime={canManage} timeRow={phRow} onClose={() => setPhDate(null)}
    onTimeReconciled={async result => {
      const updated = await onDecisionSaved(result);
      setLatestRows(updated);
    }} onChanged={onPhSaved} />;
  if (decision && canManage && !frozen) return <DecisionModal key={decision.id} row={decision} runId={runId} correction={correcting}
    progress={correcting ? "Correct reviewed payable time" : `${index + 1} of ${queue.length} exceptions`}
    saveLabel={correcting ? 'Save Correction' : actionable.some(row => row.work_date !== decisionDate) ? 'Save & Next' : 'Save & Finish'}
    onPrevious={!correcting && index > 0 ? () => setDecisionDate(queue[index - 1]) : null}
    onNext={() => advance(rows, decisionDate)}
    onClose={onClose}
    onReconciled={async result => {
      const updated = await onDecisionSaved(result);
      if (!Array.isArray(updated)) throw new Error('Reconciled evidence unavailable. Reopen the review.');
      setLatestRows(updated); setCorrecting(false);
    }}
    onSaved={async result => {
      const updated = await onDecisionSaved(result);
      if (!Array.isArray(updated)) throw new Error('Decision recorded. Latest payable-time evidence is unavailable; retry refresh.');
      if (updated.some(row => row.work_date === decisionDate && payrollTimeNeedsReview(row)))
        throw new Error('This date still requires review. Refresh the evidence before continuing.');
      setLatestRows(updated);
      if (correcting) { setDecisionDate(null); setCorrecting(false); } else advance(updated, decisionDate);
    }} />;
  const hourly = employee.pay?.pay_basis === 'hourly';
  const calculation = employee.calculation;
  const earningsCurrent = employee.result.earningsCurrent;
  const timeBlocksCalculation = calculation?.issues?.some(issue => issue.startsWith('stale_time_evidence:'));
  const savedRegular = sum('approved_minutes', nonHolidayRows.filter(row => row.classification === 'regular'));
  const savedTotal = sum('approved_minutes') + sum('approved_extra_minutes');
  const hasSavedHours = nonHolidayRows.some(row => row.approved_minutes != null);
  const regularEarnings = earningsCurrent ? money(regular.reduce((total, line) => total + Number(line.amount), 0)) : 'Pending';
  const calculationDetail = calculation?.is_stale ? 'Calculation out of date'
    : timeBlocksCalculation ? 'Resolve changed time evidence'
    : calculation && !earningsCurrent ? 'Calculation requires review' : null;
  const metrics = [
    ['Scheduled Hours', recorded('scheduled_minutes'), nonHolidayRows.some(row => row.scheduled_minutes == null) ? 'Some dates have no scheduled hours' : null],
    ['Recorded Clock Hours', recorded('actual_minutes'), longSpans.length
      ? `${hours(sum('actual_minutes', longSpans))} across ${longSpans.length} span${longSpans.length === 1 ? '' : 's'} of 24h or more`
      : 'Elapsed clock-in to clock-out'],
    ['Saved Approved Hours', hasSavedHours ? hours(savedTotal) : '—', hasSavedHours
      ? `${hours(savedRegular)} Regular · ${hours(savedTotal - savedRegular)} other` : null],
    [earningsCurrent && rates.length ? 'Regular Pay Rate' : 'Configured Hourly Rate', rate === '—' ? rate : rates.length > 1 ? rate : `${rate} / hour`,
      earningsCurrent && rates.length ? 'From calculated Regular lines' : 'Rates can vary by date'],
    ['Regular Earnings', regularEarnings, calculationDetail],
  ];
  return <Modal title={`Time & Attendance · ${employee.name}`} description={`${month} · ${frozen ? 'Finalized evidence · Read-only' : 'Review daily evidence and payable time'}`}
    size="3xl" onClose={onClose} footerClassName="flex-wrap max-sm:[&>button]:min-h-11" footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Back to Employee Review</button>
      {canDecide && actionable.length > 0 && <button type="button" className="btn-primary" onClick={() => startReview(actionable[0])}>Continue Review</button>}
    </>}>
    <div className="space-y-3 text-sm">
      {hourly && <dl className="grid grid-cols-2 gap-x-3 gap-y-4 rounded-lg border border-border p-3 sm:grid-cols-6 lg:grid-cols-5">
        {metrics.map(([label, value, detail], index) => <div key={label} className={`min-w-0 sm:col-span-2 lg:col-span-1 ${index === 4 ? 'col-span-2 border-t border-border pt-2 sm:border-0 sm:pt-0' : ''}`}>
          <dt className="text-xs text-text-secondary">{label}</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums">{value}</dd>
          {detail && <dd className="text-xs text-text-secondary">{detail}</dd>}
        </div>)}
      </dl>}
      {evidenceIncomplete && !frozen && <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
        <p>Evidence incomplete. Some required dates are missing from this response.</p>
        {onReloadEvidence && <button type="button" className="btn-secondary btn-sm" onClick={onReloadEvidence}>Reload daily evidence</button>}
      </div>}
      <p className="text-xs text-text-secondary">{frozen ? 'Pinned evidence for this Payroll revision.'
        : `${exceptions.length - syncRows.length} need review · ${syncRows.length} need sync.`} {hourly && 'Hours exclude dates in separate PH review. Saved approvals may still need reconciliation. Regular earnings use eligible Regular time and date-effective rates.'}</p>
      {rows.some(row => row.review_state?.state === 'pay_setup_required') && <p className="text-xs text-text-secondary">Roster and attendance awaiting pay setup are available under All.</p>}
      {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Time status filter" className="flex flex-wrap gap-1.5">
          {Object.entries(groups).map(([label, items]) => <button type="button" key={label} aria-pressed={filter === label}
            className={`${filter === label ? 'btn-primary' : 'btn-secondary'} btn-sm min-h-11 md:min-h-0`} onClick={() => setFilter(label)}>{label} <span className="tabular-nums">{items.length}</span></button>)}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {issueOptions.length > 0 && <div className="w-48 max-w-full"><SelectField label="Issue" value={issueFilter} onChange={setIssueFilter}
            options={[{ value: '', label: 'All' }, ...issueOptions.map(issue => ({ value: issue, label: issue }))]} /></div>}
          <button type="button" className="btn-secondary btn-sm min-h-11 min-[701px]:hidden" onClick={toggleDateDirection}>
            Date within status · {dateDirection === 'asc' ? 'Oldest first' : 'Newest first'}
          </button>
          {!frozen && syncRows.length > 0 && onOpenSynchronization && <button type="button" className="btn-secondary btn-sm min-h-11 md:min-h-0" onClick={onOpenSynchronization}>Go to Evidence Sync</button>}
        </div>
      </div>}
      {visibleRows.length ? <DataTable density="compact" columnSpacing="compact" mobileLayout="stack" minWidth={800}
        columns={columns} rows={visibleRows} getRowKey={row => row.id} renderExpandedRow={renderExpandedRow} />
        : !evidenceIncomplete && <p className="py-6 text-text-secondary">{rows.length ? 'No dates match this filter.' : frozen ? 'No frozen daily time evidence is available for this revision.' : 'No roster, attendance or daily Payroll evidence is recorded for this period.'}</p>}
    </div>
  </Modal>;
}
