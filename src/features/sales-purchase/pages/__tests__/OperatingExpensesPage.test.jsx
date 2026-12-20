import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OperatingExpensesPage from "../OperatingExpensesPage.jsx";
import { breakdownSummary, copyCategories } from "../../components/ExpenseBreakdown.jsx";
import { operatingExpenseService as service } from "../../../../services/operatingExpenseService.js";

vi.mock("../../../../services/operatingExpenseService.js", () => ({
  operatingExpenseService: { categories: vi.fn(), previousDecember: vi.fn(), listBreakdowns: vi.fn(), saveBreakdown: vi.fn(), saveOperatingExpense: vi.fn() },
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

const categories = [
  { id: "a", name: "Team costs", original: "Labour", active: true },
  { id: "b", name: "Rent", original: "Rent", active: true },
  { id: "c", name: "Utilities", original: "Utilities", active: false },
];

async function openMonth(edit = true, locked = false, records = {}) {
  const period = { outlet_id: "a", month: 1, year: 2026 };
  const store = {
    outlets: [{ id: "a", name: "Outlet A" }],
    operatingExpenses: [{ ...period, id: "e", amount: 30000 }],
    monthlyLocks: [{ ...period, is_locked: locked }],
  };
  service.listBreakdowns.mockResolvedValue(records);
  service.categories.mockResolvedValue({ canManage: edit, mapped: true, categories });
  render(<OperatingExpensesPage store={store} auth={{ hasPermission: code => edit || code.endsWith(".view") }} />);
  const button = screen.getByLabelText("Breakdown for Jan 2026");
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await screen.findByText("Monthly OpEx");
}

it("saves partial classification independently of the monthly total", async () => {
  await openMonth();
  service.saveBreakdown.mockImplementation(async data => ({ ...data, revision: 1 }));
  fireEvent.click(screen.getByText("Add item"));
  expect(screen.getByText("Select category")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Category" }));
  fireEvent.click(await screen.findByText("Team costs"));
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
    items: [{ category_id: "a", amount: 24000, note: "Team" }],
  });
  expect(service.saveOperatingExpense).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Breakdown for Jan 2026"));
  expect(await screen.findByDisplayValue("Team")).toBeTruthy();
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
  for (const amount of ["", "-1", "1.001"]) expect(breakdownSummary(1, [{ amount }]).classified).toBe(0);
});

it("copies only distinct missing active categories and preserves the current draft", () => {
  const items = [{ category_id: "b", amount: 12, note: "keep" }];
  const lines = [{ category: "Labour", amount: 100, note: "private" }, { category_id: "a" }, { category: "Rent" }, { category_id: "c" }];
  expect(copyCategories(items, lines, categories)).toEqual([{ category_id: "a", amount: "", note: "" }]);
  expect(items).toEqual([{ category_id: "b", amount: 12, note: "keep" }]);
});

it("uses previous December in January and preserves historical references", async () => {
  service.previousDecember.mockResolvedValue([{ category: "Labour", amount: 400, note: "ignore" }, { category: "Rent" }]);
  await openMonth(true, false, { 1: { revision: 2, items: [
    { category: "Rent", amount: 3300 }, { category: "Utilities", amount: 1 },
  ] } });
  expect(screen.getByText("Utilities (inactive)")).toBeTruthy();
  fireEvent.click(screen.getByText("Copy Previous Categories"));
  expect(await screen.findByText("Team costs")).toBeTruthy();
  expect(service.previousDecember).toHaveBeenCalledWith("a", 2026);
  expect(screen.getAllByLabelText("Amount (RM)").map(el => el.value.replace(/\s/g, ""))).toEqual(["RM3,300.00", "RM1.00", ""]);
  expect(screen.getByText("Save breakdown").disabled).toBe(true);
});

it("creates and selects a category inline without losing the amount", async () => {
  await openMonth();
  fireEvent.click(screen.getByText("Add item"));
  fireEvent.change(screen.getByLabelText("Amount (RM)"), { target: { value: "1,200.25" } });
  fireEvent.click(screen.getByRole("button", { name: "Category" }));
  fireEvent.click(await screen.findByText("Create Category"));
  service.categories.mockResolvedValue({ canManage: true, mapped: true, changed: "d", categories: [...categories, { id: "d", name: "Water", active: true }] });
  fireEvent.change(screen.getByLabelText("Category name"), { target: { value: "Water" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Category" }));
  expect(await screen.findByText("Water")).toBeTruthy();
  expect(screen.getByLabelText("Amount (RM)").value).toMatch(/1,200.25/);
});
