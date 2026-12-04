// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createPortalHandler } from "../agent-portal-v1/handler.mjs";

const base = "https://example.test/functions/v1/agent-portal-v1";
const verified = { issuer: "https://identity.example.test/", subject: "person-1", email: "agent@example.test" };
const auth = { authorization: "Bearer e30.e30.e30" };
function setup(programmes = new Set(["idamans"]), options = {}) {
  const authenticate = vi.fn().mockResolvedValue(verified);
  const command = vi.fn().mockResolvedValue({ data: { state: "submitted" } });
  const startAuth = vi.fn().mockResolvedValue(undefined);
  const verifyAuth = vi.fn().mockResolvedValue(null);
  const signInPassword = vi.fn().mockResolvedValue(null);
  const startPassword = vi.fn().mockResolvedValue(undefined);
  const completePassword = vi.fn().mockResolvedValue(null);
  const commerce = vi.fn().mockResolvedValue({ data: { items: [] } });
  const verifyStorefront = vi.fn().mockResolvedValue(undefined);
  const storefront = vi.fn().mockResolvedValue({ data: { items: [] } });
  const startStorefrontPayment = vi.fn().mockResolvedValue({ state: "pending" });
  const handler = createPortalHandler({ programmes, authenticate, startAuth, verifyAuth,
    signInPassword, startPassword, completePassword, command, commerce, verifyStorefront, storefront, startStorefrontPayment, ...options });
  return { handler, authenticate, command, startAuth, verifyAuth, signInPassword, startPassword, completePassword,
    commerce, verifyStorefront, storefront, startStorefrontPayment };
}

