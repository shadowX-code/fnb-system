import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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

function read(policy) {
  return {
    today: "2026-11-29", programmes: [{ id: "programme-1", slug: "idamans", policies: [policy] }],
    operators: [{ id: "legal-entity-1", name: "QA Operator", active: true }],
    skus: [{ id: "sku-1", name: "QA Pack", code: "PACK", active: true }],
  };
}

function renderPage(canManage, onConfirm) {
  render(<FactoryPermissionsProvider permissionSet={[]} can={() => canManage}>
    <FactoryAgentProgrammePage onConfirm={onConfirm} />
  </FactoryPermissionsProvider>);
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("saves edited defaults and overrides, then publishes the saved revision", async () => {
  const saved = { ...draft, revision: 2, settings: { ...draft.settings, minimum_wholesale_packs: 15,
    products: [{ ...draft.settings.products[0], overrides: { wholesale: { kind: "fixed", value: 11.25 } } }] } };
  const reader = vi.spyOn(factoryService, "readAgentProgrammeSettings")
    .mockResolvedValueOnce(read(draft)).mockResolvedValueOnce(read(saved))
    .mockResolvedValue(read({ ...saved, published_at: "2026-11-29T08:00:00Z" }));
  const command = vi.spyOn(factoryService, "saveAgentProgrammePolicy").mockResolvedValue(draft.id);
  const confirm = vi.fn().mockResolvedValue(true);
  renderPage(true, confirm);

  vi.spyOn(factoryService, "readAgentProgrammePrices").mockResolvedValue({
    "sku-1": { wholesale: { status: "priced", unit_amount: 14, rule_source: "programme_default" } },
  });
  fireEvent.click(await screen.findByRole("tab", { name: "Order & Settlement" }));
  const minimum = screen.getByRole("spinbutton", { name: "Minimum wholesale order (packs)" });
  expect(minimum.value).toBe("10");
  expect(screen.getByRole("button", { name: "Save Draft" }).disabled).toBe(true);
  fireEvent.change(minimum, { target: { value: "15" } });
  fireEvent.click(screen.getByRole("tab", { name: "Pricing & Products" }));
  expect(await screen.findByText("RM14.00 / pack")).toBeTruthy();
  const overrides = screen.getByText(/Product pricing overrides/);
  expect(overrides.closest("details").open).toBe(false);
  fireEvent.click(overrides);
  fireEvent.click(screen.getAllByRole("button", { name: "Wholesale rule" })[1]);
  fireEvent.click(screen.getByRole("option", { name: "Purchase price (RM / pack)" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Wholesale purchase price (rm / pack)" }), { target: { value: "11.25" } });
  expect(screen.getByRole("button", { name: "Publish Policy" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
  await waitFor(() => expect(reader).toHaveBeenCalledTimes(2));
  expect(command).toHaveBeenCalledWith("save", "programme-1", draft, {
    name: saved.name, legal_entity_id: saved.legal_entity_id, effective_from: saved.effective_from, settings: saved.settings,
  });

  await waitFor(() => expect(screen.getByRole("button", { name: "Publish Policy" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Publish Policy" }));
  await screen.findByText("Policy published.");
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Publish this policy?" }));
  expect(command).toHaveBeenLastCalledWith("publish", "programme-1", saved, undefined);
  await screen.findByRole("heading", { name: "Published price preview" });
  expect(screen.queryByRole("button", { name: "Save Draft" })).toBeNull();
});

it("renders settings without management controls for a viewer", async () => {
  vi.spyOn(factoryService, "readAgentProgrammeSettings").mockResolvedValue(read(draft));
  renderPage(false);
  await screen.findByRole("heading", { level: 1, name: "Programme Settings" });
  await screen.findByRole("region", { name: "Policy versions" });
  fireEvent.click(await screen.findByRole("tab", { name: "Order & Settlement" }));
  expect(screen.getByRole("spinbutton", { name: "Minimum wholesale order (packs)" }).closest("fieldset").disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Publish Policy" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New Programme" })).toBeNull();
});
