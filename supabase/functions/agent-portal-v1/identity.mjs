const authRole = "feedx_portal_agent";
const authRealm = "agent_portal_v1";

function claims(token) {
  const segment = token.split(".")[1];
  const bytes = Uint8Array.from(atob(segment.replaceAll("-", "+").replaceAll("_", "/")), (value) => value.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function stagingAgentEmailAccess(raw = "") {
  const hashes = new Set(raw.split(",").map((value) => value.trim().toLowerCase()).filter((value) => /^[0-9a-f]{64}$/.test(value)));
  return {
    enabled: hashes.size > 0,
    async allows(email) {
      if (!hashes.size) return false;
      const input = new TextEncoder().encode(email.trim().toLowerCase());
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
      const digest = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
      return hashes.has(digest);
    },
  };
}

export function createPortalIdentity({ issuer, authClient, createUser, lookup, allowsEmail = async () => true }) {
  async function authenticate(token, programme) {
    const payload = claims(token);
    if (payload.iss !== issuer || payload.aud !== "authenticated" || payload.role !== authRole ||
      payload.app_metadata?.feedx_identity !== authRealm || payload.app_metadata?.feedx_agent_programme !== programme) throw Error();
    const { data, error } = await authClient().getUser(token);
    const user = data?.user;
    if (error || !user || user.id !== payload.sub || user.role !== authRole || !user.email || !user.email_confirmed_at ||
      user.app_metadata?.feedx_identity !== authRealm || user.app_metadata?.feedx_agent_programme !== programme ||
      !await allowsEmail(user.email) || await lookup(programme, user.email, user.id) !== "portal") throw Error();
    return { issuer, subject: user.id, email: user.email };
  }

  return {
    authenticate,
    async startAuth(programme, email) {
      if (!await allowsEmail(email)) return;
      const state = await lookup(programme, email, null, true);
      if (state === "limited") return "limited";
      if (state === "new") {
        const created = await createUser({ email, email_confirm: false, role: authRole,
          app_metadata: { feedx_identity: authRealm, feedx_agent_programme: programme } });
        const user = created.data?.user;
        if (created.error || !user || user.role !== authRole || await lookup(programme, email, user.id) !== "portal") return;
      } else if (state !== "portal") return;
      // Let Supabase Auth apply its existing email-send and OTP rate limits.
      await authClient().signInWithOtp({ email, options: { shouldCreateUser: false } });
    },
    async verifyAuth(programme, email, code) {
      if (!await allowsEmail(email) || await lookup(programme, email) !== "portal") return null;
      const { data, error } = await authClient().verifyOtp({ email, token: code, type: "email" });
      const session = data?.session;
      if (error || !session) return null;
      await authenticate(session.access_token, programme);
      return {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_in: session.expires_in,
        token_type: session.token_type,
      };
    },
  };
}
