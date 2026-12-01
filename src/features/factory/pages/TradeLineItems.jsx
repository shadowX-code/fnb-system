import { Minus, Plus, Trash2 } from "lucide-react";
import SelectField from "../../../components/forms/SelectField.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import { FactoryTable } from "../components/FactoryDataDisplay.jsx";
import { money } from "../utils/factoryFormatters.js";

export const maxLines = 50;
const maxQuantity = 100000;
export function validQuantity(value) {
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity > 0 && quantity <= maxQuantity;
}

export default function TradeLineItems({ title, products, rows, quantities, update, message, error, retry, pending }) {
  const available = products.filter((product) => !Object.hasOwn(quantities, product.sku_id));
  return <DashboardSection title={title} ariaLabel={title} contentClassName="space-y-3">
    <div className="sm:max-w-xs">
      <SelectField ariaLabel="Add Product" placeholder="Add Product" searchable value=""
        disabled={pending || !!message || !available.length || rows.length >= maxLines}
        options={available.map((p) => ({ value: p.sku_id, label: p.name, description: p.code }))}
        onChange={(sku) => update({ ...quantities, [sku]: 1 })} />
    </div>
    {message ? <div role={error ? "alert" : "status"} className="type-body-sm text-text-secondary">{message}
      {error && <button type="button" className="btn-secondary ml-2" onClick={retry}>Retry</button>}</div> :
      rows.length ? <FactoryTable rows={rows} rowKey={(p) => p.sku_id} mobileLayout="stack" columns={[
        { key: "name", label: "Product" }, { key: "code", label: "SKU" },
        { key: "quantity", label: "Quantity", render: (p) => <div className="inline-flex items-center gap-1">
          <button type="button" className="icon-btn" aria-label={"Decrease " + p.name} disabled={pending || Number(p.quantity)<=1}
            onClick={() => update({ ...quantities,[p.sku_id]:Math.max(1,Number(p.quantity)-1) })}><Minus size={14} aria-hidden /></button>
          <input className="control w-[4.5rem] text-center tabular-nums" type="number" aria-label={p.name + " quantity"}
            min="1" max={maxQuantity} step="1" required value={p.quantity} aria-invalid={!validQuantity(p.quantity)}
            onChange={event => update({ ...quantities,[p.sku_id]:event.target.value })} />
          <button type="button" className="icon-btn" aria-label={"Increase " + p.name} disabled={pending || Number(p.quantity)>=maxQuantity}
            onClick={() => update({ ...quantities,[p.sku_id]:Math.max(1,Number(p.quantity)+1) })}><Plus size={14} aria-hidden /></button>
        </div> },
        { key: "unit_price", align: "right", label: "Unit price", render: (p) => money(p.unit_price) },
        { key: "amount", align: "right", label: "Line amount", render: (p) => p.cents == null ? "—" : money(p.cents / 100) },
        { key: "remove", label: "Actions", render: (p) => <button type="button" className="icon-btn" aria-label={"Remove " + p.name} title="Remove product"
          onClick={() => { const next = { ...quantities }; delete next[p.sku_id]; update(next); }}><Trash2 size={15} aria-hidden /></button> },
      ]} /> : <p className="type-body-sm text-text-secondary">Add a product to start this transaction.</p>}
    {rows.length === maxLines && <p className="type-caption">Maximum of {maxLines} products per transaction.</p>}
  </DashboardSection>;
}
