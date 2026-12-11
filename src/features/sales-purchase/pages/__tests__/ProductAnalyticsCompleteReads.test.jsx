import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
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
import { ProductPerformanceMatrix } from "../../components/ProductAnalyticsSections.jsx";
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
  it("reads each report once for September totals and the entire selected year", async () => {
    mount(ProductAnalyticsPage);
    expect(within(await screen.findByRole("group", { name: "Product analytics KPIs" })).getByText("Net Sales")).toBeTruthy();
    expect(screen.getAllByText(/RM\s*315,595/).length).toBeGreaterThan(0);
    // Both periods and the trend use one complete read of the eight report IDs.
    expect(db.ranges.filter(row => row.table === "product_sales_items")).toHaveLength(8);
    expect(screen.getByRole("button", { name: /Export/ }).disabled).toBe(false);
  });
  it("keeps October totals and compares the same four September outlets", async () => {
    octoberFixture();
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/^-8\.8% vs Sep 2026/)).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Product analytics KPIs" })).getByText("RM 287,797.22")).toBeTruthy();
    expect(screen.getByText(/4\/4 outlets matched/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Nov: .*unavailable/i })).toBeTruthy();
  });

  it("uses matched outlets for changes and retains the full current-period amount", async () => {
    octoberFixture();
    db.reports.find(({ id }) => id === "9-JYMT").status = "failed";
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/-8\.6% vs Sep 2026.*188,000\.00 vs .*205,713\.40/)).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Product analytics KPIs" })).getByText("RM 287,797.22")).toBeTruthy();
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

  it("adds the prior December only once when comparing January and keeps it off the new year's trend", async () => {
    vi.setSystemTime(new Date("2027-02-09T04:00:00Z"));
    addReport(12, "FC", 10);
    addReport(1, "FC", 15);
    db.reports.find(({ id }) => id === "1-FC").report_year = 2027;
    mount(ProductAnalyticsPage);
    expect(await screen.findByText(/\+50\.0% vs Dec 2026.*15\.00 vs .*10\.00/)).toBeTruthy();
    const reportReads = db.ranges.flatMap(({ reportIds }) => reportIds ?? []);
    expect(reportReads.sort()).toEqual(["1-FC", "12-FC"]);
    expect(screen.getByRole("button", { name: /Dec: October fixture unavailable/ })).toBeTruthy();
  });

  it("separates explicit POS entries, keeps source category names and makes both ranking bases accessible", async () => {
    octoberFixture();
    const report = db.reports.find(({ id }) => id === "10-FC");
    function addProduct(id, name, category, quantity, net) {
      db.items.push({ id, report_id: report.id, outlet_id: report.outlet_id, category_name: category, product_name: name, quantity, nett_sales: net });
    }
    addProduct("staff", "Staff - Noodle", "员工餐 Staff Meal", 90, 9000);
    addProduct("fee", "Packaging Fee", "Other", 40, 8000);
    addProduct("zero", "Complimentary tea", "Drinks", 50, 0);
    addProduct("qty", "Volume seller", "Drinks - Counter", 80, 80);
    addProduct("ordinary", "White Coffee", "Drinks", 1, 5);
    addProduct("unmapped-a", "Snack A", "Unmapped Venue A", 1, 4);
    addProduct("unmapped-b", "Snack B", "Unmapped Venue B", 1, 3);
    mount(ProductAnalyticsPage);
    await screen.findByText("Top Products");
    expect(within(screen.getByRole("group", { name: "Product analytics KPIs" })).getByText("Units Sold")).toBeTruthy();
    expect(screen.getByText("Ranked by net sales.")).toBeTruthy();
    expect(screen.queryByText(/last sold|low margin|delist/i)).toBeNull();
    expect(screen.getByText(/Other categories \(2\)/)).toBeTruthy();
    const categories = screen.getByRole("heading", { name: "Top Categories" }).closest("section");
    expect(within(categories).getByText("Unmapped Venue A")).toBeTruthy();
    expect(within(categories).getByText("Unmapped Venue B")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rank products by" }));
    fireEvent.click(screen.getByRole("option", { name: "Units Sold" }));
    expect(screen.getByText("Ranked by units sold.")).toBeTruthy();
    const top = screen.getByRole("heading", { name: "Top Products" }).closest("section");
    expect(within(top).getAllByRole("row")[1].textContent).toMatch(/Volume seller/);
    expect(within(top).queryByText(/Packaging Fee|Complimentary tea|Staff - Noodle/)).toBeNull();
    const review = screen.getByRole("heading", { name: "Items to Review" }).closest("section");
    const chooseReview = (name) => {
      fireEvent.click(within(review).getByRole("button", { name: "Review group" }));
      fireEvent.click(screen.getByRole("option", { name }));
    };
    chooseReview("Staff meals");
    expect(within(review).getByText("Staff - Noodle")).toBeTruthy();
    chooseReview("Fees and charges");
    expect(within(review).getByText("Packaging Fee")).toBeTruthy();
    chooseReview("Zero-revenue sales");
    expect(within(review).getByText("Complimentary tea")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View all products" }));
    expect(within(screen.getByRole("dialog", { name: "Product Performance Table" })).getByText("Staff - Noodle")).toBeTruthy();
  });

  it("draws both matrix dividers at the plotted thresholds", () => {
    render(<ProductPerformanceMatrix products={[
      { key: "large", product: "High", category: "One", quantity: 12, nett_sales: 90 },
      { key: "center", product: "At average", category: "Two", quantity: 5, nett_sales: 35 },
      { key: "small", product: "Low", category: "Two", quantity: -2, nett_sales: -20 },
    ]} />);
    const plot = screen.getByRole("group", { name: "Product scatter plot" });
    const point = within(plot).getByRole("button", { name: "Inspect At average" });
    expect(plot.querySelector('[data-matrix-threshold="units"]').style.left).toBe(point.style.left);
    expect(plot.querySelector('[data-matrix-threshold="sales"]').style.top).toBe(point.style.top);
    fireEvent.click(point);
    expect(screen.getByText("Higher units · Higher net sales")).toBeTruthy();
  });

  it("fits each category while preserving overall thresholds, values, and bubble size", () => {
    render(<ProductPerformanceMatrix products={[
      { key: "meal", product: "Meal", category: "Meals", quantity: 120, nett_sales: 900 },
      { key: "cake", product: "Cake", category: "Dessert", quantity: 12, nett_sales: 90 },
      { key: "return", product: "Return", category: "Dessert", quantity: -2, nett_sales: -20 },
    ]} />);
    const plot = screen.getByRole("group", { name: "Product scatter plot" });
    const cake = within(plot).getByRole("button", { name: "Inspect Cake" });
    const position = cake.style.left;
    const size = cake.firstElementChild.style.width;
    const mealSize = within(plot).getByRole("button", { name: "Inspect Meal" }).firstElementChild.style.width;
    expect(parseFloat(size)).toBeLessThan(parseFloat(mealSize));

    fireEvent.click(screen.getByRole("button", { name: "Matrix category" }));
    fireEvent.click(screen.getByRole("option", { name: "Dessert" }));
    expect(within(plot).queryByRole("button", { name: "Inspect Meal" })).toBeNull();
    expect(cake.style.left).not.toBe(position);
    expect(cake.firstElementChild.style.width).toBe(size);
    expect(screen.getByText("Avg 43.33 units")).toBeTruthy();
    expect(within(plot).getByText(/Avg RM\s*323\.33/)).toBeTruthy();
    for (const divider of plot.querySelectorAll("[data-matrix-threshold]")) {
      const position = parseFloat(divider.style.left || divider.style.top);
      expect(position).toBeGreaterThan(0);
      expect(position).toBeLessThan(100);
    }

    fireEvent.click(cake);
    expect(screen.getByText("Lower units · Lower net sales")).toBeTruthy();
    expect(screen.getByText("12 units sold")).toBeTruthy();
    expect(screen.getByText(/RM\s*90\.00 net sales$/)).toBeTruthy();
  });

  it("keeps the matrix preview separate from the pinned inspector", () => {
    render(<ProductPerformanceMatrix products={[
      { key: "a", product: "First meal", category: "Meals", quantity: 12, nett_sales: 90 },
      { key: "b", product: "Second meal", category: "Meals", quantity: 5, nett_sales: 35 },
    ]} />);
    const first = screen.getByRole("button", { name: "Inspect First meal" });
    const second = screen.getByRole("button", { name: "Inspect Second meal" });
    const inspector = screen.getByRole("button", { name: "Inspect matrix product" });

    fireEvent.pointerEnter(first);
    expect(screen.getByRole("tooltip").textContent).toMatch(/First meal.*12.*90\.00/);
    expect(first.getAttribute("aria-pressed")).toBe("false");
    expect(inspector.textContent).toBe("Select a product");
    fireEvent.click(first);
    expect(first.getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerLeave(first);

    fireEvent.pointerEnter(second);
    expect(screen.getByRole("tooltip").textContent).toMatch(/Second meal.*5.*35\.00/);
    expect(inspector.textContent).toBe("First meal");
    fireEvent.pointerLeave(second);

    const matches = second.matches.bind(second);
    const keyboardFocus = vi.spyOn(second, "matches").mockImplementation((selector) => selector === ":focus-visible" || matches(selector));
    act(() => second.focus());
    keyboardFocus.mockRestore();
    expect(second.getAttribute("aria-describedby")).toBe(screen.getByRole("tooltip").id);
    expect(inspector.textContent).toBe("First meal");
    fireEvent.keyDown(second, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(inspector.textContent).toBe("First meal");

    act(() => second.blur());
    const touchOver = new Event("pointerover", { bubbles: true });
    Object.defineProperty(touchOver, "pointerType", { value: "touch" });
    fireEvent(second, touchOver);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.click(second);
    expect(second.getAttribute("aria-pressed")).toBe("true");
    expect(first.getAttribute("aria-pressed")).toBe("false");
    expect(inspector.textContent).toBe("Second meal");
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
    expect(screen.queryByText("Net Sales")).toBeNull();
    expect(screen.getByRole("button", { name: /Export/ }).disabled).toBe(true);
    db.mode = "short"; release();
    await screen.findByRole("alert");
    expect(screen.queryByText("Net Sales")).toBeNull();
    expect(screen.getByRole("button", { name: /Export/ }).disabled).toBe(true);
  });
  it("withholds monthly KPIs when an unrelated month in the yearly read is incomplete", async () => {
    db.reports.push({ id: "7-FC", outlet_id: "FC", report_month: 7, report_year: 2026, status: "completed" });
    db.items.push({ id: "7-FC-item", report_id: "7-FC", outlet_id: "FC", nett_sales: 1 });
    db.mode = "year-short";
    mount(ProductAnalyticsPage);
    await screen.findByRole("alert");
    expect(screen.queryByText("Net Sales")).toBeNull();
    expect(db.ranges.some(({ reportIds }) => reportIds?.includes("7-FC"))).toBe(true);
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
