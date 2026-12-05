import { isAgentEmailOtp } from "../_shared/idamansDeployment.mjs";
import { readCommerceCommand } from "./commerce.mjs";

const routes = {
  "POST auth/start": "start_auth",
  "POST auth/verify": "verify_auth",
  "POST auth/password/sign-in": "sign_in_password",
  "POST auth/password/start": "start_password",
  "POST auth/password/complete": "complete_password",
  "POST applications": "register",
  "GET application": "application",
  "GET session": "session",
  "GET profile": "profile",
  "PATCH profile": "update_profile",
  "GET account": "account",
  "POST account/change": "account_change",
  "POST account/email": "account_email",
  "POST account/email/verify": "account_email_verify",
  "POST contacts/search": "contacts_list",
  "GET contacts/detail": "contacts_get",
  "POST contacts": "contacts_create",
  "PATCH contacts": "contacts_edit",
  "POST contacts/archive": "contacts_archive",
  "GET contacts/my-addresses": "contacts_my_list",
  "POST contacts/my-addresses": "contacts_my_create",
  "PATCH contacts/my-addresses": "contacts_my_edit",
  "POST contacts/my-addresses/remove": "contacts_my_remove",
  "GET agreement": "agreement",
  "POST agreement/accept": "accept_agreement",
  "GET policy": "policy",
  "GET catalogue": "catalogue",
  "GET pricing": "pricing",
  "GET workspace": "workspace",
  "POST trade": "trade",
  "POST earnings": "earnings",
  "POST storefront": "storefront",
  "POST public-shop": "public_shop",
  "POST measurement": "measurement",
  "POST recipient-delivery": "recipient_delivery",
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const passwordFields = {
  sign_in_password: ["email", "password"],
  start_password: ["email", "purpose"],
  complete_password: ["email", "purpose", "code", "password"],
};
const passwordPurposes = new Set(["register", "setup", "reset"]);
const checkoutActions = new Set(["checkout_quote", "order_submit", "consignment_request", "storefront_submit", "storefront_quote"]);
const checkoutErrors = {
  storefront_setup_required: [409, "This shop is not accepting orders yet. Contact Idamans for help."],
  checkout_payment_unavailable: [409, "A payment method for this channel is unavailable. Contact the programme operator."],
  checkout_customer_required: [409, "Your account needs an active Factory Customer link. Contact the programme operator to complete your setup."],
  checkout_quote_changed: [409, "The price, product or programme terms changed. Review your refreshed cart before submitting."],
  checkout_consignment_overdue: [409, "Settle overdue consignment balances in Payments before requesting more stock."],
  checkout_consignment_limit: [409, "This request exceeds your available consignment packs. Reduce the quantity or check your current exposure."],
  checkout_consignment_approval: [409, "Consignment requires approval and a pack limit. Contact the programme operator."],
  checkout_product_unavailable: [404, "A selected product is unavailable. Remove it or choose another product."],
  checkout_policy_unavailable: [404, "No published programme policy currently applies. Contact the programme operator."],
  checkout_minimum: [400, "Your order is below the current minimum. Check the minimum shown in your cart."],
  checkout_rank_unavailable: [409, "Your programme rank needs to be updated. Contact the programme operator."],
  checkout_request_used: [409, "This submission ID is already in use. Check your order or consignment history before trying again."],
};
const checkoutDatabaseMessages = new Map([
  ["Overdue consignment balances must be settled before replenishment.", "checkout_consignment_overdue"],
  ["The consignment exposure limit would be exceeded.", "checkout_consignment_limit"],
  ["Consignment approval and an active exposure limit are required.", "checkout_consignment_approval"],
  ["An eligible retail pack is unavailable.", "checkout_product_unavailable"],
  ["The programme retail pack is unavailable.", "checkout_product_unavailable"],
  ["The product is not eligible under this policy.", "checkout_product_unavailable"],
  ["The tier is unavailable under this policy.", "checkout_rank_unavailable"],
  ["Consignment is disabled by this policy.", "checkout_consignment_approval"],
  ["No programme policy applies.", "checkout_policy_unavailable"],
  ["The request ID has already been used.", "checkout_request_used"],
]);

function normalizedEmail(email) {
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+[.][^\s@]+$/.test(email.trim())) throw Error();
  return email.trim().toLowerCase();
}

