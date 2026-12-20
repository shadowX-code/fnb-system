import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import Drawer from "../../../components/ui/Drawer.jsx";
import { canonicalAdminUrlForRoute, navigateAdminRoute } from "../../../app/routeOwnership.js";
import { canAccessOutlet, canCreate, canEdit, hasPermission } from "../../../utils/accessControl.js";
import { operatingExpenseService } from "../../../services/operatingExpenseService.js";
import { breakdownSummary, ExpenseBreakdownSummary, expenseCurrency } from "./ExpenseBreakdown.jsx";

const money = amount => expenseCurrency.format(amount);
const cents = amount => Math.round(amount * 100);

export function projectExpenseDetails(data, outletId, reported) {
  const rows = data?.outlets;
  if (!rows?.length || (outletId !== "all" && (rows.length !== 1 || rows[0].id !== outletId))
    || new Set(rows.map(row => row.id)).size !== rows.length
    || rows.some(row => !row.id || (row.amount !== null && !Number.isFinite(row.amount))
      || (data.details && (!Array.isArray(row.items) || row.items.some(line => !line.category || !Number.isFinite(line.amount)))))) {
    throw new Error("Incomplete expense details. Please retry.");
  }
  const recorded = rows.filter(row => row.amount !== null);
  const partial = recorded.length !== rows.length;
  const total = recorded.length ? recorded.reduce((sum, row) => sum + cents(row.amount), 0) / 100 : null;
  if (partial ? reported != null : reported == null || cents(reported) !== cents(total)) {
    throw new Error("Monthly OpEx changed. Refresh Outlet P&L to see the current figures.");
  }
  const groups = new Map();
  const lines = [];
  let withDetails = 0;
  if (data.details) for (const row of recorded) {
    if (row.items.length) withDetails++;
    for (const line of row.items) {
      const key = line.category_id ?? line.category;
      const group = groups.get(key) ?? { key, name: line.category, amount: 0, notes: [] };
      group.amount += cents(line.amount);
      if (line.note) group.notes.push({ outlet: row.name, text: line.note });
      groups.set(key, group);
      lines.push(line);
    }
  }
  const categories = Array.from(groups.values()).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return { rows, recorded: recorded.length, total, partial, lines, categories, withDetails, details: data.details };
}

function EditLink({ row, auth, year, month, store }) {
  const locked = store.monthlyLocks?.some(lock => lock.outlet_id === row.id && Number(lock.month) === month
    && Number(lock.year) === year && lock.is_locked);
  const allowed = row.amount === null ? canCreate : canEdit;
  if (locked || !canAccessOutlet(auth, row.id) || !hasPermission(auth, "operating_expenses.view")
    || !allowed(auth, "operating_expenses") || !store.outlets.some(outlet => outlet.id === row.id)) return null;
  const query = { outletId: row.id, opexPeriod: `${year}-${String(month).padStart(2, "0")}` };
  return (
    <a className="inline-flex items-center gap-1 rounded text-xs font-semibold text-primary-ink hover:underline"
      href={canonicalAdminUrlForRoute("operating-expenses", {}, query)}
      aria-label={`Open Operating Expenses for ${row.name}`}
      onClick={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigateAdminRoute("operating-expenses", {}, query);
      }}>
      Operating Expenses <ArrowUpRight size={13} />
    </a>
  );
}

