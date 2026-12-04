import { describe, expect, it, vi } from "vitest";
import { billplzAdapter, billplzCallback } from "../_shared/billplzAdapter.mjs";
import { billplzPaymentMethods } from "../_shared/billplzMethods.mjs";
import { idamansPaymentReturnUrl, paymentDeployment } from "../_shared/paymentEnvironment.mjs";
import { paymentService } from "../_shared/paymentService.mjs";

const attempt = "d977f4e3-e0e2-43a3-8454-379b269bfb81";
const key = "disposable-sandbox-test-key";
const terms = {
  attempt_id: attempt, provider: "billplz", environment: "staging", signing_key: key, api_key: "qa-only",
  amount_minor: 1790, currency: "MYR", merchant_reference: "qa-collection", order_number: "AG-QA",
  buyer_name: "QA", buyer_email: "qa@example.test", due_at: "2090-01-01T00:00:00Z",
};
const bill = { id: "QAtest1", collection_id: "qa-collection", reference_1: attempt, amount: 1790, paid_amount: 0,
  paid: false, state: "due", url: "https://www.billplz-sandbox.com/bills/QAtest1" };

function service(send, input = terms, environment = "staging") {
  const rpc = vi.fn(async (action, data) => ({ data: action === "observe" ? { state: data.state, hosted_url: data.hosted_url } : input }));
  return { rpc, payments: paymentService(rpc, {
    environment, send, callbackBase: "https://staging.example.test/callback",
    makeReturnUrl: code => "https://shop.example.test/shop?ref=" + code,
    describeOrder: number => "Test order " + number,
  }) };
}
async function callback(fields, changed = {}, signedMessage) {
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const message = signedMessage ?? Object.entries(fields).map(([k,v]) => k + v).sort().join("|");
  const signature = Buffer.from(await crypto.subtle.sign("HMAC", hmac, encoder.encode(message))).toString("hex");
  return new Request("https://staging.example.test", { method: "POST", body: new URLSearchParams({ ...fields, ...changed, x_signature: signature }) });
}

