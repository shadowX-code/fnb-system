import Drawer from "../ui/Drawer.jsx";
import Badge from "../ui/Badge.jsx";
import DashboardSection from "../layout/DashboardSection.jsx";
import { formatOperationalMoment } from "../../lib/dateTime.js";

export const auditLabel = value => String(value ?? "").replaceAll("_", " ").replace(/\b\w/, letter => letter.toUpperCase());
const hiddenKey = key => /(^|_)(password|passcode|token|secret|credential|signature|body|fingerprint|payload|api_key|private_key)(_|$)/i
  .test(key.replace(/([a-z0-9])([A-Z])/g,"$1_$2"));

function StructuredValue({ value, level = 0 }) {
  if (value == null) return <span className="text-text-muted">—</span>;
  if (typeof value !== "object") return String(value);
  if (level >= 6) return <span className="text-text-muted">Nested details</span>;
  if (Array.isArray(value)) return value.length ? <ul className="grid gap-2">
    {value.map((item,index) => <li key={index} className="rounded-md border border-border p-2"><StructuredValue value={item} level={level+1} /></li>)}
  </ul> : <span className="text-text-muted">None</span>;
  const entries = Object.entries(value).filter(([key]) => !hiddenKey(key));
  return entries.length ? <dl className="grid gap-2">
    {entries.map(([key,item]) => <div key={key} className="grid min-w-0 gap-1 sm:grid-cols-[minmax(105px,1fr)_2fr]">
      <dt className="type-caption text-text-secondary">{auditLabel(key)}</dt>
      <dd className="min-w-0 break-words type-body-sm"><StructuredValue value={item} level={level+1} /></dd>
    </div>)}
  </dl> : <span className="text-text-muted">—</span>;
}

export default function AuditDetailsDrawer({ event, onClose, referenceAction }) {
  if (!event) return null;
  const { title, moduleLabel, actor, timestamp, target, description, before, after, facts, status, tone } = event;
  const isEmail = event.kind === "email" || event.module === "transactional_email";
  const job = event.kind === "job" || /scheduler|mail_worker|automation_(?:run|job)|job_diagnostic/.test(event.action ?? "");
  const outcomes = after?.Outcomes ?? after?.outcomes ?? event.details?.outcomes;
  const pairs = before && after && !isEmail && !job
    ? [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(key => !hiddenKey(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    : [];
  const factsWithoutOutcomes = outcomes && after ? Object.fromEntries(Object.entries(after).filter(([key]) => !/^outcomes$/i.test(key))) : after;
  return <Drawer open title={title || "Audit event"} eyebrow={moduleLabel || "Audit details"} width="lg" onClose={onClose}
    footer={<button className="btn-secondary" type="button" onClick={onClose}>Close</button>} bodyClassName="space-y-3">
    <DashboardSection density="compact" title="Event" action={status && <Badge tone={tone || "neutral"}>{status}</Badge>}>
      {description && <p className="mb-3 type-body-sm text-text-secondary">{description}</p>}
      <StructuredValue value={{ Record: target, "Performed by": actor, Time: formatOperationalMoment(timestamp), ...facts }} />
      {referenceAction && <div className="mt-3">{referenceAction}</div>}
    </DashboardSection>
    {pairs.length > 0 && <DashboardSection density="compact" title="Changes">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><h3 className="mb-2 type-caption font-bold">Before</h3><StructuredValue value={Object.fromEntries(pairs.map(key => [key,before[key]]))} /></div>
        <div><h3 className="mb-2 type-caption font-bold">After</h3><StructuredValue value={Object.fromEntries(pairs.map(key => [key,after[key]]))} /></div>
      </div>
    </DashboardSection>}
    {!pairs.length && (factsWithoutOutcomes || before || event.details) && <DashboardSection density="compact" title={job ? "Job diagnostics" : "Recorded details"}>
      <StructuredValue value={factsWithoutOutcomes || before || event.details} />
    </DashboardSection>}
    {outcomes && <DashboardSection density="compact" title="Delivery outcomes"><StructuredValue value={outcomes} /></DashboardSection>}
  </Drawer>;
}
