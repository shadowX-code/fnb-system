import { describe, expect, it } from "vitest";
import { buildAlerts, getPurchaseRowAnalysis, recordedMonthlyFinance } from "./analytics.js";
import { dashboardInputState, projectDashboardFinance, projectDashboardOperations, projectProductSignals } from "./dashboardReadModel.js";

const row = (outlet_id, month, amount, extra = {}) => ({ outlet_id, month, amount, year: 2026, ...extra });
const channels = [{ id: "gross", type: "channel" }, { id: "sst", type: "adjustment" }];
const outlets = ["a", "b"].map((id) => ({ id, name: id.toUpperCase() }));
const suppliers = [{ id: "s", name: "Supplier" }];
const project = (store, options = {}) => projectDashboardFinance({
  outlets, store: { salesChannels: channels, suppliers, ...store }, year: 2026, month: 8,
  salesReady: true, purchasesReady: true, alertsReady: true, ...options,
});
const evaluate = (salesRecords, purchaseRecords) => buildAlerts({
  outletId: "a", month: 8, year: 2026, salesChannels: channels, suppliers, salesRecords, purchaseRecords,
});

describe("Restaurant Dashboard evidence", () => {
  it("rolls up Net Sales deductions and uses matched outlets only for estimated profit and Purchase Ratio", () => {
    const salesRecords = [row("a", 8, 100, { channel_id: "gross" }), row("a", 8, -10, { channel_id: "sst" }), row("b", 8, 1000), row("outside", 8, 5000)];
    const data = project({ salesRecords, purchaseRecords: [row("a", 8, 36), row("outside", 8, 2500)] });
    expect(data.totals).toMatchObject({ netSales: 1090, salesCoverage: 2, totalPurchase: 36, purchaseCoverage: 1, matchedCoverage: 1, purchaseRatio: 40, grossProfit: 54 });
    expect(data.outletRows.find(({ outlet }) => outlet.id === "b").cogsMargin).toBeNull();
    expect(data.trend.at(-2)).toMatchObject({ netSales: null, totalPurchase: null, purchaseRatio: null });
  });

  it("suppresses a false -100% on a changed outlet cohort but retains the real decline to recorded zero", () => {
    const store = { salesRecords: [row("a", 7, 100), row("b", 7, 900), row("a", 8, 0)], purchaseRecords: [] };
    const all = project(store);
    expect(all.salesChange).toBeNull();
    expect(all.totals).toMatchObject({ netSales: 0, salesCoverage: 1, totalPurchase: null });
    expect(all.outletRows.map(({ salesChange }) => salesChange)).toEqual([-100, null]);
    expect(project(store, { outlets: [outlets[0]] }).salesChange).toBe(-100);
    expect(all.alerts.filter(({ alert_type }) => alert_type === "sales_drop")).toHaveLength(1);
  });

  it("keeps missing and zero sales gaps different and never assigns a ratio for nonpositive Net Sales", () => {
    const input = { outletId: "a", year: 2026, month: 8, salesChannels: channels, purchaseRecords: [row("a", 8, 0)] };
    expect(recordedMonthlyFinance({ ...input, salesRecords: [] })).toMatchObject({ netSales: null, totalPurchase: 0, cogsMargin: null, grossProfitEstimate: null });
    expect(recordedMonthlyFinance({ ...input, salesRecords: [row("a", 8, 0)] })).toMatchObject({ netSales: 0, totalPurchase: 0, cogsMargin: null, grossProfitEstimate: 0 });
    expect(recordedMonthlyFinance({ ...input, salesRecords: [row("a", 8, -15)] }).cogsMargin).toBeNull();
    expect(recordedMonthlyFinance({ ...input, salesRecords: [row("a", 8, 15)] }).cogsMargin).toBe(0);
  });

  it("suppresses supplier spikes for missing or zero baseline and reports one genuine cross-category spike", () => {
    const current = [row("a", 8, 500, { id: 1, supplier_id: "s", category_id: "x" }), row("a", 8, 305, { id: 2, supplier_id: "s", category_id: "y" })];
    const supplierAlerts = (purchases) => evaluate([row("a", 7, 10000), row("a", 8, 9550)], purchases).filter(({ related_supplier_id }) => related_supplier_id === "s");
    for (const prev of [[], [row("a", 7, 0, { supplier_id: "s" })]]) expect(supplierAlerts([...current, ...prev])).toEqual([]);
    const alerts = supplierAlerts([...current, row("a", 7, 209.2, { supplier_id: "s", category_id: "x" })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ current_value: 805, comparison_value: 209.2, percentage_change: expect.closeTo(284.8, 1) });
  });

  it("requires three observations for average but keeps a saved zero visible", () => {
    const result = getPurchaseRowAnalysis({ row: { supplier_id: "s", amount: 70 }, outletId: "a", month: 1, year: 2027,
      purchaseRecords: [row("a", 12, 0, { supplier_id: "s" }), row("a", 11, 20, { supplier_id: "s" })], salesChange: null });
    expect(result).toMatchObject({ previousAmount: 0, threeMonthAverage: null, changePercent: null, status: "Unavailable" });
  });

  it("withholds failed sources and does not equate a failed roster read with a clean or empty roster", () => {
    expect(dashboardInputState({ loads: [{ key: "salesRecords", status: "error" }] }, "salesRecords")).toBe("error");
    const result = project({ salesRecords: [row("a", 8, 100)], purchaseRecords: [row("a", 8, 20)] }, { salesReady: false, alertsReady: false });
    const projection = projectDashboardOperations(result.outletRows, {
      assets: { state: "error" }, roster: { state: "ready", data: new Map([["a", []]]) },
    });
    expect(projection.rows.map(({ staffing }) => staffing)).toEqual(["No roster", null]);
    expect(projection.operations.find(({ key }) => key === "missing").count).toBeUndefined();
    expect(projection.loadedRosters).toBe(1);
    expect(result.totals).toMatchObject({ netSales: null, totalPurchase: 20, purchaseRatio: null });
  });

  it("compares POS products only across common reporting outlets", () => {
    const result = projectProductSignals({
      current: [{ id: "7a", outlet_id: "a" }, { id: "7b", outlet_id: "b" }],
      previous: [{ id: "6a", outlet_id: "a" }],
      items: [
        { report_id: "7a", product_name: "Rice", category_name: "Food", nett_sales: 200, quantity: 10 },
        { report_id: "7b", product_name: "Rice", category_name: "Food", nett_sales: 500, quantity: 20 },
        { report_id: "7b", product_name: "New", category_name: "Food", nett_sales: 100, quantity: 10 },
        { report_id: "6a", product_name: "Rice", category_name: "Food", nett_sales: 100, quantity: 5 },
      ],
    }, 2);
    expect(result).toMatchObject({ coverage: "2/2 outlets reported", comparisonCoverage: "1/2 outlets compared",
      top: { nett_sales: 700 }, growing: { nett_sales: 200, change: 100 } });
  });
});
