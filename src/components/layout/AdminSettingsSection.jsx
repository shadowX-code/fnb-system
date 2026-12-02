import { ChevronRight } from "lucide-react";
import DashboardSection from "./DashboardSection.jsx";

export default function AdminSettingsSection({ title, status, action, collapsible, children }) {
  if (collapsible) return (
    <details className="card group min-w-0">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 rounded-control px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-primary-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight size={16} className="shrink-0 group-open:rotate-90" aria-hidden="true" />
        <span className="type-section-title font-bold">{title}</span>
        {status}
      </summary>
      <div className="border-t border-border px-3">{children}</div>
    </details>
  );
  return <DashboardSection density="compact" ariaLabel={title} title={title}
    action={(status || action) && <>{status}{action}</>} contentClassName="space-y-3">
    {children}
  </DashboardSection>;
}

export function AdminSettingRow({ label, helper, children }) {
  return <div className="grid items-center gap-2 border-t border-border py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div>
      <div className="type-body-sm font-semibold">{label}</div>
      {helper && <p className="mt-0.5 type-caption text-text-secondary">{helper}</p>}
    </div>
    <div className="min-w-0 type-body-sm">{children}</div>
  </div>;
}

export function AdminDetailGrid({ items }) {
  return <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
    {items.map(([label, value]) => <div className="min-w-0" key={label}>
      <dt className="type-caption text-text-secondary">{label}</dt>
      <dd className="whitespace-pre-line break-words type-body-sm">{value ?? "—"}</dd>
    </div>)}
  </dl>;
}
