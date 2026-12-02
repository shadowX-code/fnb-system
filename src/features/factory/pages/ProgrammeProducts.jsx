import { useId, useState } from "react";
import { createPortal } from "react-dom";
import Drawer from "../../../components/ui/Drawer.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import { FactoryTable } from "../components/FactoryDataDisplay.jsx";
import { money } from "../utils/factoryFormatters.js";

export const salesModes = { wholesale: "Wholesale", consignment: "Consignment", referral: "Customer Referral", dropshipping: "Dropshipping" };
export const productLabel = (sku) => [sku?.name, sku?.code].filter(Boolean).join(" · ");
const numberValue = (value) => value === "" ? null : Number(value);
const emptyProduct = { sku_id: "", qualifying_packs_per_unit: null, reference_price: null, overrides: {} };
const volume = (item) => item.qualifying_packs_per_unit === undefined ? 1 : item.qualifying_packs_per_unit;

function packaging(sku) {
  return [sku?.inventory_packaging_type, [sku?.net_quantity, sku?.net_uom].filter(Boolean).join(" "),
    sku?.sachets_per_pack && `${sku.sachets_per_pack} × ${sku.grams_per_sachet} g`].filter(Boolean).join(" · ") || "Packaging unavailable";
}

function ProductDrawer({ initial, available, skus, disabled, dropshippingConfigured, onApply, onRemove, onClose }) {
  const [item, setItem] = useState(initial || emptyProduct);
  const formId = useId();
  const sku = skus.find((row) => row.id === item.sku_id);
  const patch = (fields) => setItem((current) => ({ ...current, ...fields }));
  function setRule(mode, rule) {
    const overrides = { ...item.overrides };
    if (rule) overrides[mode] = rule;
    else delete overrides[mode];
    patch({ overrides });
  }

  return createPortal(<Drawer width="md" title={disabled ? "Product Details" : initial ? "Edit Product" : "Add Product"} onClose={onClose}
    footer={<>
      {initial && !disabled && <button className="btn-secondary mr-auto" type="button" onClick={onRemove}>Remove product</button>}
      <button className="btn-secondary" type="button" onClick={onClose}>{disabled ? "Close" : "Cancel"}</button>
      {!disabled && <button className="btn-primary" type="submit" form={formId}
        disabled={!item.sku_id || volume(item) == null}>{initial ? "Apply changes" : "Add Product"}</button>}
    </>}>
    <form id={formId} className="space-y-4" onInvalidCapture={(event) => {
      const details = event.target.closest("details");
      if (details) details.open = true;
    }} onSubmit={(event) => {
      event.preventDefault(); event.stopPropagation();
      if (!disabled && (initial || available.some((row) => row.id === item.sku_id))) onApply(item);
    }}>
      {initial ? <h3 className="type-section-title font-bold">{productLabel(sku) || "Unavailable product"}</h3> :
        <SelectField label="Finished Goods SKU" ariaLabel="Finished Goods SKU" searchable required value={item.sku_id} placeholder="Choose a product"
          options={available.map((row) => ({ value: row.id, label: productLabel(row), description: packaging(row) }))}
          onChange={(id) => { if (id !== item.sku_id) setItem({ ...emptyProduct, sku_id: id }); }} />}
      {sku && <p className="type-body-sm">Sale unit · 1 × {packaging(sku)}</p>}
      <fieldset disabled={disabled || !item.sku_id} className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reference retail price (RM / sale unit)">
            <input className="control w-full" type="number" min=".01" max="9999999999.99" step=".01" value={item.reference_price ?? ""}
              onChange={(event) => patch({ reference_price: numberValue(event.target.value) })} />
          </Field>
          <Field label="Qualifying packs per sale unit" helper="Zero contributes no qualifying volume.">
            <input className="control w-full" type="number" required min={0} max={100000} step=".0001" value={volume(item) ?? ""}
              onChange={(event) => patch({ qualifying_packs_per_unit: numberValue(event.target.value) })} />
          </Field>
        </div>
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer type-body-sm font-semibold">Advanced Pricing Exceptions ({Object.keys(item.overrides).length})</summary>
          <p className="mt-2 type-caption text-text-secondary">A custom rule takes precedence over every rank for that channel.</p>
          <div className="mt-3 space-y-3">{Object.entries(salesModes).filter(([mode]) => mode !== "dropshipping" || dropshippingConfigured || item.overrides.dropshipping).map(([mode, name]) => {
            const rule = item.overrides[mode];
            return <div key={mode} className="grid items-end gap-2 sm:grid-cols-2">
              <SelectField label={name} value={rule?.kind || ""} disabled={disabled || !item.sku_id}
                options={[{ value: "", label: "Use rank pricing" }, { value: "percentage", label: mode === "referral" ? "Commission (%)" : "Discount (%)" },
                  { value: "fixed", label: mode === "referral" ? "Fixed commission" : "Fixed price" }]}
                onChange={(kind) => { if (kind !== (rule?.kind || "")) setRule(mode, kind ? { kind, value: null } : null); }} />
              {rule && <Field label={`${name} ${rule.kind === "fixed" ? "(RM / sale unit)" : "(%)"}`}><input className="control w-full" type="number" required min={0}
                max={rule.kind === "fixed" ? 9999999999.99 : 100} step={rule.kind === "fixed" ? ".01" : ".0001"} value={rule.value ?? ""}
                onChange={(event) => setRule(mode, { ...rule, value: numberValue(event.target.value) })} /></Field>}
            </div>;
          })}</div>
        </details>
      </fieldset>
    </form>
  </Drawer>, document.body);
}

