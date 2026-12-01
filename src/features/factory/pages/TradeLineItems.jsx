import SelectField from "../../../components/forms/SelectField.jsx";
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
  return <section aria-label={title} className="space-y-3 border-y border-border py-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="type-heading-sm">{title}</h3>
      <SelectField ariaLabel="Add Product" placeholder="Add Product" searchable value=""
        disabled={pending || !!message || !available.length || rows.length >= maxLines}
        options={available.map((p) => ({ value: p.sku_id, label: p.name, description: p.code }))}
        onChange={(sku) => update({ ...quantities, [sku]: 1 })} />
    </div>
    {message ? <div role={error ? "alert" : "status"} className="type-body-sm text-text-secondary">{message}
      {error && <button type="button" className="btn-secondary ml-2" onClick={retry}>Retry</button>}</div> :
      rows.length ? <FactoryTable rows={rows} rowKey={(p) => p.sku_id} mobileLayout="stack" columns={[
        { key: "name", label: "Product" }, { key: "code", label: "SKU" },
        { key: "quantity", label: "Quantity", render: (p) => <input className="control w-24" type="number"
          aria-label={p.name + " quantity"} min="1" max={maxQuantity} step="1" required value={p.quantity}
          aria-invalid={!validQuantity(p.quantity)} onChange={(e) => update({ ...quantities, [p.sku_id]: e.target.value })} /> },
        { key: "unit_price", align: "right", label: "Unit price", render: (p) => money(p.unit_price) },
        { key: "amount", align: "right", label: "Line amount", render: (p) => p.cents == null ? "—" : money(p.cents / 100) },
        { key: "remove", label: "Actions", render: (p) => <button type="button" className="btn-ghost" aria-label={"Remove " + p.name}
          onClick={() => { const next = { ...quantities }; delete next[p.sku_id]; update(next); }}>Remove</button> },
      ]} /> : <p className="type-body-sm text-text-secondary">Add a product to start this transaction.</p>}
    {rows.length === maxLines && <p className="type-caption">Maximum of {maxLines} products per transaction.</p>}
  </section>;
}
