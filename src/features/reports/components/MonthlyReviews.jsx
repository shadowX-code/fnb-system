import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import AdminFormField from "../../../components/forms/AdminFormField.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import { formatDateTime } from "../../../lib/dateTime.js";
import AnalyzeWithAI from "../../ai-assistant/AnalyzeWithAI.jsx";
import { monthlyReview, reviewChanged } from "../services/monthlyReviews.js";
import { money, periodLabel } from "./reportingFormatters.js";

const guidance = {
  margin_pressure: "Revenue grew while management EBITDA fell. Compare purchase and expense movements before attributing a cause.",
  operating_loss: "Management EBITDA is negative. Reconcile sales adjustments, invoices and operating expenses.",
  revenue_drop: "Revenue fell by at least the selected threshold. Check channel coverage and sales adjustments.",
  purchase_ratio: "Purchase Ratio reached the selected limit. Check supplier mix and invoice timing against recorded sales.",
  incomplete: "Financial inputs are missing. Confirm the unentered amounts before assessing profitability.",
  stock_unpublished: "Closing Stock was unpublished. Confirm the month-end inventory count and publication.",
  stock_partial: "Closing Stock was partially valued. Review unvalued items before relying on the valuation.",
};
const metrics = [["Revenue", "revenue"], ["Purchases", "purchase_based_cogs"], ["Operating expenses", "opex"], ["Management EBITDA", "net_profit"]];
const percent = (value) => value == null ? "Unavailable" : `${value.toFixed(2)}%`;

