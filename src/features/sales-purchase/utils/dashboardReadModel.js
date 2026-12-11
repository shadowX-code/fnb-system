import {
  buildAlerts, getPreviousPeriod, purchaseRatio, recordedMonthlyFinance,
  recordedPercentageChange, sortAlerts,
} from "./analytics.js";
import {
  isAssetOperational, isAssetMissing, needsAssetAttention, buildAssetOperationalKpis, isDraftInspection, isMaintenanceOverdue,
} from "./assetReadModel.js";
import { aggregateItems, productKey, rankProducts } from "../../../../supabase/functions/_shared/productAnalyticsModel.js";

const dateFormat = new Intl.DateTimeFormat("en-MY", { month: "long", year: "numeric" });
export const periodLabel = ({ year, month }) => dateFormat.format(new Date(year, month - 1, 1));

export function dashboardInputState(status, ...keys) {
  if (status?.loading) return "loading";
  return keys.some((key) => status?.loads?.find((load) => load.key === key)?.status === "error") ? "error" : "ready";
}

function byOutlet(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.outlet_id)) grouped.set(row.outlet_id, []);
    grouped.get(row.outlet_id).push(row);
  }
  return grouped;
}

function sumRecorded(rows, field) {
  const values = rows.map((row) => row[field]).filter(Number.isFinite);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
}

function rollup(rows) {
  const salesRows = rows.filter((row) => row.netSales !== null);
  const purchaseRows = rows.filter((row) => row.totalPurchase !== null);
  const matched = salesRows.filter((row) => row.totalPurchase !== null);
  return {
    netSales: sumRecorded(salesRows, "netSales"),
    totalPurchase: sumRecorded(purchaseRows, "totalPurchase"),
    salesCoverage: salesRows.length,
    purchaseCoverage: purchaseRows.length,
    matchedCoverage: matched.length,
    purchaseRatio: purchaseRatio(sumRecorded(matched, "netSales"), sumRecorded(matched, "totalPurchase")),
    grossProfit: sumRecorded(matched, "grossProfitEstimate"),
  };
}

export function projectDashboardFinance({ outlets, store, year, month, salesReady, purchasesReady, alertsReady }) {
  const salesByOutlet = byOutlet(salesReady ? store.salesRecords : []);
  const purchaseByOutlet = byOutlet(purchasesReady ? store.purchaseRecords : []);
  const periods = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(year, month - 12 + index, 1);
    return { year: date.getFullYear(), month: date.getMonth() + 1 };
  });
  const current = { year, month };
  const previous = getPreviousPeriod(month, year);
  const outletRows = outlets.map((outlet) => {
    const source = {
      outletId: outlet.id, salesRecords: salesByOutlet.get(outlet.id) ?? [],
      purchaseRecords: purchaseByOutlet.get(outlet.id) ?? [], salesChannels: store.salesChannels,
      suppliers: store.suppliers ?? [], outletTaxConfigs: store.outletTaxConfigs,
    };
    const months = periods.map((period) => recordedMonthlyFinance({ ...source, ...period }));
    const latest = months.at(-1);
    const prior = months.at(-2);
    return {
      outlet, months, ...latest, prior,
      salesChange: recordedPercentageChange(latest.netSales, prior.netSales),
      alerts: alertsReady ? buildAlerts({ ...source, ...current }) : [],
    };
  });
  const trend = periods.map((period, index) => ({ ...period, ...rollup(outletRows.map((row) => row.months[index])) }));
  const totals = trend.at(-1);
  const prior = trend.at(-2);
  // Comparing different outlet sets can create artificial movement.
  const change = (field) => outletRows.every((row) => (row[field] === null) === (row.prior[field] === null))
    ? recordedPercentageChange(totals[field], prior[field])
    : null;
  return {
    outletRows, trend, totals, previous,
    salesChange: change("netSales"), purchaseChange: change("totalPurchase"),
    alerts: sortAlerts(outletRows.flatMap((row) => row.alerts)),
  };
}

const nonWorkingShifts = new Set(["OFF", "AL", "MC", "LEAVE", "ANNUAL_LEAVE", "MEDICAL"]);
function isWorkingShift({ template }) {
  const code = (template?.code || template?.name || "").trim().toUpperCase().replace(/\s+/g, "_");
  return !nonWorkingShifts.has(code) && !["off", "leave", "medical"].includes(template?.shift_type?.toLowerCase());
}

