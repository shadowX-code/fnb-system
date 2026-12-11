import { useId, useState } from "react";
import Badge from "../../../components/ui/Badge.jsx";
import Card from "../../../components/ui/Card.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { productMatrixBand, productMatrixThresholds, reportCurrency } from "../utils/productAnalyticsPresentation.js";

const pointColors = {
  success: "bg-emerald-600",
  info: "bg-blue-600",
  warning: "bg-amber-600",
  neutral: "bg-slate-500",
};

function CategoryBar({ name, amount, max }) {
  return (
    <span className="block min-w-0">
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 break-words font-medium">{name || "Unnamed category"}</span>
        <span className="shrink-0 tabular-nums">{reportCurrency.format(amount)}</span>
      </span>
      <span className="mt-1.5 block h-2 rounded-full bg-[var(--theme-surface-nested)]" aria-hidden="true">
        <span className={amount < 0 ? "block h-full rounded-full bg-rose-500" : "block h-full rounded-full bg-primary"}
          style={{ width: Math.abs(amount) / max * 100 + "%" }} />
      </span>
    </span>
  );
}

export function TopCategories({ categories }) {
  const top = categories.slice(0, 5);
  const remaining = categories.slice(5);
  const other = remaining.reduce((sum, { nett_sales }) => sum + nett_sales, 0);
  const max = Math.max(1, Math.abs(other), ...categories.map(({ nett_sales }) => Math.abs(nett_sales)));
  return (
    <Card title="Top Categories" description="Net sales by reported category.">
      <div className="space-y-3 px-3.5 py-4">
        {top.map(({ name, nett_sales }) => <CategoryBar key={name} name={name} amount={nett_sales} max={max} />)}
        {!top.length ? <p className="type-caption text-text-secondary">No category data for this period.</p> : null}
        {remaining.length ? (
          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer rounded-sm text-sm focus-visible:outline focus-visible:outline-primary">
              <CategoryBar name={"Other categories (" + remaining.length + ")"} amount={other} max={max} />
            </summary>
            <ul className="mt-3 space-y-2 border-l border-border pl-3 text-sm text-text-secondary">
              {remaining.map(({ name, nett_sales }) => (
                <li className="flex justify-between gap-3" key={name}>
                  <span className="min-w-0 break-words">{name || "Unnamed category"}</span>
                  <span className="shrink-0 tabular-nums">{reportCurrency.format(nett_sales)}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Card>
  );
}

function axis(values, padding, invert = false) {
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  return (value) => {
    const position = padding + (value - min) / (max - min) * (100 - 2 * padding);
    return (invert ? 100 - position : position) + "%";
  };
}

export function ProductPerformanceMatrix({ products }) {
  const [category, setCategory] = useState("");
  const [focusedKey, setFocusedKey] = useState("");
  const headingId = useId();
  const categories = [...new Set(products.map(({ category }) => category))].sort();
  const categoryValue = categories.includes(category) ? category : "";
  const visible = categoryValue ? products.filter((row) => row.category === categoryValue) : products;
  const plotted = visible.slice(0, 100);
  const focused = plotted.find(({ key }) => key === focusedKey);
  const thresholds = productMatrixThresholds(products);
  const focusedBand = focused ? productMatrixBand(focused, thresholds) : null;
  const x = axis(products.map(({ quantity }) => quantity), 5);
  const y = axis(products.map(({ nett_sales }) => nett_sales), 7, true);

  return (
    <Card title="Product Performance Matrix" description="Units sold and net sales for the selected month.">
      {products.length ? <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <SelectField label="Matrix category" value={categoryValue} searchable options={[
            { value: "", label: "All categories" },
            ...categories.map((value) => ({ value, label: value })),
          ]} onChange={(value) => { setCategory(value); setFocusedKey(""); }} className="w-full max-w-xs" />
          <p className="type-caption max-w-md text-text-secondary" id={headingId}>
            Average thresholds: {thresholds.units.toLocaleString(undefined, { maximumFractionDigits: 2 })} units and {reportCurrency.format(thresholds.sales)} net sales.
            {visible.length > plotted.length ? " Showing the first 100 by net sales." : ""}
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="min-w-0">
            <p className="mb-1 type-caption font-medium text-text-secondary">↑ Net sales</p>
            <div className="relative h-64 rounded-lg border border-border bg-[var(--theme-surface-nested)] sm:h-72"
              role="group" aria-label="Product scatter plot" aria-describedby={headingId}>
              <div data-matrix-threshold="units" className="pointer-events-none absolute inset-y-0 border-l border-dashed border-text-muted" style={{ left: x(thresholds.units) }} />
              <div data-matrix-threshold="sales" className="pointer-events-none absolute inset-x-0 border-t border-dashed border-text-muted" style={{ top: y(thresholds.sales) }} />
              {plotted.map((product) => {
                const band = productMatrixBand(product, thresholds);
                const selected = product.key === focusedKey;
                return (
                  <button key={product.key} type="button" aria-label={"Inspect " + product.product} aria-pressed={selected}
                    className={"absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary " + (selected ? "z-10" : "")}
                    style={{ left: x(product.quantity), top: y(product.nett_sales) }} onClick={() => setFocusedKey(product.key)}
                    title={product.product + " · " + product.quantity.toLocaleString() + " units · " + reportCurrency.format(product.nett_sales)}>
                    <span aria-hidden="true" className={"mx-auto block rounded-full ring-2 ring-white " + pointColors[band.tone] + (selected ? " h-4 w-4" : " h-3 w-3")} />
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-right type-caption font-medium text-text-secondary">Units sold →</p>
          </div>
          <div className="min-w-0 space-y-2 rounded-lg border border-border p-3 text-sm">
            <SelectField label="Inspect matrix product" value={focused?.key ?? ""} searchable options={[
              { value: "", label: "Select a product" },
              ...plotted.map(({ key, product }) => ({ value: key, label: product })),
            ]} onChange={setFocusedKey} />
            {focused ? <>
              <p className="break-words font-semibold">{focused.product}</p>
              <Badge tone={focusedBand.tone}>{focusedBand.label}</Badge>
              <p>{focused.quantity.toLocaleString()} units sold</p>
              <p>{reportCurrency.format(focused.nett_sales)} net sales</p>
              {focused.quantity > 0 ? <p>{reportCurrency.format(focused.nett_sales / focused.quantity)} net sales per unit</p> : null}
            </> : <p className="type-caption text-text-secondary">Select a product to see its recorded units and net sales.</p>}
          </div>
        </div>
      </div> : <p className="p-4 type-caption text-text-secondary">No eligible product sales for this period.</p>}
    </Card>
  );
}
