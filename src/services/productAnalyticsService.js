import {mapProductItem as mapItem} from '../../supabase/functions/_shared/productAnalyticsModel.js';
import { supabase } from "../lib/supabase";
import { throwSupabaseError } from "./supabaseError";
import { readCompleteInventoryRows } from "./inventoryCompleteRead.js";

const reportFields = "id,outlet_id,report_month,report_year,file_name,uploaded_by,uploaded_at,status,total_net_sales,total_quantity,total_discount,raw_metadata";
const itemFields = "id,report_id,outlet_id,category_name,product_name,variant_name,quantity,gross_sales,discount,sst,service_charge,nett_sales,created_at";

function mapReport(row) {
  return {
    id: row.id,
    report_id: row.report_id,
    outlet_id: row.outlet_id,
    report_month: Number(row.report_month),
    report_year: Number(row.report_year),
    file_name: row.file_name,
    uploaded_by: row.uploaded_by,
    uploaded_at: row.uploaded_at,
    status: row.status,
    total_net_sales: Number(row.total_net_sales ?? 0),
    total_quantity: Number(row.total_quantity ?? 0),
    total_discount: Number(row.total_discount ?? 0),
    raw_metadata: row.raw_metadata ?? {},
  };
}

function lifecycleRequestId(value) {
  if (value) return value;
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `product-report-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export const productAnalyticsService = {
  async listCompleteReports({ outletIds = [], periods } = {}) {
    if (!outletIds.length) return [];
    const filters = { outlet_id: outletIds };
    if (periods?.length) {
      filters.report_month = [...new Set(periods.map(({ month }) => month))];
      filters.report_year = [...new Set(periods.map(({ year }) => year))];
    }
    const result = await readCompleteInventoryRows("product_sales_reports", {
      select: reportFields, in: filters, order: "uploaded_at", ascending: false,
    });
    const reports = result.data.map(mapReport);
    return periods?.length
      ? reports.filter((row) => periods.some(({ year, month }) => row.report_year === year && row.report_month === month))
      : reports;
  },
  async listCompleteItemsByReportIds(reportIds = []) {
    if (!reportIds.length) return [];
    // Exact counts over a whole year can time out under RLS. Keep each read
    // indexed by one report, including reports larger than a page, and bound
    // concurrency so yearly/current/comparison reads do not flood the API.
    const reportScope = [...new Set(reportIds)];
    const rows = [];
    const seen = new Set();
    for (let i = 0; i < reportScope.length; i += 3) {
      const batch = reportScope.slice(i, i + 3);
      const results = await Promise.all(batch.map(reportId => readCompleteInventoryRows("product_sales_items", {
        select: itemFields, eq: {report_id: reportId}, order: "nett_sales", ascending: false,
      })));
      results.forEach((result, index) => {
        for (const row of result.data) {
          if (row.report_id !== batch[index] || seen.has(row.id)) {
            throw Object.assign(new Error("product_sales_items: invalid or overlapping report scope. Refresh to retry."), { readState: "incomplete" });
          }
          seen.add(row.id);
          rows.push(mapItem(row));
        }
      });
    }
    return rows.sort((a, b) => b.nett_sales - a.nett_sales || a.id.localeCompare(b.id));
  },
  async listReports({ outletIds = [] } = {}) {
    let query = supabase
      .from("product_sales_reports")
      .select(reportFields)
      .order("report_year", { ascending: false })
      .order("report_month", { ascending: false })
      .order("uploaded_at", { ascending: false });
    if (outletIds.length) query = query.in("outlet_id", outletIds);
    const { data, error } = await query;
    throwSupabaseError("product_sales_reports.list", error);
    return (data ?? []).map(mapReport);
  },

  async listItemsByReportIds(reportIds = []) {
    if (!reportIds.length) return [];
    const { data, error } = await supabase
      .from("product_sales_items")
      .select(itemFields)
      .in("report_id", reportIds)
      .order("nett_sales", { ascending: false });
    throwSupabaseError("product_sales_items.list_by_reports", error);
    return (data ?? []).map(mapItem);
  },

  async findReport(outletId, month, year) {
    const { data, error } = await supabase
      .from("product_sales_reports")
      .select(reportFields)
      .eq("outlet_id", outletId)
      .eq("report_month", month)
      .eq("report_year", year)
      .maybeSingle();
    throwSupabaseError("product_sales_reports.find", error);
    return data ? mapReport(data) : null;
  },

  async replaceReport({ outletId, month, year, fileName, items, existingReportId = null, metadata = {}, requestId: suppliedRequestId }) {
    const requestId = lifecycleRequestId(suppliedRequestId);
    const rows = items.map((item) => ({
      category_name: item.category_name,
      product_name: item.product_name,
      variant_name: item.variant_name || null,
      quantity: item.quantity,
      gross_sales: Number(item.gross_sales || 0),
      discount: Number(item.discount || 0),
      sst: Number(item.sst || 0),
      service_charge: Number(item.service_charge || 0),
      nett_sales: item.nett_sales,
    }));
    const operation = existingReportId ? "replace" : "new";
    const { data, error } = await supabase.rpc("product_analytics_save_report", {
      p_request_id: requestId,
      p_operation: operation,
      p_payload: {
        outlet_id: outletId,
        report_month: month,
        report_year: year,
        file_name: fileName,
        ...(existingReportId ? { existing_report_id: existingReportId } : {}),
        raw_metadata: metadata,
      },
      p_items: rows,
    });
    throwSupabaseError("product_analytics.save_report", error);
    const report = data?.report ?? data;

    return mapReport(report);
  },

  async deleteReport(report) {
    const { data, error } = await supabase.rpc("product_analytics_delete_report", { p_report_id: report.id });
    throwSupabaseError("product_analytics.delete_report", error);
    return data;
  },
};
