import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { Webhook } from "npm:standardwebhooks@1.0.0";
import { createMailHandler } from "../transactional-email/handler.ts";
import { withStaffSetupMailRequest } from "../employee-auth-onboarding/staffSetupMail.ts";

const staging = "https://ujkzdaaadnvcfayuldmh.supabase.co";
const sender = { feedx: "FeedX <noreply@feedx.my>", idamans: "Idamans <noreply@idamans.com>" };
const staff = { id: "fixture-staff", role: "authenticated", email: "staff@example.test" };
const agent = {
  id: "fixture-agent",
  role: "feedx_portal_agent",
  email: "agent@example.test",
  app_metadata: { feedx_identity: "agent_portal_v1", feedx_agent_programme: "idamans" },
};
const data = { token: "018273", token_hash: "fixture-hash", email_action_type: "magiclink" };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function signingSecret() {
  return "whsec_" + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

function fixture(overrides: Record<string, string> = {}, staffAuthority: true | false | "offline" = false) {
  const authSecret = signingSecret();
  const eventSecret = signingSecret();
  const env: Record<string, string> = {
    SUPABASE_URL: staging,
    MAIL_AUTH_ENABLED: "true",
    MAIL_OPERATIONAL_ENABLED: "true",
    MAIL_AUTH_HOOK_SECRET: "v1," + authSecret,
    MAIL_RESEND_WEBHOOK_SECRET: eventSecret,
    MAIL_WORKER_SECRET: "test-worker",
    MAIL_RESEND_FEEDX_KEY: "test-staff",
    MAIL_RESEND_IDAMANS_KEY: "test-agent",
    MAIL_OPERATIONAL_QA_RECIPIENT_HASHES: [agent.email].map(hash).join(","),
    MAIL_QA_RECIPIENT_HASHES: [staff.email, agent.email].map(hash).join(","),
    ...overrides,
  };
  const sent: { key: string | null; body: Record<string, any>; authorization: string | null }[] = [];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const jobs: Record<string, unknown>[] = [];
  let deliveryStatus = 200, errorName = "", failReceipt = false;
  const handle = createMailHandler((k) => env[k] ?? "", async (name, args = {}, signal) => {
    calls.push({ name, args });
    if (name === "transactional_staff_auth_mail_eligible") {
      assert.ok(signal instanceof AbortSignal);
      if (staffAuthority === "offline") throw Error("Fixture lookup unavailable");
      return staffAuthority;
    }
    if (["transactional_agent_mail_purpose", "transactional_auth_receipt"].includes(name)) {
      assert.ok(signal instanceof AbortSignal);
    }
    if (name === "transactional_agent_mail_purpose") return "register";
    if (name === "transactional_email_claim") return jobs;
    if (name === "transactional_auth_receipt" && failReceipt) throw Error("Fixture ledger outage");
  }, async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.ok(init?.signal instanceof AbortSignal);
    const headers = new Headers(init?.headers);
    const key = headers.get("Idempotency-Key");
    sent.push({ key, body: JSON.parse(String(init?.body)), authorization: headers.get("Authorization") });
    return deliveryStatus === 200
      ? Response.json({ id: "fixture-" + hash(String(key)) })
      : Response.json({ name: errorName, message: "Sensitive provider diagnostic" }, {
        status: deliveryStatus,
      });
  });

  function request(route: string, payload: object, id = "fixture-message", ageSeconds = 0) {
    const provider = route === "events";
    const prefix = provider ? "svix-" : "webhook-";
    const raw = JSON.stringify(payload);
    const time = new Date((Math.floor(Date.now() / 1000) - ageSeconds) * 1000);
    const value = new Webhook(provider ? eventSecret : authSecret).sign(id, time, raw);
    return new Request(staging + "/functions/v1/transactional-email/" + route, {
      method: "POST",
      headers: {
        [prefix + "signature"]: value,
        [prefix + "timestamp"]: String(+time / 1000),
        [prefix + "id"]: id,
      },
      body: raw,
    });
  }
  const dispatch = (credential = "test-worker") =>
    handle(
      new Request(staging + "/dispatch", {
        method: "POST",
        headers: { Authorization: "Bearer " + credential },
      }),
    );
  return {
    handle,
    request,
    sent,
    calls,
    jobs,
    dispatch,
    providerStatus(status: number, name = "") {
      deliveryStatus = status;
      errorName = name;
    },
    receiptUnavailable(value: boolean) {
      failReceipt = value;
    },
  };
}

