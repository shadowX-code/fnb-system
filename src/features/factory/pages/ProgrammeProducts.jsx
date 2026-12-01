import { useState } from "react";
import { createPortal } from "react-dom";
import Modal from "../../../components/feedback/Modal.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";

export const salesModes = { wholesale: "Wholesale", consignment: "Consignment", referral: "Customer Referral" };
export const productLabel = (sku) => [sku?.name, sku?.code].filter(Boolean).join(" · ");
const packaging = (sku) => [sku?.inventory_packaging_type, [sku?.net_quantity, sku?.net_uom].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "Packaging unavailable";
const numberValue = (value) => value === "" ? null : Number(value);

function EnrolProduct({ available, onAdd, onClose }) {
  const [id, setId] = useState("");
  const [factor, setFactor] = useState("");
  const sku = available.find((item) => item.id === id);
  return createPortal(<Modal title="Add Product" onClose={onClose} footer={<>
    <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
    <button type="submit" form="agentship-enrol-product" className="btn-primary" disabled={!sku || factor === ""}>Add Product</button>
  </>}>
    <form id="agentship-enrol-product" className="space-y-3" onSubmit={(event) => {
      event.preventDefault(); event.stopPropagation();
      if (sku && factor !== "") onAdd({ sku_id: id, qualifying_packs_per_unit: Number(factor), reference_price: null, overrides: {} });
    }}>
      <SelectField label="Finished Goods SKU" searchable value={id} placeholder="Choose a product"
        options={available.map((item) => ({ value: item.id, label: productLabel(item), description: packaging(item) }))}
        onChange={(value) => { setId(value); setFactor(""); }} />
      {sku && <p className="type-body-sm">Sale unit · 1 × {packaging(sku)}</p>}
      <Field label="Qualifying packs per sale unit" helper="Enter the rank and personal sales volume earned by one unit of this SKU. Zero excludes it from qualifying volume.">
        <input className="control" type="number" required min="0" max="100000" step="0.0001" value={factor}
          disabled={!sku} onChange={(event) => setFactor(event.target.value)} />
      </Field>
    </form>
  </Modal>, document.body);
}

export default function ProgrammeProducts({ settings, skus, disabled, update }) {
  const [adding, setAdding] = useState(false);
  const products = settings.products;
  const available = skus.filter((sku) => sku.active && !products.some((item) => item.sku_id === sku.id));
  const change = (item, patch) => update({ products: products.map((row) => row.sku_id === item.sku_id ? { ...row, ...patch } : row) });
  return <DashboardSection title="Enrolled products" action={!disabled &&
    <button className="btn-secondary" type="button" disabled={!available.length} onClick={() => setAdding(true)}>Add Product</button>}>
    {!products.length && <p className="type-body-sm">No products enrolled.</p>}
    {!disabled && !available.length && <p className="type-caption text-text-secondary">No other active Finished Goods available.</p>}
    <div className="divide-y divide-border">{products.map((item) => {
      const sku = skus.find((entry) => entry.id === item.sku_id);
      const channels = Object.entries(salesModes).filter(([mode]) => mode !== "consignment" || settings.consignment_eligibility !== "disabled");
      return <section key={item.sku_id} className="space-y-3 py-3">
        <div className="flex items-start justify-between gap-3"><div className="flex items-center gap-3">
          {sku?.image_url && <img src={sku.image_url} alt="" loading="lazy" className="h-12 w-12 rounded-control object-cover" />}
          <div><h3 className="type-heading-sm">{sku?.name || "Unavailable product"}</h3>
            <p className="type-caption text-text-secondary">{sku?.code} · Sale unit: 1 × {packaging(sku)}{sku?.sachets_per_pack ? ` · ${sku.sachets_per_pack} × ${sku.grams_per_sachet} g` : ""}{sku?.active === false ? " · Inactive" : ""}</p></div>
        </div>{!disabled && <button type="button" className="btn-secondary" aria-label={`Remove ${sku?.name || "product"}`}
          onClick={() => update({ products: products.filter((row) => row.sku_id !== item.sku_id) })}>Remove</button>}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Reference retail price (RM / sale unit)"><input className="control w-full" type="number" min=".01" max="9999999999.99" step=".01" value={item.reference_price ?? ""}
            onChange={(event) => change(item, { reference_price: numberValue(event.target.value) })} /></Field>
          <Field label="Qualifying packs per sale unit"><input className="control w-full" type="number" required min="0" max="100000" step=".0001"
            value={item.qualifying_packs_per_unit === undefined ? 1 : item.qualifying_packs_per_unit ?? ""} onChange={(event) => change(item, { qualifying_packs_per_unit: numberValue(event.target.value) })} /></Field>
          <div><div className="admin-form-field-label">Sales channels</div><p className="mt-2 type-body-sm">{channels.map(([, name]) => name).join(" · ")}</p></div>
        </div>
        <details><summary className="cursor-pointer type-body-sm font-semibold">Advanced pricing exceptions ({Object.keys(item.overrides).length})</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">{Object.entries(salesModes).map(([mode, name]) => {
            const rule = item.overrides[mode];
            function setRule(next) {
              const overrides = { ...item.overrides };
              if (next) overrides[mode] = next; else delete overrides[mode];
              change(item, { overrides });
            }
            return <div key={mode} className="space-y-2"><SelectField label={name} value={rule?.kind || ""} disabled={disabled}
              options={[{ value: "", label: "Use rank pricing" }, { value: "percentage", label: mode === "referral" ? "Commission (%)" : "Discount (%)" }, { value: "fixed", label: mode === "referral" ? "Fixed commission" : "Fixed price" }]}
              onChange={(kind) => setRule(kind ? { kind, value: null } : null)} />
              {rule && <Field label={`${name} ${rule.kind === "fixed" ? "(RM / sale unit)" : "(%)"}`}><input className="control w-full" type="number" required min={0}
                max={rule.kind === "fixed" ? 9999999999.99 : 100} step={rule.kind === "fixed" ? ".01" : ".0001"} value={rule.value ?? ""}
                onChange={(event) => setRule({ ...rule, value: numberValue(event.target.value) })} /></Field>}</div>;
          })}</div></details>
      </section>;
    })}</div>
    {adding && !disabled && <EnrolProduct available={available} onClose={() => setAdding(false)} onAdd={(item) => {
      if (available.some((sku) => sku.id === item.sku_id)) update({ products: [...products, item] });
      setAdding(false);
    }} />}
  </DashboardSection>;
}
