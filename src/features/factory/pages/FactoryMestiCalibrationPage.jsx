import { useCallback, useEffect, useState } from "react";
import { Download, History, Plus } from "lucide-react";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import { downloadCsv } from "../../../lib/tabularFile.js";
import { factoryService } from "../../../services/factoryService.js";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import { FactoryEvidenceGrid, FactoryOperationalSummary } from "../components/FactoryEvidencePresentation.jsx";
import FactoryFilterBar from "../components/FactoryFilterBar.jsx";
import FactoryPagination, { useFactoryClientPagination } from "../components/FactoryPagination.jsx";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import FactoryStatusBadge from "../components/FactoryStatusBadge.jsx";
import FactoryViewTabs from "../components/FactoryViewTabs.jsx";
import { Field, inputClass } from "../components/FactoryBulkSelectionModal.jsx";
import FeedXDatePicker from "../components/FeedXDatePicker.jsx";
import SearchableSelect from "../components/SearchableSelect.jsx";
import useFactoryLatestRequest from "../hooks/useFactoryLatestRequest.js";
import useFactoryMasterData from "../hooks/useFactoryMasterData.js";
import useFactoryPermissions from "../hooks/useFactoryPermissions.js";
import { formatFactoryAuditDateTime, formatFactoryDate, malaysiaBusinessDateInput } from "../utils/factoryDates.js";

const frequencies = [1, 3, 6, 12];
const tabs = [{ value: "calibration", label: "Calibration" }, { value: "setup", label: "Setup" }];
const dueOptions = { current: "Current", due_soon: "Due Soon", overdue: "Overdue", not_calibrated: "Not Calibrated" };
const resultOptions = { pass: "Pass", fail: "Fail", not_recorded: "Not Recorded" };
const verificationOptions = { verified: "Verified", awaiting_verification: "Awaiting Verification", not_recorded: "Not Recorded" };
const tones = { current: "success", due_soon: "warning", overdue: "danger", not_calibrated: "neutral", pass: "success", fail: "danger", awaiting_verification: "info", verified: "success" };
const blankFilters = { query: "", due: "", result: "", verification: "", location: "" };
const emptyRequirement = () => ({ equipment_id: "", calibration_type: "Temperature", interval_months: 1, effective_from: malaysiaBusinessDateInput(), status: "active" });
const label = (value) => value === "active" ? "Active" : "Inactive";
const frequency = (months) => `${months} month${months === 1 ? "" : "s"}`;
const dateTime = (value) => value ? `${formatFactoryAuditDateTime(value)} MYT` : "—";

function CalibrationBadge({ options, value, fallback = "not_recorded" }) {
  const status = value || fallback;
  return <FactoryStatusBadge status={options[status]} tone={tones[status] || "neutral"} />;
}

function CalibrationFilters({ filters, setFilters, rows, historical = false }) {
  const change = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const locations = [...new Set(rows.map((row) => row.location_name || row.equipment_snapshot?.location_name).filter(Boolean))].sort();
  const fields = [
    ["result", "Result", resultOptions],
    ...(!historical ? [["due", "Due Status", dueOptions]] : []),
    ["verification", "Verification", verificationOptions],
    ["location", "Location", Object.fromEntries(locations.map((name) => [name, name]))],
  ];
  const select = ([key, name, options]) => <Field key={key} label={name}>
    <SearchableSelect ariaLabel={name} value={filters[key]} options={[
      { value: "", label: "All" },
      ...Object.entries(options).filter(([value]) => !historical || value !== "not_recorded").map(([value, label]) => ({ value, label })),
    ]} placeholder="All" onChange={(value) => change(key, value)} />
  </Field>;
  const activeFilters = fields.filter(([key]) => filters[key]).map(([key, name, options]) => ({
    key, label: name, value: options[filters[key]], onRemove: () => change(key, ""),
  }));
  if (filters.query) activeFilters.unshift({ key: "query", label: "Search", value: filters.query, onRemove: () => change("query", "") });
  return <FactoryFilterBar activeFilters={activeFilters} onClear={() => setFilters(blankFilters)} moreFilters={select(fields.at(-1))}>
    <Field label="Search"><input className={inputClass()} value={filters.query} placeholder="Equipment or calibration type" onChange={(event) => change("query", event.target.value)} /></Field>
    {fields.slice(0, -1).map(select)}
  </FactoryFilterBar>;
}

