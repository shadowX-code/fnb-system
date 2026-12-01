import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { factoryService } from "../../../../services/factoryService.js";
import { FactoryPermissionsProvider } from "../../context/FactoryPermissionsContext.jsx";
import FactoryAgentsPage from "../FactoryAgentsPage.jsx";

const applicant = { readiness:{ verified_at:"2026-12-01",accepted_at:"2026-12-01",agreement_version:1,initial_rank:{name:"Starter"} }, id: "application-1", status: "submitted", profile: {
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

it("reviews verification, acceptance and rank in one drawer, then approves and activates", async () => {
  const save = vi.spyOn(factoryService, "updateFactoryAgent").mockResolvedValue({ id:"agent-1",membership_status:"active" });
  fixture(true);
  await screen.findByText("Test Retail");
  fireEvent.click(screen.getByRole("button", { name: "View details" }));
  const drawer=within(await screen.findByRole("dialog",{name:"Application review"}));
  expect(drawer.getByText("Verified email")).toBeTruthy();
  expect(drawer.getByText("Starter")).toBeTruthy();
  expect(drawer.getByRole("button",{name:"Request Information"}).disabled).toBe(true);
  fireEvent.click(drawer.getByRole("button",{name:"Approve & Activate"}));
  await screen.findByText("Membership activated.");
  expect(save).toHaveBeenCalledWith("programme-1","approve_activate",applicant,{customer_id:null});
});

it("keeps application and membership views in one route for a viewer", async () => {
  fixture(false);
  await screen.findByText("Test Retail");
  expect(screen.queryByRole("button", { name: "More row actions" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Registered Agents" }));
  await screen.findByText("No registered agents");
  expect(screen.queryByRole("tab", { name: "Agreements" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New Agreement Version" })).toBeNull();
});