function Details({ model, auth, store, year, month, all }) {
  const { rows, recorded, partial, total, categories, lines, withDetails, details } = model;
  const label = partial ? "Recorded OpEx subtotal" : "Monthly OpEx";
  return (
    <div className="space-y-4 text-sm">
      {all && <div className="space-y-2">
        <div className="flex flex-wrap justify-between gap-1 text-xs font-medium">
          <span>{recorded} of {rows.length} outlets recorded</span>
          {details && <span>{withDetails} with breakdowns</span>}
        </div>
        <progress className="admin-progress" max={rows.length} value={recorded} aria-label="Outlets with monthly OpEx" />
        {partial && recorded > 0 && <p className="text-xs leading-5 text-amber-800">
          All Outlets OpEx is incomplete. Amounts and percentages below use only recorded outlets.
        </p>}
      </div>}
      {total === null ? <p>No monthly OpEx recorded for this period.</p> : details ? (
        <ExpenseBreakdownSummary total={total} items={lines} label={label} />
      ) : <p>{label} <strong>{money(total)}</strong></p>}
      {!details && <p className="text-text-secondary">Operating Expenses view access is required for category details and notes.</p>}
      {details && total !== null && (
        <section>
          <h3 className="font-semibold">Categories</h3>
          {!categories.length && <p className="mt-1 text-text-secondary">No breakdown saved.</p>}
          {categories.length > 0 && total <= 0 && <p className="text-xs text-text-secondary">Percentage unavailable for zero OpEx.</p>}
          <ul className="divide-y divide-border">
            {categories.map(group => {
              const percent = total > 0 ? Number((100 * group.amount / cents(total)).toFixed(1)) : null;
              return (
                <li className="space-y-2 py-3" key={group.key}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words font-medium">{group.name}</span>
                    <span className="tabular-nums">{money(group.amount / 100)}
                      <span className="ml-2 text-xs text-text-secondary">{percent == null ? "—" : percent + "%"}</span>
                    </span>
                  </div>
                  {percent != null && <progress className="admin-progress" aria-label={group.name}
                    value={Math.min(100, percent)} aria-valuetext={percent + "%"} max={100} />}
                  {group.notes.map((note, i) => <p key={i} className="whitespace-pre-wrap break-words text-xs text-text-secondary">
                    {all && <strong>{note.outlet} · </strong>}{note.text}
                  </p>)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section>
        {all && <h3 className="font-semibold">Outlet coverage</h3>}
        <ul className="divide-y divide-border">
          {rows.map(row => (
            <li className="space-y-1 py-2" key={row.id}>
              {all && <div className="flex flex-wrap justify-between gap-1">
                <span className="min-w-0 break-words font-medium">{row.name}</span>
                <span className="tabular-nums">{row.amount === null ? "Missing" : money(row.amount)}</span>
              </div>}
              {all && details && row.amount !== null && <p className="text-xs text-text-secondary">
                {row.items.length ? `Classified · ${breakdownSummary(row.amount, row.items).coverage}` : "No breakdown saved"}
              </p>}
              {details && row.remark && <p className="whitespace-pre-wrap break-words text-xs text-text-secondary">Monthly note · {row.remark}</p>}
              {details && <EditLink row={row} auth={auth} store={store} year={year} month={month} />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function PnlExpenseDrawer({ outletId, year, item, store, auth, onClose }) {
  const [state, setState] = useState({});
  const [retry, setRetry] = useState(0);
  const all = outletId === "all";
  const outlet = all ? "All Outlets" : store.outlets.find(row => row.id === outletId)?.name;
  useEffect(() => {
    let current = true;
    setState({});
    operatingExpenseService.pnlBreakdown({ outletId, year, month: item.month })
      .then(data => {
        if (current) setState({ model: projectExpenseDetails(data, outletId, item.opex) });
      })
      .catch(error => { if (current) setState({ error: error.message || "Unable to load OpEx." }); });
    return () => { current = false; };
  }, [outletId, year, item.month, item.opex, retry]);
  return (
    <Drawer width="md" title="OpEx Breakdown" eyebrow={`${outlet} · ${item.label} ${year}`}
      description="Read-only · P&L uses the saved monthly OpEx." onClose={onClose}>
      {state.error ? <div role="alert" className="space-y-3 text-sm">
        <p>{state.error}</p><button className="btn-secondary" onClick={() => setRetry(n => n + 1)}>Retry</button>
      </div> : state.model ? <Details model={state.model} auth={auth} store={store} year={year} month={item.month} all={all} />
        : <p role="status" className="text-sm">Loading OpEx breakdown…</p>}
    </Drawer>
  );
}
