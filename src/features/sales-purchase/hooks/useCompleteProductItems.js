import { useEffect, useState } from "react";
import { productAnalyticsService } from "../../../services/productAnalyticsService.js";

// Scope changes invalidate the previous result before the next effect starts.
export function useCompleteProductItems(reportIds, version) {
  const key = [...new Set(reportIds)].sort().join("|");
  const [read, setRead] = useState({ key: null, version: null, data: [], error: null });
  useEffect(() => {
    let cancelled = false;
    setRead({ key: null, version: null, data: [], error: null });
    productAnalyticsService.listCompleteItemsByReportIds(key ? key.split("|") : [])
      .then((data) => {
        if (!cancelled) setRead({ key, version, data, error: null });
      })
      .catch((error) => {
        if (!cancelled) setRead({ key, version, data: [], error: error.message || "Product sales could not be loaded completely." });
      });
    return () => { cancelled = true; };
  }, [key, version]);
  const settled = read.key === key && read.version === version;
  return { data: settled ? read.data : [], loading: !settled, error: settled ? read.error : null };
}

const emptyReports = Object.freeze([]);

export function useProductAnalyticsReports({ activeOutlets, outletId, year, month, comparePeriod, actorId }) {
  const [revision, setRevision] = useState(0);
  const [header, setHeader] = useState(null);
  const allOutletIds = activeOutlets.map(({ id }) => id).sort();
  const key = JSON.stringify([actorId, revision, allOutletIds]);

  useEffect(() => {
    let current = true;
    const [, , ids] = JSON.parse(key);
    productAnalyticsService.listCompleteReports({ outletIds: ids }).then(
      (reports) => { if (current) setHeader({ key, reports, error: null }); },
      (error) => {
        if (current) setHeader({ key, reports: emptyReports, error: error.message || "Product reports could not be loaded completely." });
      },
    );
    return () => { current = false; };
  }, [key]);

  const headerReady = header?.key === key;
  const reports = headerReady ? header.reports : emptyReports;
  const outletIds = outletId === "all" ? allOutletIds : allOutletIds.filter((id) => id === outletId);
  const completed = reports.filter((report) => report.status === "completed" && outletIds.includes(report.outlet_id));
  const yearReports = completed.filter((report) => report.report_year === year);
  const currentReports = yearReports.filter((report) => report.report_month === month);
  const compareReports = comparePeriod
    ? completed.filter((report) => report.report_year === comparePeriod.year && report.report_month === comparePeriod.month)
    : [];

  // The selected month belongs to the yearly set. Only the comparison can
  // add report IDs outside it, when the selected month crosses a year.
  const expectedOutlets = new Map([...yearReports, ...compareReports].map(({ id, outlet_id }) => [id, outlet_id]));
  const itemRead = useCompleteProductItems([...expectedOutlets.keys()], headerReady ? header : key);
  const wrongOutlet = itemRead.data.some(({ report_id, outlet_id }) => expectedOutlets.get(report_id) !== outlet_id);
  const analyticsError = (headerReady && header.error) || itemRead.error || (wrongOutlet && "Product report outlet evidence does not match.");
  const analyticsReady = headerReady && !itemRead.loading && !analyticsError;

  return {
    reports, currentReports, compareReports, yearReports, outletIds,
    items: analyticsReady ? itemRead.data : [],
    analyticsError, analyticsReady,
    refreshReports: () => setRevision((value) => value + 1),
  };
}
