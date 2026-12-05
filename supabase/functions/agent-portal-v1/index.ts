import { catalogueWithProductPresentation } from "./cataloguePresentation.mjs";
import { paymentService } from "../_shared/paymentService.mjs";
import { idamansDeployment } from "../_shared/idamansDeployment.mjs";
import { liveAgentEmailChangeDelivery, liveAgentPasswordDelivery } from "./liveAgentMail.mjs";
import { idamansPaymentReturnUrl } from "../_shared/paymentEnvironment.mjs";
import { createClient, type AdminUserAttributes, type GenerateLinkParams } from "https://esm.sh/@supabase/supabase-js@2.105.4";
import { verifyVercelOidcToken } from "npm:@vercel/oidc@4.0.7";
import { createPortalIdentity, stagingAgentEmailAccess } from "./identity.mjs";
import { createPortalHandler } from "./handler.mjs";

const url = Deno.env.get("SUPABASE_URL") || "";
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const deployment = idamansDeployment(url);
const staging = deployment?.environment === "staging";
const live = deployment?.live === true;
const testEmailAccess = stagingAgentEmailAccess(Deno.env.get("AGENT_PORTAL_STAGING_TEST_EMAIL_SHA256"));
const liveAgentAllowed = live && Deno.env.get("AGENT_PORTAL_LIVE_ENABLED") === "true" &&
  Deno.env.get("MAIL_IDAMANS_AGENT_AUTH_ENABLED") === "true" && Boolean(Deno.env.get("MAIL_RESEND_IDAMANS_KEY"));