describe("Billplz sandbox payment authority", () => {
  it("creates the canonical amount and keeps the private tracking token out of Billplz URLs", async () => {
    const send = vi.fn(async () => Response.json(bill));
    const { payments, rpc } = service(send);
    expect(await payments.start("idamans", "public-ref", { lookup_token: "private-secret" })).toEqual({ state: "pending", hosted_url: bill.url });
    const [url, options] = send.mock.calls[0];
    expect(url).toBe("https://www.billplz-sandbox.com/api/v3/bills");
    expect(options.body.get("amount")).toBe("1790");
    expect(options.body.get("reference_1")).toBe(attempt);
    expect(options.body.get("deliver")).toBe("false");
    expect(options.body.toString()).not.toContain("private-secret");
    expect(rpc).toHaveBeenCalledWith("observe", expect.objectContaining({ state: "pending", currency: "MYR" }));
    expect(() => billplzAdapter({ ...terms, environment: "preview" })).toThrow();
  });

  it("pairs collection-enabled methods with supported active retail gateway codes", () => {
    const method = (code, active) => ({ code, name: code, active });
    const gateway = (code, category, active = true) => ({ code, category, active });
    const collection = { payment_methods: [method("fpx", true), method("ocbc", false), method("boost", true),
      method("duitnow_qr", true), method("billplz", true), method("mgate", true)] };
    const gateways = { payment_gateways: [
      gateway("MB2U0227", "fpx"), gateway("OCBC0229", "fpx", false), gateway("B2B1-OCBC0229", "fpx"),
      gateway("BP-OCBC1", "ocbc"), gateway("BP-FKR01", "billplz"), gateway("BP-RHBQR", "rhbqr"),
      gateway("BP-BST01", "boost"), gateway("BP-MGATE1", "mgate"), gateway("UNKNOWN", "fpx"),
    ] };
    const result = billplzPaymentMethods(collection, gateways);
    expect(result.gateways_verified).toBe(true);
    expect(result.checkout.map(item => item.code).sort()).toEqual(["BP-BST01","BP-FKR01","BP-MGATE1","BP-RHBQR","MB2U0227"]);
    expect(billplzPaymentMethods(collection, null).checkout).toEqual([]);
  });

  it("uses Bank Code and reference 2 for direct routing and reuses the same bill after a method change", async () => {
    const directBill = { ...bill, reference_1: "BP-FKR01", reference_2: attempt };
    const send = vi.fn(async () => Response.json(directBill));
    const direct = service(send, { ...terms, gateway_code: "BP-FKR01" });
    const lookup = { order_id: "order", lookup_token: "private" };
    expect(await direct.payments.start("idamans",null,lookup,true,"BP-FKR01")).toEqual({ state:"pending", hosted_url:bill.url+"?auto_submit=true" });
    expect(direct.rpc).toHaveBeenCalledWith("start",expect.objectContaining({gateway_code:"BP-FKR01"}));
    const form = send.mock.calls[0][1].body;
    expect(form.get("reference_1_label")).toBe("Bank Code");
    expect(form.get("reference_1")).toBe("BP-FKR01");
    expect(form.get("reference_2")).toBe(attempt);
    const signed = { id:bill.id, collection_id:bill.collection_id, amount:"1790", reference_1:"BP-FKR01",reference_2:attempt,paid:"false" };
    expect(await direct.payments.callback(await callback({...signed,reference_2:"different"}),attempt)).toBe(false);
    expect(await direct.payments.callback(await callback(signed),attempt)).toBe(true);
    expect(direct.rpc).toHaveBeenCalledWith("observe",expect.objectContaining({reference:attempt,confirmation_source:"signed_callback"}));
    send.mockClear();
    const reused = service(send, { state:"failed",hosted_url:bill.url,direct:false });
    expect(await reused.payments.start("idamans",null,lookup,true,"BP-BST01")).toEqual({state:"failed",hosted_url:bill.url});
    expect(send).not.toHaveBeenCalled();
  });

  it("returns a pending link without creating another bill, and quarantines ambiguous creation", async () => {
    const send = vi.fn(async () => { throw Error("network timeout"); });
    const pending = service(send, { state: "pending", hosted_url: bill.url });
    expect(await pending.payments.start("idamans", "ref", {})).toEqual({ state: "pending", hosted_url: bill.url });
    expect(send).not.toHaveBeenCalled();
    const ambiguous = service(send);
    expect(await ambiguous.payments.start("idamans", "ref", {})).toEqual({ state: "uncertain" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(ambiguous.rpc).toHaveBeenLastCalledWith("observe", { attempt_id: attempt, state: "uncertain" });
  });

  it("verifies the documented form encoding and rejects modified inputs", async () => {
    const fields = { id: "zq0tm2wc", collection_id: "yhx5t1pp", paid: "true", state: "paid", amount: "100", paid_amount: "100",
      due_at: "2018-9-27", reference_1: attempt, email: "[email protected]", mobile: "", name: "TESTER",
      url: "http://www.billplz-sandbox.com/bills/zq0tm2wc", paid_at: "2018-09-27 15:15:09 +0800" };
    const source = "amount100|collection_idyhx5t1pp|due_at2018-9-27|email[email protected]|idzq0tm2wc|mobile|nameTESTER|" +
      "paid_amount100|paid_at2018-09-27 15:15:09 +0800|paidtrue|reference_1" + attempt +
      "|statepaid|urlhttp://www.billplz-sandbox.com/bills/zq0tm2wc";
    expect(await billplzCallback(await callback(fields, {}, source), key)).toEqual(fields);
    const wrongOrder = source.replace(/paid_amount100\|([^|]+)\|paidtrue/, "paidtrue|paid_amount100|$1");
    expect(await billplzCallback(await callback(fields, {}, wrongOrder), key)).toBeNull();
    expect(await billplzCallback(await callback(fields, { paid_amount: "999" }), key)).toBeNull();
  });

  it("uses the bill lookup after a signed callback and validates merchant, reference, amount and currency", async () => {
    const paid = { ...bill, paid: true, state: "paid", paid_amount: 1790, paid_at: "2026-12-02 09:13:30 +0800" };
    const fields = { id: bill.id, collection_id: bill.collection_id, amount: "1790", paid: "true" };
    const send = vi.fn(async () => Response.json(paid));
    const { payments, rpc } = service(send);
    expect(await payments.callback(await callback(fields, { amount: "10" }), attempt)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(await payments.callback(await callback(fields), attempt)).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith("observe", expect.objectContaining({
      provider_id: bill.id, state: "paid", paid_amount_minor: 1790, paid_at: "2026-12-02T01:13:30.000Z",
    }));
    for (const changed of [{ collection_id: "different" }, { reference_1: "another-order" }, { amount: 13 }, { currency: "USD" }]) {
      const invalid = service(async () => Response.json({ ...paid, ...changed }));
      await expect(invalid.payments.callback(await callback(fields), attempt)).rejects.toThrow();
      expect(invalid.rpc).not.toHaveBeenCalledWith("observe", expect.anything());
    }
  });

  it("acknowledges a repeated authentic callback after settlement without another payment observation", async () => {
    const fields = { id: bill.id, collection_id: bill.collection_id, reference_1: attempt, amount: "1790", paid: "true" };
    const send = vi.fn();
    const settled = service(send, { ...terms, provider_id: bill.id, state: "paid" });
    expect(await settled.payments.callback(await callback(fields), attempt)).toBe(true);
    expect(await settled.payments.callback(await callback(fields), attempt)).toBe(true);
    expect(await settled.payments.callback(await callback(fields, { amount: "10" }), attempt)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(settled.rpc).not.toHaveBeenCalledWith("observe", expect.anything());
  });

  it("resumes a failed bill while open and checks a payment that races bill expiry", async () => {
    const fields = { id: bill.id, collection_id: bill.collection_id, amount: "1790", paid: "false", transaction_status: "failed" };
    const failed = service(async () => Response.json(bill));
    expect(await failed.payments.callback(await callback(fields), attempt)).toBe(true);
    expect(failed.rpc).toHaveBeenLastCalledWith("observe", expect.objectContaining({ state: "failed", hosted_url: bill.url }));
    const closing = service(vi.fn()
      .mockResolvedValueOnce(Response.json(bill))
      .mockResolvedValueOnce(new Response(null, { status: 422 }))
      .mockResolvedValueOnce(Response.json({ ...bill, paid: true, paid_amount: 1790, state: "paid", paid_at: "2026-12-02T01:13:30Z" })),
    { ...terms, provider_id: bill.id, due_at: "2026-12-01T00:00:00Z" });
    expect((await closing.payments.reconcile(attempt)).state).toBe("paid");
    const closed = service(vi.fn().mockResolvedValueOnce(Response.json(bill)).mockResolvedValueOnce(Response.json({})),
      { ...terms, provider_id: bill.id, due_at: "2026-12-01T00:00:00Z" });
    expect((await closed.payments.reconcile(attempt)).state).toBe("closed");
  });
});

describe("Billplz Live preparation", () => {
  const liveTerms = { ...terms, environment: "production", merchant_reference: "kncwbv2w", provider_id: bill.id };
  const liveBill = { ...bill, collection_id: "kncwbv2w", url: "https://www.billplz.com/bills/QAtest1" };

  it("binds known projects and generates same-environment private return routes", () => {
    expect(paymentDeployment("https://oyfobxdoyfuzsodogpgs.supabase.co").environment).toBe("production");
    expect(paymentDeployment("https://ujkzdaaadnvcfayuldmh.supabase.co").environment).toBe("staging");
    expect(paymentDeployment("https://other.supabase.co")).toBeNull();
    expect(idamansPaymentReturnUrl("production", "a+b", true, true)).toBe("https://idamans.com/track?ref=a%2Bb&payment=return");
    expect(idamansPaymentReturnUrl("production", null, false, false, { id:attempt }))
      .toBe("https://agent.idamans.com/portal/orders?id=" + attempt + "&payment=return");
    expect(idamansPaymentReturnUrl("staging", "ref", true, true)).toBe("https://idamans-staging.vercel.app/track?ref=ref&payment=return");
  });

  it("discovers methods on the Live endpoint and excludes Sandbox methods and redirects", async () => {
    const method = code => ({ code, name:code, active:true });
    const send = vi.fn().mockImplementationOnce(async () => Response.json({ id:"kncwbv2w" }))
      .mockImplementationOnce(async () => Response.json({ payment_methods:[method("fpx"), method("BP-FKR01"), method("faker")] }))
      .mockImplementationOnce(async () => Response.json({ payment_gateways:[
        { code:"MB2U0227", category:"fpx", active:true }, { code:"BP-FKR01", category:"fpx", active:true },
      ] }))
      .mockImplementationOnce(async () => Response.json(liveBill))
      .mockImplementationOnce(async () => Response.json({ ...liveBill, url:bill.url }));
    const adapter = billplzAdapter(liveTerms, send);
    const result = await adapter.discoverMethods();
    expect(result.methods.map(row => row.code)).toEqual(["fpx"]);
    expect(result.checkout.map(row => row.code)).toEqual(["MB2U0227"]);
    await expect(adapter.read(bill.id)).resolves.toMatchObject({ hosted_url:liveBill.url });
    await expect(adapter.read(bill.id)).rejects.toThrow("Unexpected hosted payment URL");
    expect(send.mock.calls.map(([url]) => url)).toEqual([
      "https://www.billplz.com/api/v3/collections/kncwbv2w", "https://www.billplz.com/api/v3/collections/kncwbv2w/payment_methods",
      "https://www.billplz.com/api/v4/payment_gateways", "https://www.billplz.com/api/v3/bills/" + bill.id,
      "https://www.billplz.com/api/v3/bills/" + bill.id,
    ]);
    expect(send.mock.calls.every(([, request]) => request.method === "GET" && request.redirect === "error")).toBe(true);
    send.mockClear();
    await expect(service(send, terms, "production").payments.test("integration")).rejects.toThrow("environment mismatch");
    expect(send).not.toHaveBeenCalled();
  });

  it("checks Live callback signatures before reading and keeps replay and reconciliation distinct", async () => {
    const paid = { ...liveBill, paid:true, state:"paid", paid_amount:1790, paid_at:"2026-12-04 09:00:00 +0800" };
    const send = vi.fn(async () => Response.json(paid));
    const { payments, rpc } = service(send, liveTerms, "production");
    const fields = { id:bill.id, collection_id:"kncwbv2w", amount:"1790", paid:"true" };
    expect(await payments.callback(await callback(fields, { amount:"10" }), attempt)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(await payments.callback(await callback(fields), attempt)).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith("observe", expect.objectContaining({ state:"paid", confirmation_source:"signed_callback" }));
    expect(await service(send, { ...liveTerms, state:"paid" }, "production").payments.callback(await callback(fields), attempt)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    await payments.reconcile(attempt, "integration");
    expect(rpc).toHaveBeenLastCalledWith("observe", expect.objectContaining({ state:"paid", confirmation_source:"reconciliation" }));
  });
});

it("uses the verified collection to sync once and preserves the snapshot when discovery fails", async () => {
  const integration = "integration";
  const rpc = vi.fn(async action => ({ data: action === "test" ? { ...terms,revision:1 }
    : action === "methods_begin" ? { claim:"claim",revision:1 } : {} }));
  const send = vi.fn(async url => {
    if (url.endsWith("/payment_methods")) return Response.json({ payment_methods:[{ code:"fpxb2b1",name:"FPX B2B",active:true }] });
    if (url.endsWith("/payment_gateways")) return Response.json({ payment_gateways:[{ code:"B2B1-BCBB0235",category:"fpx_b2b",active:true }] });
    return Response.json({ id:terms.merchant_reference,status:"active" });
  });
  const service = paymentService(rpc,{ send });
  expect(await service.test(integration)).toEqual({ verified:true,methods_sync:"synced" });
  expect(send.mock.calls.filter(([url]) => url.endsWith(terms.merchant_reference))).toHaveLength(1);
  expect(rpc).toHaveBeenCalledWith("methods_finish",expect.objectContaining({ integration_id:integration,claim:"claim",
    catalog:expect.objectContaining({ checkout:[{ code:"B2B1-BCBB0235",group:"fpx",label:"BizChannel@CIMB" }] }) }));
  rpc.mockClear();
  send.mockRejectedValueOnce(new Error("Network error"));
  expect(await service.discoverMethods(integration, true)).toEqual({ methods_sync:"failed" });
  expect(rpc).toHaveBeenCalledWith("methods_begin",{ integration_id:integration,only_if_due:true });
  expect(rpc).toHaveBeenCalledWith("methods_fail",{ integration_id:integration,revision:1,claim:"claim" });
  expect(rpc.mock.calls.map(([action]) => action)).not.toContain("methods_finish");
});

it("shows collection-only methods and inactive routes without allowing direct checkout or a live sandbox simulator",()=>{
  const collection = { payment_methods:[
    { code:"billplz",name:"Billplz",active:true },{ code:"future",name:"Future method",active:true },
    { code:"fpx",name:"Online banking",active:true },
  ] };
  const gateways = { payment_gateways:[
    { code:"BP-FKR01",category:"billplz",active:true },{ code:"MB2U0227",category:"fpx",active:false },
    { code:"TEST0001",category:"fpx",active:true },
  ] };
  const sandbox = billplzPaymentMethods(collection,gateways,"staging");
  expect(sandbox.categories.find(row => row.key === "collection-future")).toMatchObject({ label:"Future method",routes:[] });
  expect(sandbox.categories.find(row => row.key === "fpx_personal").routes).toContainEqual(
    expect.objectContaining({ code:"MB2U0227",active:false }));
  expect(sandbox.checkout.map(row => row.code)).toContain("BP-FKR01");
  const live = billplzPaymentMethods(collection,gateways,"production");
  expect(live.categories.map(row => row.key)).not.toContain("simulator");
  expect(live.checkout).toEqual([]);
});
