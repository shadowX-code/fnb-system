import { paymentService } from "../_shared/paymentService.mjs";
import { createClient, type AdminUserAttributes } from "https://esm.sh/@supabase/supabase-js@2.105.4";
import { verifyVercelOidcToken } from "npm:@vercel/oidc@4.0.7";
import { createPortalIdentity, stagingAgentEmailAccess } from "./identity.mjs";
import { createPortalHandler } from "./handler.mjs";

const url = Deno.env.get("SUPABASE_URL") || "";
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const stagingHost = "ujkzdaaadnvcfayuldmh.supabase.co";
const productionHost = "oyfobxdoyfuzsodogpgs.supabase.co";
const host = url ? new URL(url).hostname : "";
const staging = host === stagingHost;
const testEmailAccess = stagingAgentEmailAccess(Deno.env.get("AGENT_PORTAL_STAGING_TEST_EMAIL_SHA256"));
const allowed = key && publicKey && (staging ? testEmailAccess.enabled : host === productionHost);
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: "implicit" as const } };
const service = allowed ? createClient(url, key, opts) : null;
const programmes = new Set(allowed ? (Deno.env.get("AGENT_PORTAL_ENABLED_PROGRAMMES") || "").split(",").map((value) => value.trim()).filter(Boolean) : []);
const identity = createPortalIdentity({
  issuer: url ? new URL("/auth/v1", url).href : "",
  allowsEmail: staging ? testEmailAccess.allows : undefined,
  reportOtpFailure: (details: { programme: string; purpose: string; code: string; status: number | null }) => {
    console.warn("Agent OTP request failed at Supabase Auth", details);
  },
  authClient: () => createClient(url, publicKey, opts).auth,
  createUser: (attributes: AdminUserAttributes) => service!.auth.admin.createUser(attributes),
  passwordAuth: {
    async attempt(programme: string, email: string, operation: string) {
      const { data, error } = await service!.rpc("factory_agent_portal_password_attempt", {
        p_slug: programme, p_email: email, p_operation: operation,
      });
      if (error) throw Error("Agent password rate check failed.");
      return data === true;
    },
    async challenge(programme: string, email: string, purpose: string, step: string,
      evidence: { reservation?: string; fingerprint?: string } = {}) {
      const { data, error } = await service!.rpc("factory_agent_portal_password_challenge", {
        p_slug: programme, p_email: email, p_purpose: purpose, p_step: step,
        p_reservation: evidence.reservation ?? null, p_fingerprint: evidence.fingerprint ?? null,
      });
      if (error) throw Error("Agent password challenge failed.");
      return data;
    },
    async activeSession(programme: string, email: string, subject: string, session: string) {
      const { data, error } = await service!.rpc("factory_agent_portal_password_session", {
        p_slug: programme, p_email: email, p_subject: subject, p_session: session,
      });
      return !error && data === true;
    },
    update: (subject: string, attributes: AdminUserAttributes) => service!.auth.admin.updateUserById(subject, attributes),
  },
  lookup: async (programme: string, email: string, subject: string | null = null, issue = false) => {
    const { data, error } = await service!.rpc("factory_agent_portal_auth_identity", {
      p_slug: programme, p_email: email, p_subject: subject, p_issue: issue,
    });
    if (error) throw Error("Agent identity lookup failed.");
    return data;
  },
});
const payments = staging && service ? paymentService((p_action: string, p_data: object) =>
  service.rpc("feedx_payment_worker", { p_action, p_data }), {
  callbackBase: url + "/functions/v1/payment-integrations/callback/billplz",
  makeReturnUrl: (code: string | null, publicShop: boolean, corporate: boolean, agentOrder?: { id: string }) => {
    const origin = agentOrder ? "https://idamans-agent.vercel.app/portal/orders" : corporate ? "https://idamans-staging.vercel.app/track" : publicShop
      ? "https://idamans-shop-staging.vercel.app/track" : "https://idamans-agent.vercel.app/shop";
    const redirect = new URL(origin);
    if (agentOrder) redirect.searchParams.set("id", agentOrder.id);
    if (code) redirect.searchParams.set("ref", code);
    redirect.searchParams.set("payment", "return");
    return redirect.href;
  },
  describeOrder: (number: string) => "Idamans order " + number,
}) : null;
async function verifyStagingWorkload(token: string) {
  if (!staging) throw Error();
  await verifyVercelOidcToken(token, {
    projectId: "prj_6OqDzpEHcAjqrx5NUzbcHuWEL02q",
    ownerId: "team_4Xt5PL4r56PxeproAxgfJgqa",
    environment: "production", // Primary target of the dedicated Staging project.
    issuer: "https://oidc.vercel.com/shadowxs-projects-5e91a0d4",
    audience: "https://vercel.com/shadowxs-projects-5e91a0d4",
  });
}

Deno.serve(createPortalHandler({
  programmes,
  ...identity,
  command: (parameters: Record<string, unknown>) => service!.rpc("factory_agent_portal_v1", parameters),
  commerce: (parameters: Record<string, unknown>) => service!.rpc("factory_agentship_portal", parameters),
  verifyStorefront: verifyStagingWorkload,
  verifyRecipientDelivery: verifyStagingWorkload,
  recipientDelivery: async (parameters: {p_order: string; p_token: string}) => await service!.rpc("factory_agentship_recipient_delivery", parameters),
  startStorefrontPayment: payments?.start,
  startDropshippingPayment: payments ? (programme: string, agentOrder: {id: string; agent_id: string}) =>
    payments.start(programme, null, null, false, null, false, agentOrder) : undefined,
  storefront: (parameters: Record<string, unknown>) => service!.rpc("factory_agent_referral_storefront", parameters),
}));
