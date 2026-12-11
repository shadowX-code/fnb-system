import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ reports: [], items: [], ranges: [], mode: "complete", pending: null }));
vi.mock("../../../../lib/supabase.ts", () => ({ supabase: { from(table) {
  let filters = [], orders = [];
  const query = {
    select(_fields, options) { expect(options?.count).toBe("exact"); return query; },
    eq(column, value) { filters.push([column, [value]]); return query; },
    in(column, values) { filters.push([column, values]); return query; },
    order(column, options) { orders.push([column, options.ascending]); return query; },
    async range(start, end) {
      let rows = (table === "product_sales_reports" ? db.reports : db.items).filter(row => filters.every(([column, values]) => values.includes(row[column])));
      rows = [...rows].sort((a, b) => {
        for (const [column, ascending] of orders) {
          if (a[column] !== b[column]) return (a[column] > b[column] ? 1 : -1) * (ascending ? 1 : -1);
        }
        return 0;
      });
      db.ranges.push({ table, start, end, count: rows.length, reportIds: filters.find(([column]) => column === "report_id")?.[1] });
      if (table === "product_sales_reports" && db.mode === "report-error") return { data: null, count: null, error: { message: "Report read failed" } };
      if (table === "product_sales_items" && db.mode === "pending") await db.pending;
      if (db.mode === "year-short" && table === "product_sales_items" && filters.some(([column, values]) => column === "report_id" && values.includes("7-FC"))) return { data: [], count: rows.length, error: null };
      return { data: rows.slice(start, db.mode === "short" && table === "product_sales_items" ? start + 20 : end + 1), count: rows.length, error: null };
    },
  };
  return query;
} } }));
vi.mock("../../../../services/assetTrackingService.js", () => ({ assetTrackingService: { readOperationalEvidence: async () => ({ assets: [], inspections: [], maintenance: [] }) } }));
vi.mock("../../../../services/dutyRosterService.js", () => ({ dutyRosterService: { listDutyRosters: async () => [] } }));
vi.mock("../../../../services/employeeService.js", () => ({ employeeService: { listEmployees: async () => [] } }));
import { productAnalyticsService } from "../../../../services/productAnalyticsService.js";
import { safeCsvCell } from "../../../../lib/tabularFile.js";
import { getNetSales } from "../../utils/analytics.js";
import { useCompleteProductItems } from "../../hooks/useCompleteProductItems.js";
import ProductAnalyticsPage from "../ProductAnalyticsPage.jsx";
import DashboardOverviewPage from "../DashboardOverviewPage.jsx";

