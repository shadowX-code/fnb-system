import { authBrand, authMessages, resendProvider } from "../transactional-email/mail.mjs";
import { liveAgentOrigin, liveAgentRedirect } from "../_shared/idamansDeployment.mjs";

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
        typeof code !== "string" || !/^\d{8}$/.test(code)) return;
    if ((await confirm())?.subject !== subject) return;
    const [message] = authMessages({ user: data.user, email_data: { email_action_type: action.action, token: code } }, {
      supabaseUrl, origins: { idamans: [liveAgentOrigin] }, agentPurpose: purpose, agentOtpLength: 8,
    });
    const idempotencyKey = "auth/agent/" + reservation;
    const provider = await send(message, idempotencyKey);
    await record({ p_key: idempotencyKey, p_brand: "idamans", p_provider: provider, p_notification: action.notification });
  };
}
