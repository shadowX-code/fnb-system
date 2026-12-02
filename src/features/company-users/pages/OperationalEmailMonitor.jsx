import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import EmptyState from "../../../components/feedback/EmptyState.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminFilterToolbar, { ALL_FILTER_OPTION } from "../../../components/layout/AdminFilterToolbar.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { auditLogService } from "../../../services/auditLogService.js";

const statuses = {
  queued: ["Queued", "neutral"],
  processing: ["Processing", "info"],
  retry: ["Retry scheduled", "warning"],
  accepted: ["Provider accepted", "info"],
  delivered: ["Delivered", "success"],
  delayed: ["Delivery delayed", "warning"],
  failed: ["Failed", "danger"],
  bounced: ["Bounced", "danger"],
  complained: ["Complaint", "danger"],
  suppressed: ["Suppressed", "neutral"],
  expired: ["Expired", "neutral"],
};
const topics = {
  order_received: "Order received", order_confirmed: "Order confirmed", order_closed: "Order closed",
  payment_result: "Payment review", payment_reminder: "Payment reminder", shipment: "Fulfilment",
  refund: "Refund", consignment_stock: "Consignment stock", consignment_statement: "Consignment statement",
  reward_paid: "Reward payout", application: "Agent application", membership: "Membership",
};
const diagnostics = {
  invalid_recipient: "Recipient unavailable", not_approved: "Recipient outside approved list",
  event_obsolete: "Event no longer applies", invalid_template: "Message could not be rendered",
  provider_unavailable: "Provider unavailable", provider_rate_limit: "Provider rate limit",
  provider_rejected: "Provider rejected request", provider_conflict: "Provider request conflict",
  provider_unauthorized: "Provider authorization failed", provider_network: "Provider connection failed",
  retry_window_elapsed: "Retry window ended",
};
const audienceLabels = { buyer: "Buyer", recipient: "Delivery recipient", agent: "Agent" };
const statusOptions = [ALL_FILTER_OPTION, ...Object.entries(statuses).map(([value, [label]]) => ({ value, label }))];

const columns = [
  { key: "topic", header: "Notification", render: row => <div>
    <div className="font-semibold">{topics[row.topic] ?? "Operational email"}</div>
    <div className="text-xs text-text-secondary">{audienceLabels[row.audience]} · {row.milestone.replaceAll("_", " ")}</div>
  </div> },
  { key: "status", header: "Status", render: row => <Badge tone={statuses[row.status]?.[1] ?? "neutral"}>{statuses[row.status]?.[0] ?? "Unavailable"}</Badge> },
  { key: "attempts", header: "Attempts", align: "right" },
  { key: "diagnostic", header: "Diagnostic", render: row => diagnostics[row.diagnostic] ?? "—" },
  { key: "next_attempt_at", header: "Retry / recheck", render: row => formatOperationalMoment(row.next_attempt_at) },
  { key: "created_at", header: "Queued", render: row => formatOperationalMoment(row.created_at) },
  { key: "provider", header: "Provider update", render: row => row.provider_id ? <div>
    <div>{formatOperationalMoment(row.provider_updated_at)}</div>
    <span className="break-all font-mono text-xs text-text-secondary">{row.provider_id}</span>
  </div> : "—" },
];

export default function OperationalEmailMonitor() {
  const [status, setStatus] = useState("all");
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState(null);
  const [failure, setFailure] = useState(false);
  const refresh = () => setRevision(current => current + 1);

  useEffect(() => {
    let current = true;
    setReport(null);
    setFailure(false);
    auditLogService.readOperationalEmailHealth(status === "all" ? null : status)
      .then(data => { if (current) setReport(data); })
      .catch(() => { if (current) setFailure(true); });
    return () => { current = false; };
  }, [status, revision]);

  const loading = !report && !failure;
  const counts = report?.counts ?? {};
  return <div className="space-y-4" role="tabpanel" aria-label="Transactional Email">
    {report && <DashboardSection density="compact" title="Idamans Staging" contentClassName="flex flex-wrap gap-2">
      <Badge tone={report.capture_open ? "warning" : "neutral"}>Capture {report.capture_open ? "open" : "paused"}</Badge>
      <Badge tone={report.worker_configured ? "success" : "neutral"}>Worker credential {report.worker_configured ? "present" : "missing"}</Badge>
      <Badge tone={report.scheduler_configured ? "success" : "neutral"}>Scheduler {report.scheduler_configured ? "configured" : "unavailable"}</Badge>
      {report.capture_open && report.capture_until && <span className="text-sm text-text-secondary">Window ends {formatOperationalMoment(report.capture_until)}</span>}
    </DashboardSection>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="Delivery summary">
      {[
        ["Queued / processing", (counts.queued ?? 0) + (counts.processing ?? 0)],
        ["Delivered", counts.delivered ?? 0],
        ["Retry scheduled", counts.retry ?? 0],
        ["Failed / bounced / complaints", (counts.failed ?? 0) + (counts.bounced ?? 0) + (counts.complained ?? 0)],
        ["Suppressed", counts.suppressed ?? 0],
      ].map(([label, value]) => <MetricCard key={label} label={label} value={value} wrapLabel size="compact" presentation="summary"
        state={loading ? "loading" : failure ? "unavailable" : "ready"} />)}
    </div>
    <DashboardSection density="compact" title="Operational deliveries"
      subtitle="Open queue and the last 30 days of activity. Showing the latest 100 matching records.">
      <AdminFilterToolbar compact className="mb-3" ariaLabel="Delivery filters"
        secondaryActions={<button type="button" className="btn-secondary" onClick={refresh} disabled={loading}>Refresh</button>}>
        <SelectField label="Delivery status" options={statusOptions} value={status} onChange={setStatus} />
      </AdminFilterToolbar>
      {loading && <p className="p-3 text-sm text-text-secondary" role="status">Loading delivery records…</p>}
      {failure && <p className="p-3 text-sm text-text-primary" role="alert">Delivery records are unavailable. Refresh to try again.</p>}
      {report && (report.rows.length ? <DataTable rows={report.rows} columns={columns} getRowKey={row => row.id} density="compact" minWidth={880} />
        : <EmptyState icon={Mail} title={status === "all" ? "No operational email activity" : "No deliveries match this status"}
          description={status === "all" ? "Delivery records appear here when an authorized event is queued." : "Choose All to see other delivery statuses."} />)}
    </DashboardSection>
  </div>;
}
