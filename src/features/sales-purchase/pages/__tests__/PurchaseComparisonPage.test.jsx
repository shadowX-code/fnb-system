import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { supabase } from "../../../../lib/supabase";
import { isCompletePurchaseComparison } from "../../../../services/purchaseComparisonService.js";
import { buildPurchaseComparison } from "../../utils/purchaseComparison.js";
import PurchaseComparisonPage from "../PurchaseComparisonPage.jsx";

vi.mock("../../../../lib/supabase", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("../../../ai-assistant/AnalyzeWithAI.jsx", () => ({ default: () => null }));
vi.mock("../../../../components/charts/TrendChart.jsx", () => ({ default: () => null }));

function fixture() {
  const dataset = {
    outletId: "outlet", year: 2026, years: [2025, 2026],
    months: [2025, 2026].flatMap((year) => Array.from({ length: 12 }, (_, i) => ({
      year, month: i + 1, netSales: null, totalPurchase: null, purchaseGroupCount: 0, purchases: [],
    }))),
  };
  const amounts = [400, 209.2, 805, 431, 431, 431, 431, 431, 432.01, 598];
  dataset.months[11].netSales = 1000;
  for (const [i, period] of dataset.months.slice(12, 23).entries()) {
    period.netSales = i === 0 ? 955 : 1000;
    if (i >= amounts.length) continue;
    const item = { supplierId: "supplier", supplierName: "Cross-category Supplier", categoryId: "food", categoryName: "Food" };
    period.totalPurchase = amounts[i];
    period.purchases = i === 2
      ? [{ ...item, amount: 605 }, { ...item, categoryId: "pack", categoryName: "Packaging", amount: 200 }]
      : [{ ...item, amount: amounts[i] }];
    period.purchaseGroupCount = period.purchases.length;
  }
  return dataset;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

it("uses matched amounts, real month-over-month sales, and one supplier across categories", () => {
  const data = fixture();
  expect(isCompletePurchaseComparison(data, "outlet", 2026)).toBe(true);
  const report = buildPurchaseComparison(data, "Previous Month");
  expect(report.months[0].analysis).toMatchObject({ change: null, salesChange: -4.5, status: "empty" });
  expect(report.months[9].ratio).toBeCloseTo(59.8);
  expect(report.periodRatio).toBeCloseTo(46.2);
  expect(report.grossProfit).toBeCloseTo(5355.79);
  expect(report.months[10]).toMatchObject({ netSales: 1000, totalPurchase: null, ratio: null, grossProfit: null });
  expect(report.supplierRows).toHaveLength(1);
  expect(report.supplierRows[0].cells[2].analysis.amount).toBe(805);
  expect(report.categoryRows.map((row) => row.suppliers[0].cells[2].analysis.amount)).toEqual([605, 200]);
  expect(report.biggestIncrease.analysis.change).toBeCloseTo(284.8, 1);
  expect(report.stableSupplier).toBeNull();
  expect(report.top3Share).toBeNull();
});

it("keeps zero evidence and suppresses zero, missing, and non-positive denominators", () => {
  const data = fixture();
  const [jan, feb] = data.months.slice(12);
  jan.netSales = 0;
  jan.totalPurchase = 0;
  jan.purchases[0].amount = 0;
  expect(buildPurchaseComparison(data, "Previous Month").months[0]).toMatchObject({
    netSales: 0, totalPurchase: 0, grossProfit: 0, ratio: null,
  });
  expect(buildPurchaseComparison(data, "Previous Month").months[1].analysis).toMatchObject({
    change: null, status: "empty", baseline: { amount: 0, recorded: 1 },
  });
  expect(buildPurchaseComparison(data, "3-Month Average").months[1].analysis.baseline)
    .toMatchObject({ amount: null, recorded: 1, expected: 3 });
  const lastFebruary = data.months[1];
  Object.assign(lastFebruary, { totalPurchase: 100, purchases: [{ ...feb.purchases[0], amount: 100 }] });
  expect(buildPurchaseComparison(data, "Previous Year").months[1].analysis.change).toBeCloseTo(109.2);
  data.months.forEach((period) => { if (period.netSales !== null) period.netSales = -100; });
  expect(buildPurchaseComparison(data, "Previous Month").periodRatio).toBeNull();
});

it("withholds KPIs, table, and insights on an incomplete read, then shows them after retry", async () => {
  localStorage.setItem("salesPurchase.periodFilters", JSON.stringify({ outletId: "outlet", year: 2026 }));
  let finishRead;
  const dataset = fixture();
  supabase.rpc.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }))
    .mockResolvedValueOnce({ data: dataset, error: null });
  render(<PurchaseComparisonPage store={{ outlets: [{ id: "outlet", name: "Test Outlet", status: "active" }] }} />);
  expect(screen.getByRole("status").textContent).toContain("Loading");
  expect(screen.queryByText("Comparison Insights")).toBeNull();
  expect(screen.queryByText("Period Purchase Ratio")).toBeNull();

  finishRead({ data: { ...dataset, months: dataset.months.slice(0, -1) }, error: null });
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to load");
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText("Comparison Insights")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  const table = await screen.findByRole("table");
  expect(within(table).getByRole("columnheader", { name: "Nov" })).toBeTruthy();
  expect(within(table).getByRole("button", { name: "Purchase missing" })).toBeTruthy();
  expect(within(table).getByText("59.8%")).toBeTruthy();
  expect(within(table).getByText("46.2%")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
  fireEvent.click(within(table).getByTitle(/^Total Purchase · Jan 2026/));
  const detail = screen.getByRole("dialog");
  expect(within(detail).getByText("−4.5%")).toBeTruthy();
  expect(within(detail).getByText("Comparison unavailable")).toBeTruthy();
  fireEvent.click(within(detail).getByRole("button", { name: "Done" }));

  fireEvent.click(screen.getByRole("button", { name: "Compare With" }));
  fireEvent.click(screen.getByRole("option", { name: "Previous Month" }));
  expect(within(table).getByRole("columnheader", { name: "vs Previous Month" })).toBeTruthy();
  expect(screen.getAllByText(/\+284\.8%/).length).toBeGreaterThan(0);

  expect(within(table).getAllByText("Cross-category Supplier")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "View Mode" }));
  fireEvent.click(screen.getByRole("option", { name: "Full", exact: true }));
  expect(within(table).getAllByText("Cross-category Supplier")).toHaveLength(2);
  expect(within(table).getByText("46.2%")).toBeTruthy();

  const incomplete = structuredClone(dataset);
  incomplete.months[14].purchases.pop();
  expect(isCompletePurchaseComparison(incomplete, "outlet", 2026)).toBe(false);
});
