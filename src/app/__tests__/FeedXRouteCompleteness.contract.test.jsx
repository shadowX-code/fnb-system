import { describe, expect, it } from "vitest";
import { routeDetails, salesPurchaseRoutes } from "../routes.jsx";
import { moduleRegistry, viewPermission } from "../../../config/modules.ts";

const routableModules = moduleRegistry.filter((module) => module.routable !== false);
const internalModules = moduleRegistry.filter((module) => module.routable === false);

describe("FeedX route completeness contract", () => {
  it("resolves every routable registry module through an explicit non-placeholder route detail", () => {
    expect(routableModules.length + internalModules.length).toBe(moduleRegistry.length);
    expect(routableModules).toContainEqual(expect.objectContaining({
      id: "crew_google_reviews",
      route: "/crew/performance/google-reviews",
    }));
    expect(internalModules.map((module) => module.id)).toEqual(expect.arrayContaining(["inventory_categories", "inventory_uoms", "crew_leave_balance", "crew_leave_settings", "crew_cash_deposit"]));

    for (const module of routableModules) {
      const detail = routeDetails[module.id];
      const route = salesPurchaseRoutes.find((candidate) => candidate.id === module.id);

      expect(detail, `${module.id} must have explicit route details`).toBeTruthy();
      expect(typeof detail.component === "function" || detail.component?.$$typeof === Symbol.for("react.lazy"), `${module.id} must resolve to a component or lazy component`).toBe(true);
      expect(route, `${module.id} must be registered as a runtime route`).toBeTruthy();
      expect(route.component, `${module.id} must not use the generic placeholder`).toBe(detail.component);
      expect(route.permission, `${module.id} must use route or registry view permission`).toBe(detail.permission ?? module.readPermission ?? viewPermission(module.id));
    }

    for (const module of internalModules) {
      expect(module.sidebar, `${module.id} must remain hidden from sidebar navigation`).toBe(false);
      expect(routeDetails[module.id], `${module.id} must not be exposed as a direct route`).toBeUndefined();
      expect(salesPurchaseRoutes.some((route) => route.id === module.id), `${module.id} must not be a runtime route`).toBe(false);
    }
  });
});
