import { supabase } from "../../../lib/supabase";

export async function monthlyReview(action, outletId = null, options = {}) {
  const { data, error } = await supabase.rpc("assistant_monthly_review", {
    p_action: action, p_outlet: outletId, p_options: options,
  });
  if (error) throw error;
  return data;
}

export const reviewChanged = "feedx:monthly-review-changed";

export function reviewNotifications(rows) {
  return rows.map(({ id, outlet_id, period, priority, created_at }) => ({
    id: `review-${id}`, outletId: outlet_id, createdAt: created_at,
    category: "Alerts", severity: priority,
    title: priority === "high" ? "Monthly risk needs attention" : "Monthly review ready",
    description: `Review ${period.slice(0, 7)} results, coverage and next steps in Reports.`,
    moduleKey: "reports", moduleLabel: "Reports", actionRoute: "reports", actionLabel: "Review",
    permissions: ["reports.view"],
  }));
}
