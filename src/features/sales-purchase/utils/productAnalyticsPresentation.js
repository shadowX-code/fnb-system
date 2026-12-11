import { normalizeProductName } from "../../../../supabase/functions/_shared/productAnalyticsModel.js";

const staffLabel = /^(?:(?:员工餐|員工餐)\s*)?(?:staff meals?|employee meals?|makanan staf)(?:\s*(?:\([^)]*\)|员工餐|員工餐))*$/u;
const staffCategory = /^(?:员工餐|員工餐)$/u;
const feeLabel = /^(?:fees?|service charges?|service fees?|delivery fees?|packaging fees?|processing fees?|bag fees?|surcharges?|服务费|服務費|包装费|包裝費|配送费|配送費)$/u;

export function productEntryKind({ category_name, product_name, quantity, nett_sales }) {
  const category = normalizeProductName(category_name);
  const product = normalizeProductName(product_name);
  if (staffLabel.test(category) || staffCategory.test(category) || staffLabel.test(product) || staffCategory.test(product)) return "staff";
  if (feeLabel.test(category) || feeLabel.test(product)) return "fees";
  return quantity > 0 && nett_sales === 0 ? "zero" : "menu";
}

export function productMatrixThresholds(products) {
  const { units, sales } = products.reduce((totals, row) => ({
    units: totals.units + row.quantity,
    sales: totals.sales + row.nett_sales,
  }), { units: 0, sales: 0 });
  return { units: units / (products.length || 1), sales: sales / (products.length || 1) };
}

export function productMatrixBand(product, thresholds) {
  const units = product.quantity >= thresholds.units;
  const sales = product.nett_sales >= thresholds.sales;
  if (sales) return units ? { label: "Higher units · Higher net sales", tone: "success" } : { label: "Lower units · Higher net sales", tone: "info" };
  return units ? { label: "Higher units · Lower net sales", tone: "warning" } : { label: "Lower units · Lower net sales", tone: "neutral" };
}

export const reportCurrency = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