export function projectDashboardOperations(outletRows, evidence) {
  const assets = evidence.assets.data;
  const assetsByOutlet = byOutlet(assets?.assets ?? []);
  const rosters = evidence.roster.data;
  const overdueByOutlet = byOutlet((assets?.maintenance ?? []).filter((record) => isMaintenanceOverdue(record)));
  const draftsByOutlet = byOutlet((assets?.inspections ?? []).filter(isDraftInspection));
  const rows = outletRows.map((row) => {
    const outletAssets = (assetsByOutlet.get(row.outlet.id) ?? []).filter(isAssetOperational);
    const working = rosters?.get(row.outlet.id)?.filter(isWorkingShift);
    const staffing = !working ? null : !working.length ? "No roster"
      : working.some(({ status }) => !["published", "locked"].includes(status)) ? "Draft shifts" : "Published";
    const overdue = overdueByOutlet.get(row.outlet.id)?.some(({ asset_id }) => outletAssets.some(({ id }) => id === asset_id));
    const critical = overdue || outletAssets.some((asset) => asset.condition === "damaged" || isAssetMissing(asset))
      || row.alerts.some(({ priority }) => priority === "critical" || priority === "high");
    const attention = row.alerts.length > 0 || draftsByOutlet.has(row.outlet.id) || outletAssets.some(needsAssetAttention)
      || (staffing !== null && staffing !== "Published");
    const financeStatus = row.netSales === null ? "Sales missing"
      : row.totalPurchase === null ? "Purchases missing"
      : row.cogsMargin === null ? "Ratio unavailable" : null;
    const status = critical ? "Priority" : attention ? "Review"
      : financeStatus ? "Incomplete" : !working || !assets ? "Limited coverage" : "No issues found";
    return { ...row, status, financeStatus, staffing };
  });
  const assetCounts = assets ? buildAssetOperationalKpis({
    assets: assets.assets, maintenanceRecords: assets.maintenance, inspections: assets.inspections,
  }) : null;
  const loadedRosters = rosters?.size ?? 0;
  const operations = [
    { key: "maintenance", group: "maintenance", label: "Maintenance overdue", count: assetCounts?.overdueMaintenance, route: "asset_tracking", priority: "high" },
    { key: "damaged", group: "assets", label: "Damaged assets", count: assets?.assets.filter((asset) => isAssetOperational(asset) && asset.condition === "damaged").length, route: "asset_tracking", priority: "high" },
    { key: "missing", group: "assets", label: "Missing assets", count: assetCounts?.missingAssets, route: "asset_tracking", priority: "high" },
    { key: "repairs", group: "maintenance", label: "Assets under maintenance", count: assetCounts?.underMaintenance, route: "asset_tracking", priority: "medium" },
    { key: "inspections", group: "assets", label: "Draft inspections", count: assets?.inspections.filter(isDraftInspection).length, route: "asset_tracking", priority: "medium" },
    { key: "low", group: "assets", label: "Low quantity assets", count: assetCounts?.lowQuantity, route: "asset_tracking", priority: "medium" },
    { key: "roster", group: "workforce", label: "Outlets with unpublished rosters", count: loadedRosters ? rows.filter(({ staffing }) => staffing && staffing !== "Published").length : null, route: "crew_roster", priority: "medium" },
    { key: "scheduled", group: "maintenance", label: "Scheduled maintenance", count: assetCounts?.scheduledMaintenance, route: "asset_tracking" },
  ];
  return { rows, operations, loadedRosters };
}

export const productSignalMinimums = { netSales: 100, quantity: 5 };
const roundedSales = (value) => Math.round(value * 100) / 100;
const hasSales = ({ nett_sales, quantity }) => roundedSales(nett_sales) > 0 && quantity > 0;
const lowSales = ({ nett_sales, quantity }) => roundedSales(nett_sales) < productSignalMinimums.netSales || quantity < productSignalMinimums.quantity;

function outletsByProduct(entries) {
  const byProduct = new Map();
  for (const { item, outlet } of entries) {
    const key = productKey(item);
    if (!byProduct.has(key)) byProduct.set(key, new Set());
    byProduct.get(key).add(outlet);
  }
  return byProduct;
}

export function projectProductSignals({ current, previous, items }, scopeCount) {
  const entriesFor = (reports) => {
    const outletsByReport = new Map(reports.map(({ id, outlet_id }) => [id, outlet_id]));
    return items.flatMap((item) => outletsByReport.has(item.report_id) && item.product_name?.trim()
      ? [{ item, outlet: outletsByReport.get(item.report_id) }] : []);
  };
  const currentEntries = entriesFor(current);
  const previousEntries = entriesFor(previous);
  const currentReports = new Set(current.map(({ outlet_id }) => outlet_id));
  const previousReports = new Set(previous.map(({ outlet_id }) => outlet_id));
  const shared = new Set([...currentReports].filter((outlet) => previousReports.has(outlet)));
  const currentOutlets = outletsByProduct(currentEntries);
  const previousOutlets = outletsByProduct(previousEntries);
  const aggregate = (entries) => aggregateItems(entries.map(({ item }) => item)).products;
  const products = aggregate(currentEntries);
  // A product missing at a reporting outlet has no comparable observation there.
  const matched = (entries, otherOutlets) => entries.filter(({ item, outlet }) =>
    shared.has(outlet) && otherOutlets.get(productKey(item))?.has(outlet));
  const matchedCurrent = matched(currentEntries, previousOutlets);
  const matchedOutlets = outletsByProduct(matchedCurrent);
  const prior = new Map(aggregate(matched(previousEntries, currentOutlets)).map((item) => [item.key, item]));
  const comparable = aggregate(matchedCurrent).map((item) => ({
    ...item, prior: prior.get(item.key), outlets: matchedOutlets.get(item.key).size,
  }));
  const top = rankProducts(products.filter(hasSales))[0];
  const growth = comparable.filter((item) => hasSales(item) && !lowSales(item.prior))
    .map((item) => ({ ...item, gain: roundedSales(item.nett_sales - item.prior.nett_sales) }))
    .filter(({ gain }) => gain > 0)
    .sort((a, b) => b.gain - a.gain || a.key.localeCompare(b.key))[0];
  return {
    coverage: `${currentReports.size}/${scopeCount} outlets reported`,
    comparisonCoverage: `${shared.size}/${scopeCount} outlets reported both months`,
    reported: currentReports.size,
    comparableOutlets: shared.size,
    top: top && {
      ...top,
      prior: matchedOutlets.get(top.key)?.size === currentOutlets.get(top.key).size ? prior.get(top.key) : undefined,
      outlets: currentOutlets.get(top.key).size,
    },
    growth,
    review: comparable.filter((item) => hasSales(item) && hasSales(item.prior) && lowSales(item) && lowSales(item.prior))
      .sort((a, b) => a.quantity - b.quantity || a.nett_sales - b.nett_sales || a.key.localeCompare(b.key))[0],
    zeroRevenue: products.filter(({ quantity, nett_sales }) => quantity > 0 && roundedSales(nett_sales) === 0).length,
  };
}
