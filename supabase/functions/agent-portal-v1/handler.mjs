const routes = {
  "POST auth/start": "start_auth",
  "POST auth/verify": "verify_auth",
  "POST applications": "register",
  "GET application": "application",
  "GET session": "session",
  "GET profile": "profile",
  "PATCH profile": "update_profile",
  "GET agreement": "agreement",
  "POST agreement/accept": "accept_agreement",
  "GET policy": "policy",
  "GET catalogue": "catalogue",
  "GET pricing": "pricing",
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function readJson(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !request.body) throw Error();
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let source = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      throw Error();
    }
    source += decoder.decode(value, { stream: true });
  }
  const data = JSON.parse(source + decoder.decode());
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
  return data;
}

export function createPortalHandler({ programmes, authenticate, startAuth, verifyAuth, command }) {
  return async (request) => {
    const request_id = crypto.randomUUID();
    const json = (status, data) => Response.json(data, { status, headers: {
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Request-Id": request_id,
    } });
    const error = (status, code, message) => json(status, { code, message, request_id });

    const url = new URL(request.url);
    const path = url.pathname.match(/^(?:\/functions\/v1)?\/agent-portal-v1\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/(auth\/(?:start|verify)|applications|application|session|profile|agreement(?:\/accept)?|policy|catalogue|pricing)$/);
    const action = path && routes[`${request.method} ${path[2]}`];
    if (!action) return error(404, "not_found", "Endpoint unavailable.");
    if (request.headers.has("origin")) return error(403, "forbidden", "Use the Agent Portal server.");
    const programme = path[1];
    if (action === "start_auth" || action === "verify_auth") {
      if (!programmes.has(programme)) return error(503, "unavailable", "Portal sign-in is unavailable for this programme.");
      let data;
      try {
        if (url.search) throw Error();
        data = await readJson(request);
        if (typeof data.email !== "string" || data.email.length > 254 ||
          !/^[^\s@]+@[^\s@]+[.][^\s@]+$/.test(data.email.trim()) ||
          Object.keys(data).length !== (action === "verify_auth" ? 2 : 1) ||
          (action === "verify_auth" && (typeof data.code !== "string" || !/^\d{6,10}$/.test(data.code)))) throw Error();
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
      } else if (hasQuery.length) throw Error();

      if (request.method !== "GET") {
        const body = await readJson(request);
        if (action === "accept_agreement" && (Object.keys(body).length !== 2 || body.accepted !== true
          || typeof body.agreement_id !== "string" || !uuid.test(body.agreement_id))) throw Error();
        if (action === "update_profile" && (Object.keys(body).length !== 2 || !Number.isSafeInteger(body.revision)
          || body.revision < 1 || body.revision > 2147483647 || !body.profile)) throw Error();
        Object.assign(data, body);
      }
    } catch {
      return error(400, "invalid_request", "Check the request fields.");
    }

    try {
      const result = await command({
        p_slug: programme, p_issuer: identity.issuer, p_subject: identity.subject, p_email: identity.email,
        p_action: action, p_data: data,
      });
      if (!result.error) return json(200, result.data);
      switch (result.error.code) {
        case "22023":
        case "22P02":
          return error(400, "invalid_request", result.error.code === "22023" ? result.error.message : "Check the request fields.");
        case "42501":
          return error(403, "forbidden", result.error.message);
        case "P0002":
          return error(404, "not_found", result.error.message);
        case "55000":
        case "23505":
          return error(409, "state_conflict", result.error.code === "55000" ? result.error.message : "The application or membership already exists.");
        default:
          return error(503, "unavailable", "The Agent Portal is temporarily unavailable.");
      }
    } catch {
      return error(503, "unavailable", "The Agent Portal is temporarily unavailable.");
    }
  };
}
