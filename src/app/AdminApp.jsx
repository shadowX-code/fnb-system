import AnalyzeWithAI from '../features/ai-assistant/AnalyzeWithAI.jsx';
import { readAdminMasters } from "./adminMasterReads.js";
import { useEffect, useMemo, useState } from "react";
import ConfirmDialog from "../components/feedback/ConfirmDialog.jsx";
import ToastViewport from "../components/feedback/ToastViewport.jsx";
import AppShell from "../layouts/AppShell.jsx";
import { operationsService } from "../features/sales-purchase/services/operationsService.js";
import { salesPurchaseRoutes } from "./routes.jsx";
import { canonicalAdminUrlForLegacyLocation, canonicalRouteId, getAdminRouteDefinition, navigateAdminRoute, resolveAdminLocation } from "./routeOwnership.js";
import AdminRouteBoundary from "./AdminRouteBoundary.jsx";
import MarketingAccessBoundary from "../features/marketing/MarketingAccessBoundary.jsx";
import { outletService } from "../services/outletService.js";
import { supplierService } from "../services/supplierService.js";
import { purchaseCategoryService } from "../services/purchaseCategoryService.js";
import { salesChannelService } from "../services/salesChannelService.js";
import { outletTaxConfigService } from "../services/outletTaxConfigService.js";
import { salesRecordService } from "../services/salesRecordService.js";
import { purchaseRecordService } from "../services/purchaseRecordService.js";
import { operatingExpenseService } from "../services/operatingExpenseService.js";
import { useAuth } from "../auth/AuthContext.jsx";
import LoginPage from "../auth/LoginPage.jsx";
import SetNewPasswordPage from "../auth/SetNewPasswordPage.jsx";
import CrewGuestFeedback, { isPublicFeedbackRoute } from "../features/crew/CrewGuestFeedback.jsx";
import FactoryProductFeedbackPublic, { isPublicProductFeedbackRoute } from "../features/factory/FactoryProductFeedbackPublic.jsx";
import { AuthProvider } from "../auth/AuthContext.jsx";
import useToasts from "../components/feedback/useToasts.js";
import { CrewAdminOutletProvider } from "../features/crew/context/CrewAdminOutletContext.jsx";
import { GuestAiDeviceRuntimeProvider } from "../features/guest-ai/device/session/GuestAiDeviceRuntimeContext.jsx";
import { filterOutletScopedRows, getAccessibleOutlets } from "../utils/accessControl.js";
import { getSidebarSections, workspaceSwitcherOptions } from "../../config/modules.ts";

const outletCacheKey = "feedx.cachedOutlets";

function loadCachedOutlets() {
  try {
    const cached = JSON.parse(localStorage.getItem(outletCacheKey) || "[]");
    if (Array.isArray(cached) && cached.length) return cached;
  } catch {
    // Ignore corrupted cache and fall back to bundled outlet labels.
  }
  return operationsService.getBootstrapData().outlets ?? [];
}

function cacheOutlets(outlets) {
  try {
    if (outlets?.length) localStorage.setItem(outletCacheKey, JSON.stringify(outlets));
  } catch {
    // Outlet cache is a UX optimization only.
  }
}

function normalizeSuppliers(suppliers, categories) {
  return suppliers.map((supplier) => {
    const category = categories.find(
      (item) =>
        item.id === supplier.default_category_id ||
        item.id === supplier.category ||
        item.name.toLowerCase() === String(supplier.category ?? "").toLowerCase(),
    );
    const isActive = supplier.is_active ?? supplier.status !== "inactive";
    return {
      id: supplier.id,
      name: supplier.name,
      category: supplier.category ?? category?.name ?? "",
      phone: supplier.phone ?? "",
      remark: supplier.remark ?? "",
      is_active: Boolean(isActive),
      status: isActive ? "active" : "inactive",
      default_category_id: supplier.default_category_id || category?.id || categories[0]?.id || "",
      outletIds: supplier.outletIds ?? supplier.assignedOutletIds ?? [],
      assignedOutletIds: supplier.assignedOutletIds ?? supplier.outletIds ?? [],
      created_at: supplier.created_at ?? "",
      updated_at: supplier.updated_at ?? "",
    };
  });
}

