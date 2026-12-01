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
    fireEvent.click(await screen.findByRole("button", { name: "Review Payment" }));
    fireEvent.click(screen.getByRole("button", { name: /Decision/ }));
    fireEvent.click(screen.getByRole("option", { name: "Verify payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm review" }));
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "order_verify_payment", {
      id: "order", approve: true, request_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    }));
  });

  it("creates an assisted wholesale order with the selected agent and canonical SKU", async () => {
    const trade = mount({ id: "existing", number: "WS-001", status: "submitted" });
    trade.mockImplementation(async (_, action, data) => {
      if (action === "order_list") return { items: [] };
      if (action === "staff_options") return data.agent_id
        ? { rank: "Silver", products: [{ sku_id: "pack", name: "Retail pouch", code: "SKU6", unit_price: 10 }] }
        : { agents: [{ id: "member", name: "QA agent" }] };
      if (action === "staff_create_trade" || action === "order_detail") return { id: "new", number: "WS-002", status: "submitted" };
      throw Error(action);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Create Order" }));
    const agentSelect = await screen.findByRole("button", { name: /^Agent / });
    await waitFor(() => expect(agentSelect.disabled).toBe(false));
    fireEvent.click(agentSelect);
    fireEvent.click(screen.getByRole("option", { name: "QA agent" }));
    fireEvent.change(await screen.findByRole("spinbutton", { name: "Retail pouch quantity" }), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: /Order source/ }));
    fireEvent.click(screen.getByRole("option", { name: "Phone" }));
    fireEvent.change(screen.getByLabelText("Fulfilment details"), { target: { value: "Factory collection" } });
    fireEvent.submit(document.getElementById("assisted-trade"));
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "staff_create_trade", expect.objectContaining({
      agent_id: "member", mode: "wholesale", source: "phone", items: [{ sku_id: "pack", quantity: 10 }], fulfilment: "Factory collection",
    })));
    await screen.findByRole("dialog", { name: "WS-002" });
  });

  it("keeps payment actions out of view-only order details", async () => {
    permissions.manage = false;
    mount({ id: "order", number: "WS-001", status: "approved", payment_status: "submitted", amount: 140 });
    fireEvent.click(await screen.findByRole("button", { name: "View details" }));
    await screen.findByRole("dialog", { name: "WS-001" });
    expect(screen.queryByRole("button", { name: "Review Payment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create Order" })).toBeNull();
  });
});
