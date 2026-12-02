import { billplzPaymentMethods } from "./billplzMethods.mjs";

const sandbox = "https://www.billplz-sandbox.com";
const billId = /^[A-Za-z0-9_-]{3,80}$/;

class ProviderError extends Error {
  constructor(status) {
    super("Billplz request failed");
    this.status = status;
  }
}

export function billplzAdapter(terms, send = fetch, report = () => {}) {
  const { api_key, environment } = terms;
  if (environment !== "staging" || !api_key) throw Error("Sandbox credentials unavailable");
  async function call(path, method = "GET", fields, version = "v3") {
    const response = await send(sandbox + "/api/" + version + "/" + path, {
      method, body: fields ? new URLSearchParams(fields) : undefined,
      headers: { Authorization: "Basic " + btoa(api_key + ":"), Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new ProviderError(response.status);
    return response.json();
  }
  return {
    async testConnection() {
      const collection = await call("collections/" + encodeURIComponent(terms.merchant_reference));
      if (collection.id !== terms.merchant_reference || collection.status === "inactive") throw Error("Billplz collection verification failed");
    },
    async discoverMethods() {
      await this.testConnection();
      const [collection, gateways] = await Promise.all([
        call("collections/" + encodeURIComponent(terms.merchant_reference) + "/payment_methods"),
        call("payment_gateways", "GET", undefined, "v4").catch(() => null),
      ]);
      if (Array.isArray(gateways?.payment_gateways)) return billplzPaymentMethods(collection, gateways);
      const fpx = await call("fpx_banks").catch(() => null);
      const payment_gateways = Array.isArray(fpx?.banks)
        ? fpx.banks.map(({ name, active }) => ({ code: name, active, category: "fpx" }))
        : undefined;
      return { ...billplzPaymentMethods(collection, { payment_gateways }), gateways_verified: false };
    },
    async create({ callbackUrl, redirectUrl, description }) {
      const references = terms.gateway_code ? {
        reference_1_label: "Bank Code", reference_1: terms.gateway_code,
        reference_2_label: "FeedX payment", reference_2: terms.attempt_id,
      } : { reference_1_label: "FeedX payment", reference_1: terms.attempt_id };
      return normalize(terms, await call("bills", "POST", {
        collection_id: terms.merchant_reference, amount: String(terms.amount_minor), name: terms.buyer_name,
        email: terms.buyer_email, description, ...references,
        callback_url: callbackUrl, redirect_url: redirectUrl, deliver: "false",
      }));
    },
    async read(id, attemptedState) {
      if (!billId.test(id ?? "") || (terms.provider_id && terms.provider_id !== id)) throw Error("Invalid bill reference");
      return normalize(terms, await call("bills/" + id), id, attemptedState);
    },
    async close(id) { await call("bills/" + id, "DELETE"); },
    mayHaveClosed(error) { return error instanceof ProviderError && [404, 409, 422].includes(error.status); },
    creationFailureState(error) {
      // Billplz does not document a create-bill idempotency key.
      return error instanceof ProviderError && [400, 401, 403, 404, 422].includes(error.status) ? "retryable" : "uncertain";
    },
    async authenticateCallback(request) {
      const fields = await billplzCallback(request, terms.signing_key, report);
      if (!fields) return null;
      if (fields.collection_id !== terms.merchant_reference || Number(fields.amount) !== terms.amount_minor ||
          !billId.test(fields.id ?? "") || (terms.provider_id && terms.provider_id !== fields.id) ||
          (terms.gateway_code && ((fields.reference_2 != null && fields.reference_2 !== terms.attempt_id) ||
            (fields.reference_1 != null && fields.reference_1 !== terms.gateway_code)))) {
        report("bill_mismatch");
        return null;
      }
      return { providerId: fields.id, failed: fields.paid === "false" && fields.transaction_status !== "pending" };
    },
  };
}

function normalize(terms, bill, expectedBill, stateOverride) {
  const reference = terms.gateway_code ? bill?.reference_2 : bill?.reference_1;
  if (!billId.test(bill?.id ?? "") || (expectedBill && bill.id !== expectedBill) ||
      bill.collection_id !== terms.merchant_reference || reference !== terms.attempt_id ||
      (terms.gateway_code && bill.reference_1 !== terms.gateway_code) ||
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
  return { attempt_id: terms.attempt_id, provider_id: bill.id, reference,
    merchant_reference: bill.collection_id, amount_minor: terms.amount_minor, currency: terms.currency, state, hosted_url,
    paid_amount_minor: Number.isSafeInteger(paidAmount) ? paidAmount : null,
    paid_at: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null };
}

export async function billplzCallback(request, signingKey, report = () => {}) {
  const reject = (reason) => { report(reason); return null; };
  if (!signingKey) return reject("signing_key_unavailable");
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded" || !request.body) {
    return reject("unexpected_content_type");
  }
  const reader = request.body.getReader();
  let size = 0, source = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8192) { await reader.cancel(); return reject("body_too_large"); }
    source += decoder.decode(value, { stream: true });
  }
  const fields = new URLSearchParams(source + decoder.decode());
  const keys = new Set(fields.keys());
  const signature = fields.get("x_signature");
  if (keys.size !== [...fields].length) return reject("duplicate_fields");
  if (!/^[0-9a-f]{64}$/i.test(signature ?? "")) return reject(signature ? "invalid_signature_format" : "signature_missing");
  fields.delete("x_signature");
  if ([...fields.keys()].some(key => !/^[a-z][a-z0-9_]*$/.test(key))) return reject("invalid_field_names");
  // Billplz sorts concatenated pairs case-insensitively. paid_amount and paid_at precede paidtrue.
  const sourceString = [...fields].map(([key, value]) => key + value).sort((a, b) => {
    const left = a.toLowerCase(), right = b.toLowerCase();
    return left < right ? -1 : left > right ? 1 : 0;
  }).join("|");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(signingKey), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16)), encoder.encode(sourceString));
  return valid ? Object.fromEntries(fields) : reject("signature_mismatch");
}
