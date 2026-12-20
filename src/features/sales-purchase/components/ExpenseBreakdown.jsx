import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import Drawer from "../../../components/ui/Drawer.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { operatingExpenseService } from "../../../services/operatingExpenseService.js";

const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const validAmount = value => /^[0-9]{1,12}([.][0-9]{1,2})?$/.test(String(value));
const cents = amount => Math.round(Number(amount) * 100);

export function breakdownSummary(total, items = []) {
  const lines = items.filter(item => validAmount(item.amount));
  const count = new Set(lines.map(item => item.category_id || item.category).filter(Boolean)).size;
  const classified = lines.reduce((sum, item) => sum + cents(item.amount), 0);
  const balance = total == null ? null : cents(total) - classified;
  const percent = cents(total) > 0 ? Number((100 * classified / cents(total)).toFixed(1)) : null;
  return { count, classified, balance, percent, coverage: percent == null ? "—" : percent + "%" };
}

function categoryId(item, categories) {
  return item.category_id ?? categories.find(c => c.original === item.category)?.id ?? "";
}

function newLine(id = "") {
  return { category_id: id, amount: "", note: "" };
}

export function copyCategories(items, previous, categories) {
  const used = new Set(items.map(item => item.category_id));
  const additions = [];
  for (const line of previous) {
    const id = categoryId(line, categories);
    if (!used.has(id) && categories.some(c => c.id === id && c.active)) {
      used.add(id);
      additions.push(newLine(id));
    }
  }
  return additions;
}

function AmountField({ value, disabled, onChange }) {
  const [focused, setFocused] = useState(false);
  return (
    <input className="control w-full min-w-0 text-right tabular-nums" aria-label="Amount (RM)"
      inputMode="decimal" placeholder="RM 0.00" disabled={disabled}
      value={focused || !validAmount(value) ? value : money.format(value)}
      onFocus={e => { setFocused(true); e.target.select(); }} onBlur={() => setFocused(false)}
      onChange={e => {
        const raw = e.target.value.trim().replace(/^RM\s*/i, "");
        onChange(/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(raw) ? raw.replaceAll(",", "") : raw);
      }} />
  );
}

