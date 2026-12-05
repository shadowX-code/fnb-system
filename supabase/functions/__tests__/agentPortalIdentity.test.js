// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createPortalIdentity, stagingAgentEmailAccess } from "../agent-portal-v1/identity.mjs";

const issuer = "https://ujkzdaaadnvcfayuldmh.supabase.co/auth/v1";
const sub = "the-portal-subject";
const programme = "idamans";
const email = "fixture@example.test";
const role = "feedx_portal_agent";
const metadata = { feedx_identity: "agent_portal_v1", feedx_agent_programme: programme };
const user = { id: sub, email, role, email_confirmed_at: "2026-11-29T00:00:00Z", app_metadata: metadata };
const jwt = (claims = {}) => `e30.${Buffer.from(JSON.stringify({ iss: issuer, aud: "authenticated", sub, role, app_metadata: metadata, ...claims })).toString("base64url")}.test`;

function setup(allowsEmail) {
  const getUser = vi.fn().mockResolvedValue({ data: { user } });
  const signInWithOtp = vi.fn().mockResolvedValue({ data: {} });
  const verifyOtp = vi.fn().mockResolvedValue({ data: { session: { access_token: jwt(), refresh_token: "test", expires_in: 3600, token_type: "bearer" } } });
  const createUser = vi.fn().mockResolvedValue({ data: { user } });
  const lookup = vi.fn().mockResolvedValue("portal");
  const identity = createPortalIdentity({ issuer, authClient: () => ({ getUser, signInWithOtp, verifyOtp }), createUser, lookup, allowsEmail });
  return { identity, getUser, signInWithOtp, verifyOtp, createUser, lookup };
}

