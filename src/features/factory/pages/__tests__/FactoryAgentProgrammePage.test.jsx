import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as payments from "../../../../services/paymentIntegrationService.js";
import { factoryService } from "../../../../services/factoryService.js";
import { FactoryPermissionsProvider } from "../../context/FactoryPermissionsContext.jsx";
import FactoryAgentProgrammePage from "../FactoryAgentProgrammePage.jsx";

const draft = {
  id: "policy-1", version: 1, revision: 1, name: "Idamans Agent Programme",
  legal_entity_id: "legal-entity-1", effective_from: "2026-12-01", published_at: null,
  settings: {
    defaults: {
      wholesale: { kind: "percentage", value: 30 },
      consignment: { kind: "percentage", value: 25 },
      referral: { kind: "percentage", value: 20 },
    },
    products: [{ sku_id: "sku-1", reference_price: 20, overrides: {} }],
    tiers: [{ key: "starter", name: "Starter", minimum_packs: 0, rebate_percent: 0, consignment_limit_packs: 0 }],
    minimum_wholesale_packs: 10, consignment_eligibility: "approved_only", settlement_cycle: "weekly", referral_rebate: false,
  },
};

const supported = { wholesale: ["bank_transfer"], consignment: ["bank_transfer"], referral: ["online", "bank_transfer"], dropshipping: ["bank_transfer", "online"] };
const proposed = { ...supported, referral: ["online"] };

function read(policy) {
  return {
    today: "2026-11-29", payment_method_policy: { inherited: supported, proposed }, programmes: [{ id: "programme-1", slug: "idamans", policies: [policy] }],
    operators: [{ id: "legal-entity-1", name: "QA Operator", active: true }],
    skus: [{ id: "sku-1", name: "QA Pack", code: "PACK", active: true },
      { id: "sku-2", name: "Bulk sambal", code: "BULK", inventory_packaging_type: "Bag", net_quantity: 1, net_uom: "kg", active: true }],
  };
}