describe("Agent Portal gateway", () => {
  it("gives checkout conflicts a safe action and logs the same request reference", async () => {
    const { handler, commerce } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const [action, hint] of [
        ["checkout_quote", "checkout_customer_required"],
        ["order_submit", "checkout_quote_changed"],
        ["checkout_quote", "checkout_payment_unavailable"],
        ["consignment_request", "checkout_quote_changed"],
      ]) {
        commerce.mockResolvedValueOnce({ error: { code: "PT409", hint, message: "Internal database detail" } });
        const response = await handler(new Request(`${base}/idamans/trade`, {
          method: "POST", headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ action, data: {} }),
        }));
        expect(response.status).toBe(409);
        const body = await response.json();
        expect(body).toMatchObject({ code: hint, request_id: response.headers.get("X-Request-Id") });
        expect(body.message).not.toContain("Internal database detail");
        expect(JSON.parse(warn.mock.lastCall[0])).toMatchObject({ request_id: body.request_id, action, sqlstate: "PT409", code: hint });
      }
    } finally {
      warn.mockRestore();
    }
  });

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

  it("scopes contact search and detail to the verified Agent and limits checkout contact saves", async () => {
    const { handler, command, commerce } = setup();
    const id = "3d515bde-d16a-4780-a297-116a2722250e";
    const post = (path, data, authenticated = true) => handler(new Request(`${base}/idamans/${path}`, {
      method: "POST", headers: { ...(authenticated ? auth : {}), "content-type": "application/json" },
      body: JSON.stringify(data),
    }));
    expect((await post("contacts/search", { q: "QA Recipient" }, false)).status).toBe(401);
    expect((await post("contacts/search", { q: "QA Recipient", agent_id: id })).status).toBe(400);
    const search = await post("contacts/search", { q: "QA Recipient", page: 2 });
    expect(search.status).toBe(200);
    expect(search.headers.get("cache-control")).toBe("private, no-store");
    expect(command).toHaveBeenCalledExactlyOnceWith({
      p_slug: "idamans", p_issuer: verified.issuer, p_subject: verified.subject, p_email: verified.email,
      p_action: "contacts_list", p_data: { q: "QA Recipient", page: 2 },
    });
    command.mockResolvedValueOnce({ error: { code: "P0002", message: "This contact is unavailable." } });
    expect((await handler(new Request(`${base}/idamans/contacts/detail?id=${id}`, { headers: auth }))).status).toBe(404);
    const save_contact = { email: "recipient@example.test" };
    expect((await post("trade", { action: "order_submit", data: { mode: "wholesale", save_contact } })).status).toBe(400);
    expect((await post("trade", { action: "checkout_quote", data: { mode: "dropshipping", save_contact } })).status).toBe(400);
    expect((await post("trade", { action: "order_submit", data: { mode: "dropshipping", save_contact } })).status).toBe(200);
    expect(commerce).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      p_scope: "trade", p_action: "order_submit", p_data: { mode: "dropshipping", save_contact },
    }));
  });

  it("keeps My Addresses private and forwards only the Agent's address intent", async () => {
    const { handler, command } = setup();
    const path = `${base}/idamans/contacts/my-addresses`;
    const id = "3d515bde-d16a-4780-a297-116a2722250e";
    const address = { recipient: "Example Recipient", postcode: "50000" };
    const patch = body => handler(new Request(path, {
      method: "PATCH", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    expect((await handler(new Request(path))).status).toBe(401);
    expect((await handler(new Request(path + "?agent_id=" + id, { headers: auth }))).status).toBe(400);
    expect((await patch({ id, revision: 1, address, agent_id: id })).status).toBe(400);
    expect((await patch({ id, address })).status).toBe(400);
    expect(command).not.toHaveBeenCalled();
    expect((await handler(new Request(path, { headers: auth }))).status).toBe(200);
    expect(command).toHaveBeenLastCalledWith(expect.objectContaining({
      p_subject: verified.subject, p_action: "contacts_my_list", p_data: {},
    }));
    expect((await patch({ id, revision: 1, address })).status).toBe(200);
    expect(command).toHaveBeenLastCalledWith(expect.objectContaining({
      p_subject: verified.subject, p_action: "contacts_my_edit", p_data: { id, revision: 1, address },
    }));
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

  it("normalizes only the email and validates password lengths and exact request shapes", async () => {
    const { handler, signInPassword, startPassword, completePassword } = setup();
    const post = (path, body) => new Request(`${base}/idamans/auth/password/${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const email = " Agent@Example.test ";
    const password = "  demo-password  ";
    expect((await handler(post("sign-in", { email, password }))).status).toBe(401);
    expect(signInPassword).toHaveBeenCalledExactlyOnceWith("idamans", "agent@example.test", password);
    for (const invalid of ["1234567", "é".repeat(37), "\ud800".repeat(8)]) {
      expect((await handler(post("sign-in", { email, password: invalid }))).status).toBe(400);
    }
    expect((await handler(post("start", { email, purpose: "legacy" }))).status).toBe(400);
    expect((await handler(post("start", { email, purpose: "reset", programme: "other" }))).status).toBe(400);
    const request = await handler(post("start", { email, purpose: "reset" }));
    expect(request.status).toBe(202);
    expect(await request.json()).toEqual({ state: "code_requested" });
    expect(startPassword).toHaveBeenCalledExactlyOnceWith("idamans", "agent@example.test", "reset");
    expect((await handler(post("complete", { email, purpose: "reset", code: "00123456", password }))).status).toBe(400);
    completePassword.mockResolvedValueOnce({ state: "password_updated" });
    const response = await handler(post("complete", { email, purpose: "reset", code: "001234", password }));
    expect(await response.json()).toEqual({ state: "password_updated" });
    expect(completePassword).toHaveBeenCalledExactlyOnceWith("idamans", "agent@example.test", "001234", password, "reset");
    startPassword.mockResolvedValueOnce("limited");
    expect((await handler(post("start", { email, purpose: "register" }))).status).toBe(429);
  });

  it("allows an eight-character Idamans password across Agent flows and keeps other programmes at twelve", async () => {
    const { handler, signInPassword, completePassword } = setup(new Set(["idamans", "other"]));
    const post = (programme, path, body) => handler(new Request(`${base}/${programme}/auth/password/${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const credentials = { email: "agent@example.test", password: "abcd1234" };
    expect((await post("idamans", "sign-in", credentials)).status).toBe(401);
    expect(signInPassword).toHaveBeenCalledWith("idamans", credentials.email, credentials.password);
    for (const purpose of ["register", "setup", "reset"]) {
      const input = { ...credentials, purpose, code: "012345" };
      expect((await post("idamans", "complete", input)).status).toBe(401);
      expect(completePassword).toHaveBeenCalledWith("idamans", input.email, input.code, input.password, purpose);
      expect((await post("other", "complete", input)).status).toBe(400);
    }
    expect((await post("other", "sign-in", credentials)).status).toBe(400);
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

  it("keeps dormant measurement unavailable and admits only the Corporate shop workload when enabled", async () => {
    const purchaseJobs = vi.fn().mockResolvedValue({ data: [] });
    const authorizeWorkload = vi.fn(async (token, surface) => token === "e30.e30.e30" && surface === "shop");
    const disabled = setup(new Set(["idamans"]), { authorizeWorkload });
    const enabled = setup(new Set(["idamans"]), { authorizeWorkload, storefrontMeasurement: purchaseJobs });
    const workload = {
      "x-feedx-idamans-workload": "e30.e30.e30", "x-feedx-storefront-oidc": "e30.e30.e30",
      "x-feedx-storefront-surface": "corporate",
    };
    const post = (headers = workload, action = "claim", data = { providers: ["ga4"] }) =>
      new Request(`${base}/idamans/measurement`, {
        method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ action, data }),
      });
    expect((await disabled.handler(post())).status).toBe(404);
    expect(authorizeWorkload).not.toHaveBeenCalled();
    expect((await enabled.handler(post({}))).status).toBe(503);
    expect((await enabled.handler(post({ ...workload, "x-feedx-idamans-workload": "a.a.a" }))).status).toBe(503);
    expect((await enabled.handler(post({ ...workload, "x-feedx-storefront-surface": "agent" }))).status).toBe(503);
    expect((await enabled.handler(post({ ...workload, ...auth }))).status).toBe(503);
    expect((await enabled.handler(post(workload, "link"))).status).toBe(400);
    expect(purchaseJobs).not.toHaveBeenCalled();
    expect((await enabled.handler(post())).status).toBe(200);
    expect(enabled.verifyStorefront).toHaveBeenLastCalledWith("e30.e30.e30", "public_shop");
    expect(purchaseJobs).toHaveBeenCalledExactlyOnceWith({ action: "claim", data: { providers: ["ga4"] } });
    expect((await disabled.handler(post(workload, "notice", {}))).status).toBe(404);
    expect((await enabled.handler(post({ ...workload, "x-feedx-storefront-surface": "agent" }, "notice", {}))).status).toBe(503);
    expect((await enabled.handler(post(workload, "notice", {}))).status).toBe(200);
    expect(purchaseJobs).toHaveBeenLastCalledWith({ action: "notice", data: {} });
    expect(enabled.storefront).not.toHaveBeenCalled();
  });

  it("requires verified actor and strictly gates public and Admin commerce actions", async () => {
    const { handler, commerce, verifyStorefront, storefront } = setup();
    const post = (section, action, data, extra = {}) => new Request(`${base}/idamans/${section}`, {
      method: "POST", body: JSON.stringify({ action, data }), headers: { "content-type": "application/json", ...extra },
    });
    expect((await handler(post("trade", "order_list", {}))).status).toBe(401);
    expect((await handler(post("trade", "order_approve", {}, auth))).status).toBe(400);
    expect((await handler(post("earnings", "earnings_settle", {}, auth))).status).toBe(400);
    expect((await handler(post("trade", "order_list", {}, auth))).status).toBe(200);
    expect(commerce).toHaveBeenCalledExactlyOnceWith({ p_slug: "idamans", p_issuer: verified.issuer,
      p_subject: verified.subject, p_email: verified.email, p_scope: "trade", p_action: "order_list", p_data: {} });
    const code = "a".repeat(32);
    const workload = { "x-feedx-storefront-oidc": "e30.e30.e30" };
    expect((await handler(post("storefront", "storefront_catalogue", { code }, { ...workload, origin: "https://agent.example.test" }))).status).toBe(403);
    expect((await handler(post("storefront", "storefront_catalogue", { code }, { ...workload, ...auth }))).status).toBe(400);
    expect((await handler(post("storefront", "storefront_catalogue", { code }))).status).toBe(403);
    verifyStorefront.mockRejectedValueOnce(Error("unknown project"));
    expect((await handler(post("storefront", "storefront_catalogue", { code }, workload))).status).toBe(403);
    expect((await handler(post("storefront", "storefront_catalogue", { code }, workload))).status).toBe(200);
    expect(storefront).toHaveBeenCalledExactlyOnceWith({ p_slug: "idamans", p_code: code, p_action: "catalogue", p_data: {} });
    expect((await handler(post("storefront", "storefront_submit", { code }, workload))).status).toBe(400);
    const reviewed = { code, quote_token: "c".repeat(64), fulfilment: { method: "pickup" } };
    storefront.mockResolvedValueOnce({ error: { code: "PT409", hint: "checkout_quote_changed" } });
    const changed = await handler(post("storefront", "storefront_submit", reviewed, workload));
    expect(changed.status).toBe(409);
    expect((await changed.json()).code).toBe("checkout_quote_changed");
    storefront.mockResolvedValueOnce({ error: { code: "PT429", message: "Internal rate details" } });
    const quota = await handler(post("storefront", "storefront_submit", reviewed, workload));
    expect(quota.status).toBe(429);
    expect(await quota.text()).not.toContain("Internal rate details");
  });
  it("selects the Corporate bill return only for authenticated Public Shop workloads", async () => {
    const { handler, startStorefrontPayment, verifyStorefront } = setup();
    const code = "a".repeat(32);
    const lookup = { order_id: "123e4567-e89b-42d3-a456-426614174000", lookup_token: "b".repeat(64) };
    const post = (section, surface, data = lookup) => new Request(`${base}/idamans/${section}`, {
      method: "POST",
      body: JSON.stringify({ action: "storefront_start_payment", data: { code, ...data } }),
      headers: { "content-type": "application/json", "x-feedx-storefront-oidc": "e30.e30.e30", "x-feedx-storefront-surface": surface },
    });
    verifyStorefront.mockRejectedValueOnce(Error("untrusted workload"));
    expect((await handler(post("public-shop", "corporate"))).status).toBe(403);
    expect(startStorefrontPayment).not.toHaveBeenCalled();
    expect((await handler(post("public-shop", "corporate", { ...lookup, return_url: "https://example.test" }))).status).toBe(400);
    expect((await handler(post("public-shop", "corporate"))).status).toBe(200);
    expect(startStorefrontPayment).toHaveBeenLastCalledWith("idamans", code, lookup, true, undefined, true);
    expect((await handler(post("public-shop", "legacy"))).status).toBe(200);
    expect(startStorefrontPayment).toHaveBeenLastCalledWith("idamans", code, lookup, true, undefined, false);
    expect((await handler(post("storefront", "corporate"))).status).toBe(200);
    expect(startStorefrontPayment).toHaveBeenLastCalledWith("idamans", code, lookup, false, undefined, false);
  });
});

describe("Dropshipping boundaries", () => {
  const id = "9f195c4e-e9fe-4761-900b-9a085718d050";

  it("only starts provider payment for the order and Agent authorized by FeedX", async () => {
    const clientOrder = { id };
    const scopedOrder = { id, agent_id: "4e397f6c-aeb8-48ed-b863-0e2822f38655" };
    const commerce = vi.fn().mockResolvedValue({ data: scopedOrder });
    const startDropshippingPayment = vi.fn().mockResolvedValue({ state: "pending" });
    const handler = createPortalHandler({ programmes: new Set(["idamans"]),
      authenticate: async () => verified, commerce, startDropshippingPayment });
    const post = (data) => new Request(`${base}/idamans/trade`, { method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ action: "dropshipping_start_payment", data }),
    });
    expect((await handler(post(scopedOrder))).status).toBe(400);
    commerce.mockResolvedValueOnce({ error: { code: "P0002", message: "Unavailable" } });
    expect((await handler(post(clientOrder))).status).toBe(404);
    expect(startDropshippingPayment).not.toHaveBeenCalled();
    expect((await handler(post(clientOrder))).status).toBe(200);
    expect(commerce).toHaveBeenLastCalledWith(expect.objectContaining({
      p_subject: verified.subject, p_slug: "idamans", p_action: "dropshipping_online_payment", p_data: clientOrder,
    }));
    expect(startDropshippingPayment).toHaveBeenCalledOnce();
    expect(startDropshippingPayment).toHaveBeenCalledWith("idamans", scopedOrder);
  });

  it("requires the workload and separate delivery bearer without using an Agent session", async () => {
    const recipientDelivery = vi.fn().mockResolvedValue({ data: { reference: "AG-D-1", status: "preparing", items: [] } });
    const verifyRecipientDelivery = vi.fn().mockResolvedValue(undefined);
    const authenticate = vi.fn();
    const handler = createPortalHandler({ programmes: new Set(["idamans"]), authenticate, verifyRecipientDelivery, recipientDelivery });
    const post = (lookup_token, headers) => new Request(`${base}/idamans/recipient-delivery`, { method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ order_id: id, lookup_token }),
    });
    const token = "f".repeat(64);
    const workload = { "x-feedx-storefront-oidc": "a.a.a" };
    expect((await handler(post(token))).status).toBe(403);
    expect((await handler(post(token, { ...workload, ...auth }))).status).toBe(400);
    expect((await handler(post("invalid", workload))).status).toBe(400);
    expect(recipientDelivery).not.toHaveBeenCalled();
    const response = await handler(post(token, workload));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reference: "AG-D-1", status: "preparing", items: [] });
    expect(verifyRecipientDelivery).toHaveBeenCalledWith("a.a.a");
    expect(recipientDelivery).toHaveBeenCalledWith({ p_order: id, p_token: token });
    expect(authenticate).not.toHaveBeenCalled();
  });
});