function CategoryManager({ catalog, outletId, creating, onChange, onBack }) {
  const [editing, setEditing] = useState(creating ? {} : null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(action, category) {
    setBusy(true);
    setError("");
    try {
      const result = await operatingExpenseService.categories(outletId, action, category, name);
      setEditing(null);
      onChange(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function edit(category) {
    setError("");
    setName(category?.name ?? "");
    setEditing(category);
  }

  return (
    <Drawer width="md" title={creating ? "Create Category" : "Manage Categories"}
      description="Changes apply to all outlets in this organization. Inactive categories remain on saved breakdowns."
      onBack={busy ? undefined : onBack} onClose={busy ? undefined : onBack}>
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {editing ? (
        <form className="grid gap-3" onSubmit={event => {
          event.preventDefault();
          if (!busy && name.trim()) submit(editing.id ? "rename" : "create", editing);
        }}>
          <label className="field-label">Category name
            <input autoFocus required maxLength={80} disabled={busy} className="control mt-2 w-full min-w-0"
              value={name} onChange={e => setName(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => creating ? onBack() : edit(null)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>{editing.id ? "Save name" : "Create Category"}</button>
          </div>
        </form>
      ) : (
        <>
          <button className="btn-secondary" disabled={busy} onClick={() => edit({})}><Plus size={15} /> Create Category</button>
          <div className="mt-3 divide-y divide-border text-sm">
            {catalog.categories.map(c => (
              <div className="flex flex-wrap items-center justify-between gap-2 py-2" key={c.id}>
                <span className="min-w-0 break-words">{c.name}{!c.active && " (inactive)"}</span>
                <div className="flex gap-1">
                  <button className="btn-ghost" disabled={busy} onClick={() => edit(c)}>Rename</button>
                  <button className="btn-ghost" disabled={busy} onClick={() => submit(c.active ? "deactivate" : "activate", c)}>
                    {c.active ? "Deactivate" : "Reactivate"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Drawer>
  );
}

export default function ExpenseBreakdown({ period, total, record, editable, outletId, previousItems, onSave, onClose }) {
  const [catalog, setCatalog] = useState(null);
  const [manager, setManager] = useState(null);
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    operatingExpenseService.categories(outletId).then(data => {
      if (!current) return;
      setCatalog(data);
      setItems((record?.items ?? []).map(item => ({ ...item, category_id: categoryId(item, data.categories) })));
    }).catch(err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [outletId, record]);

  const categories = catalog?.categories ?? [];
  const complete = item => item.category_id && validAmount(item.amount);
  const { classified, balance, coverage, percent } = breakdownSummary(total, items.filter(complete));
  const canEdit = editable && total != null && catalog;
  const disabled = busy || !canEdit;

  function update(index, patch) {
    setItems(current => current.map((item, i) => i === index ? { ...item, ...patch } : item));
  }

  async function run(action) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function copyPrevious() {
    run(async () => {
      const additions = copyCategories(items, await previousItems(), categories);
      setItems([...items, ...additions]);
      setMessage(additions.length ? "Categories copied. Enter the amounts to save." : "No additional active categories from last month.");
    });
  }

  function save() {
    run(async () => {
      await onSave(items.map(({ category_id, amount, note }) => ({ category_id, amount: Number(amount), note: note?.trim() ?? "" })));
      onClose();
    });
  }

  if (manager) return (
    <CategoryManager catalog={catalog} outletId={outletId} creating={manager.index != null}
      onBack={() => setManager(null)} onChange={result => {
        setCatalog(result);
        if (manager.index != null) {
          update(manager.index, { category_id: result.changed });
          setManager(null);
        }
      }} />
  );

  return (
    <Drawer width="md" eyebrow={period} title="OpEx Breakdown"
      description="Optional details only. P&L uses the saved monthly OpEx."
      onClose={busy ? undefined : onClose}
      footer={<>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>{canEdit ? "Cancel" : "Close"}</button>
        {canEdit && <button type="button" className="btn-primary" disabled={busy || !items.every(complete) || (!items.length && !record)} onClick={save}>
          Save breakdown
        </button>}
      </>}>
      <div className="min-w-0 space-y-3 text-sm">
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        {!catalog ? !error && <p>Loading categories…</p> : <>
          {total == null ? <p>Save the monthly OpEx first to add details.</p> : (
            <div className="rounded-xl bg-slate-50 p-3 tabular-nums" aria-live="polite">
              <dl className="grid gap-2 sm:grid-cols-3">
                {[["Monthly OpEx", cents(total)], ["Classified", classified], ["Unclassified", balance]].map(([label, amount]) => (
                  <div key={label} className="flex min-w-0 flex-wrap justify-between gap-1 sm:flex-col">
                    <dt className="text-xs text-text-secondary">{label}</dt>
                    <dd className="break-all font-semibold">{money.format(amount / 100)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 flex items-center justify-between text-xs"><span>Coverage</span><strong>{coverage}</strong></div>
              <progress className={`mt-1 block h-1.5 w-full ${balance < 0 ? "accent-amber-600" : "accent-primary"}`}
                aria-label="Coverage" max={100} value={Math.min(100, percent ?? 0)} />
              {balance < 0 && <p role="alert" className="mt-2 text-amber-800">
                Classified expenses exceed monthly OpEx by {money.format(-balance / 100)}. Check the amounts.
              </p>}
            </div>
          )}
          {!editable && <p>Read-only</p>}
          {editable && <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-primary-ink">
            {canEdit && <button className="min-h-9 hover:underline" disabled={busy} onClick={copyPrevious}>Copy Previous Categories</button>}
            {catalog.canManage && <button className="min-h-9 hover:underline" disabled={busy} onClick={() => setManager({})}>Manage Categories</button>}
          </div>}
          {message && <p role="status">{message}</p>}
          {items.length > 0 && <div className="hidden grid-cols-[minmax(0,1fr)_11rem_2.5rem] gap-2 text-xs font-medium text-text-secondary sm:grid">
            <span>Category</span><span className="text-right">Amount (RM)</span>
          </div>}
          {items.map((item, i) => (
            <div key={i} className="min-w-0 border-b border-border pb-2">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_2.5rem]">
                <SelectField searchable ariaLabel="Category" placeholder="Select category" className="col-span-2 sm:col-span-1"
                  options={categories.filter(c => c.active || c.id === item.category_id).map(c => ({
                    value: c.id, label: c.active ? c.name : c.name + " (inactive)", disabled: !c.active,
                  }))} disabled={disabled} value={item.category_id}
                  onChange={category_id => update(i, { category_id })}
                  footerAction={catalog.canManage ? ({ close }) => (
                    <button type="button" className="btn-ghost w-full" onClick={() => { close(); setManager({ index: i }); }}>
                      <Plus size={14} /> Create Category
                    </button>
                  ) : null} />
                <AmountField disabled={disabled} value={item.amount} onChange={amount => update(i, { amount })} />
                {canEdit && <button type="button" className="icon-btn" disabled={busy} aria-label={`Remove item ${i + 1}`}
                  onClick={() => setItems(items.filter((_, index) => i !== index))}><Trash2 size={16} /></button>}
              </div>
              {item.amount !== "" && !validAmount(item.amount) && <p className="mt-1 text-xs text-rose-700">Enter a non-negative amount with up to two decimal places.</p>}
              {(canEdit || item.note) && <details className="mt-1">
                <summary className="cursor-pointer py-1 text-xs text-text-secondary">{item.note ? "Note" : "Add note"}</summary>
                <input className="control w-full min-w-0" aria-label="Note" placeholder="Optional note" disabled={disabled}
                  value={item.note ?? ""} onChange={e => update(i, { note: e.target.value })} />
              </details>}
            </div>
          ))}
          {canEdit && <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => setItems([...items, newLine()])}><Plus size={15} /> Add item</button>}
          {editable && !catalog.mapped && <p className="text-xs text-text-secondary">Only default categories are available until this outlet is linked to an organization.</p>}
        </>}
      </div>
    </Drawer>
  );
}