describe("Supabase Agent identity boundary", () => {
  it("fails closed with no valid Staging test mailbox and denies any address outside the allowlist", async () => {
    expect(stagingAgentEmailAccess().enabled).toBe(false);
    expect(stagingAgentEmailAccess("invalid").enabled).toBe(false);
    const permitted = stagingAgentEmailAccess(createHash("sha256").update(email).digest("hex"));
    expect(permitted.enabled).toBe(true);
    expect(await permitted.allows(" FIXTURE@Example.test ")).toBe(true);
    const { identity, lookup, createUser, verifyOtp } = setup(permitted.allows);
    await identity.startAuth(programme, "different@example.test");
    expect(await identity.verifyAuth(programme, "different@example.test", "000000")).toBeNull();
    expect(createUser).not.toHaveBeenCalled();
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    await expect(setup(async () => false).identity.authenticate(jwt(), programme)).rejects.toThrow();
  });

  it("requires the environment, verified user, restricted Auth role and record-level programme binding", async () => {
    const { identity, getUser, lookup } = setup();
    await expect(identity.authenticate(jwt({ iss: "https://prod.example.test/auth/v1" }), programme)).rejects.toThrow();
    await expect(identity.authenticate(jwt({ role: "authenticated" }), programme)).rejects.toThrow();
    await expect(identity.authenticate(jwt(), "other-programme")).rejects.toThrow();
    expect(getUser).not.toHaveBeenCalled();
    getUser.mockResolvedValueOnce({ error: { code: "bad_jwt" } });
    await expect(identity.authenticate(jwt(), programme)).rejects.toThrow();
    lookup.mockResolvedValueOnce("blocked");
    await expect(identity.authenticate(jwt(), programme)).rejects.toThrow();
    await expect(identity.authenticate(jwt(), programme)).resolves.toEqual({ issuer, subject: sub, email });
  });

  it("never sends or verifies a portal code for an Employee or other Auth account", async () => {
    const { identity, lookup, signInWithOtp, verifyOtp, createUser } = setup();
    lookup.mockResolvedValue("blocked");
    await identity.startAuth(programme, email);
    expect(await identity.verifyAuth(programme, email, "000000")).toBeNull();
    expect(createUser).not.toHaveBeenCalled();
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("provisions a dedicated role before requesting code delivery and rechecks the token before returning it", async () => {
    const { identity, createUser, lookup, signInWithOtp, getUser } = setup();
    lookup.mockResolvedValueOnce("new");
    await identity.startAuth(programme, email);
    expect(createUser).toHaveBeenCalledWith({ email, email_confirm: false, role, app_metadata: metadata });
    expect(signInWithOtp).toHaveBeenCalledWith({ email, options: { shouldCreateUser: false } });
    expect((await identity.verifyAuth(programme, email, "123456")).token_type).toBe("bearer");
    getUser.mockResolvedValueOnce({ data: { user: { ...user, role: "authenticated" } } });
    await expect(identity.verifyAuth(programme, email, "123456")).rejects.toThrow();
  });
});

describe("Agent password auth", () => {
  const sessionId = "051cf266-9fb8-489f-9a01-52883c0eabd6";
  const passwordUser = { ...user, app_metadata: { ...metadata, feedx_agent_password_enabled: true } };
  const passwordJwt = jwt({ session_id: sessionId, amr: [{ method: "password", timestamp: 1 }] });
  const session = { access_token: passwordJwt, refresh_token: "fixture", expires_in: 3600, token_type: "bearer" };

  function fixture(options = {}) {
    const lookup = vi.fn().mockResolvedValue("portal");
    const getUser = vi.fn().mockResolvedValue({ data: { user: passwordUser } });
    const signInWithPassword = vi.fn().mockResolvedValue({ data: { session } });
    const signInWithOtp = vi.fn().mockResolvedValue({});
    const verifyOtp = vi.fn().mockResolvedValue({ data: { session: { access_token: jwt() } } });
    const createUser = vi.fn().mockResolvedValue({ data: { user } });
    const allowsEmail = vi.fn().mockResolvedValue(true);
    const passwordAuth = {
      attempt: vi.fn().mockResolvedValue(true),
      challenge: vi.fn().mockResolvedValue({ subject: sub }),
      activeSession: vi.fn().mockResolvedValue(true),
      update: vi.fn().mockResolvedValue({}),
    };
    const authClient = () => ({ getUser, signInWithPassword, signInWithOtp, verifyOtp });
    const identity = createPortalIdentity({ issuer, authClient, createUser, lookup, allowsEmail, passwordAuth, ...options });
    return { identity, lookup, getUser, signInWithPassword, signInWithOtp, verifyOtp, createUser, allowsEmail, passwordAuth };
  }

  it("counts attempts before checking email or identity, and never signs into an excluded account", async () => {
    const { identity, allowsEmail, passwordAuth, signInWithPassword } = fixture();
    passwordAuth.attempt.mockResolvedValueOnce(false);
    expect(await identity.signInPassword(programme, email, "fixture-password")).toBe("limited");
    expect(allowsEmail).not.toHaveBeenCalled();
    expect(passwordAuth.challenge).not.toHaveBeenCalled();
    passwordAuth.challenge.mockResolvedValueOnce(null);
    expect(await identity.signInPassword(programme, email, "fixture-password")).toBeNull();
    expect(signInWithPassword).not.toHaveBeenCalled();
    signInWithPassword.mockResolvedValueOnce({ error: { code: "invalid_credentials" } });
    expect(await identity.signInPassword(programme, email, "fixture-password")).toBeNull();
    expect(await identity.signInPassword(programme, email, "fixture-password")).toEqual(session);
  });

  it("enforces current password marker, password AMR and live session after setup", async () => {
    const { identity, passwordAuth, verifyOtp } = fixture();
    await expect(identity.authenticate(jwt(), programme)).rejects.toThrow();
    await expect(identity.authenticate(passwordJwt, programme)).resolves.toEqual({ issuer, subject: sub, email });
    expect(passwordAuth.activeSession).toHaveBeenCalledExactlyOnceWith(programme, email, sub, sessionId);
    passwordAuth.activeSession.mockResolvedValueOnce(false);
    await expect(identity.authenticate(passwordJwt, programme)).rejects.toThrow();
    passwordAuth.challenge.mockResolvedValueOnce(null);
    expect(await identity.verifyAuth(programme, email, "123456")).toBeNull();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("rejects a Live access token issued for the previous email even if its session still exists", async () => {
    const next = "new-inbox@example.test";
    const { identity, getUser, passwordAuth } = fixture({ legacyOtp:false });
    getUser.mockResolvedValue({ data:{ user:{ ...passwordUser, email:next } } });
    const amr = [{ method:"password",timestamp:1 }];
    await expect(identity.authenticate(jwt({ session_id:sessionId, amr, email }), programme)).rejects.toThrow();
    expect(passwordAuth.activeSession).not.toHaveBeenCalled();
    await expect(identity.authenticate(jwt({ session_id:sessionId, amr, email:next }), programme))
      .resolves.toEqual({ issuer, subject:sub, email:next });
  });

  it("provisions and confirms registration challenge before accepting its code, then opens a password session", async () => {
    const { identity, createUser, passwordAuth, signInWithOtp, signInWithPassword } = fixture();
    passwordAuth.challenge.mockResolvedValueOnce({ state: "new" }).mockResolvedValueOnce({ subject: sub, reservation: "issued" });
    await identity.startPassword(programme, email, "register");
    expect(createUser).toHaveBeenCalledExactlyOnceWith({ email, email_confirm: false, role, app_metadata: { ...metadata, feedx_agent_password_registration: true } });
    expect(signInWithOtp).toHaveBeenCalledExactlyOnceWith({ email, options: { shouldCreateUser: false } });
    expect(passwordAuth.challenge.mock.lastCall).toEqual([programme, email, "register", "confirm", { reservation: "issued" }]);
    const password = "  fixture-password  ";
    const code = "012345";
    const providerToken = createHash("sha224").update(email + code).digest("hex");
    const fingerprint = createHash("sha256").update(providerToken).digest("hex");
    expect(await identity.completePassword(programme, email, code, password, "register")).toEqual(session);
    expect(passwordAuth.challenge.mock.lastCall).toEqual([programme, email, "register", "consume", { fingerprint }]);
    expect(passwordAuth.update).toHaveBeenCalledExactlyOnceWith(sub, { password, app_metadata: { feedx_agent_password_enabled: true } });
    expect(signInWithPassword).toHaveBeenCalledExactlyOnceWith({ email, password });
  });

  it("refuses an unbound code or mismatched verified subject and never returns a recovery token", async () => {
    const { identity, passwordAuth, verifyOtp, signInWithPassword } = fixture();
    passwordAuth.challenge.mockResolvedValueOnce(null);
    expect(await identity.completePassword(programme, email, "123456", "fixture-password", "setup")).toBeNull();
    expect(verifyOtp).not.toHaveBeenCalled();
    passwordAuth.challenge.mockResolvedValueOnce({ subject: "other-subject" });
    expect(await identity.completePassword(programme, email, "123456", "fixture-password", "reset")).toBeNull();
    expect(passwordAuth.update).not.toHaveBeenCalled();
    expect(await identity.completePassword(programme, email, "123456", "fixture-password", "reset"))
      .toEqual({ state: "password_updated" });
    expect(passwordAuth.update).toHaveBeenCalledOnce();
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});