function inferSalesChannelType(name) {
  const normalized = String(name ?? "").toLowerCase();
  if (normalized === "net sales" || normalized === "nett sales" || normalized === "gross sales") {
    return "total";
  }
  if (
    normalized.includes("sst") ||
    normalized.includes("deduction") ||
    normalized.includes("refund") ||
    normalized.includes("commission") ||
    normalized.includes("subsidy") ||
    normalized.includes("adjustment")
  ) {
    return "adjustment";
  }
  return "channel";
}

function canonicalSalesChannelName(name) {
  const normalized = String(name ?? "").toLowerCase();
  if (normalized.includes("sst")) return "sst";
  return normalized.replace(/\(-\)/g, "").replace(/deduction/g, "").replace(/[^a-z0-9]+/g, "").trim();
}

function normalizeSalesChannels(channels) {
  return channels.map((channel, index) => ({
    id: channel.id,
    name: channel.name,
    is_active: channel.is_active ?? channel.status !== "inactive",
    status: channel.status ?? ((channel.is_active ?? true) ? "active" : "inactive"),
    type: channel.type || inferSalesChannelType(channel.name),
    sort_order: channel.sort_order ?? index + 1,
    created_at: channel.created_at,
    updated_at: channel.updated_at,
  }));
}

function filterSuppliersByOutlets(auth, suppliers, outlets) {
  if (auth.isProtectedRole) return suppliers;
  const outletIds = new Set(outlets.map((outlet) => outlet.id));
  return suppliers.filter((supplier) => (supplier.outletIds ?? supplier.assignedOutletIds ?? []).some((outletId) => outletIds.has(outletId)));
}

function remapSalesRecordsToChannels(records, previousChannels, nextChannels) {
  const previousById = new Map(previousChannels.map((channel) => [channel.id, channel]));
  const nextByCanonicalName = new Map(nextChannels.map((channel) => [canonicalSalesChannelName(channel.name), channel]));

  return records.map((record) => {
    const previousChannel = previousById.get(record.channel_id);
    if (!previousChannel) return record;
    const nextChannel = nextByCanonicalName.get(canonicalSalesChannelName(previousChannel.name));
    if (!nextChannel) return record;
    return { ...record, channel_id: nextChannel.id };
  });
}

function filterRoutesByPermission(routes, auth) {
  return routes.filter((route) => routePermissionAllowed(auth, route.permission));
}

function filterSectionsByPermission(sections, routes, auth) {
  const routeById = new Map(routes.map((route) => [route.id, route]));
  return sections
    .map((section) => {
      const items = section.items.filter((item) => {
        if (item.type === "label") return true;
        const route = routeById.get(item.id);
        return route && routePermissionAllowed(auth, route.permission);
      });
      const hasVisibleRoute = items.some((item) => item.type !== "label");
      return { ...section, items: hasVisibleRoute ? items : [] };
    })
    .filter((section) => section.items.length);
}

function routePermissionAllowed(auth, permission) {
  if (!permission) return true;
  return String(permission).split(" OR ").some((clause) => clause.split(" AND ").every((code) => auth.hasPermission(code.trim())));
}

const BOOTSTRAP_LOADS = [
  { key: "outlets", label: "Outlets", table: "outlets", operation: "SELECT", permission: "outlets.view OR dashboard.view OR outlet_pnl.view OR operating_expenses.view OR crew_roster.view OR crew_leave.view OR crew_leave_balance.view OR crew_leave_settings.manage OR crew_cash_checkout.view OR crew_cash_checkout.manage OR crew_cash_deposit.view OR employees.view OR employees.create OR employees.edit OR inventory_dashboard.view OR inventory_master.view OR inventory_par_levels.view OR inventory_groups.view OR inventory_stock_check.view OR inventory_orders.view OR inventory_movements.view OR inventory_waste.view OR inventory_recipes.view" },
  { key: "suppliers", label: "Suppliers", table: "suppliers", operation: "SELECT", permission: "suppliers.view OR purchase_input.view OR purchase_comparison.view OR inventory_master.view OR inventory_par_levels.view OR inventory_orders.view" },
  { key: "purchaseCategories", label: "Supplier Categories", table: "purchase_categories", operation: "SELECT", permission: "purchase_categories.view OR purchase_input.view OR purchase_comparison.view" },
  { key: "salesChannels", label: "Sales Channels", table: "sales_channels", operation: "SELECT", permission: "sales_channels.view OR sales_input.view OR sales_comparison.view OR outlet_pnl.view" },
  { key: "outletTaxConfigs", label: "Tax Settings", table: "outlet_tax_configs", operation: "SELECT", permission: "tax_settings.view OR sales_input.view OR dashboard.view" },
  { key: "salesRecords", label: "Sales Records", table: "sales_records", operation: "SELECT", permission: "dashboard.view OR sales_input.view OR sales_comparison.view OR outlet_pnl.view" },
  { key: "purchaseRecords", label: "Purchase Records", table: "purchase_records", operation: "SELECT", permission: "dashboard.view OR purchase_input.view OR purchase_comparison.view OR outlet_pnl.view" },
  { key: "operatingExpenses", label: "Operating Expenses", table: "operating_expenses", operation: "SELECT", permission: "operating_expenses.view OR outlet_pnl.view" },
];

