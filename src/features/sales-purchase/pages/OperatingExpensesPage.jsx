import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Lock } from "lucide-react";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import Card from "../../../components/ui/Card.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import FilterBar from "../../../components/forms/FilterBar.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { months } from "../data/mockData.js";
import { operatingExpenseAmount } from "../../../../supabase/functions/_shared/restaurant/operatingExpenseAmounts.js";
import { operatingExpenseService } from "../../../services/operatingExpenseService.js";
import ExpenseBreakdown, { breakdownSummary } from "../components/ExpenseBreakdown.jsx";
import { canEdit, canWrite, notifyPermissionDenied } from "../../../utils/accessControl.js";
import { monthLabel, toCurrency } from "../utils/analytics.js";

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

function buildDrafts(store, outletId, year) {
  return months.reduce((drafts, month) => {
    const expense = getExpense(store, outletId, year, month.value);
    drafts[month.value] = {
      amount: expense?.amount === undefined || expense?.amount === null ? "" : String(expense.amount),
      remark: expense?.remark ?? "",
      saved: Boolean(expense?.id),
    };
    return drafts;
  }, {});
}

function summaryFromDrafts(drafts) {
  const rows = months.map((month) => ({
    ...month,
    amount: operatingExpenseAmount(drafts[month.value]?.amount),
    remark: drafts[month.value]?.remark ?? "",
    saved: Boolean(drafts[month.value]?.saved),
  }));
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  const average = total / 12;
  const monthsWithAmount = rows.filter((row) => row.amount > 0);
  const highest = monthsWithAmount.length ? monthsWithAmount.reduce((best, row) => (row.amount > best.amount ? row : best), monthsWithAmount[0]) : null;
  const lowest = monthsWithAmount.length ? monthsWithAmount.reduce((best, row) => (row.amount < best.amount ? row : best), monthsWithAmount[0]) : null;

  return { rows, total, average, highest, lowest };
}

function MiniTrend({ rows, average }) {
  const max = Math.max(...rows.map((row) => row.amount), 1);
  return (
    <div className="mt-4 flex h-14 items-end gap-2 rounded-2xl border border-border bg-slate-50 px-3.5 py-2.5">
      {rows.map((row) => {
        const abnormal = average > 0 && row.amount > average * 1.5;
        return (
          <div key={row.value} className="flex flex-1 flex-col items-center gap-1">
            <div
              className={`w-full max-w-3 rounded-t-full ${abnormal ? "bg-amber-400" : "bg-gradient-to-t from-primary/70 to-primary/40"}`}
              style={{ height: `${Math.max(7, (row.amount / max) * 36)}px` }}
              title={`${row.label}: ${toCurrency(row.amount)}`}
            />
          </div>
        );
      })}
    </div>
  );
}

