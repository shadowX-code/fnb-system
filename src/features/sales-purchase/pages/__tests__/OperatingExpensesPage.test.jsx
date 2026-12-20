import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OperatingExpensesPage from "../OperatingExpensesPage.jsx";
import { breakdownSummary } from "../../components/ExpenseBreakdown.jsx";
import { operatingExpenseService as service } from "../../../../services/operatingExpenseService.js";

vi.mock("../../../../services/operatingExpenseService.js", () => ({
  operatingExpenseService: { listBreakdowns: vi.fn(), saveBreakdown: vi.fn(), saveOperatingExpense: vi.fn() },
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

async function openMonth(edit = true, locked = false) {
  const period = { outlet_id: "a", month: 1, year: 2026 };
  const store = {
    outlets: [{ id: "a", name: "Outlet A" }],
    operatingExpenses: [{ ...period, id: "e", amount: 30000 }],
    monthlyLocks: [{ ...period, is_locked: locked }],
  };
  service.listBreakdowns.mockResolvedValue({});
  render(<OperatingExpensesPage store={store} auth={{ hasPermission: code => edit || code.endsWith(".view") }} />);
  const button = screen.getByLabelText("Breakdown for Jan 2026");
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

it("saves partial classification independently of the monthly total", async () => {
  await openMonth();
  service.saveBreakdown.mockImplementation(async data => ({ ...data, revision: 1 }));
  fireEvent.click(screen.getByText("Add item"));
  const amount = screen.getByLabelText("Amount (RM)");
  fireEvent.change(amount, { target: { value: "30000.01" } });
  expect(screen.getByRole("alert").textContent).toMatch(/exceed/);
  fireEvent.change(amount, { target: { value: "24000" } });
  expect(screen.getByText("Unclassified").parentElement.textContent).toMatch(/RM\s*6,000.00/);
  fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Team" } });
  fireEvent.click(screen.getByText("Save breakdown"));
  expect(await screen.findByText("1 category · 80%")).toBeTruthy();
  expect(service.saveBreakdown).toHaveBeenCalledWith({
    outletId: "a", year: 2026, month: 1, revision: undefined,
    items: [{ category: "Labour", amount: 24000, note: "Team" }],
  });
  expect(service.saveOperatingExpense).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Breakdown for Jan 2026"));
  expect(screen.getByDisplayValue("Team")).toBeTruthy();
});

it.each([[false, false], [true, true]])("respects edit access %s and lock %s", async (edit, locked) => {
  await openMonth(edit, locked);
  expect(screen.queryByText("Add item")).toBeNull();
  expect(screen.queryByText("Save breakdown")).toBeNull();
});

it("sums cents, counts distinct categories and avoids undefined percentages", () => {
  const items = [0.1, 0.2].map(amount => ({ category: "Rent", amount }));
  expect(breakdownSummary(0.3, items)).toMatchObject({ classified: 30, count: 1, balance: 0, coverage: "100%" });
  expect(breakdownSummary(0, items)).toMatchObject({ balance: -30, coverage: "—" });
  expect(breakdownSummary(null)).toMatchObject({ balance: null, coverage: "—" });
  for (const amount of ["", "-1", "1.001"]) expect(breakdownSummary(1, [{ amount }]).valid).toBe(false);
});