function workspaceForRoute(routeId) {
  if (String(routeId || "").startsWith("guest_ai_")) return "guest_ai";
  return getAdminRouteDefinition(routeId)?.ownership.workspace ?? "restaurant";
}

function currentAdminLocation() {
  return resolveAdminLocation({
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
  });
}

function RbacDiagnosticsPanel({ auth, loads }) {
  if (!import.meta.env.DEV) return null;

  const permissionChecks = [
    "dashboard.view",
    "sales_input.view",
    "sales_input.create",
    "sales_input.edit",
    "sales_comparison.view",
    "purchase_input.view",
    "purchase_input.create",
    "purchase_input.edit",
    "purchase_comparison.view",
    "outlet_pnl.view",
    "outlet_pnl.export",
    "operating_expenses.view",
    "operating_expenses.create",
    "operating_expenses.edit",
    "operating_expenses.delete",
    "crew_roster.view",
    "crew_roster.manage",
    "crew_roster.publish",
    "suppliers.view",
    "purchase_categories.view",
    "sales_channels.view",
    "tax_settings.view",
    "outlets.view",
    "employees.view",
    "departments.view",
    "job_positions.view",
    "roles.view",
    "audit_logs.view",
  ];
  const failedLoads = loads.filter((load) => load.status === "error");
  return (
    <details className="card mb-4 border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
      <summary className="cursor-pointer text-sm font-bold text-amber-900">Access Diagnostics</summary>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-amber-200 bg-white/70 p-3">
          <div className="font-bold uppercase tracking-wide text-amber-700">Current User</div>
          <div className="mt-2 space-y-1">
            <div>User ID: {auth.user?.id ?? "—"}</div>
            <div>Email: {auth.user?.email ?? "—"}</div>
            <div>Employee profile: {auth.profile?.id ?? "—"}</div>
            <div>Role: {auth.profile?.role_name ?? "—"}</div>
            <div>Outlet access: {auth.isProtectedRole || auth.profile?.role_outlet_access_type === "all" ? "All outlets" : `${auth.profile?.role_outlet_ids?.length ?? 0} assigned outlet(s)`}</div>
            <div>Access state: {auth.profile?.access_state ?? "—"}</div>
            <div>Login type: {auth.source === "database" ? "Secure login" : "Limited access"}</div>
            <div>Permission count: {auth.permissions.length}</div>
          </div>
          {auth.source !== "database" ? (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 font-semibold text-red-700">
              Data access requires a secure employee login with assigned role permissions.
            </div>
          ) : null}
        </div>
        <div className="rounded-xl border border-amber-200 bg-white/70 p-3">
          <div className="font-bold uppercase tracking-wide text-amber-700">Permission Checks</div>
          <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {permissionChecks.map((code) => (
              <div key={code} className={auth.hasPermission(code) ? "text-emerald-700" : "text-red-700"}>
                {auth.hasPermission(code) ? "OK" : "NO"} {code}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 rounded-xl border border-amber-200 bg-white/70 p-3">
          <div className="font-bold uppercase tracking-wide text-amber-700">Startup Data Loads</div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-amber-100 text-[11px] uppercase text-amber-700">
                <th className="py-1 pr-3">Module</th>
                <th className="py-1 pr-3">Data Source</th>
                <th className="py-1 pr-3">Action</th>
                <th className="py-1 pr-3">Required Permission</th>
                <th className="py-1 pr-3">Status</th>
                <th className="py-1 pr-3">Error</th>
              </tr>
            </thead>
            <tbody>
              {loads.map((load) => (
                <tr key={load.key} className="border-b border-amber-50">
                  <td className="py-1 pr-3 font-semibold">{load.label}</td>
                  <td className="py-1 pr-3">{load.table}</td>
                  <td className="py-1 pr-3">{load.operation}</td>
                  <td className="py-1 pr-3">{load.permission}</td>
                  <td className={load.status === "loaded" ? "py-1 pr-3 font-semibold text-emerald-700" : "py-1 pr-3 font-semibold text-red-700"}>
                    {load.status}
                  </td>
                  <td className="py-1 pr-3">{load.error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {failedLoads.length ? <div className="mt-2 font-semibold text-red-700">{failedLoads.length} module load failure(s) detected.</div> : null}
      </div>
    </details>
  );
}

export default function AdminEntry() {
  return <AuthProvider><AdminApp /></AuthProvider>;
}

function AdminApp() {
  const auth = useAuth();
  const authOutletScopeKey = useMemo(
    () => `${auth.profile?.role_outlet_access_type ?? auth.profile?.role?.outlet_access_type ?? ""}|${(auth.profile?.role_outlet_ids ?? auth.profile?.roleOutletIds ?? []).join("|")}`,
    [auth.profile?.role?.outlet_access_type, auth.profile?.roleOutletIds, auth.profile?.role_outlet_access_type, auth.profile?.role_outlet_ids],
  );
  const initialRouteId = currentAdminLocation()?.routeId || "dashboard";
  const [activeRouteId, setActiveRouteId] = useState(
    salesPurchaseRoutes.some((route) => route.id === initialRouteId) ? initialRouteId : "dashboard",
  );
  const [networkLive, setNetworkLive] = useState(false);
  const [workspace, setWorkspace] = useState(() => {
    const routeWorkspace = workspaceForRoute(initialRouteId);
    if (routeWorkspace !== "restaurant") return routeWorkspace;
    try {
      const saved = localStorage.getItem("feedx.workspace");
      return ["restaurant", "factory", "crew", "guest_ai", "finance", "marketing", "hr"].includes(saved) ? saved : "restaurant";
    } catch {
      return "restaurant";
    }
  });
  const [store, setStore] = useState(() => {
    const cachedOutlets = loadCachedOutlets();
    return {
      ...operationsService.getBootstrapData(),
      allOutlets: cachedOutlets,
      outlets: cachedOutlets,
      suppliers: [],
      purchaseCategories: [],
      salesChannels: [],
      outletTaxConfigs: [],
      salesRecords: [],
      purchaseRecords: [],
      operatingExpenses: [],
    };
  });
  const [masterDataStatus, setMasterDataStatus] = useState({ loading: true, errors: [], loads: BOOTSTRAP_LOADS.map((load) => ({ ...load, status: "pending" })) });
  const { toasts, notify, dismiss } = useToasts();
  const [confirmRequest, setConfirmRequest] = useState(null);
  const accessibleRoutes = useMemo(() => filterRoutesByPermission(salesPurchaseRoutes, auth), [auth.permissions]);
  const availableWorkspaceOptions = useMemo(
    () => workspaceSwitcherOptions.filter((option) => routePermissionAllowed(auth, option.permission)),
    [auth.permissions],
  );
  const availableWorkspaceIds = useMemo(
    () => new Set(availableWorkspaceOptions.map((option) => option.id)),
    [availableWorkspaceOptions],
  );
  const workspaceSections = useMemo(() => getSidebarSections(workspace), [workspace]);
  const accessibleSections = useMemo(() => filterSectionsByPermission(workspaceSections, salesPurchaseRoutes, auth), [auth.permissions, workspaceSections]);
  const activeRoute = useMemo(
    () => accessibleRoutes.find((route) => route.id === activeRouteId) ?? accessibleRoutes[0] ?? salesPurchaseRoutes[0],
    [accessibleRoutes, activeRouteId],
  );
  const ActivePage = activeRoute.component;
  const factoryBootstrapOnly = workspaceForRoute(activeRouteId) === "factory";
  const effectiveStore = useMemo(() => {
    const allOutlets = store.allOutlets?.length ? store.allOutlets : store.outlets;
    const accessibleOutlets = getAccessibleOutlets(auth, allOutlets);
    return {
      ...store,
      allOutlets,
      outlets: accessibleOutlets,
    };
  }, [auth, store]);

  useEffect(() => {
    const canonicalUrl = canonicalAdminUrlForLegacyLocation(window.location);
    if (canonicalUrl) window.history.replaceState(null, "", canonicalUrl);
  }, []);

  useEffect(() => {
    const syncRouteFromHistory = () => {
      const legacyCanonicalUrl = canonicalAdminUrlForLegacyLocation(window.location);
      const routeId = currentAdminLocation()?.routeId;
      if (legacyCanonicalUrl) window.history.replaceState(null, "", legacyCanonicalUrl);
      if (salesPurchaseRoutes.some((route) => route.id === routeId)) setActiveRouteId(routeId);
    };
    window.addEventListener("popstate", syncRouteFromHistory);
    window.addEventListener("hashchange", syncRouteFromHistory);
    return () => { window.removeEventListener("popstate", syncRouteFromHistory); window.removeEventListener("hashchange", syncRouteFromHistory); };
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV || auth.contextLoading || auth.loading || !auth.profile) return;
    console.info("[FeedX outlet scope]", {
      role: auth.profile.role_name ?? auth.profile.role?.name ?? "unassigned",
      outletAccessType: auth.profile.role_outlet_access_type ?? auth.profile.role?.outlet_access_type ?? "selected",
      accessibleOutlets: effectiveStore.outlets.map((outlet) => ({ id: outlet.id, name: outlet.name })),
    });
  }, [auth.contextLoading, auth.loading, auth.profile, effectiveStore.outlets]);

  useEffect(() => {
    if (!auth.session || auth.passwordRecovery || auth.loading || auth.contextLoading) return undefined;
    let ignore = false;
    async function loadMasterData() {
      setMasterDataStatus({ loading: true, errors: [], loads: BOOTSTRAP_LOADS.map((load) => ({ ...load, status: "pending" })) });
      const errors = [];
      const loads = BOOTSTRAP_LOADS.map((load) => ({ ...load, status: factoryBootstrapOnly && load.key !== "outlets" ? "deferred" : "pending" }));
      const markLoad = (key, result, message) => {
        const index = loads.findIndex((load) => load.key === key);
        if (index === -1) return;
        loads[index] = { ...loads[index], status: result, error: message };
        if (import.meta.env.DEV) {
          console.info("[FeedX module load]", {
            ...loads[index],
            role: auth.profile?.role_name ?? null,
            permission_count: auth.permissions.length,
            permission_result: loads[index].permission.split(" OR ").some((permission) => auth.hasPermission(permission)),
          });
        }
      };
      let outlets = [];
      let suppliers = [];
      let purchaseCategories = [];
      let salesChannels = [];
      let outletTaxConfigs = [];
      let salesRecords = [];
      let purchaseRecords = [];
      let operatingExpenses = [];

      const { outlets: outletResult, suppliers: supplierResult, purchaseCategories: categoryResult, salesChannels: salesChannelResult, outletTaxConfigs: taxConfigResult, salesRecords: salesRecordResult, purchaseRecords: purchaseRecordResult, operatingExpenses: operatingExpenseResult } = await readAdminMasters({
        outlets: () => outletService.listActiveOutlets(),
        suppliers: () => supplierService.listSuppliers(),
        purchaseCategories: () => purchaseCategoryService.listPurchaseCategories(),
        salesChannels: () => salesChannelService.listSalesChannels(),
        outletTaxConfigs: () => outletTaxConfigService.listOutletTaxConfigs(),
        salesRecords: () => salesRecordService.listSalesRecords(),
        purchaseRecords: () => purchaseRecordService.listPurchaseRecords(),
        operatingExpenses: () => operatingExpenseService.listOperatingExpenses(),
      }, { factoryOnly: factoryBootstrapOnly });
      if (outletResult.status === "fulfilled") {
        outlets = outletResult.value;
        markLoad("outlets", "loaded");
      }
      else if (outletResult.status === "rejected") {
        console.error("Unable to load outlets", outletResult.reason);
        markLoad("outlets", "error", outletResult.reason?.message || "Unable to load outlets.");
        errors.push("Unable to load outlets. Please refresh.");
      }
      if (supplierResult.status === "fulfilled") {
        suppliers = supplierResult.value;
        markLoad("suppliers", "loaded");
      }
      else if (supplierResult.status === "rejected") {
        console.error("Unable to load suppliers", supplierResult.reason);
        markLoad("suppliers", "error", supplierResult.reason?.message || "Unable to load suppliers.");
        errors.push("Unable to load suppliers.");
      }
      if (categoryResult.status === "fulfilled") {
        purchaseCategories = categoryResult.value;
        markLoad("purchaseCategories", "loaded");
      }
      else if (categoryResult.status === "rejected") {
        console.error("Unable to load categories", categoryResult.reason);
        markLoad("purchaseCategories", "error", categoryResult.reason?.message || "Unable to load categories.");
        errors.push("Unable to load categories.");
      }
      if (salesChannelResult.status === "fulfilled") {
        salesChannels = normalizeSalesChannels(salesChannelResult.value);
        markLoad("salesChannels", "loaded");
      }
      else if (salesChannelResult.status === "rejected") {
        console.error("Unable to load sales channels", salesChannelResult.reason);
        markLoad("salesChannels", "error", salesChannelResult.reason?.message || "Unable to load sales channels.");
        errors.push("Unable to load sales channels.");
      }
      if (taxConfigResult.status === "fulfilled") {
        outletTaxConfigs = taxConfigResult.value;
        markLoad("outletTaxConfigs", "loaded");
      }
      else if (taxConfigResult.status === "rejected") {
        console.error("Unable to load tax settings", taxConfigResult.reason);
        markLoad("outletTaxConfigs", "error", taxConfigResult.reason?.message || "Unable to load tax settings.");
        errors.push("Unable to load tax settings.");
      }
      if (salesRecordResult.status === "fulfilled") {
        salesRecords = salesRecordResult.value;
        markLoad("salesRecords", "loaded");
      }
      else if (salesRecordResult.status === "rejected") {
        console.error("Unable to load sales records", salesRecordResult.reason);
        markLoad("salesRecords", "error", salesRecordResult.reason?.message || "Unable to load sales records.");
        errors.push("Unable to load sales records.");
      }
      if (purchaseRecordResult.status === "fulfilled") {
        purchaseRecords = purchaseRecordResult.value;
        markLoad("purchaseRecords", "loaded");
      }
      else if (purchaseRecordResult.status === "rejected") {
        console.error("Unable to load purchase records", purchaseRecordResult.reason);
        markLoad("purchaseRecords", "error", purchaseRecordResult.reason?.message || "Unable to load purchase records.");
        errors.push("Unable to load purchase records.");
      }
      if (operatingExpenseResult.status === "fulfilled") {
        operatingExpenses = operatingExpenseResult.value;
        markLoad("operatingExpenses", "loaded");
      }
      else if (operatingExpenseResult.status === "rejected") {
        console.error("Unable to load operating expenses", operatingExpenseResult.reason);
        markLoad("operatingExpenses", "error", operatingExpenseResult.reason?.message || "Unable to load operating expenses.");
        errors.push("Unable to load operating expenses.");
      }

      if (!ignore) {
        const scopedOutlets = getAccessibleOutlets(auth, outlets);
        cacheOutlets(outlets);
        setStore((current) => ({
          ...current,
          ...(outletResult.status === "fulfilled" ? { allOutlets: outlets, outlets: scopedOutlets } : {}),
          ...(taxConfigResult.status === "fulfilled" ? { outletTaxConfigs: filterOutletScopedRows(auth, outletTaxConfigs) } : {}),
          ...(categoryResult.status === "fulfilled" ? { purchaseCategories } : {}),
          ...(supplierResult.status === "fulfilled"
            ? { suppliers: filterSuppliersByOutlets(auth, normalizeSuppliers(suppliers, purchaseCategories.length ? purchaseCategories : current.purchaseCategories), scopedOutlets) }
            : {}),
          ...(salesChannelResult.status === "fulfilled" ? { salesChannels } : {}),
          ...(salesRecordResult.status === "fulfilled" ? { salesRecords: filterOutletScopedRows(auth, salesRecords) } : {}),
          ...(purchaseRecordResult.status === "fulfilled" ? { purchaseRecords: filterOutletScopedRows(auth, purchaseRecords) } : {}),
          ...(operatingExpenseResult.status === "fulfilled" ? { operatingExpenses: filterOutletScopedRows(auth, operatingExpenses) } : {}),
        }));
        setMasterDataStatus({ loading: false, errors, loads });
      }
    }
    loadMasterData();
    return () => {
      ignore = true;
    };
  }, [
    auth.contextLoading,
    auth.isProtectedRole,
    auth.loading,
    auth.passwordRecovery,
    auth.permissions.length,
    auth.profile?.id,
    auth.profile?.role_name,
    auth.user?.id,
    authOutletScopeKey,
    factoryBootstrapOnly,
  ]);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const logTabEvent = (event) => {
      console.info("[TabFocusRefreshDebug]", {
        event,
        routeBefore: activeRouteId,
        didReload: false,
        didRefetch: false,
        errorSource: "",
      });
    };
    const onFocus = () => logTabEvent("focus");
    const onVisibilityChange = () => logTabEvent(document.hidden ? "visibility_hidden" : "visibility_visible");
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [activeRouteId]);

  useEffect(() => {
    if (!auth.session || auth.loading || auth.contextLoading || !accessibleRoutes.length) return;
    if (!accessibleRoutes.some((route) => route.id === activeRouteId)) {
      navigate(accessibleRoutes[0].id);
    }
  }, [accessibleRoutes, activeRouteId, auth.contextLoading, auth.loading, auth.session]);

  useEffect(() => {
    if (getAdminRouteDefinition(activeRouteId)?.ownership.domain === "system") return;
    const nextWorkspace = workspaceForRoute(activeRouteId);
    if (nextWorkspace !== workspace) setWorkspace(nextWorkspace);
  }, [activeRouteId, workspace]);

  useEffect(() => {
    try {
      localStorage.setItem("feedx.workspace", workspace);
    } catch {
      // Workspace selection is a local navigation preference only.
    }
  }, [workspace]);

  useEffect(() => {
    if (auth.loading || auth.contextLoading || availableWorkspaceIds.has(workspace)) return;
    const fallback = availableWorkspaceOptions[0]?.id ?? "restaurant";
    setWorkspace(fallback);
    const fallbackSections = filterSectionsByPermission(getSidebarSections(fallback), salesPurchaseRoutes, auth);
    const firstRoute = fallbackSections.flatMap((section) => section.items).find((item) => item.type !== "label");
    if (firstRoute) navigate(firstRoute.id);
  }, [auth.contextLoading, auth.loading, auth.permissions, availableWorkspaceIds, availableWorkspaceOptions, workspace]);

  function navigate(routeId) {
    const canonicalId = canonicalRouteId(routeId);
    if (["operations_network", "ai_assistant"].includes(canonicalId) && !["operations_network", "ai_assistant"].includes(activeRouteId)) {
      const previous = currentAdminLocation();
      try { sessionStorage.setItem("feedx.network.return", JSON.stringify({ definitionId: previous?.definitionId, routeId: previous?.routeId, params: previous?.params, query: previous?.query })); } catch { /* Navigation still works without saved preferences. */ }
    }
    setActiveRouteId(canonicalId);
    navigateAdminRoute(canonicalId);
  }

  function returnFromNetwork() {
    let previous;
    try { previous = JSON.parse(sessionStorage.getItem("feedx.network.return") || "null"); } catch { /* Fall back to an accessible workspace page. */ }
    if (!["operations_network", "ai_assistant"].includes(previous?.routeId) && accessibleRoutes.some(route => route.id === previous?.routeId)) {
      setActiveRouteId(previous.routeId);
      navigateAdminRoute(previous.definitionId || previous.routeId, previous.params || {}, previous.query || {});
      return;
    }
    const fallback = accessibleSections.flatMap(section => section.items).find(item => item.type !== "label");
    navigate(fallback?.id || accessibleRoutes.find(route => !["operations_network", "ai_assistant"].includes(route.id))?.id || "operations_network");
  }

  function handleWorkspaceChange(nextWorkspace) {
    if (!availableWorkspaceIds.has(nextWorkspace)) return;
    setWorkspace(nextWorkspace);
    const sections = getSidebarSections(nextWorkspace);
    const permittedSections = filterSectionsByPermission(sections, salesPurchaseRoutes, auth);
    const firstRoute = permittedSections.flatMap((section) => section.items).find((item) => item.type !== "label");
    if (firstRoute) navigate(firstRoute.id);
  }

  function confirm(options) {
    return new Promise((resolve) => {
      setConfirmRequest({ ...options, resolve });
    });
  }

  const ui = { notify, confirm, navigate, returnFromNetwork, setNetworkLive, networkRoutes: accessibleRoutes, networkWorkspace: workspace };

  if (isPublicProductFeedbackRoute()) {
    return <FactoryProductFeedbackPublic />;
  }

  if (isPublicFeedbackRoute()) {
    return <CrewGuestFeedback />;
  }

  if (auth.loading || auth.contextLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-app-bg px-4">
        <div className="card p-6 text-sm font-semibold text-text-secondary">Loading Smart Operations Workspace...</div>
      </div>
    );
  }

  if (auth.passwordRecovery) {
    return <SetNewPasswordPage />;
  }

  if (!auth.session) {
    return <LoginPage />;
  }

  if (auth.error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-app-bg px-4">
        <div className="card max-w-md border-amber-200 bg-amber-50 p-6 text-center">
          <div className="text-sm font-bold uppercase tracking-wide text-amber-700">Access Error</div>
          <h1 className="mt-2 text-xl font-semibold text-text-primary">Unable to load your access permissions</h1>
          <p className="mt-2 text-sm text-text-secondary">{auth.error || "Please contact admin."}</p>
          <button className="btn-secondary mt-4" type="button" onClick={auth.signOut}>Back to Login</button>
        </div>
      </div>
    );
  }

  if (!accessibleRoutes.length) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-app-bg px-4">
        <div className="card max-w-md border-amber-200 bg-amber-50 p-6 text-center">
          <div className="text-sm font-bold uppercase tracking-wide text-amber-700">No Access</div>
          <h1 className="mt-2 text-xl font-semibold text-text-primary">No modules are available for your role</h1>
          <p className="mt-2 text-sm text-text-secondary">Please contact admin to review your role permissions.</p>
          <button className="btn-secondary mt-4" type="button" onClick={auth.signOut}>Back to Login</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <AppShell
        activeRoute={activeRoute}
        activeRouteId={activeRouteId}
        networkLive={networkLive}
        sections={accessibleSections}
        workspace={workspace}
        workspaceOptions={availableWorkspaceOptions}
        onWorkspaceChange={handleWorkspaceChange}
        onNavigate={navigate}
        store={effectiveStore}
        auth={auth}
        onLogout={auth.signOut}
        onNotify={notify}
      >
        {masterDataStatus.errors.length ? (
          <div className="card mb-4 border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">
            <div>Some data could not be loaded. Available modules will continue using the data that loaded successfully.</div>
            <div className="mt-2 space-y-1 text-xs">
              {masterDataStatus.errors.map((error) => <div key={error}>{error}</div>)}
            </div>
          </div>
        ) : null}
        <RbacDiagnosticsPanel auth={auth} loads={masterDataStatus.loads} />
        <CrewAdminOutletProvider outlets={effectiveStore.outlets}>
          <AdminRouteBoundary routeKey={activeRouteId} label={activeRoute.label}>
            {activeRoute.analysisOverview && activeRoute.id === activeRouteId && (
              <AnalyzeWithAI key={activeRouteId} auth={auth} moduleId={activeRoute.id}
                context={{Source:[activeRoute.eyebrow,activeRoute.label].filter(Boolean).join(" / "), Workspace:workspaceForRoute(activeRouteId), Scope:"Authorized overview", Period:"Specify in your question"}}
                objective={`What needs attention in ${activeRoute.eyebrow} / ${activeRoute.label}? Show the strongest evidence, uncertainty and next steps.`} />
            )}
            {workspaceForRoute(activeRouteId) === "guest_ai" ? (
              <GuestAiDeviceRuntimeProvider><ActivePage store={effectiveStore} setStore={setStore} ui={ui} auth={auth} masterDataStatus={masterDataStatus} {...(activeRoute.props ?? {})} /></GuestAiDeviceRuntimeProvider>
            ) : workspaceForRoute(activeRouteId) === "marketing" ? <MarketingAccessBoundary userId={auth.user?.id} onAccessChanged={auth.refreshContext}><ActivePage store={effectiveStore} setStore={setStore} ui={ui} auth={auth} masterDataStatus={masterDataStatus} {...(activeRoute.props ?? {})} /></MarketingAccessBoundary> : <ActivePage store={effectiveStore} setStore={setStore} ui={ui} auth={auth} masterDataStatus={masterDataStatus} {...(activeRoute.props ?? {})} />}
          </AdminRouteBoundary>
        </CrewAdminOutletProvider>
      </AppShell>
      <ToastViewport
        toasts={toasts}
        onDismiss={dismiss}
      />
      <ConfirmDialog
        request={confirmRequest}
        onCancel={() => {
          confirmRequest?.resolve(false);
          setConfirmRequest(null);
        }}
        onConfirm={() => {
          confirmRequest?.resolve(true);
          setConfirmRequest(null);
        }}
      />
    </>
  );
}
