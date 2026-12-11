import { useEffect, useId, useState } from "react";
import { adminChartScale, AdminChartFloatingTooltip, AdminChartTooltipContent } from "../../../components/ui/AdminChart.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import Card from "../../../components/ui/Card.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { productMatrixBand, productMatrixThresholds, reportCurrency } from "../utils/productAnalyticsPresentation.js";

const matrixQuadrants = [
  { tone: "info", units: "Lower units", sales: "Higher sales", color: "var(--chart-azure)" },
  { tone: "success", units: "Higher units", sales: "Higher sales", color: "var(--chart-emerald)" },
  { tone: "neutral", units: "Lower units", sales: "Lower sales", color: "var(--chart-slate)" },
  { tone: "warning", units: "Higher units", sales: "Lower sales", color: "#b96908" },
];
const matrixPointColors = Object.fromEntries(matrixQuadrants.map(({ tone, color }) => [tone, color]));
const matrixTick = new Intl.NumberFormat("en-MY", { notation: "compact", maximumSignificantDigits: 4 });
const matrixUnits = new Intl.NumberFormat("en-MY", { maximumFractionDigits: 2 });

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

function matrixAxis(values, threshold, intervals, invert = false) {
  const extent = [...values, threshold];
  const { ticks } = adminChartScale(extent, intervals, { includeZero: false });
  const low = Math.min(...extent);
  const high = Math.max(...extent);
  const padding = (high - low || Math.max(1, Math.abs(low) * 0.02)) * 0.06;
  const min = low >= 0 && high > 0 ? Math.max(0, low - padding) : low - padding;
  const max = high + padding;
  return {
    ticks: ticks.filter((tick) => tick >= min && tick <= max),
    position(value) {
      const fraction = (value - min) / (max - min);
      return (invert ? 1 - fraction : fraction) * 100 + "%";
    },
  };
}

function tooltipPoint(key, element) {
  const { left, width, top, bottom } = element.getBoundingClientRect();
  return { key, anchor: { x: left + width / 2, top, bottom } };
}

