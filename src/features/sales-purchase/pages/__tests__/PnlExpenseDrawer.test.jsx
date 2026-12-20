import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { operatingExpenseService } from "../../../../services/operatingExpenseService.js";
import { reportingService } from "../../../../services/reportingService.js";
import { buildYearlyFinancialDataset } from "../../../../services/reportingDatasets.js";
import PnlExpenseDrawer, { projectExpenseDetails } from "../../components/PnlExpenseDrawer.jsx";
import OutletPnlPage from "../OutletPnlPage.jsx";

vi.mock("../../../../services/operatingExpenseService.js", () => ({ operatingExpenseService: { pnlBreakdown: vi.fn() } }));
vi.mock("../../../../services/reportingService.js", () => ({ reportingService: { getYearlyScopeFinancialReport: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const a = { id: "a", name: "A", amount: 30000, remark: "Monthly note", items: [
  { category: "Rent", amount: 6000, note: "Office" }, { category: "Labour", amount: 18000 },
] };
const b = { id: "b", name: "B", amount: 10000, items: [{ category: "Rent", amount: 1000 }, { category: "Rent", amount: 3000 }] };
const missing = { id: "c", name: "C", amount: null, items: [] };
const zero = { ...missing, amount: 0 };
const data = { details: true, outlets: [a,b,missing] };
const store = { outlets: [a,b,missing], salesRecords: [], purchaseRecords: [], operatingExpenses: [{year:2026}] };
const auth = { isProtectedRole: true, hasPermission: () => true };
const props = { store, auth, outletId: "all", year: 2026, item: { month: 1, label: "Jan", opex: null }, onClose: vi.fn() };

it("requests nothing before opening an incomplete month and uses a labelled subtotal with full denominator", async () => {
  reportingService.getYearlyScopeFinancialReport.mockResolvedValue(buildYearlyFinancialDataset({
    year: 2026, currentYear: 2026, currentMonth: 1, monthlyContracts: [],
  }));
  operatingExpenseService.pnlBreakdown.mockResolvedValue(data);
  render(<OutletPnlPage store={store} auth={auth} />);
  const button = await screen.findByRole("button", { name: /View OpEx breakdown for Jan/ });
  expect(operatingExpenseService.pnlBreakdown).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText("2 of 3 outlets recorded")).toBeTruthy();
  expect(operatingExpenseService.pnlBreakdown).toHaveBeenCalledWith({ outletId: "all", year: 2026, month: 1 });
  expect(screen.getByText("Recorded OpEx subtotal").parentElement.textContent).toMatch(/40,000.00/);
  expect(screen.getByText("Unclassified").parentElement.textContent).toMatch(/12,000.00/);
  expect(screen.getByRole("progressbar",{ name: "Rent" }).getAttribute("aria-valuetext")).toBe("25%");
  expect(screen.getByText(/Office/)).toBeTruthy();
  expect(screen.getByText(/Monthly note ·/)).toBeTruthy();
  expect(screen.queryByText("Save breakdown")).toBeNull();
});

it("preserves missing, zero, partial and full totals and rejects mismatched reads", () => {
  expect(projectExpenseDetails({details:true,outlets:[missing]}, "c", null).total).toBeNull();
  expect(projectExpenseDetails({details:true,outlets:[zero]}, "c", 0)).toMatchObject({total:0,recorded:1});
  expect(projectExpenseDetails({details:true,outlets:[a,b,zero]}, "all", 40000)).toMatchObject({recorded:3,partial:false});
  expect(() => projectExpenseDetails(data,"a",null)).toThrow();
  expect(() => projectExpenseDetails(data,"all",40000)).toThrow();
  expect(() => projectExpenseDetails({details:true,outlets:[a]}, "a", 4)).toThrow();
});

it("links to the selected outlet and period only for editable records", async () => {
  operatingExpenseService.pnlBreakdown.mockResolvedValue({details:true,outlets:[a]});
  const single = {...props, outletId:"a", item:{...props.item,opex:30000}};
  const {rerender} = render(<PnlExpenseDrawer {...single} />);
  expect((await screen.findByRole("link")).getAttribute("href")).toMatch(/operating-expenses\?outletId=a&opexPeriod=2026-01/);
  expect(screen.getByText("Unclassified").parentElement.textContent).toMatch(/6,000.00/);
  rerender(<PnlExpenseDrawer {...single} auth={{...auth,hasPermission:code=>code.endsWith(".view")}} />);
  expect(screen.queryByRole("link")).toBeNull();
  rerender(<PnlExpenseDrawer {...single} store={{...store,monthlyLocks:[{outlet_id:"a",year:2026,month:1,is_locked:true}]}} />);
  expect(screen.queryByRole("link")).toBeNull();
});

it("withholds notes and category data on limited reads and ignores stale responses", async () => {
  let resolve;
  operatingExpenseService.pnlBreakdown.mockReturnValueOnce(new Promise(r=>{resolve=r;}))
    .mockResolvedValueOnce({details:false,outlets:[{...a,items:null,remark:null}]});
  const {rerender} = render(<PnlExpenseDrawer {...props} />);
  rerender(<PnlExpenseDrawer {...props} outletId="a" item={{...props.item,opex:30000}} />);
  resolve(data);
  expect(await screen.findByText(/view access is required/)).toBeTruthy();
  expect(screen.queryByText(/Office/)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