// Synthetic rows reproduce the audited source cardinality and totals, without
// copying/importing business records or changing either environment.
const outlets = ["FC", "HLIPH", "HPIPH", "JYMT"].map(id => ({ id, name: id, status: "active" }));
const septemberCounts = [232, 241, 241, 190];
const septemberCents = [4107285, 9911277, 6552778, 10988184];
const financialCents = [4107380, 9911749, 6269015, 10986020];
function seedFixture() {
  db.reports = []; db.items = []; db.ranges = []; db.mode = "complete"; db.pending = null;
  for (const month of [8, 9]) outlets.forEach((outlet, index) => {
    const id = `${month}-${outlet.id}`;
    db.reports.push({ id, outlet_id: outlet.id, report_month: month, report_year: 2026, status: "completed", uploaded_at: `2026-${month === 9 ? "10" : "09"}-01T00:00:00Z` });
    const count = month === 9 ? septemberCounts[index] : [240, 240, 240, 218][index];
    const cents = month === 9 ? septemberCents[index] : count * 100000;
    for (let row = 0; row < count; row++) db.items.push({ id: `${id}-${String(row).padStart(3, "0")}`, report_id: id, outlet_id: outlet.id, category_name: "Fixture", product_name: month === 9 ? "September fixture" : "August fixture", quantity: 1, nett_sales: (Math.floor(cents / count) + (row < cents % count ? 1 : 0)) / 100 });
  });
}
function addReport(month, outlet, sales, { status = "completed", quantity = 1 } = {}) {
  const id = month + "-" + outlet;
  db.reports.push({ id, outlet_id: outlet, report_month: month, report_year: 2026, status, uploaded_at: "2026-11-01T00:00:00Z" });
  db.items.push({ id: id + "-item", report_id: id, outlet_id: outlet, category_name: "Fixture", product_name: "October fixture", quantity, nett_sales: sales });
}
function octoberFixture() {
  vi.setSystemTime(new Date("2026-11-09T04:00:00Z"));
  [40000, 90000, 58000, 99797.22].forEach((amount, index) => addReport(10, outlets[index].id, amount));
}
const auth = { profile: { role_outlet_access_type: "all" }, hasPermission: () => true };
function store() { return { outlets, salesRecords: outlets.map((outlet, i) => ({ outlet_id: outlet.id, month: 9, year: 2026, amount: financialCents[i] / 100 })), salesChannels: [], purchaseRecords: [], suppliers: [], outletTaxConfigs: [], specialMonths: [] }; }
function mount(Page) { return render(<Page store={store()} auth={auth} ui={{ notify: vi.fn(), navigate: vi.fn() }} />); }
function signals() { return screen.getByText("Product Signals").closest(".card"); }
beforeEach(() => { seedFixture(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-09T04:00:00Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Complete Product Analytics consumers", () => {
  it("reads all 904 September rows despite 938 higher-ranked August rows", async () => {
    const result = await productAnalyticsService.listCompleteItemsByReportIds(db.reports.map(row => row.id));
    const september = result.filter(row => row.report_id.startsWith("9-"));
    expect(result).toHaveLength(1842);
    expect(september).toHaveLength(904);
    expect(september.reduce((sum, row) => sum + row.nett_sales, 0)).toBeCloseTo(315595.24, 2);
    expect(db.ranges).toHaveLength(8);
    expect(db.ranges.every(row => row.reportIds.length === 1 && row.start === 0)).toBe(true);
    expect(outlets.reduce((sum, outlet) => sum + getNetSales(store().salesRecords, outlet.id, 9, 2026), 0)).toBeCloseTo(312741.64, 2);
  });
  it("renders September totals only after both comparison and yearly complete reads", async () => {
    mount(ProductAnalyticsPage);
    await screen.findByText("Total Net Sales");
    expect(screen.getAllByText(/RM\s*315,595/).length).toBeGreaterThan(0);
    // Period+comparison and yearly each complete all eight scoped reports.
    expect(db.ranges.filter(row => row.table === "product_sales_items")).toHaveLength(16);
    expect(screen.getByRole("button", { name: /Export/ }).disabled).toBe(false);
  });
  it("keeps October totals and compares the same four September outlets", async () => {
    octoberFixture();
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/^-8\.8% vs Sep 2026/)).toBeTruthy();
    expect(screen.getByText("RM 287,797.22")).toBeTruthy();
    expect(screen.getByText(/4\/4 outlets matched/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Nov: .*unavailable/i })).toBeTruthy();
  });

  it("uses matched outlets for changes and retains the full current-period amount", async () => {
    octoberFixture();
    db.reports.find(({ id }) => id === "9-JYMT").status = "failed";
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/-8\.6% vs Sep 2026.*188,000\.00 vs .*205,713\.40/)).toBeTruthy();
    expect(screen.getByText("RM 287,797.22")).toBeTruthy();
    expect(screen.getByText(/3\/4 outlets matched/)).toBeTruthy();
    expect(db.ranges.some(({ reportIds }) => reportIds?.includes("9-JYMT"))).toBe(false);
  });

  it("shows a recorded zero distinctly and omits a percentage comparison with no completed current report", async () => {
    vi.setSystemTime(new Date("2026-12-09T04:00:00Z"));
    addReport(10, "FC", 0, { quantity: 0 });
    addReport(11, "FC", 300, { status: "failed" });
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/No completed product sales report for this period/)).toBeTruthy();
    expect(screen.getAllByText("Comparison unavailable")).toHaveLength(2);
    expect(screen.queryByText("-100.0%")).toBeNull();
    expect(screen.getByRole("button", { name: /Oct: October fixture RM\s*0\.00/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Nov: October fixture unavailable/ })).toBeTruthy();
  });

  it("keeps a legitimate decline to a recorded zero with a positive matched baseline", async () => {
    vi.setSystemTime(new Date("2026-11-09T04:00:00Z"));
    addReport(10, "FC", 0, { quantity: 0 });
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/-100\.0% vs Sep 2026.*RM\s*0\.00 vs .*41,072\.85/)).toBeTruthy();
    expect(screen.queryByText(/No completed product sales report/)).toBeNull();
    expect(screen.getByText(/1\/4 outlets matched/)).toBeTruthy();
  });

  it("flags invalid numbers and mismatched months before saving while accepting explicit zeros", async () => {
    const page = mount(ProductAnalyticsPage);
    fireEvent.click(screen.getByRole("button", { name: "Upload Report" }));
    const modal = screen.getByRole("dialog");
    const fileInput = page.container.ownerDocument.querySelector('input[type=file]');
    function loadCsv(row) {
      const file = new File([], "fixture.csv");
      Object.defineProperty(file, "text", { value: async () => "Date,01/09/2026 - 30/09/2026\nProduct Name,Quantity,Net Sales\n" + row });
      fireEvent.change(fileInput, { target: { files: [file] } });
    }
    loadCsv("Fixture,,0");
    expect(await within(modal).findByText(/valid Quantity/)).toBeTruthy();
    loadCsv("Fixture,0,not a number");
    expect(await within(modal).findByText(/valid Net Sales/)).toBeTruthy();
    loadCsv("Fixture,0,0");
    expect(await within(modal).findByText(/1 product rows ready/)).toBeTruthy();
    expect(within(modal).getByText(/falls outside the selected month/)).toBeTruthy();
    expect(within(modal).getByRole("button", { name: "Upload Report" }).disabled).toBe(true);
    fireEvent.click(within(modal).getByRole("button", { name: "Month" }));
    fireEvent.click(screen.getByRole("option", { name: "Sep" }));
    expect(within(modal).getByRole("button", { name: "Upload Report" }).disabled).toBe(false);
  });

  it("protects formula-like export text without altering signed numbers", () => {
    expect(safeCsvCell("  =1+2")).toBe('"\'  =1+2"');
    expect(safeCsvCell('+Dish "special"')).toBe('"\'+Dish ""special"""');
    expect(safeCsvCell(-5.25)).toBe('"-5.25"');
  });

  it("withholds product KPIs and export while loading, then on a short page", async () => {
    let release;
    db.mode = "pending"; db.pending = new Promise(resolve => { release = resolve; });
    mount(ProductAnalyticsPage);
    await waitFor(() => expect(db.ranges.some(row => row.table === "product_sales_items")).toBe(true));
    expect(screen.getByText("Loading complete product analytics…")).toBeTruthy();
    expect(screen.queryByText("Total Net Sales")).toBeNull();
    expect(screen.getByRole("button", { name: /Export/ }).disabled).toBe(true);
    db.mode = "short"; release();
    await screen.findByRole("alert");
    expect(screen.queryByText("Total Net Sales")).toBeNull();
    expect(screen.getByRole("button", { name: /Export/ }).disabled).toBe(true);
  });
  it("withholds monthly KPIs when only the yearly read is incomplete", async () => {
    db.reports.push({ id: "7-FC", outlet_id: "FC", report_month: 7, report_year: 2026, status: "completed" });
    db.items.push({ id: "7-FC-item", report_id: "7-FC", outlet_id: "FC", nett_sales: 1 });
    db.mode = "year-short";
    mount(ProductAnalyticsPage);
    await screen.findByRole("alert");
    expect(screen.queryByText("Total Net Sales")).toBeNull();
    expect(db.ranges.filter(row => row.table === "product_sales_items" && row.reportIds[0] !== "7-FC").length).toBeGreaterThanOrEqual(8);
  });
  it("does not let a late read overwrite a new outlet scope", async () => {
    let release;
    db.mode = "pending"; db.pending = new Promise(resolve => { release = resolve; });
    const version = db.reports;
    const { result, rerender } = renderHook(({ ids }) => useCompleteProductItems(ids, version), { initialProps: { ids: db.reports.map(row => row.id) } });
    await waitFor(() => expect(db.ranges.length).toBeGreaterThan(0));
    db.mode = "complete";
    rerender({ ids: ["9-FC"] });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toHaveLength(0);
    await waitFor(() => expect(result.current.data).toHaveLength(232));
    release();
    await waitFor(() => expect(db.ranges).toHaveLength(9));
    expect(result.current.data).toHaveLength(232);
  });
  it("keeps Dashboard financial sales separate while completely reading product widgets", async () => {
    vi.setSystemTime(new Date("2026-09-30T04:00:00Z"));
    mount(DashboardOverviewPage);
    await waitFor(() => expect(within(signals()).queryByText("Loading complete product signals…")).toBeNull());
    expect(within(signals()).getAllByText("September fixture").length).toBeGreaterThan(0);
    expect(db.ranges.filter(row => row.table === "product_sales_items")).toHaveLength(8);
    expect(screen.getAllByText(/RM\s*312,742/).length).toBeGreaterThan(0);
  });
  it("does not label failed Dashboard report reads as missing uploads", async () => {
    vi.setSystemTime(new Date("2026-09-30T04:00:00Z")); db.mode = "report-error";
    mount(DashboardOverviewPage);
    await waitFor(() => expect(within(signals()).getByRole("alert")).toBeTruthy());
    expect(screen.queryByText(/Product analytics is not uploaded for this month/)).toBeNull();
    expect(screen.getAllByText(/RM\s*312,742/).length).toBeGreaterThan(0);
  });
  it("withholds incomplete Dashboard product signals while preserving Sales Input KPIs", async () => {
    vi.setSystemTime(new Date("2026-09-30T04:00:00Z")); db.mode = "short";
    mount(DashboardOverviewPage);
    await waitFor(() => expect(within(signals()).getByRole("alert")).toBeTruthy());
    expect(within(signals()).queryByText("September fixture")).toBeNull();
    expect(screen.getAllByText(/RM\s*312,742/).length).toBeGreaterThan(0);
  });
});
