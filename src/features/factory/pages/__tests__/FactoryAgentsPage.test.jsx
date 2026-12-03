import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { factoryService } from "../../../../services/factoryService.js";
import { FactoryPermissionsProvider } from "../../context/FactoryPermissionsContext.jsx";
import FactoryAgentsPage from "../FactoryAgentsPage.jsx";

const applicant = { readiness:{ verified_at:"2026-12-01",accepted_at:"2026-12-01",agreement_version:1,initial_rank:{name:"Starter"} }, id: "application-1", status: "submitted", profile: {
  contact_name: "Test Contact", business_name: "Test Retail", email: "agent@example.test", kind: "business", sales_channels: ["Retail"],
} };
const programmes = [{ id: "programme-1", name: "Idamans" }];
const response = { programme_id: "programme-1", programmes, total: 1, tiers: [], agreements: [] };

function fixture(canManage, agents = []) {
  vi.spyOn(factoryService, "readFactoryAgents").mockImplementation(async ({ view } = {}) => {
    return { ...response, rows: view === "applications" ? [applicant] : agents };
  });
  vi.spyOn(factoryService, "readRegisteredFactoryAgents").mockResolvedValue({ ...response, rows: agents, counts: {} });
  vi.spyOn(factoryService, "readAgentCustomerResolution").mockResolvedValue({
    state: "create", legal_entity: "Idamans", legal_entity_id: "entity-1", candidates: [],
  });
  vi.spyOn(factoryService, "readFactoryAgentDetails").mockImplementation(async (_, id) => ({
    ...agents.find(agent => agent.id === id), operating_entity: "Idamans",
  }));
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
  await drawer.findByText(/No matching customer/);
  fireEvent.click(drawer.getByRole("button",{name:"Approve & Activate"}));
  await screen.findByText("Membership activated.");
  expect(save).toHaveBeenCalledWith("programme-1","approve_activate",applicant,{customer_legal_entity_id:"entity-1"});
});

it("requires explicit verification when resolving an unlinked active Agent", async () => {
  const member = { ...applicant, id: "agent-1", status: "active", revision: 2 };
  const save = vi.spyOn(factoryService, "updateFactoryAgent").mockResolvedValue({ id: member.id, status: "active" });
  fixture(true, [member]);
  factoryService.readAgentCustomerResolution.mockResolvedValue({
    state: "review", legal_entity: "Idamans", legal_entity_id: "entity-1",
    candidates: [{ id: "customer-1", name: "Existing Factory Customer", status: "active", scope: "unverified", can_link: true }],
  });
  fireEvent.click(screen.getByRole("tab", { name: "Registered Agents" }));
  fireEvent.click(await screen.findByRole("button", { name: "View details" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Test Retail" }));
  expect(drawer.getByText("Active")).toBeTruthy();
  expect(drawer.getByRole("heading", { name: "Trade Readiness" })).toBeTruthy();
  await drawer.findByText("Review required");
  expect(drawer.getByRole("button", { name: "Link Existing" }).disabled).toBe(true);
  const search = drawer.getByRole("searchbox", { name: "Find a Factory Customer" });
  fireEvent.change(search, { target: { value: "Existing" } });
  expect(drawer.getByRole("searchbox", { name: "Find a Factory Customer" })).toBe(search);
  await waitFor(() => expect(drawer.getByRole("button", { name: "Verified Factory Customer" }).disabled).toBe(false));
  fireEvent.click(drawer.getByRole("button", { name: "Verified Factory Customer" }));
  fireEvent.click(await screen.findByRole("option", { name: /Existing Factory Customer/ }));
  expect(drawer.getByRole("button", { name: "Link Existing" }).disabled).toBe(true);
  fireEvent.change(drawer.getByRole("textbox", { name: /^Verification reference/ }), { target: { value: "QA verified invoice and customer contact" } });
  fireEvent.click(drawer.getByRole("button", { name: "Link Existing" }));
  const confirm = within(await screen.findByRole("dialog", { name: "Link existing Factory Customer?" }));
  expect(save).not.toHaveBeenCalled();
  expect(confirm.getByText(/Link Existing Factory Customer to Test Retail for Idamans/)).toBeTruthy();
  fireEvent.click(confirm.getByRole("button", { name: "Link Existing" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith("programme-1","resolve_customer",member,{
    customer_legal_entity_id:"entity-1",customer_resolution:"link",customer_id:"customer-1",customer_evidence:"QA verified invoice and customer contact",
  }));
});

it("confirms creation in Trade Readiness and binds the action to no existing match", async () => {
  const member = { ...applicant, id: "agent-1", status: "active", revision: 2 };
  const save = vi.spyOn(factoryService, "updateFactoryAgent").mockResolvedValue({ id: member.id, status: "active" });
  fixture(true, [member]);
  fireEvent.click(screen.getByRole("tab", { name: "Registered Agents" }));
  fireEvent.click(await screen.findByRole("button", { name: "View details" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Test Retail" }));
  const create = await drawer.findByRole("button", { name: "Create & Link Customer" });
  expect(create.closest("footer")).toBeNull();
  fireEvent.click(create);
  const confirm = within(await screen.findByRole("dialog", { name: "Create and link Factory Customer?" }));
  fireEvent.click(confirm.getByRole("button", { name: "Cancel" }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(create);
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Create and link Factory Customer?" }))
    .getByRole("button", { name: "Create & Link Customer" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith("programme-1","resolve_customer",member,{
    customer_legal_entity_id:"entity-1", expected_customer_match: null,
  }));
});

it("shows the effective rank, linked customer scope and inspectable accepted terms", async () => {
  fixture(false, [{
    ...applicant, id: "agent-1", status: "active", rank: "Silver", customer_id: "customer-1",
    customer: { name: "Verified customer", code: "CUS001", type: "Retailer", status: "active", scope_status: "verified", verified_legal_entity: "Idamans" },
    required_agreement_id: "terms-1", agreement_history: [{
      id: "terms-1", title: "Agent terms", version: 2, accepted_at: "2026-12-01T04:00:00Z",
      effective_from: "2026-12-01", terms: "Exact accepted terms."
    }],
  }]);
  fireEvent.click(screen.getByRole("tab", { name: "Registered Agents" }));
  fireEvent.click(await screen.findByRole("button", { name: "View details" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Test Retail" }));
  expect(await drawer.findByText("Silver rank")).toBeTruthy();
  expect(drawer.getByText("Business")).toBeTruthy();
  expect(drawer.getByText("CUS001")).toBeTruthy();
  expect(drawer.getByText("Linked")).toBeTruthy();
  expect(drawer.queryByRole("button", { name: "Link Existing" })).toBeNull();
  const disclosure = drawer.getByText("Agent terms").closest("summary");
  expect(disclosure.parentElement.open).toBe(false);
  fireEvent.click(disclosure);
  expect(disclosure.parentElement.open).toBe(true);
  expect(drawer.getByText("Exact accepted terms.")).toBeTruthy();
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
