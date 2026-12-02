import { billplzAdapter } from "./billplzAdapter.mjs";

export const paymentId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const adapters = { billplz: billplzAdapter };
function getAdapter(terms, send, report) {
  if (!Object.hasOwn(adapters, terms.provider)) throw Error("Unknown payment provider");
  return adapters[terms.provider](terms, send, report);
}

/** @param {{callbackBase?: string, makeReturnUrl?: (code: string | null, publicShop: boolean) => string, describeOrder?: (orderNumber: string) => string, send?: typeof fetch, reportCallbackRejection?: (attemptId: string, reason: string) => void}} [options] */
export function paymentService(rpc, options = {}) {
  const { callbackBase, makeReturnUrl, describeOrder, send = fetch, reportCallbackRejection } = options;
  async function worker(action, data) {
    const { data: result, error } = await rpc(action, data);
    if (error) throw Object.assign(Error("Payment authority rejected the request"), { code: error.code });
    return result;
  }
  async function reconcile(terms, candidateBill, { failed = false, close = false } = {}) {
    const id = candidateBill ?? terms.provider_id;
    const adapter = getAdapter(terms, send);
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
        return worker("observe", latest);
      }
    }
    return worker("observe", observation);
  }
  return {
    async start(programme, code, lookup, publicShop = false) {
      if (!callbackBase || !makeReturnUrl || !describeOrder) throw Error("Hosted checkout is not configured");
      const terms = await worker("start", { programme, code, lookup });
      if (!terms.attempt_id) return { state: terms.state, hosted_url: terms.hosted_url };
      if (!terms.api_key || !terms.signing_key) {
        await worker("observe", { attempt_id: terms.attempt_id, state: "retryable" });
        return { state: "unavailable" };
      }
      const adapter = getAdapter(terms, send);
      try {
        return await worker("observe", await adapter.create({
          callbackUrl: callbackBase + "/" + terms.attempt_id,
          redirectUrl: makeReturnUrl(code, publicShop),
          description: describeOrder(terms.order_number),
        }));
      } catch (error) {
        const state = adapter.creationFailureState(error);
        await worker("observe", { attempt_id: terms.attempt_id, state });
        return { state };
      }
    },
    async callback(request, attempt_id) {
      const terms = await worker("inspect", { attempt_id });
      const event = await getAdapter(terms, send, reason => reportCallbackRejection?.(attempt_id, reason)).authenticateCallback(request);
      if (!event) return false;
      if (terms.state === "paid" || terms.state === "review") return true;
      await reconcile(terms, event.providerId, { failed: event.failed });
      return true;
    },
    async test(integration_id) {
      const terms = await worker("test", { integration_id });
      await getAdapter(terms, send).testConnection();
      return worker("test_finish", { integration_id, revision: terms.revision });
    },
    async reconcile(attempt_id, integration_id, provider_id, close = false) {
      return reconcile(await worker("inspect", { attempt_id, integration_id }), provider_id, { close });
    },
  };
}