function renderPage(canManage, can = () => canManage) {
  vi.spyOn(factoryService, "agentFulfilmentSettings").mockResolvedValue({
    revision: 0, delivery_rule: "fixed", fixed_fee: 6, pickup_enabled: true,
    shipping_profiles: Object.fromEntries(["retail","wholesale","consignment","dropshipping"].map(key => [key, {
      rule: "fixed", regions: Object.fromEntries(["west_malaysia","sabah","sarawak","labuan"]
        .map(region => [region, { enabled: true, rate: 6 }])),
    }])),
    pickup_name: "QA Pickup", pickup_address: "QA address", pickup_hours: "9 am–5 pm", pickup_contact: "QA contact",
  });
  vi.spyOn(factoryService, "agentPaymentSettings").mockResolvedValue({
    bank_name: "QA Bank", account_holder: "QA Operator", account_number: "1234", instructions: "Quote order number",
  });
  if (!vi.isMockFunction(factoryService.readAgentshipStorefront))
    vi.spyOn(factoryService, "readAgentshipStorefront").mockResolvedValue({ channels: { direct: { available: false }, referral: { available: false } }, checks: {} });
  vi.spyOn(payments, "readPaymentIntegrationSettings").mockResolvedValue({
    provider: "billplz", environment: "staging", status: "enabled", hosted_payment: true, available_groups: ["fpx"],
  });
  render(<FactoryPermissionsProvider permissionSet={[]} can={can}>
    <FactoryAgentProgrammePage />
  </FactoryPermissionsProvider>);
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("saves operational rules and product exceptions across tabs, then publishes the saved revision", async () => {
  const saved = { ...draft, revision: 2, settings: { ...draft.settings, minimum_wholesale_packs: 15,
    products: [{ ...draft.settings.products[0], overrides: { wholesale: { kind: "fixed", value: 11.25 } } }] } };
  const reader = vi.spyOn(factoryService, "readAgentProgrammeSettings")
    .mockResolvedValueOnce(read(draft)).mockResolvedValueOnce(read(saved))
    .mockResolvedValue(read({ ...saved, published_at: "2026-11-29T08:00:00Z" }));
  const command = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  renderPage(true);

  vi.spyOn(factoryService, "readAgentPayoutPreview").mockResolvedValue({
    ranks: { starter: { status: "priced", rate: 0, amounts: { total: { channel_amount: 140 }, unit: { channel_amount: 14 } } } },
  });
  fireEvent.click(await screen.findByRole("tab", { name: "Sales Policy" }));
  const minimum = screen.getByRole("spinbutton", { name: "Minimum wholesale order (sale units)" });
  expect(minimum.value).toBe("10");
  expect(screen.getByRole("button", { name: "Save Draft" }).disabled).toBe(true);
  fireEvent.change(minimum, { target: { value: "15" } });
  fireEvent.click(screen.getByRole("tab", { name: "Products" }));

  fireEvent.click(screen.getByRole("button", { name: "Edit QA Pack" }));
  const overrides = screen.getByText(/Advanced Pricing Exceptions/);
  expect(overrides.closest("details").open).toBe(false);
  fireEvent.click(overrides);
  fireEvent.click(screen.getByRole("button", { name: "Wholesale" }));
  fireEvent.click(screen.getByRole("option", { name: "Fixed price" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Wholesale (RM / sale unit)" }), { target: { value: "11.25" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByText("Custom Pricing")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Publish Policy" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
  await waitFor(() => expect(reader).toHaveBeenCalledTimes(2));
  expect(command).toHaveBeenCalledWith("save", "programme-1", draft, {
    name: saved.name, legal_entity_id: saved.legal_entity_id, effective_from: saved.effective_from, settings: saved.settings,
  });

  await waitFor(() => expect(screen.getByRole("button", { name: "Publish Policy" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Publish Policy" }));
  const modal = within(await screen.findByRole("dialog", { name: "Publish Policy" }));
  expect(command).toHaveBeenLastCalledWith("validate_publication", "programme-1", saved, undefined);
  fireEvent.click(modal.getByRole("button", { name: "Cancel" }));
  expect(command.mock.calls.some(([action]) => action === "publish")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Publish Policy" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Publish Policy" }));
  await screen.findByText("Policy published.");
  expect(command).toHaveBeenLastCalledWith("publish", "programme-1", saved, undefined);
  fireEvent.click(screen.getByRole("tab", { name: "Ranks" }));
  await screen.findByText("RM140.00");
  expect(screen.getByText("Reference retail value")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Per unit" }));
  await screen.findByText("RM14.00");
  expect(screen.getByText("Reference retail price")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save Draft" })).toBeNull();
});

it("renders settings without management controls for a viewer", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  renderPage(false);
  await screen.findByRole("heading", { level: 1, name: "Programme Settings" });
  await screen.findByRole("region", { name: "Policy versions" });
  fireEvent.click(await screen.findByRole("tab", { name: "Sales Policy" }));
  expect(screen.getByRole("spinbutton", { name: "Minimum wholesale order (sale units)" }).closest("fieldset").disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Publish Policy" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New Programme" })).toBeNull();
});


it("enrols an active canonical SKU only after explicit volume mapping and preserves inherited terms", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  vi.spyOn(factoryService, "readAgentPayoutPreview").mockResolvedValue({});
  const save = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Products" }));
  fireEvent.click(screen.getByRole("button", { name: "Add Product" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add Product" }));
  fireEvent.click(dialog.getByRole("button", { name: "Finished Goods SKU" }));
  expect(screen.queryByRole("option", { name: /QA Pack/ })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: /Bulk sambal/ }));
  expect(dialog.getByRole("button", { name: "Add Product" }).disabled).toBe(true);
  fireEvent.change(dialog.getByRole("spinbutton", { name: /Qualifying packs per sale unit/ }), { target: { value: "0.25" } });
  fireEvent.click(dialog.getByRole("button", { name: "Add Product" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Add Product" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Ranks" }));
  expect(screen.getByRole("spinbutton", { name: "Starter Wholesale (%)" }).value).toBe("30");
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const { settings } = save.mock.calls[0][3];
  expect(settings.products[0]).toEqual(draft.settings.products[0]);
  expect(settings.products[1]).toMatchObject({ sku_id: "sku-2", qualifying_packs_per_unit: 0.25 });
  expect(settings.defaults).toEqual(draft.settings.defaults);
  expect(settings.tiers).toEqual(draft.settings.tiers);
});


it("retains fixed inherited prices and saves a new rank with its own rule and benefits", async () => {
  const settings = { ...draft.settings, defaults: { ...draft.settings.defaults, wholesale: { kind: "fixed", value: 8.25 } } };
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read({ ...draft, settings }));
  vi.spyOn(factoryService, "readAgentPayoutPreview").mockResolvedValue({});
  const save = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Ranks" }));
  expect(screen.getByRole("spinbutton", { name: "Starter Wholesale (RM)" }).value).toBe("8.25");
  fireEvent.click(screen.getByRole("button", { name: "Add Rank" }));
  fireEvent.change(screen.getAllByRole("textbox", { name: "Rank name" })[1], { target: { value: "Partner" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Partner Monthly target (packs)" }), { target: { value: "42" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Partner Wholesale (RM)" }), { target: { value: "7.75" } });
  fireEvent.click(screen.getByRole("button", { name: "Rank details for Partner" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Additional Benefits \(Optional\)/ }), { target: { value: "Priority support" } });
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const next = save.mock.calls[0][3].settings;
  expect(next.defaults).toEqual(settings.defaults);
  expect(next.tiers[0]).toEqual(settings.tiers[0]);
  expect(next.tiers[1]).toMatchObject({ name: "Partner", minimum_packs: 42, benefits: ["Priority support"], pricing_rules: { wholesale: { kind: "fixed", value: 7.75 } } });
});

it("switches rule mode in the cell, restores inheritance and keeps preview inputs outside the policy form", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  const preview = vi.spyOn(factoryService, "readAgentPayoutPreview").mockResolvedValue({ ranks: {}, rebate_eligible: true });
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Ranks" }));
  const mode = screen.getByRole("button", { name: "Starter Affiliate Sales pricing mode" });
  fireEvent.click(mode);
  fireEvent.click(screen.getByRole("option", { name: "Commission (RM)" }));
  expect(screen.getByRole("spinbutton", { name: "Starter Affiliate Sales (RM)" }).value).toBe("");
  fireEvent.click(mode);
  fireEvent.click(screen.getByRole("option", { name: "Default (%)" }));
  expect(screen.getByRole("spinbutton", { name: "Starter Affiliate Sales (%)" }).value).toBe("20");
  expect(screen.getByRole("button", { name: "Save Draft" }).disabled).toBe(true);
  const quantity = screen.getByRole("spinbutton", { name: "Quantity (sale units)" });
  expect(quantity.form).toBeNull();
  fireEvent.change(quantity, { target: { value: "3" } });
  fireEvent.click(screen.getByRole("tab", { name: "Affiliate Sales" }));
  await waitFor(() => expect(preview).toHaveBeenLastCalledWith(draft.id, "sku-1", "referral", 3, null, "sales_volume"));
  fireEvent.click(screen.getByRole("tab", { name: "By Rank" }));
  await screen.findByText("Hypothetical rank entitlement");
  expect(preview).toHaveBeenLastCalledWith(draft.id, "sku-1", "referral", 3, null, "rank");
  expect(screen.getByRole("button", { name: "Save Draft" }).disabled).toBe(true);
});

it("passes applied product terms and referral eligibility to the existing unsaved payout preview", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  const preview = vi.spyOn(factoryService, "readAgentPayoutPreview").mockResolvedValue({ ranks: {} });
  const save = vi.spyOn(factoryService, "saveAgentProgrammePolicy");
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Sales Policy" }));
  const inclusion = screen.getByRole("switch", { name: /Affiliate Sales Rebate/ });
  expect(inclusion.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(inclusion);
  fireEvent.click(screen.getByRole("tab", { name: "Products" }));
  expect(screen.getByText("Rank Pricing")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit QA Pack" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: /Qualifying packs per sale unit/ }), { target: { value: "0.25" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit QA Pack" }));
  expect(screen.getByRole("spinbutton", { name: /Qualifying packs per sale unit/ }).value).toBe("1");
  fireEvent.change(screen.getByRole("spinbutton", { name: /Qualifying packs per sale unit/ }), { target: { value: "0.5" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: /Reference retail price/ }), { target: { value: "25" } });
  fireEvent.click(screen.getByText(/Advanced Pricing Exceptions/));
  fireEvent.click(screen.getByRole("button", { name: "Affiliate Sales", exact: true }));
  fireEvent.click(screen.getByRole("option", { name: "Fixed commission" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Affiliate Sales (RM / sale unit)" }), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByText("Custom Pricing")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Ranks" }));
  fireEvent.click(screen.getByRole("tab", { name: "Affiliate Sales" }));
  await waitFor(() => expect(preview).toHaveBeenLastCalledWith(draft.id, "sku-1", "referral", 10, {
    ...draft.settings, referral_rebate: true,
    products: [{ sku_id: "sku-1", qualifying_packs_per_unit: 0.5, reference_price: 25, overrides: { referral: { kind: "fixed", value: 3 } } }],
  }, "sales_volume"));
  expect(save).not.toHaveBeenCalled();
});

it("opens published enrolment details read-only", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read({ ...draft, published_at: "2026-12-01T01:00:00Z" }));
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Products" }));
  fireEvent.click(screen.getByRole("button", { name: "View QA Pack" }));
  const dialog = within(screen.getByRole("dialog", { name: "Product Details" }));
  expect(dialog.getByRole("spinbutton", { name: /Reference retail price/ }).closest("fieldset").disabled).toBe(true);
  expect(dialog.queryByRole("button", { name: "Apply changes" })).toBeNull();
});

