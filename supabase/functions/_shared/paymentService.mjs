import { billplzAdapter } from "./billplzAdapter.mjs";

export const paymentId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const adapters = { billplz: billplzAdapter };
/** @param {{environment?: string, callbackBase?: string, makeReturnUrl?: (code: string | null, publicShop: boolean, corporate: boolean, agentOrder?: { id: string }) => string, describeOrder?: (orderNumber: string) => string, send?: typeof fetch, reportCallbackRejection?: (attemptId: string, reason: string) => void}} [options] */
export function paymentService(rpc, options = {}) {
  const { environment = "staging", callbackBase, makeReturnUrl, describeOrder, send = fetch, reportCallbackRejection } = options;
  function getAdapter(terms, report) {
    if (terms.environment !== environment) throw Error("Payment environment mismatch");
    if (!Object.hasOwn(adapters, terms.provider)) throw Error("Unknown payment provider");
    return adapters[terms.provider](terms, send, report);
  }
  async function worker(action, data) {
    const { data: result, error } = await rpc(action, data);
    if (error) throw Object.assign(Error("Payment authority rejected the request"), { code: error.code });
    return result;
  }
  function hostedLink(result, direct) {
    if (!result.hosted_url || !direct) return { state: result.state, hosted_url: result.hosted_url };
    const url = new URL(result.hosted_url);
    url.searchParams.set("auto_submit", "true");
    return { state: result.state, hosted_url: url.href };
  }
  async function reconcile(terms, candidateBill, { failed = false, close = false, confirmationSource = "reconciliation" } = {}) {
    const id = candidateBill ?? terms.provider_id;
    const adapter = getAdapter(terms);
    const observation = await adapter.read(id, failed ? "failed" : undefined);
    if (observation.state !== "paid" && observation.state !== "closed" &&
        (close || new Date(terms.due_at).getTime() <= Date.now())) {
      try {
        await adapter.close(id);
        return worker("observe", { ...observation, state: "closed", hosted_url: undefined });
      } catch (error) {
        // The provider might have closed or settled the payment while we were reconciling.
        if (!adapter.mayHaveClosed(error)) throw error;
        const latest = await adapter.read(id);
        if (!["closed", "paid"].includes(latest.state)) throw error;
        return worker("observe", { ...latest, confirmation_source: confirmationSource });
      }
    }
    return worker("observe", { ...observation, confirmation_source: confirmationSource });
  }
  async function syncMethods(integration_id, { onlyIfDue = false, verifiedTerms = null } = {}) {
    const claim = await worker("methods_begin", {
      integration_id, only_if_due: onlyIfDue, ...(verifiedTerms && { revision: verifiedTerms.revision }),
    });
    if (!claim.claim) return { methods_sync: "skipped" };
    const scope = { integration_id, revision: claim.revision, claim: claim.claim };
    try {
      const terms = verifiedTerms ?? await worker("test", { integration_id });
      if (terms.revision !== claim.revision) throw Error("Payment configuration changed");
      const catalog = await getAdapter(terms).discoverMethods({ verifyCollection: !verifiedTerms });
      await worker("methods_finish", { ...scope, catalog });
      return { methods_sync: "synced" };
    } catch {
      await worker("methods_fail", scope);
      return { methods_sync: "failed" };
    }
  }
  return {
    /** @param {{ id: string, agent_id: string }} [agentOrder] */
    async start(programme, code, lookup, publicShop = false, gatewayCode = null, corporate = false, agentOrder = undefined) {
      if (!callbackBase || !makeReturnUrl || !describeOrder) throw Error("Hosted checkout is not configured");
      const terms = await worker("start", { programme, code, lookup, gateway_code: publicShop ? gatewayCode : null, ...(agentOrder && { agent_order: agentOrder }) });
      if (!terms.attempt_id) return hostedLink(terms, terms.direct === true);
      if (!terms.api_key || !terms.signing_key) {
        await worker("observe", { attempt_id: terms.attempt_id, state: "retryable" });
        return { state: "unavailable" };
      }
      const adapter = getAdapter(terms);
      try {
        const result = await worker("observe", await adapter.create({
          callbackUrl: callbackBase + "/" + terms.attempt_id,
          redirectUrl: makeReturnUrl(code, publicShop, corporate, agentOrder),
          description: describeOrder(terms.order_number),
        }));
        return hostedLink(result, !!terms.gateway_code);
      } catch (error) {
        const state = adapter.creationFailureState(error);
        await worker("observe", { attempt_id: terms.attempt_id, state });
        return { state };
      }
    },
    async callback(request, attempt_id) {
      const terms = await worker("inspect", { attempt_id });
      const event = await getAdapter(terms, reason => reportCallbackRejection?.(attempt_id, reason)).authenticateCallback(request);
      if (!event) return false;
      if (terms.state === "paid" || terms.state === "review") return true;
      await reconcile(terms, event.providerId, { failed: event.failed, confirmationSource: "signed_callback" });
      return true;
    },
    async test(integration_id) {
      const terms = await worker("test", { integration_id });
      await getAdapter(terms).testConnection();
      await worker("test_finish", { integration_id, revision: terms.revision });
      return { verified: true, ...await syncMethods(integration_id, { verifiedTerms: terms }) };
    },
    async discoverMethods(integration_id, onlyIfDue = false) {
      return syncMethods(integration_id, { onlyIfDue });
    },
    async refreshDueMethods() {
      const ids = await worker("methods_due", {});
      const results = await Promise.allSettled(ids.map(id => syncMethods(id, { onlyIfDue: true })));
      return {
        synced: results.filter(result => result.status === "fulfilled" && result.value.methods_sync === "synced").length,
        failures: results.filter(result => result.status === "rejected" || result.value.methods_sync === "failed").length,
      };
    },
    async reconcile(attempt_id, integration_id, provider_id, close = false) {
      return reconcile(await worker("inspect", { attempt_id, integration_id }), provider_id, { close });
    },
  };
}
