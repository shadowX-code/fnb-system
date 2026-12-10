import { supabase } from "../lib/supabase";
import { throwSupabaseError } from "./supabaseError";

export function isCompletePurchaseComparison(data, outletId, year) {
  if (data?.outletId !== outletId || data.year !== year || !Array.isArray(data.years) ||
    !data.years.every(Number.isInteger) || data.months?.length !== 24) return false;

  return Array.isArray(data.months) && data.months.every((period, index) => {
    if (period?.year !== (index < 12 ? year - 1 : year) || period.month !== index % 12 + 1 ||
      (period.netSales !== null && !Number.isFinite(period.netSales)) ||
      !Array.isArray(period.purchases) || period.purchaseGroupCount !== period.purchases.length) return false;

    if (period.purchases.length === 0) return period.totalPurchase === null;
    if (!Number.isFinite(period.totalPurchase)) return false;
    const groupKeys = new Set();
    let cents = 0;
    for (const group of period.purchases) {
      if (!Number.isFinite(group?.amount) || typeof group.supplierName !== "string" ||
        typeof group.categoryName !== "string") return false;
      groupKeys.add(JSON.stringify([group.supplierId, group.categoryId ?? group.categoryName]));
      cents += Math.round(group.amount * 100);
    }
    return groupKeys.size === period.purchaseGroupCount && cents === Math.round(period.totalPurchase * 100);
  });
}

export async function readPurchaseComparison(outletId, year) {
  const { data, error } = await supabase.rpc("restaurant_purchase_comparison", {
    p_outlet_id: outletId,
    p_year: year,
  });
  throwSupabaseError("purchase_comparison.read", error);
  if (!isCompletePurchaseComparison(data, outletId, year)) {
    throw new Error("The purchase comparison read was incomplete. Try loading it again.");
  }
  return data;
}
