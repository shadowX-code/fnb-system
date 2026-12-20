import { supabase } from "../lib/supabase";
import { auditLogService } from "./auditLogService";
import { throwSupabaseError } from "./supabaseError";

const selectFields = "id,outlet_id,year,month,amount,remark,created_by,updated_by,created_at,updated_at";

function logOperatingExpenseQuery(operation, permission, context = {}) {
  if (!import.meta.env.DEV) return;
  console.info("[Supabase:operating_expenses.query]", { operation, permission, ...context });
}

export const operatingExpenseService = {
  async pnlBreakdown({ outletId, year, month }) {
    const { data, error } = await supabase.rpc("outlet_pnl_opex_breakdown", {
      p_outlet_id: outletId === "all" ? null : outletId, p_year: year, p_month: month,
    });
    throwSupabaseError("outlet_pnl.opex_breakdown", error);
    return data;
  },

  async categories(outletId, action = "list", category = {}, name = null) {
    const { data, error } = await supabase.rpc("opex_categories", {
      p_outlet_id: outletId, p_action: action, p_id: category.id ?? null,
      p_revision: category.revision ?? null, p_name: name,
    });
    throwSupabaseError("operating_expenses.categories", error);
    return data;
  },

  async previousDecember(outletId, year) {
    const { data, error } = await supabase.from("operating_expense_breakdowns")
      .select("items").match({ outlet_id: outletId, year: year - 1, month: 12 }).maybeSingle();
    throwSupabaseError("operating_expenses.previous_december", error);
    return data?.items ?? [];
  },

  async listBreakdowns(outletId, year) {
    const { data, error } = await supabase.from("operating_expense_breakdowns")
      .select("month,items,revision").eq("outlet_id", outletId).eq("year", year);
    throwSupabaseError("operating_expenses.breakdowns", error);
    return Object.fromEntries(data.map(row => [row.month, row]));
  },

  async saveBreakdown({ outletId, year, month, items, revision }) {
    const table = supabase.from("operating_expense_breakdowns");
    const period = { outlet_id: outletId, year, month };
    const query = revision
      ? table.update({ items }).match({ ...period, revision })
      : table.insert({ ...period, items });
    const { data, error } = await query.select("month,items,revision").maybeSingle();
    if (error?.code === "23505" || (!error && !data)) {
      throw new Error("Breakdown changed or access expired. Reload before editing again.");
    }
    throwSupabaseError("operating_expenses.save_breakdown", error);
    return data;
  },

  async listOperatingExpenses() {
    logOperatingExpenseQuery("select:list_all", "operating_expenses.view");
    const { data, error } = await supabase
      .from("operating_expenses")
      .select(selectFields)
      .order("year", { ascending: true })
      .order("month", { ascending: true });

    throwSupabaseError("operating_expenses.list_all", error);
    return data ?? [];
  },

  async getOperatingExpense(outletId, year, month) {
    logOperatingExpenseQuery("select:period", "operating_expenses.view", { outletId, year, month });
    const { data, error } = await supabase
      .from("operating_expenses")
      .select(selectFields)
      .eq("outlet_id", outletId)
      .eq("year", year)
      .eq("month", month)
      .maybeSingle();

    throwSupabaseError("operating_expenses.get_period", error);
    return data ?? null;
  },

  async saveOperatingExpense({ outletId, year, month, amount, remark = "", existing }) {
    if (amount == null || String(amount).trim() === "" || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
      throw new Error("Enter a valid monthly amount.");
    }
    const { data: userData } = await supabase.auth.getUser();
    const payload = {
      outlet_id: outletId,
      year: Number(year),
      month: Number(month),
      amount: Number(amount),
      remark,
      updated_by: userData?.user?.id ?? null,
      updated_at: new Date().toISOString(),
    };

    const table = supabase.from("operating_expenses");
    const query = existing
      ? table.update(payload).eq("id", existing.id).eq("updated_at", existing.updated_at)
      : table.insert(payload);
    const { data, error } = await query.select(selectFields).maybeSingle();
    if (error?.code === "23505" || (!error && !data)) {
      throw new Error("This month changed. Reload before saving again.");
    }
    throwSupabaseError("operating_expenses.save_period", error);

    await auditLogService.createAuditLog({
      action: "operating_expense_updated",
      module: "operating_expenses",
      target: `${month}/${year} operating expense`,
      description: "Monthly operating expense saved.",
      outlet: outletId,
      after: { amount: data.amount, remark: data.remark },
    }).catch(() => {});

    return data;
  },

  async deleteOperatingExpense(id) {
    logOperatingExpenseQuery("delete:row", "operating_expenses.delete", { id });
    const { error } = await supabase
      .from("operating_expenses")
      .delete()
      .eq("id", id);

    throwSupabaseError("operating_expenses.delete", error);

    await auditLogService.createAuditLog({
      action: "operating_expense_deleted",
      module: "operating_expenses",
      target: id,
      description: "Monthly operating expense deleted.",
    }).catch(() => {});
  },
};
