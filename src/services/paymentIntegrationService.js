import { supabase } from "../lib/supabase";

export async function readPaymentIntegrationSettings(action, data = {}) {
  const { data: result, error } = await supabase.rpc("feedx_payment_admin", { p_action: action, p_data: data });
  if (error) throw new Error(action === "save" && error.code !== "40001"
    ? "Check the sandbox keys and collection ID. A collection can belong to only one Legal Entity." : error.message);
  return result;
}

export const paymentGatewayGroups = {
  fpx: "FPX · Online banking",
  card: "Credit / Debit Card",
  e_wallet: "E-Wallet",
  duitnow_qr: "DuitNow QR",
  simulator: "Sandbox Simulator",
};

export async function readAgentshipPayments(action, data = {}) {
  const { data: result, error } = await supabase.rpc("factory_agentship_payment_monitor", { p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  return result;
}

export async function runPaymentProviderAction(action, body) {
  const { data, error } = await supabase.functions.invoke("payment-integrations/admin/" + action, { body });
  if (error) throw new Error("Billplz could not verify the connection or transaction. Check the sandbox collection and bill reference.");
  return data;
}
