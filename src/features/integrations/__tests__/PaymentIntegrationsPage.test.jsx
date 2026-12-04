import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PaymentIntegrationsPage from "../PaymentIntegrationsPage.jsx";
import * as payments from "../../../services/paymentIntegrationService.js";

const entity = { id:"entity", name:"Idamans", active:true, integration_id:"merchant", verified_at:"2026-12-01", enabled:true,
  methods_discovered_at:new Date().toISOString(), checkout_gateway_codes:[] };
const merchantMethods = {
  gateways_verified:true, checkout:[{ code:"BANK1",group:"fpx",label:"Example Bank" }],
  categories:[
    { key:"fpx_personal",label:"FPX Personal Banking",methods:[{ active:true }],
      routes:[{ code:"BANK1",label:"Example Bank",active:true,collection_enabled:true }] },
    { key:"card",label:"Credit/Debit Card",methods:[{ active:false }],
      routes:[{ code:"CARD1",label:"Example Card",active:true,collection_enabled:false }] },
  ],
};
const verified = { id:"payment", number:"ID-1", programme_id:"programme", order_id:"order", channel:"direct",
  status:"verified", kind:"payment", method:"online_payment", provider_state:"paid", attempt_id:"attempt", amount:13.9 };
const submitted = { id:"evidence", number:"AG-CS-1", programme_id:"programme", settlement_id:"statement", channel:"consignment",
  status:"submitted", kind:"payment", method:"bank_transfer", amount:80 };

function mount(path = "/factory/agent-programme/payments", provider = true, configured = entity, verify = false, environment = "staging") {
  window.history.replaceState(null,"",path);
  const monitor = vi.spyOn(payments,"readAgentshipPayments").mockImplementation(async (action,input) => {
    if (action === "entities") return [entity];
    if (action === "overview") return { collected:13.9,outstanding:80,open_obligations:1,failed_attempts:1,refunds:0,exceptions:1,to_review:1 };
    if (action === "list") return { items:[verified,submitted] };
    if (action === "detail") return [verified,submitted].find(row => row.id === input.id);
    throw Error(action);
  });
  vi.spyOn(payments,"readPaymentIntegrationSettings").mockImplementation(async (action, input) => ({
    can_manage:true,environment,entities:[{
      ...configured, ...(action === "save_methods" && { checkout_gateway_codes:input.codes, revision:2 }),
    }, ...(!input ? [{ id:"secondary",name:"Another Legal Entity" }] : [])],
  }));
  render(<PaymentIntegrationsPage auth={{ hasPermission:key => key === "factory_agents.view" || (provider && key === "payment_integrations.view") || (verify && key === "payment_integrations.verify") }} />);
  return monitor;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null,"","/"); });

it("opens the selected-month exceptions in Transactions and links an issued consignment payment to Settlements", async () => {
  const monitor = mount(undefined, true, entity, true);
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
  expect(await screen.findByRole("heading",{ name:"Provider Connection" })).toBeTruthy();
  expect(document.querySelector('input[type="password"]')).toBeNull();
  fireEvent.click(screen.getByRole("button",{ name:"Edit Credentials" }));
  expect([...document.querySelectorAll('input[type="password"]')].map(field => field.value)).toEqual(["",""]);
  fireEvent.click(screen.getByRole("button",{ name:"Cancel" }));
  expect(document.querySelector('input[type="password"]')).toBeNull();
});

