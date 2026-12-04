import { idamansDeployment } from "../_shared/idamansDeployment.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Webhook } from "npm:standardwebhooks@1.0.0";
import { authBrand, authMessages, resendProvider, stagingDeliveryEvent, workflowMessage } from "./mail.mjs";

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
function reply(status: number, retry = false) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (retry) headers.set("Retry-After", "2");
  return Response.json(
    status === 200 ? {} : { error: { http_code: status, message: "Email service unavailable" } },
    { status, headers },
  );
}
function verified(req: Request, raw: string, secret: string, provider = false) {
  if (!secret) throw Error("Missing signature");
  const headers = Object.fromEntries(
    ["id", "timestamp", "signature"].map(
      (name) => ["webhook-" + name, req.headers.get((provider ? "svix-" : "webhook-") + name) || ""],
    ),
  );
  return new Webhook(secret.replace(/^v1,/, "")).verify(raw, headers) as any;
}
type Rpc = (name: string, args?: Record<string, unknown>, signal?: AbortSignal) => Promise<any>;

function singleMailbox(value: unknown): value is string {
  return typeof value === "string" && /^[^\s\x00-\x1f\x7f<>@,;:]+@[^\s\x00-\x1f\x7f<>@,;:]+$/u.test(value);
}

function workerAuthorized(authorization: string | null, secret: string, route: string) {
  if (!authorization || !secret) return false;
  let supplied: string;
  let expected: string;
  if (authorization.startsWith("Bearer ")) {
    supplied = authorization.slice(7);
    expected = secret;
  } else {
    const match = /^FeedX-Scheduler ([0-9]{10})\.([0-9a-f]{64})$/.exec(authorization);
    if (!match) return false;
    const [, timestamp, signature] = match;
    const age = Math.floor(Date.now() / 1000) - Number(timestamp);
    if (age < -5 || age > 60) return false;
    supplied = signature;
    expected = createHmac("sha256", secret).update("feedx-idamans-mail/" + route + "/" + timestamp).digest("hex");
  }
  const encoder = new TextEncoder();
  const suppliedBytes = encoder.encode(supplied);
  const expectedBytes = encoder.encode(expected);
  return suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes);
}

