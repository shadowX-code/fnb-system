import { createHash } from "node:crypto";

const authRole = "feedx_portal_agent";
const authRealm = "agent_portal_v1";
const passwordMarker = "feedx_agent_password_enabled";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function claims(token) {
  const segment = token.split(".")[1];
  const bytes = Uint8Array.from(atob(segment.replaceAll("-", "+").replaceAll("_", "/")), (value) => value.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function authSession(session) {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in,
    token_type: session.token_type,
  };
}

function passwordMethod(payload) {
  return Array.isArray(payload.amr) && payload.amr.some((entry) => entry?.method === "password");
}

function otpFingerprint(email, code) {
  // GoTrue uses SHA-224 over the normalized email followed by the OTP.
  // The extra hash keeps the provider credential out of the RPC and DB ledger.
  const providerToken = createHash("sha224").update(email + code).digest("hex");
  return createHash("sha256").update(providerToken).digest("hex");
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

export function createPortalIdentity({
  issuer, authClient, createUser, lookup, allowsEmail = async () => true, passwordAuth, deliverPasswordCode, legacyOtp = true, reportOtpFailure = (/** @type {{programme: string, purpose: string, code: string, status: number | null}} */ _details) => {},
}) {
  async function verifiedAccount(token, programme) {
    const payload = claims(token);
    if (payload.iss !== issuer || payload.aud !== "authenticated" || payload.role !== authRole ||
      payload.app_metadata?.feedx_identity !== authRealm || payload.app_metadata?.feedx_agent_programme !== programme) throw Error();
    const { data, error } = await authClient().getUser(token);
    const user = data?.user;
    if (error || !user || user.id !== payload.sub || user.role !== authRole || !user.email || !user.email_confirmed_at ||
      user.app_metadata?.feedx_identity !== authRealm || user.app_metadata?.feedx_agent_programme !== programme ||
      !await allowsEmail(user.email) || await lookup(programme, user.email, user.id) !== "portal") throw Error();
    return { payload, user };
  }

  async function authenticate(token, programme) {
    const { payload, user } = await verifiedAccount(token, programme);
    if (user.app_metadata.feedx_agent_password_registration === true && user.app_metadata[passwordMarker] !== true) throw Error();
    if (user.app_metadata[passwordMarker] === true &&
      ((!legacyOtp && payload.email?.toLowerCase() !== user.email.toLowerCase()) || !passwordMethod(payload) || !uuid.test(payload.session_id ?? "") ||
        !await passwordAuth.activeSession(programme, user.email, user.id, payload.session_id))) throw Error();
    return { issuer, subject: user.id, email: user.email };
  }

  async function provision(programme, email, registration = false) {
    const { data, error } = await createUser({ email, email_confirm: false, role: authRole,
      app_metadata: { feedx_identity: authRealm, feedx_agent_programme: programme, ...(registration && {feedx_agent_password_registration:true}) } });
    const user = data?.user;
    return !error && user?.role === authRole && await lookup(programme, email, user.id) === "portal";
  }

  async function legacyAllowed(programme, email) {
    return !passwordAuth || Boolean(await passwordAuth.challenge(programme, email, "legacy", "inspect"));
  }

  async function passwordSession(programme, email, password, subject) {
    const { data, error } = await authClient().signInWithPassword({ email, password });
    const session = data?.session;
    if (error || !session) return null;
    const actual = await authenticate(session.access_token, programme);
    if (actual.subject !== subject || actual.email.toLowerCase() !== email || !passwordMethod(claims(session.access_token))) return null;
    return authSession(session);
  }

  return {
    authenticate,
    async startAuth(programme, email) {
      if (!legacyOtp || !await allowsEmail(email)) return;
      const state = await lookup(programme, email, null, true);
      if (state === "limited") return "limited";
      if (state === "new") {
        if (!await provision(programme, email)) return;
      } else if (state !== "portal") return;
      if (!await legacyAllowed(programme, email)) return;
      await authClient().signInWithOtp({ email, options: { shouldCreateUser: false } });
    },
    async verifyAuth(programme, email, code) {
      if (!legacyOtp || !await allowsEmail(email) || await lookup(programme, email) !== "portal" ||
        !await legacyAllowed(programme, email)) return null;
      const { data, error } = await authClient().verifyOtp({ email, token: code, type: "email" });
      const session = data?.session;
      if (error || !session) return null;
      await authenticate(session.access_token, programme);
      return authSession(session);
    },
    async signInPassword(programme, email, password) {
      if (!await passwordAuth.attempt(programme, email, "sign-in")) return "limited";
      if (!await allowsEmail(email)) return null;
      const access = await passwordAuth.challenge(programme, email, "sign-in", "inspect");
      return access?.subject ? passwordSession(programme, email, password, access.subject) : null;
    },
    async startPassword(programme, email, purpose) {
      if (!await passwordAuth.attempt(programme, email, "start")) return "limited";
      if (!await allowsEmail(email)) return;
      let challenge = await passwordAuth.challenge(programme, email, purpose, "reserve");
      if (purpose === "register" && challenge?.state === "new") {
        await provision(programme, email, true);
        // A concurrent request can have provisioned the same email. The
        // reservation re-checks whose identity won and serializes delivery.
        challenge = await passwordAuth.challenge(programme, email, purpose, "reserve");
      }
      if (!challenge?.reservation) return;
      if (deliverPasswordCode) {
        await deliverPasswordCode({
          email, programme, purpose, subject: challenge.subject, reservation: challenge.reservation,
          confirm: () => passwordAuth.challenge(programme, email, purpose, "confirm", { reservation: challenge.reservation }),
        });
        return;
      }
      const { error } = await authClient().signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) {
        const code = /^[a-z0-9_]{1,64}$/.test(error.code ?? "") ? error.code : "unknown";
        reportOtpFailure({ programme, purpose, code, status: Number.isInteger(error.status) ? error.status : null });
        return;
      }
      await passwordAuth.challenge(programme, email, purpose, "confirm", { reservation: challenge.reservation });
    },
    async completePassword(programme, email, code, password, purpose) {
      if (!await passwordAuth.attempt(programme, email, "complete")) return "limited";
      if (!await allowsEmail(email)) return null;
      const reservation = await passwordAuth.challenge(programme, email, purpose, "consume", {
        fingerprint: otpFingerprint(email, code),
      });
      if (!reservation?.subject) return null;
      const { data, error } = await authClient().verifyOtp({ email, token: code, type: "email" });
      if (error || !data?.session) return null;
      const { user } = await verifiedAccount(data.session.access_token, programme);
      if (user.id !== reservation.subject || user.email.toLowerCase() !== email) return null;

      const updated = await passwordAuth.update(user.id, { password, app_metadata: { [passwordMarker]: true } });
      if (updated.error) {
        if (updated.error.code === "weak_password") return "weak_password";
        return "unavailable";
      }
      if (purpose !== "register") return { state: "password_updated" };
      return await passwordSession(programme, email, password, user.id).catch(() => null) ?? "unavailable";
    },
  };
}
