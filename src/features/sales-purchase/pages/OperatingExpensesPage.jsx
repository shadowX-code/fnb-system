import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Copy, Lock, Plus, ListTree } from "lucide-react";
import useAdminLocation from "../../../app/useAdminLocation.js";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import Card from "../../../components/ui/Card.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import FilterBar from "../../../components/forms/FilterBar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { months } from "../data/mockData.js";
import { operatingExpenseAmount } from "../../../../supabase/functions/_shared/restaurant/operatingExpenseAmounts.js";
import { operatingExpenseService } from "../../../services/operatingExpenseService.js";
import ExpenseBreakdown, { breakdownSummary } from "../components/ExpenseBreakdown.jsx";
import { canCreate, canEdit, canWrite } from "../../../utils/accessControl.js";
import { monthLabel } from "../utils/analytics.js";

function defaultYear(store) {
  const years = (store.operatingExpenses ?? [])
    .map((record) => Number(record.year))
    .filter(Boolean);
  return years.length ? Math.max(...years) : new Date().getFullYear();
}

function getLock(store, outletId, month, year) {
  return (store.monthlyLocks ?? []).find(
    (lock) => lock.outlet_id === outletId && Number(lock.month) === Number(month) && Number(lock.year) === Number(year),
  );
}

function getExpense(store, outletId, year, month) {
  return (store.operatingExpenses ?? []).find(
    (expense) => expense.outlet_id === outletId && Number(expense.year) === Number(year) && Number(expense.month) === Number(month),
  );
}

const currency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const money = value => value == null ? "—" : currency.format(value);
const recorded = expense => expense?.amount != null && expense.amount !== "" && Number.isFinite(Number(expense.amount));

export function yearlySummary(store, outletId, year) {
  const rows = months.map(month => {
    const expense = getExpense(store, outletId, year, month.value);
    return { ...month, expense, amount: recorded(expense) ? operatingExpenseAmount(expense.amount) : null };
  });
  const saved = rows.filter(row => row.amount != null);
  const count = saved.length;
  const total = count ? saved.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100 : null;
  const average = count ? total / count : null;
  const highest = count ? saved.reduce((best, row) => row.amount > best.amount ? row : best) : null;
  const lowest = count ? saved.reduce((best, row) => row.amount < best.amount ? row : best) : null;
  return { rows, count, total, average, highest, lowest };
}

