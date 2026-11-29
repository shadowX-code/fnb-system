import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { factoryService } from "../../../../services/factoryService.js";
import FactoryAgentshipPage from "../FactoryAgentshipPage.jsx";

const permissions = vi.hoisted(() => ({ manage: true }));
vi.mock("../../hooks/useFactoryPermissions.js", () => ({ default: () => ({ can: () => permissions.manage }) }));

function mount(order, view = "orders") {
  vi.spyOn(factoryService, "readFactoryAgents").mockResolvedValue({ programme_id: "programme", programmes: [{ id: "programme", name: "Idamans" }] });
  const trade = vi.spyOn(factoryService, "factoryAgentshipTrade").mockImplementation(async (_, action) => {
    if (action === "trade_overview") return { active_agents: 2, pending_orders: 3, net_sales: 125 };
    if (action === "order_list") return { items: [order] };
    if (action === "order_detail") return order;
    if (action === "trade_payment_instructions") return { instructions: "Manual transfer" };
    if (action === "order_verify_payment") return { ...order, payment_status: "verified" };
    throw Error(action);
  });
  render(<FactoryAgentshipPage view={view} />);
  return trade;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); permissions.manage = true; });

describe("Factory Agentship operations", () => {
  it("renders actionable overview counts with canonical links", async () => {
    mount(null, "overview");
    const queue = await screen.findByRole("link", { name: /Orders awaiting action/ });
    expect(queue.textContent).toContain("3");
    expect(queue.getAttribute("href")).toBe("/factory/agent-programme/orders");
    expect(screen.getByText("Active agents")).toBeTruthy();
  });

  it("verifies approved order payment through the canonical trade command", async () => {
    const trade = mount({ id: "order", number: "WS-001", status: "approved", payment_status: "submitted", amount: 140 });
    fireEvent.click(await screen.findByRole("button", { name: "View details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Verify payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Verify payment" }));
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "order_verify_payment", {
      id: "order", approve: true, request_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    }));
  });

  it("keeps payment actions out of view-only order details", async () => {
    permissions.manage = false;
    mount({ id: "order", number: "WS-001", status: "approved", payment_status: "submitted", amount: 140 });
    fireEvent.click(await screen.findByRole("button", { name: "View details" }));
    await screen.findByRole("dialog", { name: "WS-001" });
    expect(screen.queryByRole("button", { name: "Verify payment" })).toBeNull();
  });
});
