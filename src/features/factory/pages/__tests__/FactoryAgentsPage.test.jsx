import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { factoryService } from "../../../../services/factoryService.js";
import { FactoryPermissionsProvider } from "../../context/FactoryPermissionsContext.jsx";
import FactoryAgentsPage from "../FactoryAgentsPage.jsx";

const applicant = { id: "application-1", status: "submitted", profile: {
  contact_name: "Test Contact", business_name: "Test Retail", email: "agent@example.test", kind: "business", sales_channels: ["Retail"],
} };
const programmes = [{ id: "programme-1", name: "Idamans" }];
const response = { programme_id: "programme-1", programmes, total: 1, tiers: [], agreements: [] };

function fixture(canManage) {
  vi.spyOn(factoryService, "readFactoryAgents").mockImplementation(async ({ view, customerSearch } = {}) => {
    if (customerSearch != null) return { customers: [{ id: "customer-1", name: "Existing Factory Customer" }] };
    return { ...response, rows: view === "applications" ? [applicant] : [] };
  });
  render(<FactoryPermissionsProvider permissionSet={[]} can={() => canManage}><FactoryAgentsPage /></FactoryPermissionsProvider>);
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("reviews an application and submits an approval separately from membership activation", async () => {
  const save = vi.spyOn(factoryService, "updateFactoryAgent").mockResolvedValue({ id: "agent-1", status: "approved" });
  fixture(true);
  await screen.findByText("Test Retail");
  fireEvent.click(screen.getByRole("button", { name: "More row actions" }));
  fireEvent.click(await screen.findByRole("button", { name: "Approve", exact: true }));
  const modal = await screen.findByRole("dialog", { name: "Approve application" });
  expect(within(modal).getByText(/pending activation/)).toBeTruthy();
  fireEvent.click(within(modal).getByRole("button", { name: "Approve", exact: true }));
  await screen.findByText("Agent record updated.");
  expect(save).toHaveBeenCalledWith("programme-1", "approve", applicant, { reason: "", customer_id: null });
});

it("keeps application and membership views in one route for a viewer", async () => {
  fixture(false);
  await screen.findByText("Test Retail");
  expect(screen.queryByRole("button", { name: "More row actions" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Registered Agents" }));
  await screen.findByText("No registered agents");
  fireEvent.click(screen.getByRole("tab", { name: "Agreements" }));
  await screen.findByText("No agreement versions");
  expect(screen.queryByRole("button", { name: "New Agreement Version" })).toBeNull();
});
