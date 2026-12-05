import { authBrand, authMessages, resendProvider } from "../transactional-email/mail.mjs";
import { isAgentEmailOtp, liveAgentOrigin, liveAgentRedirect } from "../_shared/idamansDeployment.mjs";

const purposeType = {
  register: { link: "signup", action: "signup", notification: "agent_registration" },
  setup: { link: "recovery", action: "recovery", notification: "agent_password_setup" },
  reset: { link: "recovery", action: "recovery", notification: "agent_password_recovery" },
};

export function liveAgentPasswordDelivery({ getUser, generateLink, record, senderKey, supabaseUrl, fetcher = fetch }) {
  const send = resendProvider(() => senderKey, fetcher, "production");
  return async ({ email, programme, purpose, subject, reservation, confirm }) => {
    const action = Object.hasOwn(purposeType, purpose) && purposeType[purpose];
    if (!senderKey || !action || programme !== "idamans" ||
        !/^[a-f0-9-]{36}$/.test(subject ?? "") || !/^[a-f0-9-]{36}$/.test(reservation ?? "")) return;
    const validUser = user => user?.id === subject && user.email?.toLowerCase() === email && authBrand(user) === "idamans";
    const current = await getUser(subject);
    if (current.error || !validUser(current.data?.user)) return;
    // For an already-provisioned but unconfirmed Agent, signup issues a
    // confirmation token. An empty password cannot provision a missing user.
    const requested = action.link === "signup" ? { type: "signup", email, password: "" } : { type: "recovery", email };
    const { data, error } = await generateLink({ ...requested, options: { redirectTo: liveAgentRedirect } });
    const code = data?.properties?.email_otp;
    if (error || !validUser(data?.user) || data.properties.verification_type !== action.link ||
        !isAgentEmailOtp(code)) return;
    if ((await confirm())?.subject !== subject) return;
    const [message] = authMessages({ user: data.user, email_data: { email_action_type: action.action, token: code } }, {
      supabaseUrl, origins: { idamans: [liveAgentOrigin] }, agentPurpose: purpose,
    });
    const idempotencyKey = "auth/agent/" + reservation;
    const provider = await send(message, idempotencyKey);
    await record({ p_key: idempotencyKey, p_brand: "idamans", p_provider: provider, p_notification: action.notification });
  };
}


export function liveAgentEmailChangeDelivery({ getUser, generateLink, record, senderKey, supabaseUrl, fetcher = fetch }) {
  const send = resendProvider(() => senderKey, fetcher, "production");
  return async ({ actor, email, reservation }) => {
    if (!senderKey || !reservation) return;
    const validUser = user => user?.id === actor.subject && user.email?.toLowerCase() === actor.email &&
      authBrand(user) === "idamans";
    const existing = await getUser(actor.subject);
    if (existing.error || !validUser(existing.data?.user)) return;

    const options = { redirectTo: liveAgentRedirect };
    const currentType = "email_change_current";
    const newType = "email_change_new";
    const current = await generateLink({ type: currentType, email: actor.email, newEmail: email, options });
    const code = current.data?.properties?.email_otp;
    if (current.error || !validUser(current.data?.user) ||
      current.data.properties.verification_type !== currentType || !isAgentEmailOtp(code)) return;

    const next = await generateLink({ type: newType, email: actor.email, newEmail: email, options });
    if (next.error || !validUser(next.data?.user) || next.data.properties?.verification_type !== newType ||
      !isAgentEmailOtp(next.data.properties.email_otp)) return;
    // GoTrue's action link uses the new email's hash. The generic hashed_token
    // response field is not the token authority for an email_change_new link.
    const link = new URL(next.data.properties.action_link);
    const linkToken = link.searchParams.get("token");
    if (link.origin !== new URL(supabaseUrl).origin || link.pathname !== "/auth/v1/verify" ||
      link.searchParams.get("type") !== "email_change" ||
      link.searchParams.get("redirect_to") !== liveAgentRedirect || !linkToken) return;

    const messages = authMessages({
      user: { ...current.data.user, new_email: email },
      email_data: { email_action_type: "email_change", token: code, token_new: next.data.properties.email_otp, token_hash: linkToken },
    }, { supabaseUrl, origins: { idamans: [liveAgentOrigin] } });

    const outcomes = await Promise.allSettled(messages.map(async (message, index) => {
      const requestKey = "auth/agent/email-change/" + reservation + (index === 0 ? "/current" : "/new");
      const provider = await send(message, requestKey);
      await record({ p_key: requestKey, p_brand: "idamans", p_provider: provider, p_notification: "email_change" });
    }));
    if (outcomes.some(outcome => outcome.status === "rejected")) throw Error("Agent email change mail unavailable");
  };
}
