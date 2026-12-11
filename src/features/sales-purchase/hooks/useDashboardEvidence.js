import { useEffect, useState } from "react";
import { assetTrackingService } from "../../../services/assetTrackingService.js";
import { dutyRosterService } from "../../../services/dutyRosterService.js";
import { productAnalyticsService } from "../../../services/productAnalyticsService.js";
import { getPreviousPeriod } from "../utils/analytics.js";

const pad = (part) => String(part).padStart(2, "0");

async function readRosters(outletIds, year, month) {
  const prefix = `${year}-${pad(month)}-`;
  const end = new Date(year, month, 0).getDate();
  const results = await Promise.allSettled(outletIds.map(async (outletId) => ({
    outletId,
    rows: await dutyRosterService.listDutyRosters(outletId, prefix + "01", prefix + pad(end)),
  })));
  return new Map(results.flatMap((result) => result.status === "fulfilled"
    ? [[result.value.outletId, result.value.rows.filter((row) => row.outlet_id === result.value.outletId)]]
    : []));
}

async function readProducts(outletIds, year, month) {
  const current = { year, month };
  const previous = getPreviousPeriod(month, year);
  const reports = await productAnalyticsService.listCompleteReports({ outletIds, periods: [current, previous] });
  const completed = reports.filter((report) => report.status === "completed" && outletIds.includes(report.outlet_id));
  const items = await productAnalyticsService.listCompleteItemsByReportIds(completed.map(({ id }) => id));
  const forPeriod = (period) => completed.filter((row) => row.report_year === period.year && row.report_month === period.month);
  return { current: forPeriod(current), previous: forPeriod(previous), items };
}

const readAssets = (outletIds) => assetTrackingService.readOperationalEvidence(outletIds);

function useScopedEvidence(read, key) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!key) return undefined;
    let current = true;
    read(...JSON.parse(key)).then(
      (data) => { if (current) setResult({ key, state: "ready", data }); },
      () => { if (current) setResult({ key, state: "error" }); },
    );
    return () => { current = false; };
  }, [key, read]);
  if (!key) return { state: "unavailable" };
  return result?.key === key ? result : { state: "loading" };
}

export function useDashboardEvidence({ outletIds, year, month, assets, roster, products, actor }) {
  const scope = outletIds.length ? outletIds : null;
  return {
    assets: useScopedEvidence(readAssets, scope && assets ? JSON.stringify([scope, actor]) : null),
    roster: useScopedEvidence(readRosters, scope && roster ? JSON.stringify([scope, year, month, actor]) : null),
    products: useScopedEvidence(readProducts, scope && products ? JSON.stringify([scope, year, month, actor]) : null),
  };
}
