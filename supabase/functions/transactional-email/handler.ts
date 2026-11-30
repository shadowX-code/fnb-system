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

export function createMailHandler(env: (key: string) => string, rpc: Rpc, fetcher = fetch) {
  const base = env("SUPABASE_URL");
  const origins = {
    feedx: [
      "https://fnb-system-staging.vercel.app",
      ...env("MAIL_FEEDX_EXTRA_ORIGINS").split(",").filter(Boolean),
    ],
    idamans: ["https://idamans-agent.vercel.app"],
  };
  const allowed = new Set(env("MAIL_QA_RECIPIENT_HASHES").split(",").map((x) => x.trim()).filter(Boolean));
  const send = resendProvider((brand: string) => env("MAIL_RESEND_" + brand.toUpperCase() + "_KEY"), fetcher);
  return async function handle(req: Request) {
    if (req.method !== "POST" || base !== "https://ujkzdaaadnvcfayuldmh.supabase.co") return reply(404);
    const route = new URL(req.url).pathname.split("/").at(-1);
    try {
      if (route === "dispatch") {
        if (
          env("MAIL_OPERATIONAL_ENABLED") !== "true" || !env("MAIL_WORKER_SECRET") ||
          req.headers.get("authorization") !== "Bearer " + env("MAIL_WORKER_SECRET")
        ) return reply(403);
        const jobs = await rpc("transactional_email_claim");
        await Promise.all(jobs.map(async (job: any) => {
          let outcome = "suppressed", provider = null;
          if (job.email && allowed.has(await digest(job.email.trim().toLowerCase()))) {
            try {
              provider = await send(
                workflowMessage(job, origins[job.brand as keyof typeof origins][0]),
                "workflow/" + job.id,
              );
              outcome = "accepted";
            } catch (error) {
              outcome = (error as { permanent?: boolean }).permanent ? "failed" : "retry";
            }
          }
          await rpc("transactional_email_ack", {
            p_id: job.id,
            p_lease: job.lease,
            p_outcome: outcome,
            p_provider: provider,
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
        const event = stagingDeliveryEvent(e, req.headers.get("svix-id"));
        if (event) await rpc("transactional_email_event", event);
        return reply(200);
      }
      if (env("MAIL_AUTH_ENABLED") !== "true") return reply(503);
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
      for (const m of messages) if (!allowed.has(await digest(m.to.trim().toLowerCase()))) return reply(403);
      // Both secure email-change confirmations share Supabase's five-second hook budget.
      const signal = AbortSignal.any([budget, AbortSignal.timeout(2500)]);
      const results = await Promise.allSettled(messages.map(async (m, i) => {
        const key = "auth/" + await digest(req.headers.get("webhook-id") + "|" + i);
        const provider = await send(m, key, signal);
        await rpc(
          "transactional_auth_receipt",
          { p_key: key, p_brand: m.brand, p_provider: provider },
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
