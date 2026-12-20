import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import Drawer from "../../../components/ui/Drawer.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";

const categories = ["Labour", "Rent", "Marketing", "Utilities", "Repairs & Maintenance", "One-off Expenses"]
  .map(value => ({ value, label: value }));
const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const validAmount = value => /^[0-9]{1,12}([.][0-9]{1,2})?$/.test(String(value));
const cents = amount => Math.round(Number(amount) * 100);

export function breakdownSummary(total, items = []) {
  const lines = items.filter(item => validAmount(item.amount));
  const count = new Set(lines.map(item => item.category)).size;
  const classified = lines.reduce((sum, item) => sum + cents(item.amount), 0);
  const balance = total == null ? null : cents(total) - classified;
  const coverage = cents(total) > 0 ? Number((100 * classified / cents(total)).toFixed(1)) + "%" : "—";
  return { count, classified, balance, coverage, valid: lines.length === items.length };
}

export default function ExpenseBreakdown({ period, total, record, editable, onSave, onClose }) {
  const [items, setItems] = useState(record?.items ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { classified, balance, valid } = breakdownSummary(total, items);
  const canEdit = editable && total != null;
  const disabled = saving || !canEdit;

  function update(index, patch) {
    setItems(items.map((item, i) => i === index ? { ...item, ...patch } : item));
  }

  async function save() {
    if (disabled || !valid) return;
    setSaving(true);
    try {
      await onSave(items.map(({ category, amount, note }) => ({ category, amount: Number(amount), note: note?.trim() ?? "" })));
      onClose();
    } catch (err) {
      setError(err.message || "Could not save breakdown.");
      setSaving(false);
    }
  }

  return (
    <Drawer width="md" eyebrow={period} title="OpEx Breakdown"
      description="Optional details only. P&L uses the saved monthly OpEx."
      onClose={saving ? undefined : onClose}
      footer={<>
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>{canEdit ? "Cancel" : "Close"}</button>
        {canEdit && <button type="button" className="btn-primary" disabled={saving || !valid || (!items.length && !record)} onClick={save}>
          {saving ? "Saving…" : "Save breakdown"}
        </button>}
      </>}>
      <div className="space-y-4 text-sm">
        <dl aria-live="polite" className="space-y-2 rounded-xl bg-slate-50 p-4 tabular-nums">
          {[
            ["Monthly OpEx", total == null ? null : cents(total)],
            ["Classified", valid ? classified : null],
            ["Unclassified", valid ? balance : null],
          ].map(([label, amount]) => (
            <div key={label} className="flex justify-between gap-2 last:border-t last:border-border last:pt-2">
              <dt>{label}</dt><dd className="font-semibold">{amount == null ? "—" : money.format(amount / 100)}</dd>
            </div>
          ))}
        </dl>
        {total == null ? <p>Save the monthly OpEx first to add details.</p> : !editable ? <p>Read-only</p> : null}
        {valid && balance < 0 && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-800">
          Classified expenses exceed monthly OpEx by {money.format(-balance / 100)}. Check the amounts.
        </p>}
        {items.map((item, i) => (
          <div key={i} className="grid gap-3 border-b border-border pb-4">
            <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <SelectField label="Category" options={categories} disabled={disabled} value={item.category}
                onChange={category => update(i, { category })} />
              <label className="field-label">Amount (RM)
                <input className="control mt-1 text-right tabular-nums" inputMode="decimal" placeholder="0.00"
                  disabled={disabled} value={item.amount} onChange={e => update(i, { amount: e.target.value })} />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <input className="control min-w-0 flex-1" aria-label="Note" placeholder="Optional note" disabled={disabled}
                value={item.note ?? ""} onChange={e => update(i, { note: e.target.value })} />
              {canEdit && <button type="button" className="icon-btn" disabled={saving} aria-label={`Remove item ${i + 1}`}
                onClick={() => setItems(items.filter((_, index) => i !== index))}><Trash2 size={16} /></button>}
            </div>
          </div>
        ))}
        {canEdit && <button type="button" className="btn-secondary" disabled={saving}
          onClick={() => setItems([...items, { category: "Labour", amount: "", note: "" }])}><Plus size={15} /> Add item</button>}
        {!valid && <p className="text-text-secondary">Enter a non-negative amount with up to two decimal places for each item.</p>}
        {error && <p role="alert" className="text-rose-700">{error}</p>}
      </div>
    </Drawer>
  );
}
