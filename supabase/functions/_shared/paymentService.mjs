const sandbox = "https://www.billplz-sandbox.com";
const orderOrigin = "https://idamans-agent.vercel.app";
const billId = /^[A-Za-z0-9_-]{3,80}$/;
export const paymentId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

class ProviderError extends Error {
  constructor(status) {
    super("Billplz request failed");
    this.status = status;
  }
}

export function billplzAdapter({ api_key, environment }, send = fetch) {
  if (environment !== "staging" || !api_key) throw Error("Sandbox credentials unavailable");
  async function call(path, method = "GET", fields) {
    const response = await send(sandbox + "/api/v3/" + path, {
      method, body: fields ? new URLSearchParams(fields) : undefined,
      headers: { Authorization: "Basic " + btoa(api_key + ":"), Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new ProviderError(response.status);
    return response.json();
  }
  return {
    connection: collection => call("collections/" + encodeURIComponent(collection)),
    create: fields => call("bills", "POST", fields),
    read: id => call("bills/" + id),
    async close(id) { await call("bills/" + id, "DELETE"); },
  };
}

const adapters = { billplz: billplzAdapter };
function getAdapter(terms, send) {
  if (!Object.hasOwn(adapters, terms.provider)) throw Error("Unknown payment provider");
  return adapters[terms.provider](terms, send);
}

function normalize(terms, bill, expectedBill, stateOverride) {
  if (!billId.test(bill?.id ?? "") || (expectedBill && bill.id !== expectedBill) ||
      bill.collection_id !== terms.merchant_reference || bill.reference_1 !== terms.attempt_id ||
      !Number.isSafeInteger(Number(bill.amount)) || Number(bill.amount) !== terms.amount_minor ||
      (bill.currency != null && bill.currency !== terms.currency)) throw Error("Provider bill did not match the order");
  if ((bill.paid === true) !== (bill.state === "paid") || !["due", "paid", "deleted"].includes(bill.state)) throw Error("Unexpected bill state");
  const state = bill.paid ? "paid" : bill.state === "deleted" ? "closed" : stateOverride ?? "pending";
  let hosted_url;
  if (state === "pending" || state === "failed") {
    const url = new URL(bill.url);
    if (url.origin !== sandbox || url.pathname !== "/bills/" + bill.id || url.search || url.hash || url.username || url.password) {
      throw Error("Unexpected hosted payment URL");
    }
    hosted_url = url.href;
  }
  const paidAmount = Number(bill.paid_amount);
  const date = typeof bill.paid_at === "string" ? new Date(bill.paid_at.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/, "$1T$2$3:$4")) : null;
  return { attempt_id: terms.attempt_id, provider_id: bill.id, reference: bill.reference_1,
    merchant_reference: bill.collection_id, amount_minor: terms.amount_minor, currency: terms.currency, state, hosted_url,
    paid_amount_minor: Number.isSafeInteger(paidAmount) ? paidAmount : null,
    paid_at: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null };
}

export async function billplzCallback(request, signingKey) {
  if (!signingKey || request.headers.get("content-type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded" || !request.body) return null;
  const reader = request.body.getReader();
  let size = 0, source = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8192) { await reader.cancel(); return null; }
    source += decoder.decode(value, { stream: true });
  }
  const fields = new URLSearchParams(source + decoder.decode());
  const keys = new Set(fields.keys());
  const signature = fields.get("x_signature");
  if (keys.size !== [...fields].length || !/^[0-9a-f]{64}$/i.test(signature ?? "")) return null;
  fields.delete("x_signature");
  if ([...fields.keys()].some(key => !/^[a-z_]+$/.test(key))) return null;
  const sourceString = [...fields].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => key + value).join("|");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(signingKey), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16)), encoder.encode(sourceString));
  return valid ? Object.fromEntries(fields) : null;
}

export function paymentService(rpc, { callbackBase, send = fetch }) {
  async function worker(action, data) {
    const { data: result, error } = await rpc(action, data);
    if (error) throw Object.assign(Error("Payment authority rejected the request"), { code: error.code });
    return result;
  }
  async function reconcile(terms, candidateBill, { failed = false, close = false } = {}) {
    const id = candidateBill ?? terms.provider_id;
    if (!billId.test(id ?? "") || (terms.provider_id && id !== terms.provider_id)) throw Error("Invalid bill reference");
    const adapter = getAdapter(terms, send);
    const bill = await adapter.read(id);
    const observation = normalize(terms, bill, id, failed ? "failed" : undefined);
    if (observation.state !== "paid" && observation.state !== "closed" &&
        (close || new Date(terms.due_at).getTime() <= Date.now())) {
      try {
        await adapter.close(id);
        return worker("observe", { ...observation, state: "closed", hosted_url: undefined });
      } catch (error) {
        // A bill paid concurrently cannot be deleted. Verify the final state with Billplz.
        if (!(error instanceof ProviderError) || ![404, 409, 422].includes(error.status)) throw error;
        const latest = normalize(terms, await adapter.read(id), id);
        if (!["closed", "paid"].includes(latest.state)) throw error;
        return worker("observe", latest);
      }
    }
    return worker("observe", observation);
  }
  return {
    async start(programme, code, lookup) {
      const terms = await worker("start", { programme, code, lookup });
      if (!terms.attempt_id) return { state: terms.state, hosted_url: terms.hosted_url };
      if (!terms.api_key || !terms.signing_key) {
        await worker("observe", { attempt_id: terms.attempt_id, state: "retryable" });
        return { state: "unavailable" };
      }
      try {
        const redirect = new URL("/shop", orderOrigin);
        redirect.searchParams.set("ref", code);
        redirect.searchParams.set("payment", "return");
        const bill = await getAdapter(terms, send).create({
          collection_id: terms.merchant_reference, amount: String(terms.amount_minor), name: terms.buyer_name,
          email: terms.buyer_email, description: "Idamans order " + terms.order_number,
          reference_1_label: "FeedX payment", reference_1: terms.attempt_id,
          callback_url: callbackBase + "/" + terms.attempt_id, redirect_url: redirect.href,
          deliver: "false",
        });
        return await worker("observe", normalize(terms, bill));
      } catch (error) {
        // Billplz does not document an idempotency key. An ambiguous POST must not mint another bill.
        const state = error instanceof ProviderError && [400, 401, 403, 404, 422].includes(error.status) ? "retryable" : "uncertain";
        await worker("observe", { attempt_id: terms.attempt_id, state });
        return { state };
      }
    },
    async callback(request, attempt_id) {
      const terms = await worker("inspect", { attempt_id });
      const fields = await billplzCallback(request, terms.signing_key);
      if (!fields || fields.collection_id !== terms.merchant_reference || Number(fields.amount) !== terms.amount_minor ||
          !billId.test(fields.id ?? "") || (terms.provider_id && terms.provider_id !== fields.id)) return false;
      if (terms.state === "paid" || terms.state === "review") return true;
      await reconcile(terms, fields.id, { failed: fields.paid === "false" && fields.transaction_status !== "pending" });
      return true;
    },
    async test(integration_id) {
      const terms = await worker("test", { integration_id });
      const collection = await getAdapter(terms, send).connection(terms.merchant_reference);
      if (collection.id !== terms.merchant_reference || collection.status === "inactive") throw Error("Billplz collection verification failed");
      return worker("test_finish", { integration_id, revision: terms.revision });
    },
    async reconcile(attempt_id, integration_id, provider_id, close = false) {
      return reconcile(await worker("inspect", { attempt_id, integration_id }), provider_id, { close });
    },
  };
}