export function ProductPerformanceMatrix({ products }) {
  const [category, setCategory] = useState("");
  const [pinnedKey, setPinnedKey] = useState("");
  const [hoverPoint, setHoverPoint] = useState(null);
  const [focusPoint, setFocusPoint] = useState(null);
  const headingId = useId();
  const tooltipId = useId();
  const categories = [...new Set(products.map(({ category }) => category))].sort();
  const categoryValue = categories.includes(category) ? category : "";
  const visible = categoryValue ? products.filter((row) => row.category === categoryValue) : products;
  const plotted = visible.slice(0, 100);
  const pinned = plotted.find(({ key }) => key === pinnedKey);
  const preview = focusPoint ?? hoverPoint;
  const previewProduct = plotted.find(({ key }) => key === preview?.key);
  const tooltipOpen = Boolean(previewProduct);
  const thresholds = productMatrixThresholds(products);
  const pinnedBand = pinned ? productMatrixBand(pinned, thresholds) : null;
  const { position: x, ticks: unitTicks } = matrixAxis(visible.map(({ quantity }) => quantity), thresholds.units, 4);
  const { position: y, ticks: salesTicks } = matrixAxis(visible.map(({ nett_sales }) => nett_sales), thresholds.sales, 5, true);
  const unitDivider = x(thresholds.units);
  const salesDivider = y(thresholds.sales);
  const maxSales = Math.max(0, ...products.map(({ nett_sales }) => nett_sales));
  const thresholdUnits = matrixUnits.format(thresholds.units);
  const thresholdSales = reportCurrency.format(thresholds.sales);

  useEffect(() => {
    if (!tooltipOpen) return undefined;
    const dismiss = () => { setHoverPoint(null); setFocusPoint(null); };
    const onKeyDown = (event) => { if (event.key === "Escape") dismiss(); };
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [tooltipOpen]);

  return (
    <Card title="Product Performance Matrix" description="Units sold and net sales for the selected month.">
      {products.length ? <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <SelectField label="Matrix category" value={categoryValue} searchable options={[
            { value: "", label: "All categories" },
            ...categories.map((value) => ({ value, label: value })),
          ]} onChange={(value) => { setCategory(value); setPinnedKey(""); setHoverPoint(null); setFocusPoint(null); }} className="w-full max-w-xs" />
          <p className="type-caption max-w-md text-text-secondary" id={headingId}>
            Dividers mark overall averages of {thresholdUnits} units and {thresholdSales} net sales. Bubble size shows net sales.
            {visible.length > plotted.length ? " Showing the first 100 by net sales." : ""}
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="min-w-0">
            <p className="mb-2 type-caption font-medium text-text-secondary">Net sales (RM)</p>
            <div className="relative ml-11 mr-4 h-72 rounded-lg border border-border sm:ml-14 sm:h-80"
              role="group" aria-label="Product scatter plot" aria-describedby={headingId}>
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid overflow-hidden rounded-[inherit]"
                style={{ gridTemplateColumns: unitDivider + " minmax(0, 1fr)", gridTemplateRows: salesDivider + " minmax(0, 1fr)" }}>
                {matrixQuadrants.map(({ tone, units, sales, color }, index) => (
                  <div key={tone} className="@container overflow-hidden"
                    style={{ backgroundColor: "color-mix(in srgb, " + color + " 9%, var(--theme-surface))" }}>
                    <div className={"hidden h-full flex-col whitespace-nowrap px-1.5 py-1 text-[10px] leading-tight font-medium text-text-secondary "
                      + (index === 2 ? "@min-[6rem]:flex " : "@min-[4.25rem]:flex ")
                      + (index % 2 === 0 ? "items-start" : "items-end") + (index === 3 ? " justify-end" : "")}>
                      <span>{sales}</span>
                      <span>{units}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 type-caption tabular-nums text-text-secondary">
                {salesTicks.map((tick) => (
                  <div key={tick} className="absolute inset-x-0 border-t border-border/60" style={{ top: y(tick) }}>
                    <span className="absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap">{matrixTick.format(tick)}</span>
                  </div>
                ))}
                {unitTicks.map((tick) => (
                  <div key={tick} className="absolute inset-y-0 border-l border-border/60" style={{ left: x(tick) }}>
                    <span className="absolute top-full mt-1.5 -translate-x-1/2 whitespace-nowrap">{matrixTick.format(tick)}</span>
                  </div>
                ))}
              </div>
              <div data-matrix-threshold="units" className="pointer-events-none absolute inset-y-0 border-l border-dashed border-text-secondary/70" style={{ left: unitDivider }} />
              <div data-matrix-threshold="sales" className="pointer-events-none absolute inset-x-0 border-t border-dashed border-text-secondary/70" style={{ top: salesDivider }}>
                <span className="absolute right-1 -translate-y-1/2 whitespace-nowrap rounded border border-border bg-[var(--theme-surface)] px-1.5 type-caption font-medium tabular-nums text-text-secondary">
                  Avg {thresholdSales}
                </span>
              </div>
              {plotted.map((product) => {
                const band = productMatrixBand(product, thresholds);
                const selected = product.key === pinnedKey;
                // The visible area scales with positive sales, with a minimum mark for zero and returns.
                const diameter = Math.max(8, 24 * Math.sqrt(Math.max(0, product.nett_sales) / (maxSales || 1)));
                return (
                  <button key={product.key} type="button" aria-label={"Inspect " + product.product} aria-pressed={selected}
                    className={"absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary " + (selected ? "z-10" : "")}
                    aria-describedby={previewProduct?.key === product.key ? tooltipId : undefined}
                    style={{ left: x(product.quantity), top: y(product.nett_sales) }}
                    onPointerEnter={(event) => {
                      if (event.pointerType !== "touch") setHoverPoint(tooltipPoint(product.key, event.currentTarget));
                    }}
                    onPointerLeave={() => setHoverPoint(null)}
                    onFocus={(event) => {
                      if (event.currentTarget.matches(":focus-visible")) setFocusPoint(tooltipPoint(product.key, event.currentTarget));
                    }}
                    onBlur={() => setFocusPoint(null)}
                    onClick={() => setPinnedKey(product.key)}>
                    <span aria-hidden="true" className={"mx-auto block rounded-full " + (selected ? "ring-2 ring-text" : "ring-1 ring-[var(--theme-surface)]")}
                      style={{ width: diameter, height: diameter, backgroundColor: matrixPointColors[band.tone] }} />
                  </button>
                );
              })}
              {previewProduct ? (
                <AdminChartFloatingTooltip id={tooltipId} anchor={preview.anchor}>
                  <AdminChartTooltipContent title={previewProduct.product} rows={[
                    { label: "Units sold", value: previewProduct.quantity.toLocaleString() },
                    { label: "Net sales", value: reportCurrency.format(previewProduct.nett_sales) },
                  ]} note={productMatrixBand(previewProduct, thresholds).label} />
                </AdminChartFloatingTooltip>
              ) : null}
            </div>
            <div className="relative mt-6 ml-11 mr-4 min-h-6 type-caption font-medium text-text-secondary sm:ml-14">
              <span className="absolute -translate-x-1/2 whitespace-nowrap rounded border border-border bg-[var(--theme-surface)] px-1.5 tabular-nums"
                style={{ left: "clamp(3rem, " + unitDivider + ", calc(100% - 3rem))" }}>
                Avg {thresholdUnits} units
              </span>
              <span className="block pt-6 text-right">Units sold</span>
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 type-caption text-text-secondary" aria-label="Matrix quadrants">
              {matrixQuadrants.map(({ tone, units, sales, color }) => (
                <li key={tone} className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                  {units} · {sales}
                </li>
              ))}
            </ul>
          </div>
          <div className="min-w-0 space-y-2 rounded-lg border border-border p-3 text-sm">
            <SelectField label="Inspect matrix product" value={pinned?.key ?? ""} searchable options={[
              { value: "", label: "Select a product" },
              ...plotted.map(({ key, product }) => ({ value: key, label: product })),
            ]} onChange={setPinnedKey} />
            {pinned ? <>
              <p className="break-words font-semibold">{pinned.product}</p>
              <Badge tone={pinnedBand.tone}>{pinnedBand.label}</Badge>
              <p>{pinned.quantity.toLocaleString()} units sold</p>
              <p>{reportCurrency.format(pinned.nett_sales)} net sales</p>
              {pinned.quantity > 0 ? <p>{reportCurrency.format(pinned.nett_sales / pinned.quantity)} net sales per unit</p> : null}
            </> : <p className="type-caption text-text-secondary">Select a product to see its recorded units and net sales.</p>}
          </div>
        </div>
      </div> : <p className="p-4 type-caption text-text-secondary">No eligible product sales for this period.</p>}
    </Card>
  );
}