Deno.test("signed Auth hooks use distinct senders and preserve codes, callback links and safe retries", async () => {
  const f = fixture();
  const signup = () => f.handle(f.request("auth", { user: agent, email_data: data }));
  f.receiptUnavailable(true);
  const failed = await signup();
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("Retry-After"), "2");
  f.receiptUnavailable(false);
  assert.equal((await signup()).status, 200);
  assert.equal(f.sent[0].key, f.sent[1].key);
  assert.equal(f.sent[1].authorization, "Bearer test-agent");
  assert.equal(f.sent[1].body.from, sender.idamans);
  assert.match(f.sent[1].body.text, /018273/);
  assert.match(f.sent[1].body.subject, /registration/);
  assert.deepEqual(f.sent[1].body.tags, [
    { name: "feedx_service", value: "transactional_email_staging" },
    { name: "feedx_brand", value: "idamans" },
  ]);
  const redirect = "https://fnb-system-staging.vercel.app/setup-password";
  const recovery = f.request("auth", {
    user: staff,
    email_data: { ...data, email_action_type: "recovery", redirect_to: redirect },
  }, "staff-recovery");
  assert.equal((await f.handle(recovery)).status, 200);
  assert.equal(f.sent[2].authorization, "Bearer test-staff");
  assert.equal(f.sent[2].body.from, sender.feedx);
  assert.match(f.sent[2].body.text, /type=recovery/);
  assert.ok(f.sent[2].body.text.includes(encodeURIComponent(redirect)));
  assert.doesNotMatch(JSON.stringify(f.calls), /018273|fixture-hash|@example.test/);
});

Deno.test("secure address changes send the matching links and replay both recipient keys independently", async () => {
  const next = "next@example.test";
  const f = fixture({ MAIL_QA_RECIPIENT_HASHES: [staff.email, next].map(hash).join(",") });
  const payload = {
    user: { ...staff, new_email: next },
    email_data: {
      ...data,
      email_action_type: "email_change",
      token_new: "33221100",
      token_hash_new: "old-hash",
    },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await f.handle(f.request("auth", payload, "change"))).status, 200);
  }
  const old = f.sent.filter((message) => message.body.to[0] === staff.email);
  const fresh = f.sent.filter((message) => message.body.to[0] === next);
  assert.equal(old.length, 2);
  assert.equal(fresh.length, 2);
  assert.match(old[0].body.text, /token=old-hash/);
  assert.match(fresh[0].body.text, /token=fixture-hash/);
  assert.equal(old[0].key, old[1].key);
  assert.equal(fresh[0].key, fresh[1].key);
  assert.notEqual(old[0].key, fresh[0].key);
});

Deno.test("signed events cover bounce, complaint and delivery without ingesting other sender or team traffic", async () => {
  const f = fixture();
  const data = {
    email_id: "fixture-receipt",
    from: sender.idamans,
    to: [agent.email],
    tags: { feedx_service: "transactional_email_staging", feedx_brand: "idamans" },
  };
  const created_at = new Date().toISOString();
  for (
    const type of ["sent", "delivered", "delivery_delayed", "bounced", "complained", "failed", "suppressed"]
  ) {
    const event = { type: "email." + type, created_at, data };
    assert.equal((await f.handle(f.request("events", event, type))).status, 200);
    assert.deepEqual(f.calls.at(-1), {
      name: "transactional_email_event",
      args: {
        p_event: type,
        p_provider: data.email_id,
        p_at: created_at,
        p_type: event.type,
      },
    });
  }
  for (
    const changes of [{ tags: {} }, { tags: { ...data.tags, feedx_service: "other" } }, {
      from: sender.feedx,
    }]
  ) {
    const event = { type: "email.bounced", created_at, data: { ...data, ...changes } };
    assert.equal((await f.handle(f.request("events", event))).status, 200);
  }
  assert.equal(f.calls.length, 7);
});

Deno.test("Auth and delivery webhooks enforce signatures, recipient allowlist and environment", async () => {
  const f = fixture();
  const payload = { user: agent, email_data: data };
  for (const route of ["auth", "events"]) {
    const signed = f.request(route, payload);
    const header = route === "auth" ? "webhook-signature" : "svix-signature";
    signed.headers.delete(header);
    assert.equal((await f.handle(signed)).status, 401);
    assert.equal((await f.handle(f.request(route, payload, "stale", 600))).status, 401);
  }
  const change = {
    user: { ...staff, new_email: "outside@example.test" },
    email_data: { ...data, email_action_type: "email_change", token_new: "87654321", token_hash_new: "old" },
  };
  assert.equal((await f.handle(f.request("auth", change))).status, 403);
  assert.equal(f.sent.length, 0);
  const off = fixture({ MAIL_AUTH_ENABLED: "false" });
  assert.equal((await off.handle(off.request("auth", payload))).status, 503);
  const other = fixture({ SUPABASE_URL: "https://other.example.test" });
  assert.equal((await other.handle(other.request("auth", payload))).status, 404);
});

