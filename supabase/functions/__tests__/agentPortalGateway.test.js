// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createPortalHandler } from "../agent-portal-v1/handler.mjs";

const base = "https://example.test/functions/v1/agent-portal-v1";
const verified = { issuer: "https://identity.example.test/", subject: "person-1", email: "agent@example.test" };
const auth = { authorization: "Bearer e30.e30.e30" };
function setup() {
  const authenticate = vi.fn().mockResolvedValue(verified);
  const command = vi.fn().mockResolvedValue({ data: { state: "submitted" } });
  const startAuth = vi.fn().mockResolvedValue(undefined);
  const verifyAuth = vi.fn().mockResolvedValue(null);
  const handler = createPortalHandler({ programmes: new Set(["idamans"]), authenticate, startAuth, verifyAuth, command });
  return { handler, authenticate, command, startAuth, verifyAuth };
}

describe("Agent Portal gateway", () => {
  it("rejects missing or invalid authentication and denies sign-in for unconfigured programmes", async () => {
    const { handler, authenticate, command } = setup();
    expect((await handler(new Request(`${base}/idamans/session`))).status).toBe(401);
    expect((await handler(new Request(`${base}/other/session`, { headers: auth }))).status).toBe(503);
    authenticate.mockRejectedValueOnce(new Error("invalid signature"));
    expect((await handler(new Request(`${base}/idamans/session`, { headers: auth }))).status).toBe(401);
    expect(command).not.toHaveBeenCalled();
  });

  it("uses the verified subject and programme regardless of supplied body identity", async () => {
    const { handler, command } = setup();
    const result = await handler(new Request(`${base}/idamans/applications`, {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ kind: "individual", contact_name: "Agent", sales_channels: ["Retail"] }),
    }));
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(command).toHaveBeenCalledWith({
      p_slug: "idamans", p_issuer: verified.issuer, p_subject: verified.subject, p_email: verified.email,
      p_action: "register", p_data: { kind: "individual", contact_name: "Agent", sales_channels: ["Retail"] },
    });
    expect((await handler(new Request(`${base}/idamans/profile?agent_id=other`, { headers: auth }))).status).toBe(400);
    expect((await handler(new Request(`${base}/idamans/session`, { headers: { ...auth, origin: "https://portal.example.test" } }))).status).toBe(403);
    expect(command).toHaveBeenCalledTimes(1);
  });

  it("requests a normalised email code and protects invalid or throttled sign-ins", async () => {
    const { handler, startAuth, verifyAuth } = setup();
    const request = (path, data) => new Request(`${base}/idamans/auth/${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
    });
    expect((await handler(request("start", { email: " Example@EXAMPLE.test " }))).status).toBe(202);
    expect(startAuth).toHaveBeenCalledWith("idamans", "example@example.test");
    startAuth.mockResolvedValueOnce("limited");
    expect((await handler(request("start", { email: "example@example.test" }))).status).toBe(429);
    expect((await handler(request("verify", { email: "example@example.test", code: "000000" }))).status).toBe(401);
    expect(verifyAuth).toHaveBeenCalledWith("idamans", "example@example.test", "000000");
  });

  it("does not expose dependency errors or accept invalid product IDs", async () => {
    const { handler, command } = setup();
    expect((await handler(new Request(`${base}/idamans/pricing?sku_id=invalid`, { headers: auth }))).status).toBe(400);
    command.mockResolvedValueOnce({ error: { code: "42501", message: "Agent membership is unavailable." } });
    expect((await handler(new Request(`${base}/idamans/policy`, { headers: auth }))).status).toBe(403);
    command.mockResolvedValueOnce({ error: { code: "XX000", message: "private dependency detail" } });
    const unavailable = await handler(new Request(`${base}/idamans/policy`, { headers: auth }));
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("private dependency detail");
  });
});
