import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PaymentIntegrationsPage from "../PaymentIntegrationsPage.jsx";
import * as payments from "../../../services/paymentIntegrationService.js";

const entity = { id:"entity", name:"Idamans", active:true, integration_id:"merchant", verified_at:"2026-12-01", enabled:true };
const verified = { id:"payment", number:"ID-1", programme_id:"programme", order_id:"order", channel:"direct",
  status:"verified", kind:"payment", method:"online_payment", provider_state:"paid", attempt_id:"attempt", amount:13.9 };
const submitted = { id:"evidence", number:"AG-CS-1", programme_id:"programme", settlement_id:"statement", channel:"consignment",
  status:"submitted", kind:"payment", method:"bank_transfer", amount:80 };

function mount(path = "/factory/agent-programme/payments", provider = true) {
  window.history.replaceState(null,"",path);
  const monitor = vi.spyOn(payments,"readAgentshipPayments").mockImplementation(async (action,input) => {
    if (action === "entities") return [entity];
    if (action === "overview") return { collected:13.9,outstanding:80,open_obligations:1,failed_attempts:1,refunds:0,exceptions:1,to_review:1 };
    if (action === "list") return { items:[verified,submitted] };
    if (action === "detail") return [verified,submitted].find(row => row.id === input.id);
    throw Error(action);
  });
  vi.spyOn(payments,"readPaymentIntegrationSettings").mockResolvedValue({ can_manage:true,entities:[entity] });
  render(<PaymentIntegrationsPage auth={{ hasPermission:key => key === "factory_agents.view" || (provider && key === "roles.view") }} />);
  return monitor;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null,"","/"); });

it("opens the selected-month exceptions in Transactions and links an issued consignment payment to Settlements", async () => {
  const monitor = mount();
  expect(await screen.findByText("Verified collections")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{ name:/Manual evidence to review/ }));
  const statement = await screen.findByRole("row",{ name:/AG-CS-1/ });
  expect(monitor).toHaveBeenLastCalledWith("list",expect.objectContaining({ legal_entity_id:"entity",status:"submitted" }));
  fireEvent.click(within(statement).getByRole("button",{ name:"View details" }));
  const drawer = within(await screen.findByRole("dialog",{ name:"AG-CS-1" }));
  expect((await drawer.findByRole("link",{ name:"Review in Settlements" })).getAttribute("href"))
    .toBe("/factory/agent-programme/settlements?programme=programme&family=consignment&statement=statement");
});

it("keeps the legacy link on Settings and renders empty credential inputs only in edit mode", async () => {
  mount("/system/settings/payment-integrations");
  expect(await screen.findByRole("heading",{ name:"Credentials" })).toBeTruthy();
  expect(document.querySelector('input[type="password"]')).toBeNull();
  fireEvent.click(screen.getByRole("button",{ name:"Edit" }));
  expect([...document.querySelectorAll('input[type="password"]')].map(field => field.value)).toEqual(["",""]);
  fireEvent.click(screen.getByRole("button",{ name:"Cancel" }));
  expect(document.querySelector('input[type="password"]')).toBeNull();
});

it("allows Agentship staff to inspect payments with no provider settings access", async () => {
  mount("/factory/agent-programme/payments?paymentTab=transactions", false);
  fireEvent.click(within(await screen.findByRole("row",{ name:/ID-1/ })).getByRole("button",{ name:"View details" }));
  expect(await screen.findByRole("heading",{ name:"Provider attempt" })).toBeTruthy();
  expect(screen.queryByRole("button",{ name:"Reconcile" })).toBeNull();
  expect(screen.queryByRole("tab",{ name:"Settings" })).toBeNull();
  expect(payments.readPaymentIntegrationSettings).not.toHaveBeenCalled();
});