it("labels Live credentials, omits the simulator and blocks checkout activation during preparation", async () => {
  mount("/system/settings/payment-integrations", true, { ...entity, enabled:false, merchant_reference:"kncwbv2w" }, false, "production");
  expect(await screen.findByText("Production · Live")).toBeTruthy();
  expect(screen.getByText("Awaiting activation approval")).toBeTruthy();
  expect(screen.queryByText("Sandbox Simulator")).toBeNull();
  fireEvent.click(screen.getByRole("button",{ name:"More Actions" }));
  expect(screen.getByRole("menuitem",{ name:"Enable Online Checkout" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button",{ name:"Edit Credentials" }));
  expect(screen.getByLabelText(/Live API key/).value).toBe("");
  expect(screen.getByLabelText(/X Signature key/).value).toBe("");
});

it("allows Agentship staff to inspect payments with no provider settings access", async () => {
  mount("/factory/agent-programme/payments?paymentTab=transactions", false);
  const order = within(await screen.findByRole("row",{ name:/ID-1/ }));
  expect(order.getByText("Online Shop")).toBeTruthy();
  fireEvent.click(order.getByRole("button",{ name:"View details" }));
  expect(await screen.findByText("Paid · linked to verified receipt")).toBeTruthy();
  expect(screen.queryByRole("button",{ name:"Reconcile" })).toBeNull();
  expect(screen.queryByRole("tab",{ name:"Settings" })).toBeNull();
  expect(payments.readPaymentIntegrationSettings).not.toHaveBeenCalled();
});


it("keeps one Legal Entity selector and the same selection through repeated tab switches", async () => {
  mount();
  const selector = await screen.findByRole("button",{ name:"Legal Entity",exact:true });
  await screen.findByText("Verified collections");
  fireEvent.click(selector);
  fireEvent.click(await screen.findByRole("option",{ name:"Another Legal Entity" }));
  for (const name of Array.from({ length:8 }, () => ["Transactions","Settings","Overview"]).flat()) {
    fireEvent.click(screen.getByRole("tab",{ name,exact:true }));
    expect(screen.getAllByRole("button",{ name:"Legal Entity",exact:true })).toEqual([selector]);
    expect(selector.textContent).toContain("Another Legal Entity");
  }
  expect(new URLSearchParams(window.location.search).get("legalEntity")).toBe("secondary");
});

it("allows explicit verified preferences and keeps unavailable routes disabled", async () => {
  mount("/factory/agent-programme/payments?paymentTab=settings", true, { ...entity, method_catalog:merchantMethods });
  const active = await screen.findByRole("switch",{ name:"Enable Example Bank" });
  expect(active.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch",{ name:"Enable Example Card" }).disabled).toBe(true);
  fireEvent.click(active);
  fireEvent.click(screen.getByRole("button",{ name:"Save preferences" }));
  const saved = await screen.findByRole("switch",{ name:"Enable Example Bank" });
  expect(saved.getAttribute("aria-checked")).toBe("true");
  expect(payments.readPaymentIntegrationSettings).toHaveBeenCalledWith("save_methods",expect.objectContaining({ codes:["BANK1"] }));
});

it("keeps grouped gateways editable and distinguishes route discovery from payment UAT", async () => {
  const card = { code:"CARD2",label:"Hosted Card",active:true,collection_enabled:true };
  mount("/factory/agent-programme/payments?paymentTab=settings", true, {
    ...entity,
    method_catalog:{
      ...merchantMethods,
      checkout:[...merchantMethods.checkout,card],
      categories:[
        { ...merchantMethods.categories[1],routes:[...merchantMethods.categories[1].routes,card] },
        { key:"e_wallet",label:"E-Wallet",methods:[],routes:[] },
      ],
    },
  });
  const disclosure = await screen.findByRole("button",{ name:"Credit/Debit Card" });
  expect(disclosure.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button",{ name:"E-Wallet" })).toBeNull();
  expect(screen.queryByText("0 selected")).toBeNull();
  expect(screen.getByText("1 route confirmed")).toBeTruthy();
  expect(screen.getByText(/Payment UAT requires a completed test payment/)).toBeTruthy();
  fireEvent.click(disclosure);
  expect(disclosure.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("switch",{ name:"Enable Example Card" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("switch",{ name:"Enable Hosted Card" }));
  expect(screen.getByText("1 selected")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{ name:"Discard changes" }));
  expect(screen.getByRole("switch",{ name:"Enable Hosted Card" }).getAttribute("aria-checked")).toBe("false");
});

it("refreshes stale settings once on open and retains the expired snapshot on failure", async () => {
  const sync = vi.spyOn(payments,"runPaymentProviderAction").mockResolvedValue({ methods_sync:"failed" });
  mount("/factory/agent-programme/payments?paymentTab=settings", true, {
    ...entity, method_catalog:merchantMethods, methods_discovered_at:"2025-12-01", methods_sync_failed_at:"2025-12-02",
  });
  expect(await screen.findByText("Capabilities expired")).toBeTruthy();
  expect(await screen.findByText("Last sync failed")).toBeTruthy();
  expect(screen.getByRole("switch",{ name:"Enable Example Bank" }).disabled).toBe(true);
  expect(sync).toHaveBeenCalledExactlyOnceWith("methods",expect.objectContaining({ only_if_due:true }));
});

it("lets an Agentship viewer inspect payment status without offering payment verification or provider settings", async () => {
  mount("/factory/agent-programme/payments?paymentTab=transactions", false);
  const statement = await screen.findByRole("row", { name:/AG-CS-1/ });
  expect(screen.queryByRole("tab", { name:"Settings" })).toBeNull();
  expect(within(statement).queryByRole("button", { name:"Review in Settlements" })).toBeNull();
  fireEvent.click(within(statement).getByRole("button", { name:"View details" }));
  const drawer = within(await screen.findByRole("dialog", { name:"AG-CS-1" }));
  expect(await drawer.findByRole("link", { name:"Open settlement" })).toBeTruthy();
  expect(drawer.queryByRole("link", { name:"Review in Settlements" })).toBeNull();
});