export default function OperatingExpensesPage({ store, setStore, ui, auth }) {
  const query = useAdminLocation()?.query;
  const requested = store.outlets.find(outlet => outlet.id === query?.outletId);
  const [requestedYear, requestedMonth] = (query?.opexPeriod ?? "").split("-").map(Number);
  const linked = requested && Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100
    && months.some(month => month.value === requestedMonth);
  const pendingLink = useRef(Boolean(linked));
  const initialOutletId = (linked ? requested : store.outlets[0])?.id ?? "";
  const [outletId, setOutletId] = useState(initialOutletId);
  const [year, setYear] = useState(linked ? requestedYear : defaultYear(store));
  const [drafts, setDrafts] = useState({});
  const [savingCells, setSavingCells] = useState({});
  const [error, setError] = useState("");
  const [breakdowns, setBreakdowns] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [retry, setRetry] = useState(0);
  const scope = outletId + ":" + year;
  const records = breakdowns?.scope === scope ? breakdowns.records : null;
  const writeAllowed = canWrite(auth, "operating_expenses");
  const readOnlyAccess = !writeAllowed;

  useEffect(() => {
    setDrafts({});
    setSavingCells({});
    setError("");
  }, [outletId, year]);

  useEffect(() => {
    let current = true;
    setSelectedMonth(null);
    setBreakdowns(null);
    if (outletId) operatingExpenseService.listBreakdowns(outletId, year)
      .then(records => { if (current) setBreakdowns({ scope, records }); })
      .catch(() => { if (current) setBreakdowns({ scope, failed: true }); });
    return () => { current = false; };
  }, [outletId, year, scope, retry]);

  useEffect(() => {
    if (!pendingLink.current || !records) return;
    pendingLink.current = false;
    if (outletId !== requested?.id || year !== requestedYear) return;
    if (getExpense(store, outletId, year, requestedMonth)) setSelectedMonth(requestedMonth);
    else document.getElementById(`opex-amount-${requestedMonth}`)?.focus();
  }, [records, store, outletId, year, requested?.id, requestedYear, requestedMonth]);

  async function saveBreakdown(items) {
    const saved = await operatingExpenseService.saveBreakdown({
      outletId, year, month: selectedMonth, items, revision: records[selectedMonth]?.revision,
    });
    setBreakdowns(current => current?.scope === scope
      ? { scope, records: { ...current.records, [saved.month]: saved } } : current);
  }

  const summary = useMemo(() => yearlySummary(store, outletId, year), [store, outletId, year]);
  const savingAny = Object.values(savingCells).some(Boolean);

  function isLocked(month) {
    return Boolean(getLock(store, outletId, month, year)?.is_locked);
  }

  function canEditMonth(month) {
    const permission = getExpense(store, outletId, year, month) ? canEdit : canCreate;
    return permission(auth, "operating_expenses") && !isLocked(month);
  }

  function updateDraft(row, field, value) {
    setDrafts(current => {
      const next = { ...current };
      const patch = { ...next[row.value], [field]: value };
      if (value === String(row.expense?.[field] ?? "")) delete patch[field];
      if (Object.keys(patch).length) next[row.value] = patch;
      else delete next[row.value];
      return next;
    });
  }

  async function saveMonth(row, draft = drafts[row.value]) {
    const month = row.value;
    if (!outletId || !draft || savingCells[month] || !canEditMonth(month)) return;
    const amount = draft.amount ?? row.amount;
    const remark = draft.remark ?? row.expense?.remark ?? "";
    if (amount == null || amount === "" || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
      setError("Enter a monthly amount, including 0 for a recorded zero. Blank amounts are not saved.");
      return;
    }
    setSavingCells(current => ({ ...current, [month]: true }));
    setError("");
    try {
      const saved = await operatingExpenseService.saveOperatingExpense({
        outletId, year, month, amount, remark, existing: row.expense,
      });
      setStore((current) => ({
        ...current,
        operatingExpenses: [
          ...(current.operatingExpenses ?? []).filter(
            (expense) => !(expense.outlet_id === outletId && Number(expense.year) === Number(year) && Number(expense.month) === Number(month)),
          ),
          saved,
        ],
      }));
      setDrafts(current => {
        const next = { ...current };
        delete next[month];
        return next;
      });
      ui.notify({ title: "OpEx saved", message: `${monthLabel(month)} ${year} saved.` });
    } catch (saveError) {
      console.error("Unable to save operating expense", saveError);
      setError(saveError.message || "Unable to save operating expense.");
      ui.notify({ title: "Unable to save operating expense", message: saveError.message || "Please try again.", tone: "error" });
    } finally {
      setSavingCells((current) => ({ ...current, [month]: false }));
    }
  }

  async function duplicatePreviousMonth(row, previous) {
    if (row.expense || drafts[row.value] || !recorded(previous) || !canEditMonth(row.value)) return;
    if (await ui.confirm({
      title: "Duplicate Previous Month?",
      message: `Copy ${money(previous.amount)} from ${monthLabel(previous.month)} ${previous.year} into ${row.label} ${year}? Only this amount will be saved. Notes and breakdowns stay separate.`,
      confirmLabel: "Copy amount",
    })) await saveMonth(row, { amount: previous.amount });
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      <PageHeader
        section="Operations"
        title="Operating Expenses"
        description="Manage one total monthly OpEx value per month for yearly management P&L."
        actions={readOnlyAccess ? <Badge tone="neutral">Read-only access</Badge> : null}
      />

      <FilterBar compact>
        <SelectField
          label="Outlet" disabled={savingAny}
          value={outletId}
          className="w-full sm:min-w-56 sm:w-auto"
          options={store.outlets.map((outlet) => ({ value: outlet.id, label: outlet.name }))}
          onChange={setOutletId}
          searchable
        />
        <SelectField
          label="Year" searchable disabled={savingAny}
          value={year}
          className="min-w-32"
          options={[...new Set([2024, 2025, 2026, 2027, year])].sort().map((item) => ({ value: item, label: item }))}
          onChange={(nextValue) => setYear(Number(nextValue))}
        />
      </FilterBar>

      {error ? <div className="card border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div> : null}

      {breakdowns?.failed && <div role="alert" className="flex items-center gap-3 text-sm">
        Could not load expense breakdowns.
        <button type="button" className="btn-secondary" onClick={() => setRetry(value => value + 1)}>Retry</button>
      </div>}
      {selectedMonth && records && (
        <ExpenseBreakdown
          period={`${store.outlets.find(outlet => outlet.id === outletId)?.name} · ${monthLabel(selectedMonth)} ${year}`}
          total={getExpense(store, outletId, year, selectedMonth)?.amount}
          outletId={outletId}
          ui={ui}
          previousItems={() => selectedMonth === 1
            ? operatingExpenseService.previousDecember(outletId, year)
            : records[selectedMonth - 1]?.items ?? []}
          record={records[selectedMonth]}
          editable={canEdit(auth, "operating_expenses") && !isLocked(selectedMonth)}
          onClose={() => setSelectedMonth(null)}
          onSave={saveBreakdown}
        />
      )}

      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(0,1fr)_330px]">
        <Card title="Yearly Operating Expenses Worksheet" description="Monthly totals feed P&L. Use the copy icon on an empty month to duplicate only the previous amount.">
          <div className="overflow-x-auto px-1 pb-1 pt-3">
            <table className="w-full xl:min-w-[810px] border-collapse max-xl:block text-sm">
              <thead className="table-head max-xl:hidden">
                <tr>
                  <th className="w-28 px-4 py-3.5 text-left">Month</th>
                  <th className="w-52 px-4 py-3.5 text-left">Operating Expenses</th>
                  <th className="min-w-[190px] px-4 py-3.5 text-left">Remark</th>
                  <th className="w-48 px-4 py-3.5 text-left">Breakdown</th>
                  <th className="w-36 px-4 py-3.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border max-xl:block">
                {summary.rows.map(row => {
                  const { count, balance, coverage } = breakdownSummary(
                    row.amount, records?.[row.value]?.items,
                  );
                  const locked = isLocked(row.value);
                  const abnormal = row.amount != null && summary.average > 0 && row.amount > summary.average * 1.5;
                  const saving = savingCells[row.value];
                  const editable = canEditMonth(row.value) && !saving;
                  const draft = drafts[row.value];
                  const previous = getExpense(store, outletId, row.value === 1 ? year - 1 : year, row.value === 1 ? 12 : row.value - 1);
                  const copyable = editable && !row.expense && !draft && recorded(previous)
                    && (row.value === 1 || !drafts[row.value - 1]);
                  const status = locked ? "Locked" : saving ? "Saving…" : draft ? "Unsaved" : abnormal ? "Review" : row.amount == null ? "Missing" : "Saved";
                  return (
                    <tr key={row.value} className="xl:table-row max-xl:grid max-xl:grid-cols-[minmax(0,1fr)_auto] max-xl:items-center max-xl:gap-2 max-xl:p-3">
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-text-primary">{row.label}</span>
                          {locked ? <Lock size={13} className="text-amber-600" /> : null}
                        </div>
                        <div className="mt-1 text-[11px] font-medium text-text-muted">{year}</div>
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:col-span-2 max-xl:row-start-2">
                        <div className="flex items-center gap-2">
                          <input className="control min-w-0 w-full text-right font-semibold tabular-nums"
                            id={`opex-amount-${row.value}`} aria-label={`Monthly OpEx for ${row.label} (RM)`}
                            type="number" min="0" step="0.01" disabled={!editable} placeholder="—"
                            value={draft?.amount ?? row.amount ?? ""}
                            onBlur={() => saveMonth(row)}
                            onChange={event => updateDraft(row, "amount", event.target.value)} />
                          {copyable && <button type="button" className="icon-btn shrink-0" disabled={savingAny}
                            title="Duplicate Previous Month" aria-label={`Duplicate Previous Month into ${row.label}`}
                            onClick={() => duplicatePreviousMonth(row, previous)}><Copy size={15} /></button>}
                        </div>
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:col-span-2 max-xl:row-start-3">
                        <input className="control w-full min-w-0" disabled={!editable}
                          aria-label={`Remark for ${row.label}`} placeholder="Optional monthly note"
                          value={draft?.remark ?? row.expense?.remark ?? ""}
                          onBlur={() => saveMonth(row)}
                          onChange={event => updateDraft(row, "remark", event.target.value)} />
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:col-span-2">
                        <button type="button" disabled={!records || saving}
                          className="btn-secondary w-full !px-2 !text-xs [&>svg]:shrink-0"
                          aria-label={`Breakdown for ${row.label} ${year}`} onClick={() => setSelectedMonth(row.value)}>
                          {balance < 0 ? <AlertTriangle size={14} className="text-amber-700" aria-label="Over allocated" />
                            : count || !editable ? <ListTree size={14} /> : <Plus size={14} />}
                          {!records ? (breakdowns?.failed ? "Unavailable" : "Loading…")
                            : count ? `${count} ${count === 1 ? "category" : "categories"} · ${coverage}`
                            : editable ? "Add Breakdown" : "View Breakdown"}
                        </button>
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:row-start-1 max-xl:col-start-2">
                        <StatusBadge status={status} tone={status === "Review" ? "amber" : status === "Saved" ? "green" : "gray"}
                          icon={status === "Review" ? AlertTriangle : false} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Yearly Summary" description={`${summary.count} of 12 months recorded`}>
          <div className="space-y-4 p-4">
            <progress className="admin-progress" aria-label="Recorded months" max={12} value={summary.count} />
            <div>
              <div className="text-xs text-text-secondary">Recorded OpEx</div>
              <div className="mt-1 break-all text-2xl font-semibold tabular-nums">{money(summary.total)}</div>
            </div>
            <dl className="divide-y divide-border text-sm">
              {[
                ["Monthly average", money(summary.average)],
                ["Highest", summary.highest && `${summary.highest.label} · ${money(summary.highest.amount)}`],
                ["Lowest", summary.lowest && `${summary.lowest.label} · ${money(summary.lowest.amount)}`],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-wrap justify-between gap-1 py-2">
                  <dt className="text-text-secondary">{label}</dt><dd className="font-semibold tabular-nums">{value ?? "—"}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs leading-5 text-text-secondary">Only recorded months count, including zero. Review flags amounts above 150% of their average.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
