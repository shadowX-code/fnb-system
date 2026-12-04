import { paymentDeployment } from "../_shared/paymentEnvironment.mjs";
type Env = (key: string) => string;
type Access = (authorization: string) => Promise<boolean>;

function quota(value: unknown) {
  const row = value as { used?: number; limit?: number | null; resets_at?: string } | null;
  if (!row || typeof row.used !== "number" || !Number.isSafeInteger(row.used) || row.used < 0 ||
      (row.limit !== null && (typeof row.limit !== "number" || !Number.isSafeInteger(row.limit) || row.limit < 1))) return null;
  return { used: row.used, limit: row.limit,
    resets_at: typeof row.resets_at === "string" && Number.isFinite(Date.parse(row.resets_at)) ? row.resets_at : null };
}

export function createEmailAdmin(env: Env, mayRead: Access, fetcher = fetch) {
  const deployment = paymentDeployment(env("SUPABASE_URL"));
  return async (req: Request) => {
    const origin = req.headers.get("Origin");
    if (!deployment || (origin && !deployment.adminOrigins.includes(origin))) return new Response(null, { status:404 });
    const headers = {
      ...(origin && { "Access-Control-Allow-Origin": origin }),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Cache-Control": "no-store",
      "Vary": "Origin",
    };
    if (req.method === "OPTIONS") return new Response(null,{status:204,headers});
    if (req.method !== "POST") return new Response(null,{status:405,headers});
    const authorization = req.headers.get("authorization") || "";
    if (!authorization.startsWith("Bearer ") || !await mayRead(authorization).catch(()=>false)) {
      return Response.json({ error:"Audit Logs permission is required." },{status:403,headers});
    }

    const runtime = {
      worker_configured: Boolean(env("MAIL_WORKER_SECRET")),
      operational_enabled: env("MAIL_OPERATIONAL_ENABLED") === "true" &&
        (deployment.environment === "staging" || env("MAIL_IDAMANS_OPERATIONAL_LIVE_ENABLED") === "true"),
      auth_enabled: deployment.environment === "staging" && env("MAIL_AUTH_ENABLED") === "true",
      agent_auth_enabled: deployment.environment === "production" && env("MAIL_IDAMANS_AGENT_AUTH_ENABLED") === "true",
      operational_recipients: new Set(env("MAIL_OPERATIONAL_QA_RECIPIENT_HASHES").split(",")
        .map(hash=>hash.trim()).filter(hash=>/^[0-9a-f]{64}$/.test(hash))).size,
      feedx_sender_configured: Boolean(env("MAIL_RESEND_FEEDX_KEY")),
      idamans_sender_configured: Boolean(env("MAIL_RESEND_IDAMANS_KEY")),
      webhook_configured: Boolean(env("MAIL_RESEND_WEBHOOK_SECRET")),
    };
    const key = env("MAIL_RESEND_USAGE_KEY");
    if (!key) return Response.json({ runtime,usage_status:"not_configured" },{headers});

    // The usage endpoint requires account access. Never substitute the sending keys or log the response.
    try {
      const response = await fetcher("https://api.resend.com/usage",{
        method:"GET",headers:{Authorization:"Bearer "+key},signal:AbortSignal.timeout(3000),
      });
      if (!response.ok) return Response.json({ runtime,usage_status:[401,403].includes(response.status) ? "denied" : "unavailable" },{headers});
      const payload = await response.json();
      const daily = quota(payload?.emails?.daily), monthly = quota(payload?.emails?.monthly);
      if (!daily || !monthly) return Response.json({ runtime,usage_status:"unavailable" },{headers});
      return Response.json({ runtime,usage_status:"live",usage:{daily,monthly,source:"resend_api",captured_at:new Date().toISOString()} },{headers});
    } catch {
      return Response.json({ runtime,usage_status:"unavailable" },{headers});
    }
  };
}
