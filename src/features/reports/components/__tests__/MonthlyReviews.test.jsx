import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import MonthlyReviews from "../MonthlyReviews.jsx";
import { reviewNotifications } from "../../services/monthlyReviews.js";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("../../../ai-assistant/AnalyzeWithAI.jsx", () => ({ default: ({ objective }) => <span>{objective}</span> }));
afterEach(() => { cleanup(); rpc.mockReset(); });

const auth = { user: { id: "owner" } };
const missing = { presence: "missing", amount: null };
const report = {
  outlet: { name: "North", code: "NO" }, period: { year: 2026, month: 2 },
  financials: { revenue: missing, purchase_based_cogs: { presence: "present", amount: 0 }, opex: { presence: "partial", amount: 15 }, net_profit: missing },
  financial_completeness: "incomplete",
};
const row = {
  id: "one", version: 1, created_at: "2026-03-01T00:00:00Z",
  snapshot: { current: report, prior: { ...report, period: { year: 2026, month: 1 } }, priority: "medium", signals: ["incomplete", "stock_partial"], purchase_limit: 40, revenue_drop: 10, purchase_ratio: null, revenue_change: null },
};
const populated = { watch: { enabled: true, revision: 1, purchase_limit: 40, revenue_drop: 10, last_outcome: "checked" }, reviews: [row] };
describe("private monthly reviews", () => {
  it("does not implicitly subscribe, use all outlets or ask the model", async () => {
    render(<MonthlyReviews auth={auth} />);
    fireEvent.click(screen.getByRole("button", { name: /Monthly reviews/ }));
    expect(screen.getByText(/Choose one outlet/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("uses revisioned settings, displays missing and zero separately and passes only the objective to the Assistant", async () => {
    rpc.mockResolvedValueOnce({ data: { reviews: [], watch: null } }).mockResolvedValueOnce({ data: populated });
    render(<MonthlyReviews auth={auth} outletId="north" initiallyOpen />);
    fireEvent.click(await screen.findByText("Start monthly reviews"));
    expect(await screen.findByText(/Financial inputs are missing/)).toBeTruthy();
    expect(rpc).toHaveBeenLastCalledWith("assistant_monthly_review", { p_action: "save", p_outlet: "north", p_options: { enabled: true, revenue_drop: 10, purchase_limit: 40, revision: 0 } });
    expect(screen.getAllByText("Missing")).toHaveLength(4);
    expect(screen.getAllByText("Incomplete")).toHaveLength(2);
    expect(screen.getAllByText(/RM\s*0\.00/)).toHaveLength(2);
    expect(screen.getByText(/North .*February 2026 compared with January 2026/)).toBeTruthy();
    expect(screen.getByText(/Purchase Ratio Unavailable/)).toBeTruthy();
    expect(screen.getByText(/partially valued/)).toBeTruthy();
  });
  it("discards the earlier scope when an outlet changes and fails closed on revoked access", async () => {
    let resolve;
    rpc.mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValueOnce({ error: { code: "42501" } });
    const { rerender } = render(<MonthlyReviews auth={auth} outletId="north" initiallyOpen />);
    rerender(<MonthlyReviews auth={auth} outletId="south" initiallyOpen />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    resolve({ data: populated });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/North/)).toBeNull();
  });
  it("acknowledges only the selected private snapshot and leaves the underlying records untouched", async () => {
    rpc.mockResolvedValueOnce({ data: populated }).mockResolvedValueOnce({ data: { ...populated, reviews: [{ ...row, acknowledged_at: "2026-03-01" }] } });
    render(<MonthlyReviews auth={auth} outletId="north" initiallyOpen />);
    fireEvent.click(await screen.findByText("Acknowledge"));
    expect(await screen.findByText(/Acknowledged/)).toBeTruthy();
    expect(rpc).toHaveBeenLastCalledWith("assistant_monthly_review", { p_action: "acknowledge", p_outlet: "north", p_options: { id: "one" } });
  });
  it("sends only a stable report reference and priority to the scoped notification bell", () => {
    const [item] = reviewNotifications([{ ...row, outlet_id: "north", period: "2026-02-01", priority: "high" }]);
    expect(item).toMatchObject({ id: "review-one", outletId: "north", actionRoute: "reports", permissions: ["reports.view"], severity: "high" });
    expect(item).not.toHaveProperty("snapshot");
  });
});
