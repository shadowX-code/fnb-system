import AdminSegmentedControl from "../../components/forms/AdminSegmentedControl.jsx";
import { useEffect, useRef, useState } from "react";
import AdminSummaryGrid from "../../components/ui/AdminSummaryGrid.jsx";
import { AudioLines, ListChecks, ClipboardCheck, Video } from "lucide-react";
import SelectField from "../../components/forms/SelectField.jsx";
import Modal from "../../components/feedback/Modal.jsx";
import {
  candidateTimeline,
  preferenceLabels,
  formatRecruitmentTime,
} from "./candidateOperations.js";
import { RecruitmentState } from "./RecruitmentPresentation.jsx";
import {
  reviewAreas,
  fitLabels,
  coverageLabels,
} from "./reviewIntelligence.js";
import { explicitRequirements } from "../../../supabase/functions/recruitment-report/report.ts";
import AdminFormField from "../../components/forms/AdminFormField.jsx";
import DatePickerField from "../../components/forms/DatePickerField.jsx";
import { recruitmentService } from "./recruitmentService.js";
const label = {
  candidate_stated: "Candidate-stated",
  interpretation: "AI interpretation",
  unresolved: "Unresolved",
};
const decisionLabels = {
  review: "Awaiting review",
  shortlisted: "Shortlisted",
  final_interview: "Final interview",
  rejected: "Rejected",
  hired: "Hired",
};
function Finding({ finding, showTurn, showRecording }) {
  return (
    <div className="my-2">
      <p>
        <span className="mr-2 text-xs font-semibold text-text-muted">
          {label[finding.kind]}
        </span>
        {finding.text}
      </p>
      <div className="mt-1 flex flex-wrap gap-2">
        {finding.evidence?.map((e) => (
          <span
            key={e.turn_id}
            className="inline-flex flex-wrap items-center gap-2"
          >
            <button
              className="text-sm underline"
              onClick={() => showTurn(e.turn_id)}
            >
              Turn {e.turn_number}
            </button>
            {(e.recordings || []).map((r) => (
              <button
                key={r.unit_id}
                className="text-sm underline"
                onClick={() => showRecording(r)}
              >
                Recording {r.sequence} · ~{Math.round(r.offset_seconds)}s
              </button>
            ))}
            {!e.recordings?.length && (
              <span className="text-xs text-text-muted">
                Recording correspondence unavailable
              </span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
export default function RecruitmentEvidenceReview({
  application,
  onClose,
  onChanged,
  test = false,
}) {
  const [section, setSection] = useState("overview");
  const [disputedTurn, setDisputedTurn] = useState(null),
    [disputeReason, setDisputeReason] = useState(""),
    [corroboratingTurn, setCorroboratingTurn] = useState(null),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [reportId, setReportId] = useState(""),
    [focusTurn, setFocusTurn] = useState(null),
    [decision, setDecision] = useState(""),
    [reason, setReason] = useState("");
  const [hire, setHire] = useState({
    full_name: application.name,
    contact: application.contact,
    nationality: "",
    ic_no: "",
    employment_type: "probation",
    joined_date: "",
    initial_employment_effective_from: "",
    duplicate_name_reason: "",
  });
  const [attemptId, setAttemptId] = useState(application.attemptId || null);
  const transcriptSection = useRef(null),
    recordingSection = useRef(null),
    decisionSection = useRef(null);
  const retry = useRef(null),
    turnRefs = useRef({}),
    videoRefs = useRef({});
  const load = async () => {
    const d = await recruitmentService.managerEvidence(
      application.id,
      attemptId,
    );
    setData(d);
    return d;
  };
  useEffect(() => {
    let active = true;
    recruitmentService
      .managerEvidence(application.id, attemptId)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [application.id, attemptId]);
  const report =
    data?.reports.find((r) => r.id === reportId) || data?.reports[0];
  const source = report?.source_snapshot;
  const turns = data?.turns || source?.turns || [],
    scenarios =
      source?.config.scenario_briefs ||
      data?.scenarios.map((s) => s.brief) ||
      [];
  async function act(fn) {
    setError("");
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged?.();
    } catch (e) {
      setError(e.message || "Unable to save.");
    } finally {
      setBusy(false);
    }
  }
  async function generate(newVersion = false) {
    await act(async () => {
      const hasReviewedTurns = data?.events?.some(event => event.action === "natural_voice_turn_reviewed");
      if (hasReviewedTurns) await recruitmentService.assessReviewedNaturalTurns(application.id, data.attempt.id);
      await recruitmentService.generateReport(
        application.id,
        crypto.randomUUID(),
        newVersion || hasReviewedTurns,
        attemptId,
      );
    });
  }
  function showTurn(id) {
    setSection("evidence");
    if (transcriptSection.current) transcriptSection.current.open = true;
    setFocusTurn(id);
    requestAnimationFrame(() => {
      turnRefs.current[id]?.scrollIntoView({ block: "center" });
      turnRefs.current[id]?.focus({ preventScroll: true });
    });
  }
  function showRecording(ref) {
    setSection("evidence");
    if (recordingSection.current) recordingSection.current.open = true;
    requestAnimationFrame(() => { const video = videoRefs.current[ref.unit_id];
    if (video) {
      video.scrollIntoView({ behavior: "smooth", block: "center" });
      if (video.readyState) video.currentTime = ref.offset_seconds;
      else {
        video.addEventListener("loadedmetadata", () => {
          if (videoRefs.current[ref.unit_id] === video) video.currentTime = ref.offset_seconds;
        }, { once: true });
        video.load();
      }
    }});
  }

  async function saveDecision() {
    await act(async () => {
      const payload = {
        applicationId: application.id,
        expectedState: data.application.decision_state,
        decision,
        reason,
        hire: decision === "hired" ? hire : null,
        reportId: ["ready", "unusable"].includes(report?.status)
          ? report.id
          : null,
      };
      const fingerprint = JSON.stringify(payload);
      if (retry.current?.fingerprint !== fingerprint)
        retry.current = { fingerprint, id: crypto.randomUUID() };
      await recruitmentService.decide({
        ...payload,
        requestId: retry.current.id,
      });
      setDecision("");
      setReason("");
      retry.current = null;
    });
  }
  const finalized = ["completed", "partial", "failed"].includes(
      data?.attempt?.status,
    ),
    state = data?.application.decision_state;
  const areas = data ? reviewAreas(data, report) : [];
  const requirements = explicitRequirements(
    source?.config || { opening_requirements: data?.opening_requirements },
  );
  const patchHire = (k, v) => setHire((h) => ({ ...h, [k]: v }));
  return (
    <Modal
      title={test ? "Test interview review" : "Application review"}
      size="3xl"
      panelClassName="recruitment-review"
      bodyClassName="!p-0"
      onClose={onClose}
      footer={
        <>
          <button
            className="btn-secondary"
            disabled={busy}
            onClick={() => act(async () => {})}
          >
            Refresh evidence
          </button>
          {data && !test && (
            <button
              className="btn-primary"
              onClick={() => {
                setSection("decision");
                requestAnimationFrame(() => decisionSection.current?.scrollIntoView({ block: "start" }));
                decisionSection.current?.focus({ preventScroll: true });
              }}
            >
              Manager decision
            </button>
          )}
        </>
      }
    >
      {error && (
        <p role="alert" className="mb-4 text-red-700">
          {error}
        </p>
      )}
      {!data ? (
        <p>Loading application…</p>
      ) : (
        <div className="recruitment-review-content">
          <nav className="recruitment-review-sections" aria-label="Application review sections">
            <AdminSegmentedControl value={section} onChange={setSection} label="Application review" options={[
              {value:"overview",label:"Overview"}, {value:"assessment",label:"Assessment"}, {value:"fit",label:"Job Fit"}, {value:"evidence",label:"Interview Evidence"}, ...(!test ? [{value:"decision",label:"Decision"}] : [])
            ]} />
          </nav>
          <div className="recruitment-review-main">
            <header
              id="review-overview"
              tabIndex={-1}
              className="space-y-2 border-b border-border pb-5"
            >
              {data.attempts.length > 1 && (
                <AdminFormField label="Interview attempt">
                  <SelectField
                    value={data.attempt?.id || ""}
                    onChange={(value) => {
                      setReportId("");
                      setAttemptId(value);
                      setData(null);
                    }}
                    ariaLabel="Interview attempt"
                    options={data.attempts.map((t, i) => ({
                      value: t.id,
                      label: `${i === 0 ? "Latest" : "Earlier"} · ${t.status === "failed" ? "Evidence incomplete" : t.status} · ${new Date(t.created_at).toLocaleString()}`,
                    }))}
                  />
                </AdminFormField>
              )}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold">
                    {data.attempt?.profile_name || data.candidate.full_name}
                  </h3>
                  <p className="text-sm text-text-secondary mt-1">
                    {preferenceLabels[data.application.employment_preference] ||
                      "Unknown preference"}{" "}
                    · {data.application.opening_title_snapshot} ·{" "}
                    {data.application.workplace_snapshot}
                  </p>
                </div>
                <RecruitmentState value={state}>
                  {decisionLabels[state]}
                </RecruitmentState>
              </div>
              <details className="recruitment-review-preference">
                <summary>Update employment preference</summary>{" "}
                <AdminFormField label="Employment preference">
                  <SelectField
                    ariaLabel="Employment preference"
                    disabled={
                      !data.can_manage ||
                      busy ||
                      ["hired", "rejected"].includes(
                        data.application.decision_state,
                      )
                    }
                    value={data.application.employment_preference || "unknown"}
                    onChange={(value) =>
                      act(() =>
                        recruitmentService.setPreference(application.id, value),
                      )
                    }
                    options={Object.entries(preferenceLabels).map(
                      ([value, label]) => ({ value, label }),
                    )}
                  />
                </AdminFormField>
              </details>
              <AdminSummaryGrid
                variant="compact"
                ariaLabel="Review snapshot"
                className="recruitment-review-snapshot"
                items={[
                  {
                    label: "Interview",
                    icon: AudioLines,
                    value:
                      data.attempt?.status === "failed"
                        ? "Incomplete"
                        : ["completed", "partial"].includes(
                              data.attempt?.status,
                            )
                          ? "Completed"
                          : data.attempt?.status?.replaceAll("_", " ") ||
                            "Not started",
                    helper: [
                      data.attempt?.interview_started_at &&
                      data.attempt?.interview_ended_at
                        ? `${Math.max(0, Math.round((Date.parse(data.attempt.interview_ended_at) - Date.parse(data.attempt.interview_started_at)) / 60000))} min elapsed`
                        : null,
                      data.attempt?.interview_ended_at
                        ? formatRecruitmentTime(data.attempt.interview_ended_at)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                    helperClassName: "whitespace-normal leading-relaxed",
                    valueClassName: "text-sm font-semibold",
                  },
                  {
                    label: "Requirement fit",
                    icon: ListChecks,
                    value:
                      report?.status === "ready" &&
                      report.body.opening_requirements?.length
                        ? `${report.body.opening_requirements.filter((f) => f.state === "meets").length} / ${report.body.opening_requirements.length} meets`
                        : "Not assessed",
                    helper:
                      report?.status === "ready" &&
                      report.body.opening_requirements?.length
                        ? `${report.body.opening_requirements.filter((f) => f.state === "does_not_meet").length} does not meet · ${report.body.opening_requirements.filter((f) => f.state === "unclear").length} unclear`
                        : "Explicit job requirements",
                    helperClassName: "whitespace-normal leading-relaxed",
                    valueClassName: "text-sm font-semibold",
                  },
                  {
                    label: "Evidence",
                    icon: ClipboardCheck,
                    value: `${areas.filter((a) => a.state === "covered").length} Covered`,
                    helper: `${areas.filter((a) => a.state === "partial").length} Partial · ${areas.filter((a) => a.state === "unresolved").length} Unresolved`,
                    helperClassName: "whitespace-normal leading-relaxed",
                    valueClassName: "text-sm font-semibold",
                  },
                  {
                    label: "Recording",
                    icon: Video,
                    value: data.attempt?.recording_state || "Not started",
                    helper: data.events.filter(
                      (e) => e.action === "recording_gap",
                    ).length
                      ? `${data.events.filter((e) => e.action === "recording_gap").length} disclosed gaps`
                      : "Original evidence",
                    tone: ["failed", "invalid"].includes(
                      data.attempt?.recording_state,
                    )
                      ? "danger"
                      : data.attempt?.recording_state === "partial"
                        ? "warning"
                        : "neutral",
                    helperClassName: "whitespace-normal leading-relaxed",
                    valueClassName: "text-sm font-semibold",
                  },
                ]}
              />
            </header>
            {!data.launch_ready && (
              <p
                role="status"
                className="rounded-lg bg-surface-muted p-3 text-sm"
              >
                Not ready for real candidate collection: approved consent copy
                is still required. Synthetic QA only.
              </p>
            )}
            <section hidden={section!=="overview"} id="review-summary" tabIndex={-1}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-semibold">AI Interview Summary</h3>
                {data.reports.length > 1 && (
                  <SelectField
                    value={report?.id || ""}
                    onChange={(value) => setReportId(value)}
                    ariaLabel="Report version"
                    options={data.reports.map((r) => ({
                      value: r.id,
                      label: `Version ${r.version} · ${r.status}${r.reviews ? " · reviewed" : ""}`,
                    }))}
                  />
                )}
              </div>
              {!report ? (
                <p className="my-3 text-text-secondary">
                  {finalized
                    ? "Interview summary is being prepared. Original evidence remains available."
                    : "The report becomes available after the interview is finalized."}
                </p>
              ) : (
                <>
                  <p className="my-2 text-xs text-text-muted">
                    Version {report.version} · {report.status} ·{" "}
                    {new Date(report.created_at).toLocaleString()}
                    {report.reviews ? " · Manager reviewed" : ""} · Evidence
                    pinned to this version
                  </p>
                  {report.status === "ready" ? (
                    <>
                      <ul className="my-3 space-y-2 text-sm leading-relaxed max-w-[75ch]">
                        {report.body.candidate_snapshot
                          .filter((f) => f.kind === "candidate_stated")
                          .map((f, i) => (
                            <li key={i}>{f.text}</li>
                          ))}
                      </ul>
                      {!report.body.candidate_snapshot.some(
                        (f) => f.kind === "candidate_stated",
                      ) && (
                        <p className="text-sm text-text-secondary">
                          No factual candidate snapshot established.
                        </p>
                      )}
                      <details className="text-sm text-text-secondary">
                        <summary className="cursor-pointer py-2">
                          Summary sources
                        </summary>
                        {report.body.candidate_snapshot
                          .filter((f) => f.kind === "candidate_stated")
                          .map((f, i) => (
                            <Finding
                              key={i}
                              finding={f}
                              showTurn={showTurn}
                              showRecording={showRecording}
                            />
                          ))}
                      </details>
                    </>
                  ) : report.status === "unusable" ? (
                    <p>{report.body.unusable_reason}</p>
                  ) : (
                    <p>
                      {report.status === "failed"
                        ? "Report generation failed. Transcript and recordings remain available."
                        : "Interview summary is being prepared. Original evidence remains available."}
                    </p>
                  )}
                </>
              )}
              {finalized && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-text-secondary">
                    Report actions & versions
                  </summary>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(!report ||
                      ["queued", "generating"].includes(report.status)) && (
                      <button
                        disabled={busy}
                        className="btn-secondary"
                        onClick={() => generate()}
                      >
                        {busy ? "Generating…" : "Generate interview report"}
                      </button>
                    )}
                    {["ready", "unusable", "failed"].includes(report?.status) &&
                      data.can_manage && (
                        <button
                          className="btn-secondary"
                          disabled={busy}
                          onClick={() => generate(true)}
                        >
                          Generate new version
                        </button>
                      )}
                    {["ready", "unusable"].includes(report?.status) &&
                      data.can_manage && (
                        <button
                          className="btn-secondary"
                          disabled={busy || !!report.reviews}
                          onClick={() =>
                            act(() =>
                              recruitmentService.reviewReport(report.id),
                            )
                          }
                        >
                          {report.reviews ? "Reviewed" : "Mark report reviewed"}
                        </button>
                      )}
                  </div>
                </details>
              )}
            </section>
            {section==="overview" && <section className="space-y-3" aria-label="Assessment and constraints">
              {report?.body?.assessments?.length>0 && <><h3 className="font-semibold">Assessment overview</h3><div className="divide-y divide-border">{report.body.assessments.map(a=><div key={a.index} className="flex items-start justify-between gap-3 py-2 text-sm"><span><strong>{a.area}</strong><span className="mt-1 block text-text-secondary">{a.finding.text}</span></span><span className="shrink-0 font-medium">{a.status==="assessed"?`Level ${a.level} / 4`:"Insufficient Evidence"}</span></div>)}</div><button className="btn-secondary" onClick={()=>setSection("assessment")}>Inspect criteria & evidence</button></>}
              {report?.body?.opening_requirements?.some(r=>r.state==="does_not_meet") && <><h3 className="font-semibold">Established constraints</h3>{report.body.opening_requirements.filter(r=>r.state==="does_not_meet").map(r=><p key={r.key} className="text-sm text-text-secondary">{r.finding.text}</p>)}<button className="text-sm text-primary underline" onClick={()=>setSection("fit")}>Inspect job fit & sources</button></>}
            </section>}
            <section hidden={section!=="assessment"} aria-label="Rubric assessment">
              <h3 className="font-semibold">Job-related Assessment</h3>
              <p className="mt-1 text-sm text-text-secondary">Demonstrated behavior against the pinned profile’s criteria. Coverage describes understanding, not assessment level. Missing evidence is unscored.</p>
              {!(source?.assessment_plan || data.interview_profile?.definition?.evidence_areas?.some(a=>a.rubric)) && <p className="my-3 text-sm text-text-secondary">No rubric was published for this interview’s profile version. Historical evidence has not been scored.</p>}
              <div className="divide-y divide-border">{areas.map(area=>{
                const assessment = report?.status==="ready" ? report.body.assessments?.find(a=>a.index===area.topic_index) : null;
                const rubric = source?.assessment_plan?.areas.find(a=>a.index===area.topic_index)?.rubric || data.interview_profile?.definition?.evidence_areas?.[area.topic_index]?.rubric;
                return <div key={area.topic_index} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">{area.topic}</h4><span className="text-sm font-medium">{assessment?.status==="assessed"?`Level ${assessment.level} / 4`:assessment?"Insufficient Evidence":rubric?"Awaiting assessment":"No rubric in this version"}</span></div>
                  {assessment && <><p className="mt-1 text-sm text-text-secondary">{assessment.finding.text}</p>{assessment.criterion && <p className="mt-2 text-sm">Criterion: {assessment.criterion}</p>}<details className="mt-2 text-sm"><summary>Supporting evidence · {assessment.finding.evidence.length}</summary><Finding finding={assessment.finding} showTurn={showTurn} showRecording={showRecording}/></details></>}
                  {rubric && <details className="mt-2 text-sm"><summary>Role-specific rubric</summary><ol className="mt-2 space-y-2">{rubric.levels.map(l=><li key={l.level}><strong>Level {l.level}</strong> · {l.criteria}</li>)}</ol></details>}
                </div>;
              })}</div>
              <p className="mt-3 text-xs text-text-muted">AI-assisted assessment requires human review. No overall score or hiring recommendation.</p>
            </section>
            <section
              hidden={section!=="fit"}
              id="review-requirements"
              tabIndex={-1}
              aria-labelledby="opening-requirements-heading"
            >
              <h3
                tabIndex={-1}
                id="opening-requirements-heading"
                className="text-base font-semibold"
              >
                Opening Requirements
              </h3>
              <p className="mt-1 text-sm text-text-muted">
                Evidence for this job’s explicit requirements.
              </p>
              {!requirements.length && (
                <p className="mt-3 text-sm text-text-secondary">
                  No explicit opening requirements configured.
                </p>
              )}
              <div className="mt-3 divide-y divide-border">
                {requirements.map((r) => {
                  const fit =
                    report?.status === "ready"
                      ? report.body.opening_requirements?.find(
                          (f) => f.key === r.key,
                        )
                      : null;
                  return (
                    <div
                      key={r.key}
                      className="recruitment-requirement-row py-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="font-medium text-sm">{r.requirement}</p>
                        <RecruitmentState
                          kind="fit"
                          value={fit?.state || "unclear"}
                        />
                      </div>
                      <p className="mt-1 text-sm text-text-secondary">
                        {fit?.finding.text ||
                          (report?.status === "ready"
                            ? "This historical report does not assess requirement fit. Generate a new version to evaluate cited evidence."
                            : "Awaiting evidence assessment.")}
                      </p>
                      {fit?.finding.evidence.length > 0 && (
                        <details className="mt-1 text-sm">
                          <summary className="cursor-pointer py-1 text-text-secondary">
                            Supporting evidence · {fit.finding.evidence.length}
                          </summary>
                          <Finding
                            finding={fit.finding}
                            showTurn={showTurn}
                            showRecording={showRecording}
                          />
                        </details>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
            <section hidden={section!=="evidence"} aria-labelledby="interview-evidence-heading">
              <h3
                tabIndex={-1}
                id="interview-evidence-heading"
                className="text-base font-semibold"
              >
                Interview Evidence
              </h3>
              <p className="mt-1 text-sm text-text-muted">
                {data.interview_profile?.name || "Interview plan"}
                {data.interview_profile
                  ? ` v${data.interview_profile.version}`
                  : ""}{" "}
                · Current finding per area
                {source ? " in the selected report snapshot" : ""}.
              </p>
              <div className="mt-3 divide-y divide-border">
                {areas.map((area) => (
                  <details key={area.topic_index} className="group py-3">
                    <summary className="cursor-pointer list-none rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{area.topic}</span>
                        <RecruitmentState kind="coverage" value={area.state} />
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-text-secondary max-w-[75ch]">
                        {area.text}
                      </p>
                      {report?.body?.opening_requirements
                        ?.filter(
                          (r) =>
                            (area.topic === "Shift Flexibility" &&
                              ["weekend_required", "closing_shift"].includes(
                                r.key,
                              )) ||
                            (area.topic === "Availability / Start Date" &&
                              r.key === "preferred_start"),
                        )
                        .map((r) => (
                          <p
                            key={r.key}
                            className="mt-1 text-xs text-text-secondary"
                          >
                            {r.key === "weekend_required"
                              ? "Weekend requirement"
                              : r.key === "closing_shift"
                                ? "Closing shift requirement"
                                : "Preferred start"}
                            : {fitLabels[r.state]}
                          </p>
                        ))}
                      <span className="mt-2 inline-block text-xs text-text-muted">
                        {area.evidenceIds.length} supporting{" "}
                        {area.evidenceIds.length === 1 ? "turn" : "turns"} ·{" "}
                        <span className="group-open:hidden">View evidence</span>
                        <span className="hidden group-open:inline">
                          Hide evidence
                        </span>
                      </span>
                    </summary>
                    <div className="mt-3 space-y-3 text-sm">
                      {area.finding && (
                        <Finding
                          finding={area.finding}
                          showTurn={showTurn}
                          showRecording={showRecording}
                        />
                      )}
                      {area.evidenceIds.map((id) => {
                        const turn = turns.find((t) => t.id === id);
                        return (
                          <div
                            key={id}
                            className="rounded-lg bg-surface-muted p-3"
                          >
                            <p className="whitespace-pre-wrap">
                              {turn?.transcript}
                            </p>
                            <button
                              className="mt-2 text-primary underline"
                              onClick={() => showTurn(id)}
                            >
                              View transcript · Turn {turn?.turn_number}
                            </button>
                          </div>
                        );
                      })}
                      <details>
                        <summary className="cursor-pointer text-text-secondary">
                          Coverage evolution · {area.history.length} findings
                        </summary>
                        <ol className="mt-2 space-y-2">
                          {area.history.map((f) => (
                            <li
                              key={f.id}
                              className="border-b border-border py-2"
                            >
                              <span className="text-xs text-text-muted">
                                {coverageLabels[f.state]} ·{" "}
                                {new Date(f.created_at).toLocaleString()}
                              </span>
                              <p>{f.reason}</p>
                              <button
                                className="text-primary underline"
                                onClick={() => showTurn(f.evidence_turn_id)}
                              >
                                View cited transcript
                              </button>
                            </li>
                          ))}
                        </ol>
                      </details>
                    </div>
                  </details>
                ))}
              </div>
              {report?.status === "ready" &&
                report.body.scenarios.map((s) => (
                  <details
                    key={s.index}
                    className="border-t border-border py-3"
                  >
                    <summary className="cursor-pointer text-sm font-medium">
                      Scenario · {scenarios[s.index]}
                      <p className="mt-1 font-normal text-text-secondary">
                        {s.finding.text}
                      </p>
                    </summary>
                    <Finding
                      finding={s.finding}
                      showTurn={showTurn}
                      showRecording={showRecording}
                    />
                    {s.unresolved.map((f, i) => (
                      <Finding
                        key={i}
                        finding={f}
                        showTurn={showTurn}
                        showRecording={showRecording}
                      />
                    ))}
                  </details>
                ))}
            </section>
            <section hidden={section!=="overview"} id="review-followup" tabIndex={-1}>
              <h3 className="text-base font-semibold">
                Unresolved / Follow-up
              </h3>
              {report?.status === "ready" ? (
                report.body.follow_up.length ? (
                  report.body.follow_up.map((f, i) => (
                    <details
                      key={i}
                      className="border-b border-border py-3 text-sm"
                    >
                      <summary className="cursor-pointer">{f.text}</summary>
                      {f.evidence.length > 0 ? (
                        <Finding
                          finding={f}
                          showTurn={showTurn}
                          showRecording={showRecording}
                        />
                      ) : (
                        <p className="mt-2 text-text-muted">
                          Missing or uncertain information; no candidate
                          assertion is inferred.
                        </p>
                      )}
                    </details>
                  ))
                ) : (
                  <p className="mt-2 text-sm text-text-secondary">
                    No additional unresolved items identified in this report.
                  </p>
                )
              ) : (
                <p className="mt-2 text-sm text-text-secondary">
                  {areas
                    .filter((a) => a.state !== "covered")
                    .map((a) => a.topic)
                    .join(" · ") ||
                    "Awaiting report for consolidated follow-up."}
                </p>
              )}
            </section>
            <div hidden={section!=="evidence"}><section className="border-t border-border pt-5">
              <h3
                id="review-original"
                tabIndex={-1}
                className="text-base font-semibold"
              >
                Original Evidence
              </h3>
              <p className="my-2 text-sm text-text-muted">
                AI-assisted findings require human verification. Appearance,
                accent, voice characteristics and inferred personality are not
                hiring signals.
              </p>
            </section>
            <details ref={transcriptSection}>
              <summary className="cursor-pointer font-semibold py-2">
                Transcript · {turns.length} turns
              </summary>
              <p className="text-sm text-text-muted">
                Provider text is relayed by the browser, not independently verified candidate speech. Unverified candidate turns are excluded from intelligence. Interrupted AI speech
                may include unplayed words. Recording links seek to approximate
                context, not exact word timing.
              </p>
              {turns.map((t, i) => {
                const start = t.elapsed_start_ms ?? t.elapsed_end_ms;
                const linkedId = data.natural_review_recordings?.[`${t.provider_generation}:${t.provider_item_id}`];
                const recording = data.units.find(unit => linkedId && unit.id === linkedId && unit.signed_url &&
                  start >= unit.elapsed_start_ms && t.elapsed_end_ms <= unit.elapsed_end_ms &&
                  unit.elapsed_end_ms > unit.elapsed_start_ms);
                const reviewed = data.events?.some(event => event.action === "natural_voice_turn_reviewed" && event.details?.turn_id === t.id);
                const excluded = data.annotations.some(a => a.provider_generation === t.provider_generation && a.provider_item_id === t.provider_item_id &&
                  ["unverified_candidate", "truncated", "transcription_failed"].includes(a.kind));
                return (
                <div
                  key={t.id}
                  ref={(el) => {
                    turnRefs.current[t.id] = el;
                  }}
                  tabIndex={-1}
                  className={`border-b border-border py-3 ${focusTurn === t.id ? "rounded-lg bg-surface-muted px-3 ring-2 ring-primary" : ""}`}
                >
                  <p className="text-xs text-text-muted">
                    Turn {t.turn_number || i + 1} ·{" "}
                    {t.speaker === "candidate" ? "Candidate" : "AI interviewer"}{" "}
                    · ~{Math.round((t.elapsed_end_ms || 0) / 1000)}s
                    {data.annotations.some(
                      (a) =>
                        a.provider_generation === t.provider_generation &&
                        a.provider_item_id === t.provider_item_id &&
                        ["truncated", "unverified_candidate"].includes(a.kind),
                    )
                      ? (t.speaker === "candidate" ? " · Unverified candidate attribution · excluded from intelligence" : " · AI interrupted")
                      : ""}
                  </p>
                  <p className="whitespace-pre-wrap">{t.transcript}</p>
                  {reviewed && !excluded && <p className="text-xs">Corroborated against the recording</p>}
                  {data.can_manage && finalized && recording && !reviewed && !excluded && (
                    <>
                      <button className="text-xs underline" onClick={() => {
                        setCorroboratingTurn(t.id);
                        showRecording({unit_id: recording.id,offset_seconds: Math.max(0,(start-recording.elapsed_start_ms)/1000-3)});
                      }}>Listen to linked recording · Turn {t.turn_number}</button>
                      {corroboratingTurn === t.id && (
                        <button className="ml-2 text-xs underline" disabled={busy} onClick={() => act(async () => {
                          await recruitmentService.reviewNaturalTurn(t.id, recording.id);
                          setCorroboratingTurn(null);
                        })}>Confirm I heard this speaker and the transcript matches</button>
                      )}
                    </>
                  )}
                  {t.speaker === "candidate" && data.can_manage && !data.annotations.some(a => a.provider_generation === t.provider_generation && a.provider_item_id === t.provider_item_id && a.kind === "unverified_candidate") && (
                    <button className="text-xs underline" disabled={busy} onClick={() => {setDisputedTurn(t.id);setDisputeReason("");}}>Dispute attribution · Turn {t.turn_number}</button>
                  )}
                  {disputedTurn === t.id && <section role="group" aria-label="Disputed candidate attribution" className="mt-2">
                    <p className="text-sm">Preserve this turn and exclude it from future intelligence. Existing reports remain unchanged.</p>
                    <AdminFormField label="Reason"><textarea aria-label="Attribution dispute reason" value={disputeReason} onChange={e=>setDisputeReason(e.target.value)} maxLength={500}/></AdminFormField>
                    <button disabled={busy || disputeReason.trim().length<10} onClick={()=>act(async()=>{await recruitmentService.disputeTranscript(t.id,disputeReason);setDisputedTurn(null);})}>Confirm unverified attribution</button>
                    <button disabled={busy} onClick={()=>setDisputedTurn(null)}>Cancel</button>
                  </section>}

                </div>
              );})}
            </details>
            <details ref={recordingSection}>
              <summary className="cursor-pointer font-semibold py-2">
                Recording · {data.units.length} units
              </summary>
              {data.units.map((u) => (
                <div
                  key={u.id}
                  className="my-3 rounded-xl border border-border p-3"
                >
                  <p>
                    Recording {u.sequence} · {u.status} ·{" "}
                    {Math.round(u.elapsed_start_ms / 1000)}s –{" "}
                    {u.elapsed_end_ms == null
                      ? "end unavailable"
                      : `${Math.round(u.elapsed_end_ms / 1000)}s`}
                    {u.end_reason && u.end_reason !== "completed"
                      ? ` · ${u.end_reason.replaceAll("_", " ")}`
                      : ""}
                  </p>
                  {u.signed_url ? (
                    <video
                      ref={(el) => {
                        videoRefs.current[u.id] = el;
                      }}
                      controls
                      playsInline
                      preload="none"
                      src={u.signed_url}
                      className="mt-2 w-full max-h-96"
                    />
                  ) : (
                    <p className="text-sm text-text-muted">
                      Recording unit unavailable. Acknowledged evidence is
                      retained privately.
                    </p>
                  )}
                </div>
              ))}
              {data.events
                .filter((e) =>
                  /gap|reconnect|disconnected|resumed/.test(e.action),
                )
                .map((e, i) => (
                  <p key={i} className="text-sm text-text-muted">
                    {new Date(e.occurred_at).toLocaleString()} ·{" "}
                    {e.action.replaceAll("_", " ")}
                    {e.details?.reason
                      ? ` · ${e.details.reason.replaceAll("_", " ")}`
                      : ""}
                  </p>
                ))}
            </details>
            <details>
              <summary className="cursor-pointer font-semibold py-2">
                Evidence / audit history
              </summary>
              <div className="space-y-2 py-2 text-sm text-text-secondary">
                {data.events.map((e, i) => (
                  <p key={i}>
                    {new Date(e.occurred_at).toLocaleString()} ·{" "}
                    {e.action.replaceAll("_", " ")}
                  </p>
                ))}
              </div>
            </details>
            <details className="recruitment-lifecycle">
              <summary>Candidate timeline</summary>
              <ol>
                {candidateTimeline(data).map((entry) => (
                  <li key={entry.key}>
                    <div>
                      <strong>{entry.label}</strong>
                      {entry.detail && <span>{entry.detail}</span>}
                    </div>
                    <time dateTime={entry.at}>
                      {formatRecruitmentTime(entry.at)}
                    </time>
                  </li>
                ))}
              </ol>
            </details>
            </div>
            <section
              hidden={section!=="decision"}
              id="review-decision"
              ref={decisionSection}
              tabIndex={-1}
              className="border-t border-border pt-5"
            >
              <h3 className="font-semibold">Manager Decision</h3>
              <p className="my-2 text-sm text-text-secondary">
                The manager owns this decision. AI reports cannot execute a
                hiring action.
              </p>
              {data.application.employee_id ? (
                <a
                  className="btn-primary inline-flex"
                  href={`/people/employees?employee=${data.application.employee_id}`}
                >
                  Continue Employee setup in People
                </a>
              ) : data.can_manage && !["hired", "rejected"].includes(state) ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    {state === "review" && (
                      <button
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => setDecision("shortlisted")}
                      >
                        Shortlist
                      </button>
                    )}
                    {state === "shortlisted" && (
                      <button
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => setDecision("final_interview")}
                      >
                        Final Interview
                      </button>
                    )}
                    <button
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() => setDecision("rejected")}
                    >
                      Reject
                    </button>
                    {["shortlisted", "final_interview"].includes(state) &&
                      data.can_hire && (
                        <button
                          className="btn-primary"
                          disabled={busy}
                          onClick={() => setDecision("hired")}
                        >
                          Hire
                        </button>
                      )}
                  </div>
                  {decision && (
                    <div className="mt-4 space-y-3 rounded-xl border border-border p-4">
                      <h4 className="font-semibold">
                        Confirm {decisionLabels[decision]}
                      </h4>
                      <AdminFormField label="Decision notes (optional)">
                        <textarea
                          className="control w-full"
                          maxLength={1000}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </AdminFormField>
                      {decision === "hired" && (
                        <>
                          <p className="text-sm">
                            Confirm Employee identity and start details.
                            Position, Workplace and Legal Employer come from
                            this opening. Login and Crew Access remain separate
                            People setup.
                          </p>
                          <div className="grid gap-3 md:grid-cols-2">
                            {[
                              ["full_name", "Full name"],
                              ["contact", "Contact number"],
                              ["nationality", "Nationality"],
                              ["ic_no", "IC / passport (optional)"],
                            ].map(([k, title]) => (
                              <AdminFormField key={k} label={title}>
                                <input
                                  className="control w-full"
                                  value={hire[k]}
                                  onChange={(e) => patchHire(k, e.target.value)}
                                />
                              </AdminFormField>
                            ))}
                            <AdminFormField label="Employment type">
                              <SelectField
                                value={hire.employment_type}
                                onChange={(value) =>
                                  patchHire("employment_type", value)
                                }
                                ariaLabel="Employment type"
                                options={[
                                  "probation",
                                  "full_time",
                                  "part_time",
                                  "intern",
                                  "contract",
                                ].map((v) => ({
                                  value: v,
                                  label: v.replaceAll("_", " "),
                                }))}
                              />
                            </AdminFormField>
                            <AdminFormField label="Joined date">
                              <DatePickerField
                                value={hire.joined_date}
                                onChange={(v) => patchHire("joined_date", v)}
                              />
                            </AdminFormField>
                            <DatePickerField
                              label="Employment Effective Date"
                              value={hire.initial_employment_effective_from || hire.joined_date}
                              onChange={(v) => patchHire("initial_employment_effective_from", v)}
                              helper="Defaults to Joined Date. Enter a later date if the hiring assignment began later."
                            />
                            <AdminFormField label="Same-name clarification (only if prompted)">
                              <input
                                className="control w-full"
                                value={hire.duplicate_name_reason}
                                onChange={(e) =>
                                  patchHire(
                                    "duplicate_name_reason",
                                    e.target.value,
                                  )
                                }
                              />
                            </AdminFormField>
                          </div>
                        </>
                      )}
                      <div className="flex gap-2">
                        <button
                          className="btn-secondary"
                          disabled={busy}
                          onClick={() => setDecision("")}
                        >
                          Cancel
                        </button>
                        <button
                          className="btn-primary"
                          disabled={busy}
                          onClick={saveDecision}
                        >
                          {busy
                            ? "Saving…"
                            : decision === "hired"
                              ? "Confirm Hire and create Employee"
                              : "Save manager decision"}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p>{decisionLabels[state]}</p>
              )}
              {data.decisions.map((d) => (
                <p key={d.request_id} className="mt-2 text-sm text-text-muted">
                  {new Date(d.occurred_at).toLocaleString()} ·{" "}
                  {decisionLabels[d.to_state]}
                  {d.reason ? ` · ${d.reason}` : ""}
                </p>
              ))}
            </section>
          </div>
        </div>
      )}
    </Modal>
  );
}