export function createMailHandler(env: (key: string) => string, rpc: Rpc, fetcher = fetch) {
  const base = env("SUPABASE_URL");
  const deployment = idamansDeployment(base);
  const origins = {
    feedx: [
      "https://fnb-system-staging.vercel.app",
      ...env("MAIL_FEEDX_EXTRA_ORIGINS").split(",").filter(Boolean),
    ],
    idamans: [deployment?.agentOrigin ?? "https://idamans-agent.vercel.app"],
  };
  const allowed = new Set(env("MAIL_QA_RECIPIENT_HASHES").split(",").map((x) => x.trim()).filter(Boolean));
  const operationalAllowed = new Set(env("MAIL_OPERATIONAL_QA_RECIPIENT_HASHES").split(",")
    .map((hash) => hash.trim()).filter((hash) => /^[0-9a-f]{64}$/.test(hash)));
  const send = resendProvider((brand: string) => env("MAIL_RESEND_" + brand.toUpperCase() + "_KEY"), fetcher, deployment?.environment);
  return async function handle(req: Request) {
    if (req.method !== "POST" || !deployment) return reply(404);
    const route = new URL(req.url).pathname.split("/").at(-1);
    try {
      if (route === "worker-health" || route === "dispatch") {
        if (!workerAuthorized(req.headers.get("authorization"), env("MAIL_WORKER_SECRET"), route)) return reply(403);
        const enabled = env("MAIL_OPERATIONAL_ENABLED") === "true" && (deployment.live
          ? env("MAIL_IDAMANS_OPERATIONAL_LIVE_ENABLED") === "true" &&
            Boolean(env("MAIL_RESEND_IDAMANS_KEY") && env("MAIL_RESEND_WEBHOOK_SECRET"))
          : operationalAllowed.size > 0);
        // This authenticated probe never claims jobs or contacts the mail provider.
        if (route === "worker-health") {
          return Response.json({ operational_enabled: enabled }, { headers: { "Cache-Control": "no-store" } });
        }
        if (!enabled) return reply(403);
        const jobs = await rpc("transactional_email_claim");
        await Promise.all(jobs.map(async (job: any) => {
          let outcome = "suppressed", provider = null;
          let diagnostic: string | null = "invalid_recipient";
          if (deployment.live && job.brand !== "idamans") diagnostic = "brand_not_enabled";
          else if (deployment.live && !["guest", "agent", "delivery"].includes(job.audience)) diagnostic = "invalid_recipient";
          else if (job.obsolete) diagnostic = "event_obsolete";
          else if (singleMailbox(job.email)) {
            if (!deployment.live && !operationalAllowed.has(await digest(job.email.trim().toLowerCase()))) {
              diagnostic = "not_approved";
            } else {
              let message;
              try {
                message = workflowMessage(job, origins[job.brand as keyof typeof origins][0], deployment);
              } catch {
                outcome = "failed";
                diagnostic = "invalid_template";
              }
              if (message) {
                try {
                  provider = await send(message, "workflow/" + job.id);
                  outcome = "accepted";
                  diagnostic = null;
                } catch (error) {
                  const failure = error as { permanent?: boolean; diagnostic?: string };
                  outcome = failure.permanent ? "failed" : "retry";
                  diagnostic = failure.diagnostic ?? "provider_network";
                }
              }
            }
          }
          await rpc("transactional_email_ack", {
            p_id: job.id,
            p_lease: job.lease,
            p_outcome: outcome,
            p_provider: provider,
            p_diagnostic: diagnostic,
          });
        }));
        return reply(200);
      }
      if (!["auth", "events"].includes(route ?? "")) return reply(404);
      if (Number(req.headers.get("content-length")) > 65536) return reply(413);
      const raw = await req.text();
      if (raw.length > 65536) return reply(413);
      if (route === "events") {
        let e;
        try {
          e = verified(req, raw, env("MAIL_RESEND_WEBHOOK_SECRET"), true);
        } catch {
          return reply(401);
        }
        const event = stagingDeliveryEvent(e, req.headers.get("svix-id"), deployment.environment);
        if (event) await rpc("transactional_email_event", event);
        return reply(200);
      }
      if (deployment.live || env("MAIL_AUTH_ENABLED") !== "true") return reply(503);
      // Reserve headroom for the response inside Supabase Auth's five-second deadline.
      const budget = AbortSignal.timeout(4000);
      let payload;
      try {
        payload = verified(req, raw, env("MAIL_AUTH_HOOK_SECRET"));
      } catch {
        return reply(401);
      }
      let brand;
      try {
        brand = authBrand(payload.user);
      } catch {
        return reply(400);
      }
      const agentPurpose = brand === "idamans" &&
          ["signup", "magiclink", "recovery", "email"].includes(payload.email_data?.email_action_type)
        ? await rpc("transactional_agent_mail_purpose", { p_subject: payload.user.id }, budget)
        : null;
      let messages;
      try {
        messages = authMessages(payload, { supabaseUrl: base, origins, agentPurpose });
      } catch {
        return reply(400);
      }
      if (brand === "idamans" && payload.email_data.email_action_type === "email_change"
        && (messages.length !== 2 || !payload.email_data.token_hash || !payload.email_data.token_hash_new)) {
        // Agent email changes require verification of both the existing and new mailbox.
        return reply(403);
      }
      const destinations = messages.map((message) => message.to);
      if (!destinations.every(singleMailbox)) return reply(400);
      const hashes = await Promise.all(destinations.map((address) => digest(address.toLowerCase())));
      if (!hashes.every((hash) => allowed.has(hash))) {
        const { user, email_data: data } = payload;
        if (
          brand !== "feedx" || user.is_anonymous === true ||
          Object.hasOwn(user.app_metadata ?? {}, "feedx_identity") ||
          Object.hasOwn(user.app_metadata ?? {}, "feedx_agent_programme") ||
          !singleMailbox(user.email) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(user.id)
        ) {
          return reply(403);
        }
        const action = data.email_action_type;
        if (action === "email_change") {
          // Both tokens are issued by GoTrue. The authenticated native request can choose
          // a new inbox only for this confirmation pair; ordinary messages use user.email.
          if (
            destinations.length !== 2 || destinations[0] !== user.email ||
            destinations[1] !== user.new_email ||
            hashes[0] === hashes[1] || !data.token_hash || !data.token_hash_new
          ) return reply(403);
        } else if (
          destinations.length !== 1 ||
          destinations[0] !== (action === "email_changed_notification" ? data.old_email : user.email)
        ) {
          return reply(403);
        }
        const eligible = await rpc("transactional_staff_auth_mail_eligible", {
          p_subject: user.id,
          p_email_hash: await digest(user.email.toLowerCase()),
          p_action: action,
          p_previous_hash: action === "email_changed_notification" ? hashes[0] : null,
        }, budget);
        if (eligible !== true) return reply(403);
      }
      // Both secure email-change confirmations share Supabase's five-second hook budget.
      const signal = AbortSignal.any([budget, AbortSignal.timeout(2500)]);
      const results = await Promise.allSettled(messages.map(async (m, i) => {
        const key = "auth/" + await digest(req.headers.get("webhook-id") + "|" + i);
        const provider = await send(m, key, signal);
        await rpc(
          "transactional_auth_receipt",
          { p_key: key, p_brand: m.brand, p_provider: provider, p_notification: brand === "idamans" && agentPurpose
            ? ({ register:"agent_registration",setup:"agent_password_setup",reset:"agent_password_recovery" } as Record<string,string>)[agentPurpose] || payload.email_data.email_action_type
            : payload.email_data.email_action_type },
          budget,
        );
      }));
      for (const result of results) if (result.status === "rejected") throw result.reason;
      return reply(200);
    } catch (error) {
      return (error as { permanent?: boolean })?.permanent ? reply(400) : reply(503, true);
    }
  };
}