function readPasswordAuth(action, data, minimumPasswordLength) {
  const fields = passwordFields[action];
  if (Object.keys(data).length !== fields.length || fields.some((field) => !Object.hasOwn(data, field))) throw Error();
  if ("purpose" in data && !passwordPurposes.has(data.purpose)) throw Error();
  if ("code" in data && !isAgentEmailOtp(data.code)) throw Error();
  if ("password" in data && (typeof data.password !== "string" || !data.password.isWellFormed() ||
    [...data.password].length < minimumPasswordLength || new TextEncoder().encode(data.password).length > 72)) throw Error();
  return { ...data, email: normalizedEmail(data.email) };
}

async function readJson(request, payload = "") {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !request.body) throw Error();
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let source = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > (payload === "contacts" ? 24576 : payload ? 1405000 : 8192)) {
      await reader.cancel();
      throw Error();
    }
    source += decoder.decode(value, { stream: true });
  }
  const data = JSON.parse(source + decoder.decode());
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
  if (size > 8192 && !["account", "contacts"].includes(payload) && (!["order_payment", "consignment_settlement_payment", "storefront_payment"].includes(data.action) || !data.data?.slip)) throw Error();
  return data;
}

export function createPortalHandler({
  programmes, authenticate, startAuth, verifyAuth, signInPassword, startPassword, completePassword,
  emailChangesAvailable = /** @type {boolean | ((email: string) => Promise<boolean>)} */ (true),
  authorizeWorkload, storefrontMeasurement, measuredStorefrontSubmit,
  command, commerce, changeEmail, verifyEmailChange, verifyStorefront, storefront, startStorefrontPayment, startDropshippingPayment, verifyRecipientDelivery, recipientDelivery,
}) {
  return async (request) => {
    const request_id = crypto.randomUUID();
    const json = (status, data) => Response.json(data, { status, headers: {
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Request-Id": request_id,
    } });
    const error = (status, code, message) => json(status, { code, message, request_id });

    const unavailable = () => error(503, "unavailable", "The Agent Portal is temporarily unavailable.");
    async function reply(operation, commerceAction) {
      try {
        const result = await operation();
        if (!result.error) return json(200, result.data);
        if (result.error.code === "PT409" && result.error.hint === "delivery_fee_pending") {
          return error(409, "delivery_fee_pending", "Wait for the programme to confirm your delivery fee before submitting payment.");
        }
        if (result.error.code === "PT409" && result.error.hint === "wholesale_payment_expired") {
          return error(409, "wholesale_payment_expired", "The payment deadline has passed. Place a new order to continue.");
        }
        if (checkoutActions.has(commerceAction)) {
          const { code: sqlstate, hint, message } = result.error;
          const code = sqlstate === "PT409" && Object.hasOwn(checkoutErrors, hint) ? hint
            : /^The minimum (wholesale|Dropshipping) order is /.test(message ?? "") ? "checkout_minimum"
            : checkoutDatabaseMessages.get(message);
          // Correlate the Portal reference with the RPC outcome without logging cart or identity data.
          console.warn(JSON.stringify({ event: "agentship_checkout_rejected", request_id, action: commerceAction, sqlstate, code }));
          if (code) return error(checkoutErrors[code][0], code, checkoutErrors[code][1]);
        }
        switch (result.error.code) {
          case "22023":
            return error(400, "invalid_request", result.error.message);
          case "22P02":
          case "22003":
          case "22007":
            return error(400, "invalid_request", "Check the request fields.");
          case "42501":
            return error(403, "forbidden", result.error.message);
          case "P0002":
            return error(404, "not_found", result.error.message);
          case "55000":
          case "PT409":
            return error(409, "state_conflict", result.error.message);
          case "23505":
            return error(409, "state_conflict", "A matching record already exists.");
          case "PT429":
            return error(429, "rate_limited", "Too many requests. Try again later.");
          default:
            return unavailable();
        }
      } catch {
        return unavailable();
      }
    }

    const url = new URL(request.url);
    const path = url.pathname.match(/^(?:\/functions\/v1)?\/agent-portal-v1\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/([a-z/-]+)$/);
    const action = path && routes[`${request.method} ${path[2]}`];
    if (!action || (action === "measurement" && !storefrontMeasurement)) return error(404, "not_found", "Endpoint unavailable.");
    if (request.headers.has("origin")) return error(403, "forbidden", "Use the Agent Portal server.");
    const programme = path[1];
    if (authorizeWorkload) {
      const token = request.headers.get("x-feedx-idamans-workload") || "";
      try {
        if (programme !== "idamans" || token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return unavailable();
        if (!await authorizeWorkload(token, ["public_shop", "measurement"].includes(action) ? "shop" : "agent")) return unavailable();
      } catch {
        return unavailable();
      }
    }
    if (action === "start_auth" || action === "verify_auth") {
      if (!programmes.has(programme)) return error(503, "unavailable", "Portal sign-in is unavailable for this programme.");
      let data;
      try {
        if (url.search) throw Error();
        data = await readJson(request);
        if (typeof data.email !== "string" || data.email.length > 254 ||
          !/^[^\s@]+@[^\s@]+[.][^\s@]+$/.test(data.email.trim()) ||
          Object.keys(data).length !== (action === "verify_auth" ? 2 : 1) ||
          (action === "verify_auth" && !isAgentEmailOtp(data.code))) throw Error();
      } catch {
        return error(400, "invalid_request", "Check the sign-in details.");
      }
      const email = data.email.trim().toLowerCase();
      if (action === "start_auth") {
        try {
          if (await startAuth(programme, email) === "limited") {
            return error(429, "rate_limited", "Too many sign-in requests. Try again later.");
          }
        } catch {
          // A consistent reply avoids revealing whether an address is registered.
        }
        return json(202, { state: "code_requested" });
      }
      try {
        const session = await verifyAuth(programme, email, data.code);
        if (session) return json(200, session);
      } catch {
        // Provider and identity errors share the same sign-in result.
      }
      return error(401, "unauthorized", "The sign-in code is invalid or expired.");
    }

    if (Object.hasOwn(passwordFields, action)) {
      if (!programmes.has(programme)) return error(503, "unavailable", "Portal sign-in is unavailable for this programme.");
      const minimumPasswordLength = programme === "idamans" ? 8 : 12;
      let data;
      try {
        if (url.search) throw Error();
        data = readPasswordAuth(action, await readJson(request), minimumPasswordLength);
      } catch {
        return error(400, "invalid_request", `Check the sign-in details. Passwords must be at least ${minimumPasswordLength} characters and at most 72 UTF-8 bytes.`);
      }

      let result;
      try {
        switch (action) {
          case "sign_in_password":
            result = await signInPassword(programme, data.email, data.password);
            break;
          case "start_password":
            result = await startPassword(programme, data.email, data.purpose);
            break;
          case "complete_password":
            result = await completePassword(programme, data.email, data.code, data.password, data.purpose);
            break;
        }
      } catch {
        // Provider and identity errors share the same result as an ineligible address.
      }
      if (result === "limited") return error(429, "rate_limited", "Too many requests. Try again later.");
      if (action === "start_password") return json(202, { state: "code_requested" });
      if (result === "weak_password") return error(400, "invalid_request", "Choose a different password and request a fresh code.");
      if (result === "unavailable") return unavailable();
      if (result) return json(200, result);
      const message = action === "complete_password"
        ? "The verification code is invalid or expired."
        : "The email or password is incorrect.";
      return error(401, "unauthorized", message);
    }

    if (action === "recipient_delivery") {
      if (!programmes.has(programme) || programme !== "idamans" || !recipientDelivery) return unavailable();
      const token = request.headers.get("x-feedx-storefront-oidc") || "";
      if (token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return error(403, "forbidden", "Use the Idamans delivery page.");
      try { await verifyRecipientDelivery(token); }
      catch { return error(403, "forbidden", "Use the Idamans delivery page."); }
      let data;
      try {
        if (url.search || request.headers.has("authorization")) throw Error();
        data = await readJson(request);
        if (Object.keys(data).length !== 2 || !uuid.test(data.order_id ?? "") ||
            !/^[0-9a-f]{64}$/.test(data.lookup_token ?? "")) throw Error();
      } catch {
        return error(400, "invalid_request", "Check the delivery link.");
      }
      const result = await recipientDelivery({ p_order: data.order_id, p_token: data.lookup_token }).catch(() => ({ error: true }));
      return result.error ? unavailable() : result.data ? json(200, result.data) : error(404, "not_found", "This delivery link is unavailable.");
    }

    if (["storefront", "public_shop", "measurement"].includes(action)) {
      if (!programmes.has(programme)) return unavailable();
      const token = request.headers.get("x-feedx-storefront-oidc") || "";
      if (token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
        return error(403, "forbidden", "Use the Idamans storefront.");
      }
      try {
        await verifyStorefront(token, action === "measurement" ? "public_shop" : action);
      } catch {
        return error(403, "forbidden", "Use the Idamans storefront.");
      }
      if (action === "measurement") {
        if (programme !== "idamans" || url.search || request.headers.has("authorization") ||
            request.headers.get("x-feedx-storefront-surface") !== "corporate") return unavailable();
        let input;
        try { input = await readJson(request); } catch { return error(400, "invalid_request", "Check the request fields."); }
        if (!["notice", "choice", "consent", "claim", "authorize", "finish"].includes(input.action) || !input.data ||
            typeof input.data !== "object" || Array.isArray(input.data)) return error(400, "invalid_request", "Check the request fields.");
        return reply(() => storefrontMeasurement(input));
      }
      let intent;
      try {
        if (url.search || request.headers.has("authorization")) throw Error();
        intent = readCommerceCommand(action, await readJson(request, action === "storefront"));
      } catch {
        return error(400, "invalid_request", "Check the request fields.");
      }
      if (intent.action === "start_payment") {
        if (!startStorefrontPayment) return unavailable();
        try {
          const { gateway_code, ...lookup } = intent.data;
          const publicShop = action === "public_shop";
          const corporate = publicShop && request.headers.get("x-feedx-storefront-surface") === "corporate";
          return json(200, await startStorefrontPayment(programme, intent.code, lookup, publicShop, gateway_code, corporate));
        } catch (cause) {
          return cause?.code === "P0002" ? error(404, "not_found", "This order is unavailable.") : unavailable();
        }
      }
      const session = request.headers.get("x-idamans-measurement-session");
      if (measuredStorefrontSubmit && programme === "idamans" && action === "public_shop" && intent.action === "submit" &&
          request.headers.get("x-feedx-storefront-surface") === "corporate" && session && uuid.test(session)) {
        return reply(() => measuredStorefrontSubmit({
          p_slug: programme, p_code: intent.code, p_data: { ...intent.data, online_only: true },
          p_context: { session, agent: request.headers.get("x-idamans-measurement-agent") },
        }), "storefront_submit");
      }
      return reply(() => storefront({ p_slug: programme, p_code: intent.code, p_action: intent.action, p_data: action === "public_shop" && ["catalogue", "quote", "submit"].includes(intent.action) ? { ...intent.data, online_only: true } : intent.data }), "storefront_" + intent.action);
    }

    if (emailChangesAvailable === false && (action === "account_email" || action === "account_email_verify")) return unavailable();

    const authorization = request.headers.get("authorization") || "";
    if (authorization.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) {
      return error(401, "unauthorized", "A portal access token is required.");
    }
    if (!programmes.has(programme)) return error(503, "unavailable", "Portal sign-in is unavailable for this programme.");

    let identity;
    try {
      identity = await authenticate(authorization.slice(7), programme);
    } catch {
      return error(401, "unauthorized", "The portal access token is invalid or expired.");
    }

    const actor = { p_slug: programme, p_issuer: identity.issuer, p_subject: identity.subject, p_email: identity.email };
    if (action === "workspace" || action === "trade" || action === "earnings") {
      let intent;
      try {
        if (url.search) throw Error();
        intent = action === "workspace" ? { action: "overview", data: {} } : readCommerceCommand(action, await readJson(request, action === "trade" ? "trade" : ""));
      } catch {
        return error(400, "invalid_request", "Check the request fields.");
      }
      if (intent.action === "dropshipping_start_payment") {
        if (!startDropshippingPayment) return unavailable();
        if (Object.keys(intent.data).length !== 1 || !uuid.test(intent.data.id ?? "")) {
          return error(400, "invalid_request", "Check the order reference.");
        }
        return reply(async () => {
          const checked = await commerce({ ...actor, p_scope: "trade", p_action: "dropshipping_online_payment", p_data: intent.data });
          if (checked.error) return checked;
          return { data: await startDropshippingPayment(programme, checked.data) };
        }, intent.action);
      }
      return reply(() => commerce({ ...actor, p_scope: action, p_action: intent.action, p_data: intent.data }), intent.action);
    }

    if (action === "account_email" || action === "account_email_verify") {
      if (typeof emailChangesAvailable === "function" && !await emailChangesAvailable(identity.email)) return unavailable();
      const verifying = action === "account_email_verify";
      if (verifying ? !verifyEmailChange : !changeEmail) return unavailable();
      let email, address, code;
      try {
        const body = await readJson(request);
        if (verifying) {
          if (Object.keys(body).length !== 3 || !["current", "new"].includes(body.address)
            || !isAgentEmailOtp(body.code)) throw Error();
          ({ address, code } = body);
        } else if (Object.keys(body).length !== 1) throw Error();
        email = normalizedEmail(body.email);
      } catch {
        return error(400, "invalid_request", "Check the new email address and verification details.");
      }
      try {
        const state = verifying
          ? await verifyEmailChange(programme, identity, email, address, code)
          : await changeEmail(programme, identity, email, authorization.slice(7));
        if (state === "limited") return error(429, "rate_limited", "Wait a moment before requesting another email change.");
        if (verifying && state !== "partial" && state !== "verified") {
          return error(400, "invalid_request", "That email change code is invalid or expired.");
        }
        return json(200, { state: verifying ? state : "requested" });
      } catch {
        return unavailable();
      }
    }

    const data = {};
    try {
      const hasQuery = Array.from(url.searchParams.keys());
      if (action === "catalogue") {
        const after = url.searchParams.get("after");
        const limit = url.searchParams.get("limit");
        if (new Set(hasQuery).size !== hasQuery.length || hasQuery.some((key) => !["after", "limit"].includes(key))
          || (after !== null && !uuid.test(after)) || (limit !== null && !/^(?:100|[1-9]\d?)$/.test(limit))) throw Error();
        if (after) data.after = after;
        if (limit) data.limit = Number(limit);
      } else if (action === "pricing") {
        const sku = url.searchParams.get("sku_id");
        if (hasQuery.length !== 1 || !sku || !uuid.test(sku)) throw Error();
        data.sku_id = sku;
      } else if (action === "contacts_get") {
        const id = url.searchParams.get("id");
        if (hasQuery.length !== 1 || !id || !uuid.test(id)) throw Error();
        data.id = id;
      } else if (hasQuery.length) throw Error();

      if (request.method !== "GET") {
        const body = await readJson(request, action === "account_change" ? "account"
          : ["contacts_create", "contacts_edit"].includes(action) ? "contacts" : "");
        if (action === "contacts_list" && (Object.keys(body).some(key => !["q", "page"].includes(key))
          || ("q" in body && (typeof body.q !== "string" || body.q.length > 120))
          || ("page" in body && (!Number.isSafeInteger(body.page) || body.page < 1 || body.page > 1000)))) throw Error();
        if (["contacts_my_create", "contacts_my_edit", "contacts_my_remove"].includes(action)) {
          const create = action === "contacts_my_create";
          const remove = action === "contacts_my_remove";
          const keys = ["id", ...(create ? [] : ["revision"]), ...(remove ? [] : ["address"])];
          if (Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key))
            || typeof body.id !== "string" || !uuid.test(body.id)
            || (!create && (!Number.isSafeInteger(body.revision) || body.revision < 1 || body.revision > 2147483647))
            || (!remove && (!body.address || typeof body.address !== "object" || Array.isArray(body.address)))) throw Error();
        }
        if (action === "accept_agreement" && (Object.keys(body).length !== 2 || body.accepted !== true
          || typeof body.agreement_id !== "string" || !uuid.test(body.agreement_id))) throw Error();
        if (action === "update_profile" && (Object.keys(body).length !== 2 || !Number.isSafeInteger(body.revision)
          || body.revision < 1 || body.revision > 2147483647 || !body.profile)) throw Error();
        Object.assign(data, body);
      }
    } catch {
      return error(400, "invalid_request", "Check the request fields.");
    }

    return reply(async () => {
      const result = await command({ ...actor, p_action: action, p_data: data });
      if (action !== "account" || result.error || !result.data || typeof emailChangesAvailable !== "function") return result;
      return { ...result, data: { ...result.data, email_change_available: await emailChangesAvailable(identity.email) } };
    });
  };
}