function Review({ row, auth, busy, run, latest }) {
  const { current, prior, priority, signals, purchase_limit, revenue_drop, purchase_ratio, revenue_change } = row.snapshot;
  const period = periodLabel(current.period);
  const state = row.closed_at ? "Follow-up closed" : row.follow_up_at ? "Following up" : row.acknowledged_at ? "Acknowledged" : "New";
  return <details open={latest} className="rounded-xl border border-border p-3">
    <summary className="cursor-pointer text-sm font-semibold">
      {period} · v{row.version} · {state}{" "}
      <Badge tone={priority === "high" ? "danger" : priority === "medium" ? "warning" : "info"}>
        {priority === "high" ? "High priority" : priority === "medium" ? "Coverage gap" : "Routine"}
      </Badge>
    </summary>
    <div className="mt-3 space-y-3 text-sm text-text-secondary">
      <p>Reporting snapshot · {current.outlet.name} · {formatDateTime(row.created_at)} · {current.financial_completeness === "complete" ? "Financial inputs recorded" : "Incomplete financial inputs"}</p>
      <ul className="ml-4 list-disc space-y-1">
        {signals.length ? signals.map(key => <li key={key}>{guidance[key]}</li>) : <li>No configured threshold was reached. Review coverage before drawing conclusions.</li>}
      </ul>
      <div className="overflow-auto">
        <table className="w-full text-left text-xs">
          <thead><tr><th scope="col">Measure</th><th scope="col">{period}</th><th scope="col">{periodLabel(prior.period)}</th></tr></thead>
          <tbody>{metrics.map(([label, key]) => <tr key={key} className="border-t border-border">
            <th scope="row" className="py-2 font-medium">{label}</th>
            {[current,prior].map(report => <td key={periodLabel(report.period)}>{report.financials[key].presence === "present" ? money(report.financials[key]) : report.financials[key].presence === "partial" ? "Incomplete" : "Missing"}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p>Purchase Ratio {percent(purchase_ratio)} (limit {purchase_limit}%) · Revenue change {percent(revenue_change)} (drop threshold {revenue_drop}%).</p>
      <p className="text-xs">Purchase-based results exclude inventory adjustments. Percentages need a positive revenue denominator. Missing entries do not establish zero activity.</p>
      <div className="flex flex-wrap gap-2">
        {!row.acknowledged_at && <button type="button" className="btn-secondary" disabled={busy} onClick={() => run("acknowledge", { id: row.id })}>Acknowledge</button>}
        {!row.closed_at && <button type="button" className="btn-secondary" disabled={busy} onClick={() => run(row.follow_up_at ? "close" : "follow_up", { id: row.id })}>{row.follow_up_at ? "Close follow-up" : "Track follow-up"}</button>}
        <AnalyzeWithAI auth={auth} resourceId="read_operational_financials" context={{Source:"Monthly review",Outlet:current.outlet.name,Period:period,Comparison:periodLabel(prior.period)}} disabled={busy} label="Investigate with AI" objective={`Investigate the monthly review for outlet ${current.outlet.name} (${current.outlet.code || "outlet"}) in ${period} compared with ${periodLabel(prior.period)}. Check the latest evidence for financial and inventory risks, including a Purchase Ratio limit of ${purchase_limit}% and a revenue decline threshold of ${revenue_drop}%. Explain the main drivers, missing evidence and recommended actions.`} />
      </div>
    </div>
  </details>;
}

function ReviewScope({ auth, outletId }) {
  const [data, setData] = useState(null);
  const [limit, setLimit] = useState("40");
  const [drop, setDrop] = useState("10");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const watch = data?.watch;
  async function run(action, options) {
    const request = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const next = await monthlyReview(action, outletId, options);
      if (action !== "list") window.dispatchEvent(new Event(reviewChanged));
      if (sequence.current !== request) return;
      setData(next);
      setLimit(String(next.watch?.purchase_limit ?? 40));
      setDrop(String(next.watch?.revenue_drop ?? 10));
    } catch (cause) {
      if (sequence.current !== request) return;
      setData(null);
      setError(cause?.code === "40001" ? "Settings changed in another session. Refresh before editing." :
        cause?.message === "review_watch_limit" ? "Pause another review before adding more than 24 outlets." :
        "Monthly reviews are unavailable. Check your outlet access and the financial reporting connection.");
    } finally {
      if (sequence.current === request) setBusy(false);
    }
  }
  useEffect(() => {
    run("list");
    return () => { sequence.current++; };
  }, [outletId]);
  return <div className="mt-3 space-y-3">
    {error && <p role="alert" className="text-sm text-text-secondary">{error}</p>}
    {busy && <p role="status" className="text-sm">Updating reviews…</p>}
    {data && <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault();
      run("save", { enabled: true, purchase_limit: Number(limit), revenue_drop: Number(drop), revision: watch?.revision ?? 0 });
    }}>
      <AdminFormField label="Purchase Ratio limit (%)"><input className="input w-32" type="number" min="1" max="500" required value={limit} onChange={event => setLimit(event.target.value)} /></AdminFormField>
      <AdminFormField label="Revenue drop (%)"><input className="input w-32" type="number" min="1" max="100" required value={drop} onChange={event => setDrop(event.target.value)} /></AdminFormField>
      <button className="btn-primary" type="submit" disabled={busy}>{watch?.enabled ? "Save thresholds" : "Start monthly reviews"}</button>
      {watch?.enabled && <button className="btn-secondary" type="button" disabled={busy} onClick={() => run("save", { enabled: false, revision: watch.revision, purchase_limit: watch.purchase_limit, revenue_drop: watch.revenue_drop })}>Pause reviews</button>}
    </form>}
    <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
      {watch && <span>{watch.enabled ? "Active" : "Paused"} · Last check {formatDateTime(watch.last_checked)}{!watch.last_checked ? " · Awaiting first scheduled check" : watch.last_outcome !== "checked" && " · Check unavailable. The latest snapshot may be out of date."}</span>}
      <button className="btn-ghost" type="button" onClick={() => run("list")} disabled={busy}>Refresh history</button>
    </div>
    {data?.reviews.length > 0 && <p className="text-xs text-text-secondary">Latest 24 snapshots, newest first. Earlier versions reflect the evidence and thresholds at the time.</p>}
    {data?.reviews.map((row, index) => <Review key={row.id} row={row} auth={auth} latest={index === 0} busy={busy} run={run} />)}
  </div>;
}

export default function MonthlyReviews({ auth, outletId, initiallyOpen = false }) {
  const [open, setOpen] = useState(initiallyOpen);
  return <section className="rounded-2xl border border-border bg-white p-4">
    <button type="button" className="flex items-center gap-2 text-sm font-semibold text-primary-ink" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Bell size={16} aria-hidden="true" /> Monthly reviews and alerts · {open ? "Hide" : "Manage"}
    </button>
    {open && <>
      <p className="mt-2 text-sm text-text-secondary">Private monthly summaries appear in your notification bell. Last month is checked immediately on setup and daily from 6 am Malaysia time for changes. AI runs only when requested.</p>
      {outletId ? <ReviewScope key={outletId} auth={auth} outletId={outletId} /> : <p className="mt-3 text-sm font-semibold">Choose one outlet above to manage its schedule and history.</p>}
    </>}
  </section>;
}