export default function ProgrammeProducts({ settings, skus, disabled, update }) {
  const [drawer, setDrawer] = useState(null);
  const products = settings.products;
  const byId = new Map(skus.map((sku) => [sku.id, sku]));
  const available = skus.filter((sku) => sku.active && !products.some((item) => item.sku_id === sku.id));
  const channels = Object.entries(salesModes).filter(([mode]) => (mode !== "consignment" || settings.consignment_eligibility !== "disabled") && (mode !== "dropshipping" || settings.dropshipping?.eligibility === "all_active"));
  const selected = products.find((item) => item.sku_id === drawer);
  return <DashboardSection title="Enrolled products" className="min-w-0" action={!disabled &&
    <button className="btn-secondary" type="button" disabled={!available.length} onClick={() => setDrawer("add")}>Add Product</button>}>
    {!disabled && !available.length && <p className="mb-2 type-caption text-text-secondary">No other active Finished Goods available.</p>}
    <FactoryTable mobileLayout="stack" rows={products} emptyTitle="No products enrolled" rowKey={(item) => item.sku_id} columns={[
      { key: "product", label: "Product", render: (item) => {
        const sku = byId.get(item.sku_id);
        return <div className="flex items-center gap-2">{sku?.image_url && <img src={sku.image_url} alt="" loading="lazy" className="h-9 w-9 rounded-control object-cover" />}
          <span className="font-semibold">{sku?.name || "Unavailable product"}{sku?.active === false && <small className="block">Inactive</small>}</span></div>;
      } },
      { key: "sku", label: "SKU", render: (item) => byId.get(item.sku_id)?.code || "—" },
      { key: "unit", label: "Sale Unit", render: (item) => packaging(byId.get(item.sku_id)) },
      { key: "retail", label: "Retail Price", align: "right", render: (item) => item.reference_price == null ? "Not set" : money(item.reference_price) },
      { key: "packs", label: "Qualifying Packs", align: "right", render: (item) => volume(item) ?? "Not set" },
      { key: "channels", label: "Sales Channels", render: () => channels.map(([, name]) => name).join(" · ") },
      { key: "source", label: "Pricing Source", render: (item) => <Badge>{Object.keys(item.overrides).length ? "Custom Pricing" : "Rank Pricing"}</Badge> },
      { key: "actions", label: "Actions", render: (item) => <button type="button" className="btn-secondary"
        aria-label={`${disabled ? "View" : "Edit"} ${byId.get(item.sku_id)?.name || "product"}`} onClick={() => setDrawer(item.sku_id)}>{disabled ? "View" : "Edit"}</button> },
    ]} />
    {(selected || (drawer === "add" && !disabled)) && <ProductDrawer dropshippingConfigured={Boolean(settings.dropshipping)} key={drawer} initial={selected} skus={skus} available={available} disabled={disabled}
      onClose={() => setDrawer(null)} onRemove={() => {
        update({ products: products.filter((row) => row.sku_id !== drawer) }); setDrawer(null);
      }} onApply={(item) => {
        update({ products: selected ? products.map((row) => row.sku_id === drawer ? item : row) : [...products, item] });
        setDrawer(null);
      }} />}
  </DashboardSection>;
}