function matches(row, filters, historical = false) {
  const equipment = historical ? row.equipment_snapshot || {} : row;
  const text = [equipment.equipment_name, equipment.equipment_code, row.calibration_type].join(" ").toLowerCase();
  const result = (historical ? row.result : row.latest_result) || "not_recorded";
  const verification = (historical ? row.status : row.latest_verification) || "not_recorded";
  return text.includes(filters.query.trim().toLowerCase()) &&
    (!filters.result || result === filters.result) &&
    (!filters.due || row.due_status === filters.due) &&
    (!filters.verification || verification === filters.verification) &&
    (!filters.location || equipment.location_name === filters.location);
}

function RecordCalibration({ row, onClose, onSaved }) {
  const today = malaysiaBusinessDateInput();
  const [form, setForm] = useState({ calibrated_date: today, result: "", provider_name: "", reference_no: "", notes: "" });
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const runLatest = useFactoryLatestRequest();
  const { calibrated_date: performed } = form;
  const dateError = !performed || performed > today ? "Enter a Calibration Date on or before today." : "";
  const shownPreview = preview?.date === performed ? preview : null;
  const loadingPreview = !dateError && !shownPreview && !error;
  const change = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const loadPreview = useCallback(() => {
    setPreview(null);
    setError("");
    return runLatest(() => !performed || performed > today ? null : factoryService.previewMestiCalibration(row.id, performed), {
      onSuccess: (result) => { if (result) setPreview({ ...result, date: performed }); },
      onError: (reason) => setError(reason.message || "Unable to preview Next Due."),
    });
  }, [performed, row.id, runLatest, today]);
  useEffect(() => { void loadPreview(); }, [loadPreview]);

  async function submit(event) {
    event.preventDefault();
    if (dateError || !shownPreview || !form.result || saving) return;
    setSaving(true);
    setError("");
    try {
      await factoryService.recordMestiCalibration(row.id, { ...form, scheduled_due_date: shownPreview.scheduled_due });
      onSaved();
    } catch (reason) {
      setError(reason.message || "Unable to record calibration.");
    } finally {
      setSaving(false);
    }
  }

  const nextDue = form.result === "fail" ? shownPreview?.current_due : shownPreview?.proposed_next_due;
  return <Modal title="Record Calibration" description={`${row.equipment_name} · ${row.calibration_type}`} onClose={saving ? undefined : onClose}
    footer={<><button className="btn-secondary" type="button" onClick={onClose} disabled={saving}>Cancel</button><button className="btn-primary" type="submit" form="calibration-record" disabled={saving || Boolean(dateError) || !shownPreview || !form.result}>{saving ? "Submitting…" : "Submit Record"}</button></>}>
    <form id="calibration-record" className="space-y-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Calibration Date" error={dateError}><FeedXDatePicker value={performed} placeholder="Calibration Date" maxDate={today} required error={dateError} disabled={saving} onChange={(value) => change("calibrated_date", value)} /></Field>
        <Field label="Result"><SearchableSelect ariaLabel="Calibration Result" value={form.result} options={Object.entries(resultOptions).slice(0, 2).map(([value, label]) => ({ value, label }))} placeholder="Select result" disabled={saving} onChange={(value) => change("result", value)} /></Field>
      </div>
      <div aria-live="polite" className="rounded-lg border border-border bg-surface-muted p-3">
        {loadingPreview ? <p className="text-sm text-text-secondary">Calculating Next Due…</p> : <FactoryEvidenceGrid items={[
          { label: "Scheduled Due for this record", value: formatFactoryDate(shownPreview?.scheduled_due) },
          { label: form.result === "fail" ? "Next Due stays" : "Proposed Next Due after a verified Pass", value: formatFactoryDate(nextDue) },
        ]} />}
        <p className="mt-2 text-xs text-text-secondary">{form.result === "fail" ? "A failed calibration does not renew validity." : "Verification uses the actual Calibration Date as the effective date."}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Provider"><input className={inputClass()} value={form.provider_name} disabled={saving} onChange={(event) => change("provider_name", event.target.value)} /></Field>
        <Field label="Reference No."><input className={inputClass()} value={form.reference_no} disabled={saving} onChange={(event) => change("reference_no", event.target.value)} /></Field>
      </div>
      <Field label="Notes"><textarea className={inputClass()} value={form.notes} disabled={saving} onChange={(event) => change("notes", event.target.value)} /></Field>
      {error && <p role="alert" className="text-sm text-rose-700">{error} <button className="btn-secondary" type="button" onClick={loadPreview}>Refresh Preview</button></p>}
    </form>
  </Modal>;
}