const liveEmailChangeEnabled = liveAgentAllowed && Deno.env.get("AGENT_PORTAL_LIVE_EMAIL_CHANGE_ENABLED") === "true";
const liveEmailChangeTest = stagingAgentEmailAccess(Deno.env.get("AGENT_PORTAL_LIVE_EMAIL_CHANGE_TEST_EMAIL_SHA256"));
const liveShopAllowed = live && Deno.env.get("IDAMANS_LIVE_SHOP_ENABLED") === "true";
const liveMeasurementAllowed = liveShopAllowed && Deno.env.get("IDAMANS_LIVE_MEASUREMENT_ENABLED") === "true";
const allowed = Boolean(key && publicKey) && ((staging && testEmailAccess.enabled) || liveAgentAllowed || liveShopAllowed);
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: "implicit" as const } };
const service = allowed ? createClient(url, key, opts) : null;
const programmes = new Set(allowed ? (Deno.env.get("AGENT_PORTAL_ENABLED_PROGRAMMES") || "").split(",").map((value) => value.trim()).filter(Boolean) : []);
const agentMail = {
  getUser: (subject: string) => service!.auth.admin.getUserById(subject),
  generateLink: (params: GenerateLinkParams) => service!.auth.admin.generateLink(params),
  record: async (params: Record<string, string>) => {
    const { error } = await service!.rpc("transactional_auth_receipt", params);
    if (error) throw Error("Agent email receipt unavailable");
  },
  supabaseUrl: url,
  senderKey: liveAgentAllowed ? Deno.env.get("MAIL_RESEND_IDAMANS_KEY") : "",
};
const deliverEmailChange = liveAgentEmailChangeDelivery(agentMail);
async function emailChangeAvailable(email: string) {
  return staging || (liveAgentAllowed && (liveEmailChangeEnabled || await liveEmailChangeTest.allows(email)));
}
async function emailChangeDestinationAllowed(email: string) {
  return staging ? testEmailAccess.allows(email) : liveEmailChangeEnabled || liveEmailChangeTest.allows(email);
}
const identity = createPortalIdentity({
  issuer: url ? new URL("/auth/v1", url).href : "",
  allowsEmail: staging ? testEmailAccess.allows : undefined,
  legacyOtp: !live,
  deliverPasswordCode: live ? liveAgentPasswordDelivery(agentMail) : undefined,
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
const payments = deployment && service ? paymentService((p_action: string, p_data: object) =>
  service.rpc("feedx_payment_worker", { p_action, p_data }), {
  environment: deployment.environment,
  callbackBase: url + "/functions/v1/payment-integrations/callback/billplz",
  makeReturnUrl: (code, publicShop, corporate, agentOrder) => idamansPaymentReturnUrl(deployment.environment, code, publicShop, corporate, agentOrder),
  describeOrder: (number: string) => "Idamans order " + number,
}) : null;
async function verifyWorkload(token: string, surface: "agent" | "shop") {
  if (!deployment) throw Error();
  await verifyVercelOidcToken(token, deployment.workload(surface));
}

Deno.serve(createPortalHandler({
  programmes,
  emailChangesAvailable: emailChangeAvailable,
  authorizeWorkload: live ? async (token: string, surface: "shop" | "agent") => {
    if (!(surface === "shop" ? liveShopAllowed : liveAgentAllowed)) return false;
    await verifyWorkload(token, surface);
    return true;
  } : undefined,
  ...identity,
  async changeEmail(programme: string, actor: { issuer: string; subject: string; email: string }, email: string, token: string) {
    const attempt = await service!.rpc("factory_agent_portal_password_attempt", {
      p_slug: programme, p_email: actor.email, p_operation: "start",
    });
    if (attempt.error) throw Error("Agent email rate check unavailable");
    if (attempt.data !== true) return "limited";
    if (!await emailChangeDestinationAllowed(email) || email === actor.email.toLowerCase()) return;
    if (live) {
      const reservation = await service!.rpc("factory_agent_reserve_live_email_change", {
        p_slug: programme, p_issuer: actor.issuer, p_subject: actor.subject,
        p_current_email: actor.email.toLowerCase(), p_new_email: email,
      });
      if (reservation.error) throw Error("Agent email change reservation unavailable");
      if (reservation.data) {
        await deliverEmailChange({ actor: { ...actor, email: actor.email.toLowerCase() }, email, reservation: reservation.data });
      }
      return;
    }
    const access = await service!.rpc("factory_agent_email_change_allowed", {
      p_slug: programme, p_issuer: actor.issuer, p_subject: actor.subject, p_email: email,
    });
    if (access.error) throw Error("Agent email eligibility unavailable");
    if (access.data !== true) return;
    const endpoint = new URL("/auth/v1/user", url);
    const response = await fetch(endpoint, {
      method: "PUT",
      headers: { apikey: publicKey, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
      redirect: "error",
      signal: AbortSignal.timeout(6500),
    });
    if (response.status === 429) return "limited";
    if (response.status >= 500) throw Error("Agent email send unavailable");
    // A generic acknowledgment does not disclose whether the destination already exists.
  },
  async verifyEmailChange(programme: string, actor: { subject: string; email: string }, email: string, address: string, code: string) {
    if ((live && address !== "current") || !await emailChangeDestinationAllowed(email)) return;
    const attempt = await service!.rpc("factory_agent_portal_password_attempt", {
      p_slug: programme, p_email: actor.email, p_operation: "complete",
    });
    if (attempt.error) throw Error("Agent email verification rate check unavailable");
    if (attempt.data !== true) return "limited";
    const pending = await service!.rpc("factory_agent_pending_email_change", {
      p_slug: programme, p_subject: actor.subject, p_current_email: actor.email, p_new_email: email,
    });
    if (pending.error) throw Error("Agent email verification unavailable");
    if (pending.data !== true) return;
    const response = await fetch(new URL("/auth/v1/verify", url), {
      method: "POST",
      headers: { apikey: publicKey, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "email_change", token: code, email: address === "current" ? actor.email : email }),
      redirect: "error",
      signal: AbortSignal.timeout(6500),
    });
    if (response.status === 429) return "limited";
    if (!response.ok) return;
    const result = await response.json();
    if (result.user?.id === actor.subject && result.user.email?.toLowerCase() === email) {
      // Confirmation can issue an OTP-only session. It is never a Portal password session.
      if (typeof result.access_token === "string") {
        await fetch(new URL("/auth/v1/logout?scope=local", url), {
          method: "POST", headers: { apikey: publicKey, Authorization: "Bearer " + result.access_token },
          redirect: "error", signal: AbortSignal.timeout(2500),
        }).catch(() => undefined);
      }
      return "verified";
    }
    if (String(result.code) === "200") return "partial";
  },
  command: async (parameters: Record<string, unknown>) => {
    const result = await service!.rpc("factory_agent_portal_v1", parameters);
    return ["catalogue", "pricing"].includes(String(parameters.p_action)) ? catalogueWithProductPresentation(result, service) : result;
  },
  commerce: (parameters: Record<string, unknown>) => service!.rpc("factory_agentship_portal", parameters),
  verifyStorefront: (token: string, surface: string) => verifyWorkload(token, surface === "public_shop" ? "shop" : "agent"),
  verifyRecipientDelivery: (token: string) => verifyWorkload(token, "agent"),
  recipientDelivery: async (parameters: {p_order: string; p_token: string}) => await service!.rpc("factory_agentship_recipient_delivery", parameters),
  startStorefrontPayment: payments?.start,
  startDropshippingPayment: payments ? (programme: string, agentOrder: {id: string; agent_id: string}) =>
    payments.start(programme, null, null, false, null, false, agentOrder) : undefined,
  storefrontMeasurement: liveMeasurementAllowed && service ? ({ action, data }: { action: string; data: object }) =>
    service.rpc("idamans_measurement_workload", { p_action: action, p_data: { ...data, environment: "production" } }) : undefined,
  measuredStorefrontSubmit: liveMeasurementAllowed && service ? (parameters: { p_context: object }) =>
    service.rpc("idamans_measurement_storefront_submit", {
      ...parameters, p_context: { ...parameters.p_context, environment: "production" },
    }) : undefined,
  storefront: async (parameters: Record<string, unknown>) => {
    const result = await service!.rpc("factory_agent_referral_storefront", parameters);
    return parameters.p_action === "catalogue" ? catalogueWithProductPresentation(result, service) : result;
  },
}));
