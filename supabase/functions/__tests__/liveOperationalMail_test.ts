import assert from "node:assert/strict";
import { Webhook } from "npm:standardwebhooks@1.0.0";
import { createMailHandler } from "../transactional-email/handler.ts";

Deno.test("Production delivery reports retain verified environment and never open dispatch or the shared Auth hook", async () => {
  const base = "https://oyfobxdoyfuzsodogpgs.supabase.co";
  const worker = "isolated-worker";
  const secret = "whsec_" + btoa("a".repeat(32));
  const values: Record<string,string> = {
    SUPABASE_URL:base, MAIL_WORKER_SECRET:worker, MAIL_OPERATIONAL_ENABLED:"true",
    MAIL_AUTH_ENABLED:"true", MAIL_RESEND_WEBHOOK_SECRET:secret,
    MAIL_OPERATIONAL_QA_RECIPIENT_HASHES:"a".repeat(64),
  };
  const calls: string[] = [];
  const handler = createMailHandler(key=>values[key] ?? "", async name=>{ calls.push(name); },
    () => { throw Error("No provider call permitted"); });
  const call = (route: string, headers?: HeadersInit, body?: string) =>
    handler(new Request(base + "/functions/v1/transactional-email/" + route,{ method:"POST", headers, body }));
  assert.equal((await call("auth")).status,503);
  assert.equal((await call("dispatch",{ Authorization:"Bearer " + worker })).status,403);
  assert.equal((await call("worker-health")).status,403);
  const health = await call("worker-health",{ Authorization:"Bearer " + worker });
  assert.deepEqual(await health.json(),{ operational_enabled:false });
  assert.equal(calls.length,0);

  const now = new Date(Math.floor(Date.now()/1000)*1000);
  const event = { type:"email.delivered", created_at:now.toISOString(),
    data:{ from:"Idamans <noreply@idamans.com>", email_id:"fixture-live-provider",
      tags:{ feedx_brand:"idamans", feedx_service:"transactional_email_production" } } };
  const deliver = (id: string) => {
    const raw=JSON.stringify(event);
    return call("events", { "svix-id":id, "svix-timestamp":String(+now/1000),
      "svix-signature":new Webhook(secret).sign(id,now,raw) },raw);
  };
  assert.equal((await call("events",{},JSON.stringify(event))).status,401);
  assert.equal((await deliver("production-fixture")).status,200);
  event.data.tags.feedx_service="transactional_email_staging";
  assert.equal((await deliver("staging-fixture")).status,200);
  assert.deepEqual(calls,["transactional_email_event"]);
});

Deno.test("Live operational dispatch uses the canonical Idamans business audience without a QA allowlist", async () => {
  const base = "https://oyfobxdoyfuzsodogpgs.supabase.co";
  const values: Record<string, string> = {
    SUPABASE_URL: base, MAIL_WORKER_SECRET: "fixture-worker", MAIL_OPERATIONAL_ENABLED: "true",
    MAIL_IDAMANS_OPERATIONAL_LIVE_ENABLED: "true", MAIL_RESEND_IDAMANS_KEY: "fixture-sender",
    MAIL_RESEND_WEBHOOK_SECRET: "fixture-signature",
  };
  const order = {
    brand: "idamans", email: "buyer@example.invalid", topic: "payment_result", state: "verified",
    audience: "guest", mode: "direct", order_number: "OS-261204-01",
    order_id: "d977f4e3-e0e2-43a3-8454-379b269bfb81", tracking_token: "0".repeat(64), lease: "fixture-lease",
  };
  const sent: Record<string, unknown>[] = [];
  const outcomes = new Map();
  const handler = createMailHandler(key => values[key] ?? "", async (name, args) => {
    if (name === "transactional_email_claim") return [
      { ...order, id: "buyer" },
      { ...order, id: "feedx", brand: "feedx" },
      { ...order, id: "unknown", audience: null },
      { ...order, id: "obsolete", obsolete: true },
    ];
    outcomes.set(args?.p_id, args?.p_outcome);
  }, async (_url, options) => {
    sent.push(JSON.parse(String(options?.body)));
    return Response.json({ id: "fixture-provider" });
  });
  const dispatch = () => handler(new Request(base + "/functions/v1/transactional-email/dispatch", {
    method: "POST", headers: { Authorization: "Bearer fixture-worker" },
  }));
  assert.equal((await dispatch()).status, 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["buyer@example.invalid"]);
  assert.match(String(sent[0].text), /https:\/\/idamans\.com\/track/);
  assert.deepEqual(Object.fromEntries(outcomes), { buyer: "accepted", feedx: "suppressed", unknown: "suppressed", obsolete: "suppressed" });
  delete values.MAIL_RESEND_WEBHOOK_SECRET;
  assert.equal((await dispatch()).status, 403);
  assert.equal(sent.length, 1);
});
