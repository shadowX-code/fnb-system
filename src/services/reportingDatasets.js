import { monthlyFinancialDataset, emptyFinancials, numberOrNull } from '../../supabase/functions/_shared/finance/monthlyReporting.js';
export { monthlyFinancialDataset };
export { buildYearlyFinancialDataset } from "../../supabase/functions/_shared/finance/monthlyReporting.js";

export function buildMonthlyReportingDataset({ financialContract, productContract }) {
  const financial = monthlyFinancialDataset(financialContract);
  return {
    reportType: "monthly",
    outlet: financial.outlet,
    period: financial.period,
    financials: financial.financials,
    financialCompleteness: financial.financialCompleteness,
    topProducts: productContract?.top_products ?? [],
    lowestProducts: productContract?.lowest_products ?? [],
    categoryContributions: productContract?.category_contributions ?? [],
    productDataStatus: productContract?.product_data_status ?? "unavailable",
    totalProductSalesRevenue: numberOrNull(productContract?.total_product_sales_revenue),
  };
}

export { emptyFinancials };
