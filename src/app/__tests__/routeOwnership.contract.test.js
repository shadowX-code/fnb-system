import { describe, expect, it } from "vitest";
import {
  adminRouteDefinitions,
  canonicalAdminUrlForLegacyLocation,
  canonicalAdminUrlForLegacyPath,
  canonicalAdminUrlForRoute,
  canonicalPathForRoute,
  feedxRouteDefinitions,
  getFeedxRouteDefinition,
  getAdminRouteDefinition,
  legacyRouteRedirects,
  legacyHashForRoute,
  resolveAdminLocation,
  resolveCanonicalPath,
  resolveCrewMobileHash,
  resolveCrewMobilePath,
  resolveLegacyHash,
} from "../routeOwnership.js";
import { moduleRegistry, moduleWorkspace } from "../../../config/modules.ts";

describe("FeedX canonical route contract", () => {
  it('retains Marketing Settings deep links alongside three canonical pages',()=>{
    expect(resolveCanonicalPath('/marketing/settings').routeId).toBe('marketing_settings');
    expect(resolveCanonicalPath('/marketing/connections').routeId).toBe('marketing_connections');
    expect(resolveCanonicalPath('/marketing/brand-knowledge').routeId).toBe('marketing_knowledge');
    expect(resolveCanonicalPath('/marketing/brand-access').routeId).toBe('marketing_brand_access');
  });
  it('retains CRM bookmarks under the canonical feature without granting campaign authority to customer viewers',()=>{
    expect(resolveCanonicalPath('/marketing/audience').routeId).toBe('marketing_audience');
    expect(resolveCanonicalPath('/marketing/customers').routeId).toBe('marketing_audience');
    expect(resolveCanonicalPath('/marketing/whatsapp-chat').routeId).toBe('marketing_whatsapp_chat');
    expect(resolveCanonicalPath('/marketing/whatsapp-templates').routeId).toBe('marketing_whatsapp_templates');
    expect(resolveCanonicalPath('/marketing/whatsapp').routeId).toBe('marketing_campaigns');
    expect(resolveCanonicalPath('/marketing/campaigns').routeId).toBe('marketing_crm_legacy');
  });
  it('resolves submitted Stock Check and Audit results by identity under the existing permission', () => {
    const route = resolveCanonicalPath('/restaurant/inventory/stock-check/results/check-A');
    expect(route).toMatchObject({ definitionId: 'inventory-stock-check-result', routeId: 'inventory_stock_check', params: { checkId: 'check-A' } });
    expect(canonicalPathForRoute('inventory-stock-check-result', { checkId: 'check-A' })).toBe('/restaurant/inventory/stock-check/results/check-A');
  });
  it("derives one canonical taxonomy for every routable workspace module", () => {
    expect(getAdminRouteDefinition("reports")).toMatchObject({ canonicalPath: "/restaurant/reports", legacyHashAliases: ["#reports"], ownership: { domain: "restaurant", moduleId: "reports" } });
    expect(getAdminRouteDefinition("employees")).toMatchObject({ canonicalPath: "/people/employees", ownership: { domain: "people", moduleId: "employees", permission: "employees.view" } });
    expect(getAdminRouteDefinition("employee_compliance")).toMatchObject({ canonicalPath: "/people/food-handling-compliance", ownership: { domain: "people" } });
    expect(getAdminRouteDefinition("roles")).toMatchObject({ canonicalPath: "/people/roles", ownership: { domain: "system", moduleId: "roles", permission: "roles.view" } });
    expect(getAdminRouteDefinition("factory_job_order_records")).toMatchObject({ canonicalPath: "/factory/job-orders", ownership: { domain: "factory", moduleId: "factory_job_order_records" } });
    expect(getAdminRouteDefinition("factory_production")).toMatchObject({ canonicalPath: "/factory/production/records" });
    expect(getAdminRouteDefinition("factory_finished_goods_dispatch")).toMatchObject({ canonicalPath: "/factory/warehouse/dispatch" });
    expect(getAdminRouteDefinition("crew_roster")).toMatchObject({ canonicalPath: "/crew/workforce/roster", ownership: { surface: "admin", workspace: "crew" } });

    const routableModules = moduleRegistry.filter((module) => (
      module.routable !== false
      && ["restaurant", "factory", "crew"].includes(moduleWorkspace(module))
      && !legacyRouteRedirects[module.id]
    ));
    expect(routableModules.every((module) => getFeedxRouteDefinition(module.id)?.ownership.moduleId === module.id)).toBe(true);
    expect(new Set(feedxRouteDefinitions.map((route) => route.canonicalPath)).size).toBe(feedxRouteDefinitions.length);
    expect(feedxRouteDefinitions.some((route) => route.ownership.moduleId?.startsWith("guest_ai"))).toBe(false);
  });

  it("routes a monthly review to Reporting without carrying the scope to another module", () => {
    expect(resolveCanonicalPath("/restaurant/reports", "?reviewOutlet=north&actor=other").query).toEqual({reviewOutlet: "north"});
    expect(canonicalAdminUrlForRoute("reports", {}, {reviewOutlet: "north"})).toBe("/restaurant/reports?reviewOutlet=north");
    expect(canonicalAdminUrlForRoute("purchase-comparison", {}, {}, "?reviewOutlet=north")).toBe("/restaurant/purchases/comparison");
  });

  it("round-trips a canonical Restaurant route and only retains declared query state", () => {
    const resolved = resolveCanonicalPath("/restaurant/purchases/comparison", "?supplier=Kedai%20A&qa=external");
    expect(resolved).toMatchObject({ routeId: "purchase-comparison", query: { supplier: "Kedai A" }, source: "pathname" });
    expect(canonicalPathForRoute(resolved.definitionId, resolved.params, resolved.query)).toBe("/restaurant/purchases/comparison?supplier=Kedai+A");
    expect(legacyHashForRoute(resolved.definitionId, resolved.params, resolved.query)).toBe("#purchase-comparison?supplier=Kedai+A");
  });

  it("builds canonical Admin write URLs without adopting unrelated external state", () => {
    expect(canonicalAdminUrlForRoute("purchase-comparison", {}, { supplier: "Kedai A" }, "?qa=route-run&date=obsolete")).toBe("/restaurant/purchases/comparison?supplier=Kedai+A&qa=route-run");
    expect(canonicalAdminUrlForLegacyLocation({
      pathname: "/",
      search: "?audit=trace",
      hash: "#purchase-comparison?supplier=Kedai%20A",
    })).toBe("/restaurant/purchases/comparison?supplier=Kedai+A&audit=trace");
    expect(canonicalAdminUrlForLegacyLocation({ pathname: "/", hash: "#crew/me" })).toBeNull();
    expect(canonicalAdminUrlForLegacyPath("/factory/raw-inventory?detail_id=raw-1", "?qa=route-run"))
      .toBe("/factory/raw-materials/inventory?detail_id=raw-1&qa=route-run");
  });

  it("models inventory date ownership and its legacy stockCheckDate alias", () => {
    expect(resolveLegacyHash("#inventory_stock_check?stockCheckDate=2026-09-22&qa=external")).toMatchObject({
      routeId: "inventory_stock_check", query: { date: "2026-09-22" }, source: "legacy-hash",
    });
    expect(canonicalPathForRoute("inventory_stock_check", {}, { date: "2026-09-22" })).toBe("/restaurant/inventory/stock-check?date=2026-09-22");
    expect(resolveAdminLocation({ pathname: "/", search: "?stockCheckDate=2026-09-22&audit=external", hash: "#inventory_stock_check" })).toMatchObject({
      routeId: "inventory_stock_check", query: { date: "2026-09-22" }, source: "legacy-hash",
    });
    expect(canonicalPathForRoute("inventory_stock_check", {}, { date: "2026-09-22", outletId: "outlet-A" }))
      .toBe("/restaurant/inventory/stock-check?date=2026-09-22&outletId=outlet-A");
  });

  it("hands submitted Stock Check identity to the PO-owned restock surface", () => {
    const path = "/restaurant/inventory/purchase-orders/restock/check-1";
    expect(resolveCanonicalPath(path, "?date=2026-09-26")).toMatchObject({
      definitionId: "inventory-stock-check-restock", routeId: "inventory_stock_check",
      params: { checkId: "check-1" }, query: { date: "2026-09-26" },
    });
    expect(canonicalPathForRoute("inventory-stock-check-restock", { checkId: "check-1" }, { date: "2026-09-26" })).toBe(`${path}?date=2026-09-26`);
  });

  it("dual-reads direct Admin and Factory pathnames while a recognized legacy hash remains authoritative", () => {
    expect(resolveAdminLocation({ pathname: "/restaurant/reports", search: "?qa=external", hash: "" })).toMatchObject({ routeId: "reports", source: "pathname", query: {} });
    expect(resolveAdminLocation({ pathname: "/people/employees", hash: "" })).toMatchObject({ routeId: "employees", source: "pathname" });
    expect(resolveAdminLocation({ pathname: "/factory/dashboard", hash: "" })).toMatchObject({ routeId: "factory_dashboard", source: "pathname" });
    expect(resolveAdminLocation({ pathname: "/factory/job-orders", hash: "" })).toMatchObject({ routeId: "factory_job_order_records", source: "pathname" });
    expect(resolveAdminLocation({ pathname: "/restaurant/reports", hash: "#dashboard" })).toMatchObject({ routeId: "dashboard", source: "legacy-hash" });
  });

  it("round-trips the nested Legal Entity Contract Workspace with its route parameter", () => {
    const id = "6120acd0-0be0-4808-bf96-d810841a284a";
    const legacy = resolveLegacyHash(`#legal-entities/${id}/contract-templates`);
    expect(legacy).toMatchObject({ definitionId: "legal-entities-contract-templates", routeId: "legal-entities", params: { legalEntityId: id } });
    expect(legacy.definition.legacyHashAliases).toEqual(["#legal-entities/:legalEntityId/contract-templates"]);
    expect(canonicalPathForRoute("legal-entities-contract-templates", legacy.params)).toBe(`/people/legal-entities/${id}/contract-templates`);
    expect(legacyHashForRoute("legal-entities-contract-templates", legacy.params)).toBe(`#legal-entities/${id}/contract-templates`);
    expect(resolveAdminLocation({ pathname: `/people/legal-entities/${id}/contract-templates`, hash: "" })).toMatchObject({
      definitionId: "legal-entities-contract-templates", routeId: "legal-entities", params: { legalEntityId: id }, source: "pathname",
    });
  });

  it("centralizes existing Roles detail variants without changing their legacy hashes", () => {
    expect(resolveLegacyHash("#roles/new")).toMatchObject({ definitionId: "roles-new", routeId: "roles" });
    expect(resolveLegacyHash("#roles/role-1/edit")).toMatchObject({ definitionId: "roles-edit", params: { roleId: "role-1" } });
    expect(resolveCanonicalPath("/people/roles/role-1")).toMatchObject({ definitionId: "roles-detail", params: { roleId: "role-1" } });
  });

  it("defines dedicated Crew pathname routes while retaining its legacy hash authority", () => {
    expect(getFeedxRouteDefinition("crew-mobile-home")).toMatchObject({ canonicalPath: "/home", legacyHashAliases: ["#crew/home", "#crew"] });
    expect(resolveCrewMobilePath("/")).toMatchObject({ routeId: "crew-mobile-home", source: "crew-pathname" });
    expect(resolveCrewMobilePath("/me/employment-records/contracts")).toMatchObject({ routeId: "crew-mobile-employment-documents", source: "crew-pathname" });
    expect(resolveLegacyHash("#crew/me")).toMatchObject({ routeId: "crew-mobile-me", source: "legacy-hash" });
    expect(resolveCrewMobileHash("#crew/me/compliance")).toMatchObject({ routeId: "crew-mobile-compliance" });
    expect(canonicalPathForRoute("crew-mobile-compliance")).toBe("/me/employment-records/food-handling-compliance");
    expect(legacyHashForRoute("crew-mobile-compliance")).toBe("#crew/me/employment-records/documents-compliance");
    expect(resolveAdminLocation({ pathname: "/", hash: "#crew/home" })).toBeNull();
    expect(resolveCrewMobileHash("#crew/home/operations")).toMatchObject({ routeId: "crew-mobile-inventory-operations" });
    expect(resolveCrewMobileHash("#crew/home/operations/stock-check")).toMatchObject({ routeId: "crew-mobile-stock-check" });
    expect(resolveCrewMobileHash("#crew/home/operations/purchase-orders")).toMatchObject({ routeId: "crew-mobile-purchase-orders" });
    expect(resolveCrewMobilePath("/home/operations/purchase-orders")).toMatchObject({ routeId: "crew-mobile-purchase-orders" });
  });

  it("keeps public routes outside this authority", () => {
    expect(resolveLegacyHash("#feedback?outlet=outlet-1")).toBeNull();
    expect(resolveCanonicalPath("/feedback/product/opaque-token")).toBeNull();
  });

  it("returns null for unknown routes and does not define external QA/debug parameters", () => {
    expect(resolveCanonicalPath("/restaurant/not-a-route", "?qa=run")).toBeNull();
    expect(resolveLegacyHash("#not-a-route?audit=trace")).toBeNull();
    expect(adminRouteDefinitions.flatMap((route) => route.query.map((entry) => entry.key))).not.toContain("qa");
    expect(adminRouteDefinitions.flatMap((route) => route.query.map((entry) => entry.key))).not.toContain("audit");
  });
});

it('owns exact Outlet source links without retaining Outlet context on unrelated routes',()=>{expect(canonicalPathForRoute('outlets',{}, {outletId:'outlet-A'})).toBe('/restaurant/operations/outlets?outletId=outlet-A');expect(resolveCanonicalPath('/restaurant/operations/outlets','?outletId=outlet-A').query.outletId).toBe('outlet-A');expect(canonicalAdminUrlForRoute('marketing_knowledge',{}, {},'?outletId=outlet-A')).not.toContain('outletId')});
