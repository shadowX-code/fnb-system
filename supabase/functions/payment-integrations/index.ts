import { createClient } from "https://esm.sh/@supabase/supabase-js@2.105.4";
import { paymentId, paymentService } from "../_shared/paymentService.mjs";
import { paymentDeployment } from "../_shared/paymentEnvironment.mjs";

const url = Deno.env.get("SUPABASE_URL") || "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const deployment = paymentDeployment(url);
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const service = deployment && serviceKey && anonKey ? createClient(url, serviceKey, clientOptions) : null;
const payments = paymentService((p_action: string, p_data: object) => service!.rpc("feedx_payment_worker", { p_action, p_data }), {
  environment: deployment?.environment,
  reportCallbackRejection: (attemptId, reason) => console.warn("Payment callback rejected", { attemptId, reason }),
});
const cors = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Vary": "Origin",
};

Deno.serve(async (request) => {
  const headers = new Headers(cors);
  const origin = request.headers.get("Origin");
  const json = (body: object, status = 200) => Response.json(body, { status, headers });
  if (!service || !deployment) return json({ error: "Service unavailable" }, 503);
  if (origin) {
    if (!deployment.adminOrigins.includes(origin)) return json({ error: "Origin unavailable" }, 403);
    headers.set("Access-Control-Allow-Origin", origin);
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return json({ error: "Method unavailable" }, 405);
  const path = new URL(request.url).pathname.split("/payment-integrations")[1];
  const callback = path?.match(/^\/callback\/billplz\/([0-9a-f-]+)$/);
  try {
    if (callback && paymentId.test(callback[1])) {
      const valid = await payments.callback(request, callback[1]);
      return json(valid ? { received: true } : { error: "Invalid signature or bill" }, valid ? 200 : 403);
    }
    if (path === "/tick") {
      const claim = request.headers.get("x-feedx-payment-claim") ?? "";
      if (!paymentId.test(claim)) return json({ error: "Forbidden" }, 403);
      const { data, error } = await service.rpc("feedx_payment_claim_tick", { p_token: claim });
      if (error) return json({ error: "Forbidden" }, 403);
      const [results, methodSync] = await Promise.all([
        Promise.allSettled(data.map((id: string) => payments.reconcile(id, null, undefined))),
        payments.refreshDueMethods().catch(() => ({ synced: 0, failures: 1 })),
      ]);
      const failures = results.filter(result => result.status === "rejected").length;
      if (failures) console.warn("Payment reconciliation temporarily unavailable", { failures });
      if (methodSync.failures) console.warn("Billplz capability synchronization incomplete", { failures: methodSync.failures });
      return json({ checked: results.length, failures, methods_synced: methodSync.synced, methods_failed: methodSync.failures });
    }
    if (!["/admin/test", "/admin/reconcile", "/admin/methods"].includes(path)) return json({ error: "Unavailable" }, 404);
    const authorization = request.headers.get("authorization") ?? "";
    if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization) || authorization.length > 8192) return json({ error: "Sign in" }, 401);
    const admin = createClient(url, anonKey, { ...clientOptions, global: { headers: { Authorization: authorization } } });
    const size = Number(request.headers.get("content-length"));
    if (size > 2048 || !request.body) return json({ error: "Invalid request" }, 400);
    const reader = request.body.getReader();
    let body = "", bytes = 0;
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 2048) { await reader.cancel(); return json({ error: "Invalid request" }, 400); }
      body += decoder.decode(value, { stream: true });
    }
    const input = JSON.parse(body + decoder.decode());
    if (!paymentId.test(input?.legal_entity_id ?? "")) return json({ error: "Select a Legal Entity" }, 400);
    const { data, error } = await admin.rpc("feedx_payment_admin", { p_action: path === "/admin/reconcile" ? "authorize_reconciliation" : "authorize", p_data: { legal_entity_id: input.legal_entity_id } });
    const id = data?.entities?.[0]?.integration_id;
    if (error || !id) return json({ error: "Payment Integrations permission is required" }, 403);
    if (data.environment !== deployment.environment) return json({ error: "Payment environment setup is incomplete" }, 503);
    if (path === "/admin/methods") return json(await payments.discoverMethods(id, input.only_if_due === true));
    if (path === "/admin/test") return json(await payments.test(id));
    else {
      if (!paymentId.test(input.attempt_id ?? "")) return json({ error: "Select a transaction" }, 400);
      await payments.reconcile(input.attempt_id, id, input.provider_id || undefined, input.close === true);
    }
    return json({ ok: true });
  } catch (error) {
    if (callback && error && typeof error === "object" && "code" in error && error.code === "P0002") {
      return json({ error: "Bill unavailable" }, 404);
    }
    return json({ error: "Payment reconciliation is temporarily unavailable. Verify the collection and bill in Billplz before retrying." }, 503);
  }
});