function CalibrationHistory({ requirement, onClose, canVerify, onVerified, onNotify }) {
  const [state, setState] = useState({ rows: [], loading: true, error: "" });
  const [filters, setFilters] = useState(blankFilters);
  const [selectedId, setSelectedId] = useState("");
  const [verifying, setVerifying] = useState(false);
  const runLatest = useFactoryLatestRequest();
  const load = useCallback(() => runLatest(() => factoryService.listMestiCalibrationRecords(), {
    onStart: () => setState((current) => ({ ...current, loading: true, error: "" })),
    onSuccess: (rows) => setState({ rows, loading: false, error: "" }),
    onError: (reason) => setState((current) => ({ ...current, loading: false, error: reason.message || "Unable to load Calibration History." })),
  }), [runLatest]);
  useEffect(() => { void load(); }, [load]);
  const scoped = state.rows.filter((row) => !requirement || row.logical_requirement_id === requirement.logical_requirement_id);
  const visible = scoped.filter((row) => matches(row, filters, true));
  const filterSignature = JSON.stringify(filters);
  const pagination = useFactoryClientPagination("mesti.calibration.history", visible.length, 20, filterSignature);
  const selected = state.rows.find((row) => row.id === selectedId);
  const detailColumns = [
    { key: "date", label: "Calibration Date", render: (row) => formatFactoryDate(row.calibrated_date) },
    { key: "equipment", label: "Equipment", render: (row) => <EquipmentName row={row.equipment_snapshot} /> },
    { key: "type", label: "Calibration Type", render: (row) => row.calibration_type },
    { key: "due", label: "Scheduled Due", render: (row) => formatFactoryDate(row.scheduled_due_date) },
    { key: "result", label: "Result", render: (row) => <CalibrationBadge options={resultOptions} value={row.result} /> },
    { key: "status", label: "Verification", render: (row) => <CalibrationBadge options={verificationOptions} value={row.status} /> },
    { key: "actions", label: "Actions", align: "right", render: (row) => <FactoryRowActions onView={() => setSelectedId(selectedId === row.id ? "" : row.id)} viewLabel="View calibration evidence" /> },
  ];

  async function verify() {
    if (verifying || !selected || selected.recorded_by_current_user) return;
    setVerifying(true);
    try {
      await factoryService.verifyMestiCalibration(selected.id);
      await load();
      onVerified();
      onNotify?.({ title: "Calibration verified", tone: "success" });
    } catch (reason) {
      onNotify?.({ title: reason.message || "Unable to verify calibration.", tone: "danger" });
    } finally {
      setVerifying(false);
    }
  }

  function exportHistory() {
    downloadCsv("calibration-history.csv", [
      ["Equipment", "Equipment Code", "Location", "Calibration Type", "Requirement Version", "Calibration Date", "Scheduled Due", "Result", "Verification", "Provider", "Reference No.", "Notes", "Recorded By", "Recorded At", "Verified By", "Verified At"],
      ...visible.map((row) => [row.equipment_snapshot?.equipment_name, row.equipment_snapshot?.equipment_code, row.equipment_snapshot?.location_name, row.calibration_type, row.requirement_version, row.calibrated_date, row.scheduled_due_date, resultOptions[row.result], verificationOptions[row.status], row.provider_name, row.reference_no, row.notes, row.recorded_by_name, row.recorded_at, row.verified_by_name, row.verified_at]),
    ]);
  }

  return <Modal title="Calibration History" size="xl" description={requirement ? `${requirement.equipment_name} · ${requirement.calibration_type}` : undefined} onClose={onClose}
    footer={<><button className="btn-secondary" type="button" onClick={onClose}>Close</button><button className="btn-primary" type="button" disabled={!visible.length || state.loading || Boolean(state.error)} onClick={exportHistory}><Download size={15} aria-hidden="true" /> Export CSV</button></>}>
    <div className="space-y-4">
      <CalibrationFilters filters={filters} setFilters={setFilters} rows={scoped} historical />
      {state.error && <p role="alert" className="text-sm text-rose-700">{state.error} <button className="btn-secondary" onClick={load}>Retry</button></p>}
      <FactoryDataSurface>
        <FactoryTable rows={visible.slice(pagination.from, pagination.to)} columns={detailColumns} mobileLayout="stack" loading={state.loading}
          emptyTitle={state.error ? "History unavailable" : "No matching calibration records"}
          renderAfterRow={(row) => row.id === selectedId && selected ? <div className="rounded-lg border border-border p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Evidence · {formatFactoryDate(selected.calibrated_date)}</h3>
          <button type="button" className="btn-secondary" onClick={() => setSelectedId("")}>Hide Evidence</button>
        </div>
        <FactoryEvidenceGrid items={[
          { label: "Requirement", value: `${selected.calibration_type} · v${selected.requirement_version}` },
          { label: "Scheduled Due", value: formatFactoryDate(selected.scheduled_due_date) },
          { label: "Recorded By", value: selected.recorded_by_name },
          { label: "Recorded At", value: dateTime(selected.recorded_at) },
          { label: "Verified By", value: selected.verified_by_name },
          { label: "Verified At", value: dateTime(selected.verified_at) },
          { label: "Provider", value: selected.provider_name },
          { label: "Reference No.", value: selected.reference_no },
          { label: "Notes", value: selected.notes, fullWidth: true },
        ]} />
        {selected.status === "awaiting_verification" && canVerify && (
          selected.recorded_by_current_user
            ? <p className="mt-3 text-sm text-text-secondary">Another authorized employee must verify this record.</p>
            : <button className="btn-primary mt-3" type="button" disabled={verifying} onClick={verify}>{verifying ? "Verifying…" : "Verify Calibration"}</button>
        )}
      </div> : null} />
        <FactoryPagination page={pagination.page} pageSize={pagination.pageSize} total={visible.length}
          onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} noun="calibrations" />
      </FactoryDataSurface>

    </div>
  </Modal>;
}

