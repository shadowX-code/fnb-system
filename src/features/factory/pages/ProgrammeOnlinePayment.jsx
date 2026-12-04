import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import AdminSettingsSection, { AdminDetailGrid } from "../../../components/layout/AdminSettingsSection.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { paymentGatewayGroups, readPaymentIntegrationSettings } from "../../../services/paymentIntegrationService.js";
import useResource from "../hooks/useAgentshipResource.js";

const connectionStates = {
  unconfigured: ["Setup required", "neutral"],
  inactive_entity: ["Legal Entity inactive", "warning"],
  unverified: ["Connection unverified", "warning"],
  verified: ["Verified · checkout off", "warning"],
  enabled: ["Checkout enabled", "success"],
};
const providers = { billplz: "Billplz" };
const environments = { staging: "Staging (Sandbox)", production: "Production (Live)" };

export default function ProgrammeOnlinePayment({ entity, entityName, canView }) {
  const [revision, refresh] = useState(0);
  const canRead = canView && Boolean(entity);
  const summary = useResource(() => readPaymentIntegrationSettings("summary", { legal_entity_id: entity }),
    canRead ? JSON.stringify([entity, revision]) : null);
  const data = summary.data;
  const [status, tone] = connectionStates[data?.status] ?? [];
  const methods = (data?.available_groups ?? []).map(group => paymentGatewayGroups[group]).filter(Boolean);

  return <AdminSettingsSection title="Online Payment" status={status && <Badge tone={tone}>{status}</Badge>}
    action={canView && <a className="btn-secondary btn-sm" href={`/factory/agent-programme/payments?${new URLSearchParams({ paymentTab: "settings", ...(entity && { legalEntity: entity }) })}`}
      target="_blank" rel="noopener noreferrer" aria-description="Opens in a new tab">
      Payment Integrations <ArrowUpRight size={15} aria-hidden="true" />
    </a>}>
    {!canView ? <p className="type-body-sm text-text-secondary">Payment Integrations access is required to view connection details.</p>
      : !entity ? <p className="type-body-sm text-text-secondary">Set an operating Legal Entity to see its payment connection.</p>
        : summary.loading ? <p role="status" className="type-body-sm">Loading payment connection…</p>
          : summary.error ? <p role="alert" className="type-body-sm">{summary.error} <button type="button" className="btn-secondary btn-sm"
            onClick={() => refresh(n => n + 1)}>Retry</button></p>
            : <AdminDetailGrid items={[
              ["Legal Entity", entityName],
              ["Provider", providers[data?.provider] ?? data?.provider ?? "Not configured"],
              ["Environment", environments[data?.environment] ?? data?.environment],
              ["Verification method", data?.provider ? "Provider-verified" : null],
              ["Hosted checkout", data?.hosted_payment ? "Available" : "Unavailable"],
              ["Available quick gateways", methods.length ? methods.join(", ") : "None confirmed for checkout"],
              ...(data?.methods_discovered_at ? [["Gateways last checked", formatOperationalMoment(data.methods_discovered_at)]] : []),
            ]} />}
  </AdminSettingsSection>;
}