Deno.test("worker retries transient Resend errors with the same key and terminates payload conflicts", async () => {
  const f = fixture();
  f.jobs.push({
    id: "job",
    lease: "lease",
    brand: "idamans",
    email: agent.email,
    topic: "order",
    state: "delivered",
  });
  assert.equal((await f.dispatch("incorrect")).status, 403);
  assert.equal(f.calls.length, 0);
  const cases: [number, string, string][] = [
    [429, "rate_limit_exceeded", "retry"],
    [503, "application_error", "retry"],
    [409, "concurrent_idempotent_requests", "retry"],
    [409, "invalid_idempotent_request", "failed"],
    [422, "validation_error", "failed"],
    [200, "", "accepted"],
  ];
  for (const [status, name, outcome] of cases) {
    f.providerStatus(status, name);
    assert.equal((await f.dispatch()).status, 200);
    assert.equal(f.calls.at(-1)?.args.p_outcome, outcome);
    assert.equal(f.sent.at(-1)?.key, "workflow/job");
  }
  f.jobs[0].email = "outside@example.test";
  assert.equal((await f.dispatch()).status, 200);
  assert.equal(f.calls.at(-1)?.args.p_outcome, "suppressed");
  assert.equal(f.sent.length, cases.length);
  assert.doesNotMatch(JSON.stringify(f.calls), /Sensitive provider diagnostic|fixture-hash/);
});

Deno.test("unlisted staff mail requires trusted Auth origin, exact native destinations and a positive authority read", async () => {
  const user = {
    ...staff,
    id: crypto.randomUUID(),
    email: "ordinary@example.test",
    new_email: "next@example.test",
  };
  const change = {
    ...data,
    email_action_type: "email_change",
    token_new: "99334400",
    token_hash_new: "signed-current",
  };
  const f = fixture({}, true);
  for (
    const action of ["invite", "signup", "recovery", "reauthentication", "password_changed_notification"]
  ) {
    assert.equal(
      (await f.handle(f.request("auth", { user, email_data: { ...data, email_action_type: action } })))
        .status,
      200,
    );
  }
  assert.equal((await f.handle(f.request("auth", { user, email_data: change }))).status, 200);
  assert.deepEqual(f.sent.slice(-2).map((m) => m.body.to[0]).sort(), [user.email, user.new_email].sort());
  const oldNotice = {
    user: { ...user, email: user.new_email },
    email_data: { email_action_type: "email_changed_notification", old_email: user.email },
  };
  assert.equal((await f.handle(f.request("auth", oldNotice))).status, 200);
  assert.equal(f.sent.at(-1)?.body.to[0], user.email);
  const authCalls = f.calls.filter((x) => x.name === "transactional_staff_auth_mail_eligible");
  assert.deepEqual(authCalls.at(-1)?.args, {
    p_subject: user.id,
    p_email_hash: hash(user.new_email),
    p_previous_hash: hash(user.email),
    p_action: "email_changed_notification",
  });
  assert.doesNotMatch(JSON.stringify(authCalls), /example\.test|signed-current|99334400/);
  for (
    const payload of [
      { user, email_data: { ...change, token_new: undefined } },
      { user: { ...user, new_email: user.email }, email_data: change },
      { user, email_data: { email_action_type: "email_changed_notification" } },
      { user: { ...user, role: "feedx_portal_agent", app_metadata: agent.app_metadata }, email_data: change },
      { user: { ...user, app_metadata: { feedx_identity: "unrecognized_external" } }, email_data: data },
      { user: { ...user, is_anonymous: true }, email_data: data },
      { user: { ...user, new_email: "Name <someone@example.test>" }, email_data: change },
    ]
  ) {
    assert.ok([400, 403].includes((await f.handle(f.request("auth", payload))).status));
  }
  assert.equal(f.sent.length, 8);
  for (const decision of [false, "offline"] as const) {
    const denied = fixture({}, decision);
    assert.equal(
      (await denied.handle(denied.request("auth", { user, email_data: change }))).status,
      decision === false ? 403 : 503,
    );
    assert.equal(denied.sent.length, 0);
  }
});