it.each(["validate_publication", "publish"])("shows the server's effective-date blocker inline on %s", async (failure) => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  const message = "The proposed date overlaps an existing consignment settlement.";
  const command = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockImplementation(async (action) => {
    if (action === failure) throw Object.assign(new Error(message), { details: "effective_from" });
    return draft.id;
  });
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Products" }));
  fireEvent.click(screen.getByRole("button", { name: "Publish Policy" }));
  if (failure === "publish") fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Publish Policy" }));
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  const date = screen.getByRole("button", { name: "Select effective date" });
  expect(document.activeElement).toBe(date);
  expect(date.getAttribute("aria-invalid")).toBe("true");
  expect(date.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(screen.getByRole("heading", { name: "Programme Settings" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Reload|Retry/ })).toBeNull();
  expect(command.mock.calls.some(([action]) => action === "save")).toBe(false);
});

it("preserves unsaved edits on revision conflict until the manager chooses the latest version", async () => {
  const reader = vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValueOnce(read(draft))
    .mockResolvedValue(read({ ...draft, revision: 3, name: "Updated by another manager" }));
  vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockRejectedValue(Object.assign(new Error("The draft changed."), { details: "policy_conflict" }));
  renderPage(true);
  const name = await screen.findByRole("textbox", { name: "Programme name" });
  fireEvent.change(name, { target: { value: "My edits" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
  const recover = await screen.findByRole("button", { name: "Discard edits and load latest" });
  expect(name.value).toBe("My edits");
  expect(reader).toHaveBeenCalledTimes(1);
  fireEvent.click(recover);
  await waitFor(() => expect(name.value).toBe("Updated by another manager"));
});


it("preserves independent channel rules when saving from another policy tab and scopes operational actions separately", async () => {
  const settings = {
    ...draft.settings, referral_rebate: true, wholesale_payment_deadline_hours: 36,
    rebate_tier_basis: "transaction_tier",
    dropshipping: { eligibility: "all_active", minimum_units: 2, payment_deadline_hours: 12, rank_qualification: false, rebate: true },
    agent_referral: { minimum_personal_packs: 10, wholesale_sell_through: true },
    tiers: [{ ...draft.settings.tiers[0], agent_referral_percent: 0 }],
  };
  const policy = { ...draft, settings };
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(policy));
  vi.spyOn(factoryService, "readFactoryAgents").mockResolvedValue({ programme_id: "programme-1", agreements: [] });
  const save = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  renderPage(true);

  await screen.findByRole("tab", { name: "Operations" });
  expect(screen.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["General", "Sales Policy", "Products", "Ranks", "Operations", "Agreements"]);
  expect(screen.getByRole("textbox", { name: "Programme name" }).value).toBe(draft.name);
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(factoryService.agentFulfilmentSettings).not.toHaveBeenCalled();
  expect(factoryService.agentPaymentSettings).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab", { name: "Sales Policy" }));
  const sales = within(screen.getByRole("region", { name: "Sales Channels" }));
  expect(sales.getByRole("spinbutton", { name: "Wholesale payment deadline (hours)" }).value).toBe("36");
  expect(sales.getByRole("spinbutton", { name: "Dropshipping minimum order (retail units)" }).value).toBe("2");
  const eligibility = within(screen.getByRole("region", { name: "Rank & Rebate Eligibility" }));
  const referralRank = eligibility.getByRole("switch", { name: "Count Affiliate Sales towards rank" });
  const referralRebate = eligibility.getByRole("switch", { name: "Affiliate Sales Rebate" });
  expect(referralRank.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(referralRank);
  expect(referralRebate.getAttribute("aria-checked")).toBe("true");
  expect(eligibility.getByRole("switch", { name: "Count Dropshipping sales towards rank" }).getAttribute("aria-checked")).toBe("false");
  fireEvent.click(eligibility.getByRole("switch", { name: "Dropshipping Monthly Rebate" }));
  const agentReferral = screen.getByText("Inactive pending compliance clearance").closest("details");
  expect(agentReferral.open).toBe(false);
  expect(within(agentReferral).getByLabelText("Monthly personal sales qualification (qualifying packs)").value).toBe("10");

  fireEvent.click(screen.getByRole("tab", { name: "Operations" }));
  await screen.findByRole("heading", { name: "Shipping & Delivery" });
  expect(await screen.findByText("Quote order number")).toBeTruthy();
  expect(screen.getByText("QA address")).toBeTruthy();
  expect(screen.getByText("QA Bank")).toBeTruthy();
  expect(await screen.findByText("Billplz")).toBeTruthy();
  expect(screen.getByText("FPX · Online banking")).toBeTruthy();
  expect(payments.readPaymentIntegrationSettings).toHaveBeenCalledWith("summary", { legal_entity_id: draft.legal_entity_id });
  expect(screen.getByRole("link", { name: "Payment Integrations" }).getAttribute("href")).toBe("/factory/agent-programme/payments?paymentTab=settings&legalEntity=legal-entity-1");
  expect(screen.queryByRole("button", { name: /Save Draft|Publish Policy|Policy version/ })).toBeNull();
  expect(factoryService.agentFulfilmentSettings).toHaveBeenCalledWith("programme-1");
  expect(factoryService.agentPaymentSettings).toHaveBeenCalledWith("programme-1");

  fireEvent.click(screen.getByRole("tab", { name: "Agreements" }));
  expect(await screen.findByText("No agreement versions")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Save Draft|Publish Policy/ })).toBeNull();
  expect(save).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab", { name: "General" }));
  const saveDraft = screen.getByRole("button", { name: "Save Draft" });
  expect(saveDraft.form.id).toBe("programme-policy");
  expect(saveDraft.closest("footer").closest("form")).toBeNull();
  fireEvent.click(saveDraft);
  await waitFor(() => expect(save).toHaveBeenCalledWith("save", "programme-1", policy, {
    name: policy.name, legal_entity_id: policy.legal_entity_id, effective_from: policy.effective_from,
    settings: { ...settings, referral_rank_qualification: false, dropshipping: { ...settings.dropshipping, rebate: false } },
  }));
});

it("opens the shared storefront setup from the Orders deep link and saves through the existing authority", async () => {
  window.history.replaceState(null, "", "/factory/agent-programme/settings?programme=programme-1&section=operations");
  try {
    vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
    vi.spyOn(factoryService, "readAgentshipStorefront").mockResolvedValue({
      customer_id: null,
      checks: { policy: true, retail_customer: false, products: true, delivery_or_pickup: true },
      channels: {
        direct: { available: false, blocker: "retail_customer" },
        referral: { available: false, blocker: "retail_customer" },
      },
    });
    vi.spyOn(factoryService, "readFactoryAgents").mockResolvedValue({ customers: [{ id: "retail", name: "Retail customer", code: "R01" }] });
    const save = vi.spyOn(factoryService, "factoryAgentshipEarnings").mockResolvedValue({ customer_id: "retail" });
    renderPage(true);

    const section = await screen.findByRole("region", { name: "Public Shop Checkout" });
    expect(await within(section).findByText("Online Shop")).toBeTruthy();
    expect(within(section).getByText("Affiliate Sales")).toBeTruthy();
    fireEvent.click(await within(section).findByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: /Factory retail customer/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Retail customer · R01" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("programme-1", "referral_settings", { customer_id: "retail" }));
  } finally {
    window.history.replaceState(null, "", "/");
  }
});

it("leaves published policy read-only and retains independent Operations editing permissions", async () => {
  const published = { ...draft, published_at: "2026-11-29T08:00:00Z" };
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(published));
  renderPage(true, permission => ["factory_agent_programme.view", "factory_agent_programme.manage"].includes(permission));
  fireEvent.click(await screen.findByRole("tab", { name: "Sales Policy" }));
  expect(screen.getByRole("spinbutton", { name: "Minimum wholesale order (sale units)" }).closest("fieldset").disabled).toBe(true);
  expect(screen.queryByRole("button", { name: /Add proposed terms|Save Draft|Publish Policy/ })).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Operations" }));
  expect(await screen.findByRole("button", { name: "Edit Retail shipping profile" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Edit payment instructions" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Payment Integrations" })).toBeNull();
  expect(payments.readPaymentIntegrationSettings).not.toHaveBeenCalled();
  expect(screen.queryByRole("tab", { name: "Agreements" })).toBeNull();
});


it("edits channel methods in the policy draft and limits menu choices to supported routes", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  const save = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  renderPage(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Sales Policy" }));
  const wholesale = screen.getByRole("button", { name: "Wholesale payment methods: Bank Transfer" });
  fireEvent.click(wholesale);
  expect(screen.queryByRole("button", { name: "Online Payment", exact: true })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(screen.getByRole("button", { name: "Save Draft" }).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Affiliate Sales payment methods: Online Payment + Bank Transfer" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Use proposed payment methods" }));
  const referral = screen.getByRole("button", { name: "Affiliate Sales payment methods: Online Payment" });
  fireEvent.click(referral);
  expect(screen.getByRole("button", { name: "Bank Transfer", exact: true }).getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "Clear", exact: true }));
  expect(screen.getByRole("button", { name: "Affiliate Sales payment methods: None" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith("save", "programme-1", draft, {
    name: draft.name, legal_entity_id: draft.legal_entity_id, effective_from: draft.effective_from,
    settings: { ...draft.settings, payment_methods: { ...proposed, referral: [] } },
  }));
});

it("lets a draft editor save but keeps publication behind its own permission", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  renderPage(false, key => ["factory_agent_programme.view", "factory_agent_programme.manage"].includes(key));

  expect(await screen.findByRole("button", { name:"Save Draft" })).toBeTruthy();
  expect(screen.queryByRole("button", { name:"Publish Policy" })).toBeNull();
});

it("lets a publisher validate a persisted draft without draft editing authority", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  const command = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  renderPage(false, key => ["factory_agent_programme.view", "factory_agent_programme.publish"].includes(key));

  fireEvent.click(await screen.findByRole("button", { name:"Publish Policy" }));
  expect(await screen.findByRole("dialog", { name:"Publish Policy" })).toBeTruthy();
  expect(screen.queryByRole("button", { name:"Save Draft" })).toBeNull();
  expect(command).toHaveBeenCalledWith("validate_publication", "programme-1", draft, undefined);
});