function EquipmentName({ row }) {
  return <div><div className="font-semibold text-text-primary">{row?.equipment_name || "—"}</div><div className="text-xs text-text-secondary">{row?.equipment_code}</div></div>;
}

export default function FactoryMestiCalibrationPage({ onNotify, onRefreshFactoryData }) {
  const master = useFactoryMasterData();
  const { can } = useFactoryPermissions();
  const [tab, setTab] = useState("calibration");
  const [schedule, setSchedule] = useState([]);
  const [requirement, setRequirement] = useState(null);
  const [recording, setRecording] = useState(null);
  const [history, setHistory] = useState(null);
  const [filters, setFilters] = useState(blankFilters);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const runLatest = useFactoryLatestRequest();
  const requirements = master.mestiCalibrationRequirements || [];
  const equipment = master.equipment || [];
  const canManage = can("factory_mesti_calibration.manage");
  const canRecord = canManage || can("factory_mesti_calibration.complete");
  const canVerify = canManage || can("factory_mesti_calibration.review");
  const active = schedule.filter((row) => row.status !== "inactive");
  const visible = active.filter((row) => matches(row, filters));
  const summary = Object.entries(dueOptions).map(([status, label]) => ({
    label, value: active.filter((row) => row.due_status === status).length, tone: tones[status],
  }));
  const failures = active.filter((row) => row.unresolved_failure).length;

  const load = useCallback(() => runLatest(() => factoryService.listMestiCalibrationSchedule(), {
    onStart: () => { setLoading(true); setError(""); },
    onSuccess: (rows) => { setSchedule(rows); setLoading(false); },
    onError: (reason) => { setError(reason.message || "Unable to load Calibration."); setLoading(false); },
  }), [runLatest]);
  useEffect(() => { void load(); }, [load]);

  async function saveRequirement(event) {
    event.preventDefault();
    try {
      const saved = await factoryService.saveMestiCalibrationRequirement(requirement);
      setRequirement(null);
      await onRefreshFactoryData?.({ silent: true });
      await load();
      onNotify?.({ title: saved?.version_created ? "Calibration requirement version created" : "Calibration requirement saved", tone: "success" });
    } catch (reason) {
      setError(reason.message);
    }
  }

  const scheduleColumns = [
    { key: "equipment", label: "Equipment", render: (row) => <EquipmentName row={row} /> },
    { key: "category", label: "Category", render: (row) => row.category_name || "—" },
    { key: "location", label: "Location", render: (row) => row.location_name || "—" },
    { key: "type", label: "Calibration Type", render: (row) => row.calibration_type },
    { key: "frequency", label: "Frequency", render: (row) => frequency(row.interval_months) },
    { key: "last", label: "Last Calibration", render: (row) => <div>
      <div>{formatFactoryDate(row.latest_date)}</div>
      {row.latest_date && <div className="text-xs text-text-secondary">Last valid {(row.last_calibration ? formatFactoryDate(row.last_calibration) : "not recorded")}</div>}
    </div> },
    { key: "result", label: "Result", render: (row) => <div className="space-y-1">
      <CalibrationBadge options={resultOptions} value={row.latest_result} />
      {row.latest_verification && <div className="text-xs text-text-secondary">{verificationOptions[row.latest_verification]}</div>}
    </div> },
    { key: "next", label: "Next Due", render: (row) => formatFactoryDate(row.next_due) },
    { key: "status", label: "Due Status", render: (row) => <div className="space-y-1">
      <CalibrationBadge options={dueOptions} value={row.due_status} />
      {row.unresolved_failure && <div><FactoryStatusBadge status="Failure unresolved" tone="danger" /></div>}
    </div> },
    { key: "actions", label: "Actions", align: "right", render: (row) => <FactoryRowActions
      primaryAction={canRecord ? { label: "Record Calibration", onClick: () => setRecording(row) } : null}
      directActions={[{ label: "History", icon: History, variant: "button", onClick: () => setHistory({ requirement: row }) }]} /> },
  ];
  const setupColumns = [{ key: "equipment", label: "Equipment", render: (row) => row.equipment?.name || "—" }, { key: "type", label: "Calibration Type", render: (row) => row.calibration_type }, { key: "frequency", label: "Frequency", render: (row) => `${row.interval_months} months` }, { key: "effective", label: "Effective From", render: (row) => formatFactoryDate(row.effective_from) }, { key: "version", label: "Version", render: (row) => `Version ${row.version_no}` }, { key: "status", label: "Status", render: (row) => <FactoryStatusBadge tone={row.status === "active" ? "success" : "neutral"}>{label(row.status)}</FactoryStatusBadge> }, { key: "actions", label: "Actions", align: "right", render: (row) => <FactoryRowActions directSingleSecondary secondaryActions={canManage ? [{ label: "Edit", onClick: () => setRequirement({ ...row }) }] : []} /> }];
  return <div className="space-y-5">
    <PageHeader section="MeSTI" title="Calibration Schedule & Record"
      actions={<button className="btn-secondary" type="button" onClick={() => setHistory({})}><History size={15} aria-hidden="true" /> Calibration History</button>} />
    <FactoryViewTabs value={tab} onChange={setTab} tabs={tabs} />
    {error && <div role="alert" className="text-sm text-rose-700">{error} <button className="btn-secondary" type="button" onClick={load}>Retry</button></div>}
    {tab === "calibration" ? <>
      {(!loading || schedule.length > 0) && !error && <FactoryOperationalSummary items={[...summary, { label: "Unresolved Failures", value: failures, tone: failures ? "danger" : "neutral" }]} />}
      <CalibrationFilters filters={filters} setFilters={setFilters} rows={active} />
      <FactoryDataSurface><FactoryTable rows={visible} columns={scheduleColumns} mobileLayout="stack" loading={loading}
        emptyTitle={error ? "Calibration schedule unavailable" : "No matching calibration requirements"} emptyDescription={!error && !active.length ? "Create an active requirement in Setup." : undefined} /></FactoryDataSurface>
    </> : <><div className="flex justify-end">{canManage && <button className="btn-primary" type="button" onClick={() => setRequirement(emptyRequirement())}><Plus size={15} aria-hidden="true" /> Create Requirement</button>}</div>
      <FactoryDataSurface><FactoryTable rows={requirements} columns={setupColumns} mobileLayout="stack" emptyTitle="No Calibration Requirements" /></FactoryDataSurface>
    </>}
    {requirement ? <Modal title={requirement.id ? "Edit Calibration Requirement" : "Create Calibration Requirement"} onClose={() => setRequirement(null)} footer={<><button className="btn-secondary" type="button" onClick={() => setRequirement(null)}>Cancel</button><button className="btn-primary" type="submit" form="calibration-requirement">Save Requirement</button></>}><form id="calibration-requirement" className="grid gap-3" onSubmit={saveRequirement}><Field label="Equipment"><SearchableSelect value={requirement.equipment_id} options={equipment.filter((item) => item.status === "active" || item.id === requirement.equipment_id).map((item) => ({ value: item.id, label: `${item.name} · ${item.location?.location_name || "No location"}` }))} onChange={(equipment_id) => setRequirement((current) => ({ ...current, equipment_id }))} /></Field><Field label="Calibration Type"><input className={inputClass()} value={requirement.calibration_type} onChange={(event) => setRequirement((current) => ({ ...current, calibration_type: event.target.value }))} /></Field><Field label="Interval"><SearchableSelect value={String(requirement.interval_months)} options={frequencies.map((value) => ({ value: String(value), label: `${value} month${value === 1 ? "" : "s"}` }))} onChange={(value) => setRequirement((current) => ({ ...current, interval_months: Number(value) }))} /></Field><Field label="Effective From"><FeedXDatePicker value={requirement.effective_from} onChange={(effective_from) => setRequirement((current) => ({ ...current, effective_from }))} /></Field><Field label="Status"><SearchableSelect value={requirement.status} options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} onChange={(status) => setRequirement((current) => ({ ...current, status }))} /></Field></form></Modal> : null}
    {recording && <RecordCalibration row={recording} onClose={() => setRecording(null)} onSaved={() => {
      setRecording(null); void load(); onNotify?.({ title: "Calibration recorded", tone: "success" });
    }} />}
    {history && <CalibrationHistory requirement={history.requirement} onClose={() => setHistory(null)}
      canVerify={canVerify} onVerified={load} onNotify={onNotify} />}
  </div>;
}