Deno.test("staff onboarding recovery closes its own request after success and rejection", async () => {
  for (const fail of [false, true]) {
    const calls: string[] = [];
    const rpc = async (name: string, args: Record<string, string>) => {
      calls.push(name);
      if (name === "transactional_staff_setup_begin") {
        assert.deepEqual(args, { p_employee: "employee", p_subject: "subject" });
        return { data: "unique-request", error: null };
      }
      assert.deepEqual(args, { p_request: "unique-request" });
      return { data: null, error: null };
    };
    const attempt = withStaffSetupMailRequest(rpc, "employee", "subject", async () => {
      calls.push("send");
      if (fail) throw Error("Fixture rejection");
    });
    if (fail) await assert.rejects(attempt, /Fixture rejection/);
    else await attempt;
    assert.deepEqual(calls, ["transactional_staff_setup_begin", "send", "transactional_staff_setup_end"]);
  }
  let sent = false;
  await assert.rejects(
    withStaffSetupMailRequest(async () => ({ data: null, error: true }), "employee", "subject", async () => {
      sent = true;
    }),
  );
  assert.equal(sent, false);
});

Deno.test("the Staging worker probe authenticates without claiming or sending while recurring delivery is disabled", async () => {
  const f = fixture({ MAIL_OPERATIONAL_ENABLED: "false", MAIL_OPERATIONAL_QA_RECIPIENT_HASHES: "" });
  const probe = (credential?: string) => f.handle(new Request(staging + "/worker-health", {
    method: "POST",
    headers: credential ? { authorization: "Bearer " + credential } : undefined,
  }));
  assert.equal((await probe()).status, 403);
  assert.equal((await probe("test-workes")).status, 403);
  const response = await probe("test-worker");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { operational_enabled: false });
  assert.equal((await f.dispatch()).status, 403);
  assert.equal((await fixture({ MAIL_OPERATIONAL_QA_RECIPIENT_HASHES: "" }).dispatch()).status, 403);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.sent, []);
});

Deno.test("scheduler signatures are short lived, bound to their route, and accepted without enabling delivery", async () => {
  const f = fixture({ MAIL_OPERATIONAL_ENABLED: "false" });
  const now = Math.floor(Date.now() / 1000);
  const signed = (route: string, timestamp = now) => "FeedX-Scheduler " + timestamp + "." +
    createHmac("sha256", "test-worker").update("feedx-idamans-mail/" + route + "/" + timestamp).digest("hex");
  const probe = (authorization: string, route = "worker-health") => f.handle(new Request(staging + "/" + route, {
    method: "POST",
    headers: { authorization },
  }));
  assert.equal((await probe(signed("worker-health"))).status, 200);
  assert.equal((await probe(signed("dispatch"))).status, 403);
  assert.equal((await probe(signed("worker-health", now - 61))).status, 403);
  assert.equal((await probe(signed("worker-health", now + 6))).status, 403);
  assert.equal((await probe(signed("dispatch"), "dispatch")).status, 403);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.sent, []);
});

Deno.test("Agent email change requires a pair of signed six-digit codes and both approved recipients", async () => {
  const next = "next-agent@example.test";
  const pair = { user: { ...agent, new_email: next }, email_data: {
    email_action_type: "email_change", token: "123456", token_new: "654321",
    token_hash: "new-hash", token_hash_new: "current-hash",
    redirect_to: "https://idamans-agent.vercel.app/portal/profile",
  } };
  const restricted = fixture();
  assert.equal((await restricted.handle(restricted.request("auth", pair))).status, 403);
  assert.equal(restricted.sent.length, 0);

  const allowed = fixture({ MAIL_QA_RECIPIENT_HASHES: [agent.email, next].map(hash).join(",") });
  const single = { ...pair, email_data: { ...pair.email_data, token: "", token_hash_new: "" } };
  assert.equal((await allowed.handle(allowed.request("auth", single))).status, 403);
  assert.equal(allowed.sent.length, 0);
  assert.equal((await allowed.handle(allowed.request("auth", pair))).status, 200);
  assert.equal(allowed.sent.length, 2);
  assert.ok(allowed.sent.every(message => message.body.from === sender.idamans));
  assert.match(allowed.sent.find(message => message.body.to[0] === agent.email)?.body.text, /123456/);
  assert.match(allowed.sent.find(message => message.body.to[0] === next)?.body.text, /654321/);
  assert.ok(allowed.sent.every(message => !message.body.html.includes("/auth/v1/verify")));
});
