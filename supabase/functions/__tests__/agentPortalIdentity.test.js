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