export default function OperatingExpensesPage({ store, setStore, ui, auth }) {
  const initialOutletId = store.outlets[0]?.id ?? "";
  const [outletId, setOutletId] = useState(initialOutletId);
  const [year, setYear] = useState(defaultYear(store));
  const [drafts, setDrafts] = useState(() => buildDrafts(store, initialOutletId, defaultYear(store)));
  const [savingCells, setSavingCells] = useState({});
  const [editingCell, setEditingCell] = useState(null);
  const [error, setError] = useState("");
  const [breakdowns, setBreakdowns] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [retry, setRetry] = useState(0);
  const scope = outletId + ":" + year;
  const records = breakdowns?.scope === scope ? breakdowns.records : null;
  const writeAllowed = canWrite(auth, "operating_expenses");
  const readOnlyAccess = !writeAllowed;

  useEffect(() => {
    setDrafts(buildDrafts(store, outletId, year));
    setSavingCells({});
    setEditingCell(null);
    setError("");
  }, [outletId, year, store.operatingExpenses]);

  useEffect(() => {
    let current = true;
    setSelectedMonth(null);
    setBreakdowns(null);
    if (outletId) operatingExpenseService.listBreakdowns(outletId, year)
      .then(records => { if (current) setBreakdowns({ scope, records }); })
      .catch(() => { if (current) setBreakdowns({ scope, failed: true }); });
    return () => { current = false; };
  }, [outletId, year, scope, retry]);

  async function saveBreakdown(items) {
    const saved = await operatingExpenseService.saveBreakdown({
      outletId, year, month: selectedMonth, items, revision: records[selectedMonth]?.revision,
    });
    setBreakdowns(current => current?.scope === scope
      ? { scope, records: { ...current.records, [saved.month]: saved } } : current);
  }

  const summary = useMemo(() => summaryFromDrafts(drafts), [drafts]);

  function isLocked(month) {
    return Boolean(getLock(store, outletId, month, year)?.is_locked);
  }

  function canEditMonth(month) {
    return writeAllowed && !isLocked(month);
  }

  function updateDraft(month, field, value) {
    setDrafts((current) => ({
      ...current,
      [month]: {
        ...current[month],
        [field]: value,
        saved: false,
      },
    }));
  }

  async function saveMonth(month, draftSource = drafts) {
    if (!outletId) return;
    if (isLocked(month)) {
      ui.notify({ title: "Month locked", message: `${monthLabel(month)} ${year} is read-only.`, tone: "error" });
      return;
    }
    if (!writeAllowed) {
      notifyPermissionDenied(ui, "save operating expenses");
      return;
    }

    const draft = draftSource[month] ?? { amount: "", remark: "" };
    setSavingCells((current) => ({ ...current, [month]: true }));
    setError("");
    try {
      const saved = await operatingExpenseService.saveOperatingExpense({
        outletId,
        year,
        month,
        amount: draft.amount,
        remark: draft.remark,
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
      setDrafts((current) => ({
        ...current,
        [month]: {
          amount: String(saved.amount ?? 0),
          remark: saved.remark ?? "",
          saved: true,
        },
      }));
      ui.notify({ title: "OpEx saved", message: `${monthLabel(month)} ${year} saved.` });
    } catch (saveError) {
      console.error("Unable to save operating expense", saveError);
      setError(saveError.message || "Unable to save operating expense.");
      ui.notify({ title: "Unable to save operating expense", message: saveError.message || "Please try again.", tone: "error" });
    } finally {
      setSavingCells((current) => ({ ...current, [month]: false }));
    }
  }

  async function saveMonths(monthValues, draftSource = drafts) {
    const editableMonths = monthValues.filter((month) => canEditMonth(month));
    if (!editableMonths.length) return;
    await Promise.all(editableMonths.map((month) => saveMonth(month, draftSource)));
  }

  async function duplicatePreviousMonth() {
    if (!writeAllowed) {
      notifyPermissionDenied(ui, "update operating expenses");
      return;
    }
    const nextDrafts = { ...drafts };
    const touched = [];
    months.forEach((month, index) => {
      if (index === 0 || !canEditMonth(month.value)) return;
      const previousMonth = months[index - 1].value;
      nextDrafts[month.value] = {
        ...nextDrafts[month.value],
        amount: nextDrafts[previousMonth]?.amount ?? "",
        remark: nextDrafts[month.value]?.remark ?? "",
        saved: false,
      };
      touched.push(month.value);
    });
    setDrafts(nextDrafts);
    await saveMonths(touched, nextDrafts);
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      <PageHeader
        section="Operations"
        title="Operating Expenses"
        description="Manage one total monthly OpEx value per month for yearly management P&L."
        actions={readOnlyAccess ? <Badge tone="neutral">Read-only access</Badge> : null}
      />

      <FilterBar
        compact
        actions={(
          <>
            <button className="btn-secondary" type="button" disabled={readOnlyAccess} onClick={duplicatePreviousMonth}>
              <Copy size={15} /> Duplicate Previous Month
            </button>
          </>
        )}
      >
        <SelectField
          label="Outlet"
          value={outletId}
          className="w-full sm:min-w-56 sm:w-auto"
          options={store.outlets.map((outlet) => ({ value: outlet.id, label: outlet.name }))}
          onChange={setOutletId}
          searchable
        />
        <SelectField
          label="Year" searchable
          value={year}
          className="min-w-32"
          options={[2024, 2025, 2026, 2027].map((item) => ({ value: item, label: item }))}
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
        <Card title="Yearly Operating Expenses Worksheet" description="P&L uses the monthly total. Breakdown shows how much of that total is classified.">
          <div className="overflow-x-auto px-1 pb-1 pt-3">
            <table className="w-full xl:min-w-[810px] border-collapse max-xl:block text-sm">
              <thead className="table-head max-xl:hidden">
                <tr>
                  <th className="w-28 px-4 py-3.5 text-left">Month</th>
                  <th className="w-52 px-4 py-3.5 text-left">Operating Expenses</th>
                  <th className="min-w-[190px] px-4 py-3.5 text-left">Remark</th>
                  <th className="w-44 px-4 py-3.5 text-left">Breakdown</th>
                  <th className="w-36 px-4 py-3.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border max-xl:block">
                {summary.rows.map((row, index) => {
                  const { count, balance, coverage } = breakdownSummary(
                    getExpense(store, outletId, year, row.value)?.amount, records?.[row.value]?.items,
                  );
                  const locked = isLocked(row.value);
                  const abnormal = summary.average > 0 && row.amount > summary.average * 1.5;
                  const saving = savingCells[row.value];
                  const editable = canEditMonth(row.value);
                  const active = editingCell?.startsWith(`${row.value}:`);
                  const status = locked ? "Locked" : saving ? "Saving..." : abnormal ? "Warning" : row.saved ? "Saved" : "Unsaved";
                  return (
                    <tr key={row.value} className={`xl:table-row max-xl:grid max-xl:grid-cols-[minmax(0,1fr)_auto] max-xl:items-center max-xl:gap-2 max-xl:p-3 transition hover:bg-primary/5 ${active ? "bg-primary/5" : abnormal ? "bg-amber-50/55" : index % 2 ? "bg-slate-50/45" : "bg-surface"}`}>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-text-primary">{row.label}</span>
                          {locked ? <Lock size={13} className="text-amber-600" /> : null}
                        </div>
                        <div className="mt-1 text-[11px] font-medium text-text-muted">{year}</div>
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:col-span-2 max-xl:row-start-2">
                        <input
                          className={`h-12 w-full rounded-xl border px-4 text-right text-[16px] font-semibold tracking-tight outline-none shadow-sm transition placeholder:text-text-muted/50 hover:-translate-y-px hover:border-primary/30 hover:shadow-md focus:border-primary/70 focus:bg-surface focus:shadow-[0_10px_24px_rgba(34,197,94,0.12)] focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-text-muted ${abnormal ? "border-amber-300 bg-amber-50" : "border-border/80 bg-surface"}`}
                          aria-label={`Monthly OpEx for ${row.label} (RM)`}
                          type="number"
                          min="0"
                          step="0.01"
                          disabled={!editable}
                          placeholder="0.00"
                          value={drafts[row.value]?.amount ?? ""}
                          onFocus={(event) => { event.target.select(); setEditingCell(`${row.value}:amount`); }}
                          onBlur={() => { setEditingCell(null); if (editable) saveMonth(row.value); }}
                          onChange={(event) => updateDraft(row.value, "amount", event.target.value)}
                        />
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:col-span-2 max-xl:row-start-3">
                        <input
                          className="h-12 w-full rounded-xl border border-border/80 bg-surface px-4 text-left text-[13px] font-medium text-text-primary outline-none shadow-sm transition placeholder:text-text-muted/60 hover:-translate-y-px hover:border-primary/25 hover:shadow-md focus:border-primary/60 focus:bg-surface focus:shadow-[0_10px_24px_rgba(34,197,94,0.10)] focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-text-muted"
                          disabled={!editable}
                          aria-label={`Remark for ${row.label}`}
                          placeholder="Optional monthly note"
                          value={drafts[row.value]?.remark ?? ""}
                          onFocus={(event) => { event.target.select(); setEditingCell(`${row.value}:remark`); }}
                          onBlur={() => { setEditingCell(null); if (editable) saveMonth(row.value); }}
                          onChange={(event) => updateDraft(row.value, "remark", event.target.value)}
                        />
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:col-span-2">
                        <button type="button" disabled={!records || saving}
                          className={`inline-flex min-h-10 items-center gap-1 text-left text-xs font-semibold hover:underline disabled:opacity-60 ${balance < 0 ? "text-amber-800" : "text-primary-ink"}`}
                          aria-label={`Breakdown for ${row.label} ${year}`} onClick={() => setSelectedMonth(row.value)}>
                          {balance < 0 && <AlertTriangle size={14} aria-label="Over allocated" />}
                          {!records ? (breakdowns?.failed ? "Unavailable" : "Loading…")
                            : count ? `${count} ${count === 1 ? "category" : "categories"} · ${coverage}`
                            : editable ? "Add Breakdown" : "View Breakdown"}
                        </button>
                      </td>
                      <td className="xl:px-4 xl:py-3 align-middle min-w-0 max-xl:row-start-1 max-xl:col-start-2">
                        <div className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                          locked ? "border-amber-200 bg-amber-50 text-amber-700" :
                          saving ? "border-slate-200 bg-slate-50 text-text-muted" :
                          abnormal ? "border-amber-200 bg-amber-50 text-amber-700" :
                          row.saved ? "border-emerald-200 bg-emerald-50 text-emerald-700" :
                          "border-slate-200 bg-slate-50 text-text-muted"
                        }`}>
                          {row.saved && !locked && !saving && !abnormal ? <CheckCircle2 size={11} /> : null}
                          {abnormal ? <AlertTriangle size={11} /> : null}
                          {status}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Yearly Summary" description="Full-year operating expense control.">
          <div className="space-y-3 p-3.5">
            <div className="rounded-2xl border border-primary/15 bg-primary/5 p-3.5">
              <div className="text-xs font-bold uppercase tracking-wide text-text-muted">YTD OpEx</div>
              <div className="mt-2 text-[28px] font-semibold tracking-tight text-text-primary">{toCurrency(summary.total)}</div>
              <div className="mt-1 text-xs text-text-secondary">One total monthly value per month</div>
            </div>
            <div className="grid gap-2.5">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-slate-50/70 px-3 py-2.5">
                <span className="text-xs font-semibold text-text-secondary">Average Monthly OpEx</span>
                <strong className="text-sm text-text-primary">{toCurrency(summary.average)}</strong>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-slate-50/70 px-3 py-2.5">
                <span className="text-xs font-semibold text-text-secondary">Highest Expense Month</span>
                <strong className="text-right text-sm text-text-primary">{summary.highest ? `${summary.highest.label} · ${toCurrency(summary.highest.amount)}` : "—"}</strong>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-slate-50/70 px-3 py-2.5">
                <span className="text-xs font-semibold text-text-secondary">Lowest Expense Month</span>
                <strong className="text-right text-sm text-text-primary">{summary.lowest ? `${summary.lowest.label} · ${toCurrency(summary.lowest.amount)}` : "—"}</strong>
              </div>
            </div>
            <MiniTrend rows={summary.rows} average={summary.average} />
            <div className="rounded-2xl border border-border bg-slate-50 p-3 text-xs leading-5 text-text-secondary">
              Months above 150% of the yearly average are highlighted in amber for management review.
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
