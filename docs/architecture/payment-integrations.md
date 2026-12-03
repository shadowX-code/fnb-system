# Shared Payment Service

FeedX owns provider selection, merchant readiness and reconciliation. Each connection belongs to one canonical Legal Entity, environment and provider. Phase 1 supports Billplz sandbox for public Customer Referral checkout. The existing Factory trade payment record remains the authority for payment and Warehouse eligibility. Orders retain their original payment method and pricing snapshot. Wholesale, Consignment and historical retail orders using bank transfers retain their existing slip workflows.

## Staging setup

1. Create or sign in to a [Billplz sandbox account](https://support.billplz.com/guide/sandbox-testing). Create a dedicated sandbox Collection, enable X Signature, and enable Extra Payment Completion Information for transaction failure details.
2. Open [FeedX Staging → Payment Integrations](https://fnb-system-staging.vercel.app/system/settings/payment-integrations). Select the Legal Entity on the applicable, published Idamans policy. Enter the sandbox Collection ID, sandbox API key and X Signature key directly in the form. FeedX writes credentials into Supabase Vault. Existing values cannot be read from the browser. Keep the provider dashboard as the recovery source.
3. Test connection. This checks read access to the exact Collection with the configured API key. A real signed callback from the sandbox verifies the X Signature key. Enable online checkout only for the intended sandbox merchant. Use a configured active Factory retail customer and isolated stock and buyer fixtures for the checkout rehearsal. The provider callback URL is embedded in each bill automatically. No dashboard-wide callback URL is required.
4. Complete the sandbox simulation for success and failure. Check that the private tracking page shows provider-confirmed status, a retry resumes the same open bill, a replay records only one payment, and Warehouse can act only after payment verification. Confirm that expired unpaid stock is released after Billplz closes the bill.
5. Disable online checkout to stop creating new online orders. Existing paid evidence is preserved and issued bills can still be reconciled. The canonical unpaid-order expiry task continues running. Keep the previous API access valid until outstanding bills are reconciled when rotating keys.

## Programme Settings read model

Operations requests the Legal Entity-scoped summary through the existing Payment Integrations read permission. The summary projects the provider, environment, checkout readiness and current quick gateway groups from the canonical integration. Merchant credentials and transaction records stay outside this summary. Versioned channel payment permissions intersect with this operational capability for new Agentship orders. Existing order and settlement snapshots still govern payment and reconciliation.

## Payment confirmation and expiry

The provider adapter creates a hosted Billplz bill from the committed Factory order and its shipping-inclusive MYR amount in sen. Billplz documents the V3 Bills collection, create, read and delete endpoints. V4 provides other surfaces, including collection and webhook management. The hosted page offers the collection's activated payment methods. No redirect query parameters set payment state. The browser keeps the private order lookup in the tracking link fragment. FeedX does not include that credential in Billplz requests or URLs.

The callback authenticates Billplz's HMAC and re-reads the bill with the scoped API key. Billplz sorts the concatenated field-name/value pairs case-insensitively before verification, so the signed payload places `paid_amount` and `paid_at` before `paidtrue`. FeedX checks the bound collection, stable order attempt reference, bill ID, currency and exact amount before writing verified Factory evidence. The Billplz Bills API expresses amounts in MYR sen. An explicit mismatched currency is rejected. Both callback and reconciliation use the same transactional write. One verified payment is recorded per order. Paid orders remain committed until Warehouse dispatch consumes that commitment or the existing refund and cancellation authority is used.

The payment reconciliation job rechecks outstanding bills. A stock release waits for a pending bill to be closed as unpaid. If payment succeeds during that operation and the order still owns its reservation, FeedX verifies it. If funds arrive after release, FeedX records a payment exception for staff to reconcile. An already expired or cancelled order is never reopened automatically. A failed bank attempt can use the same hosted bill before expiry.

Billplz does not document a create-bill idempotency key. An interrupted or ambiguous POST is quarantined, and FeedX avoids creating a second bill for that order. In Payment Integrations, search the merchant dashboard for the exact FeedX payment reference. Enter the bill ID and choose Reconcile. If the dashboard confirms no bill exists, use Confirm no bill exists so an unpaid reservation can expire. The Payments Integrations list highlights these exceptions. Search the provider dashboard before changing a quarantined order.

## Payment methods, merchant approval and reconciliation limits

Billplz sandbox is separate from live accounts and credentials and offers simulated FPX banks, including Billplz Simulator. Billplz lists FPX, Visa and Mastercard, DuitNow QR and e-wallet support, with method-specific approval and availability. Live merchant setup requires identity verification and a business bank account verified against the organization registration. Some methods require additional merchant approval.

Billplz lists a free Basic plan at RM1.25 per successful consumer FPX transaction and an RM999 annual plan at RM0.75 per transaction, with FPX payout next business day. Published Malaysian card rates are 1.8% and 1.5% respectively, with T+2 business-day payout. The listed wallet rate is 1.5%. Confirm the merchant's actual schedule, method activation and pricing with Billplz before choosing a live plan. Source: [Billplz pricing](https://main.billplz.com/pricing), [merchant verification](https://support.billplz.com/guide/understanding-verification), [method activation](https://support.billplz.com/guide/activate-payments).

This phase reconciles the bill to the FeedX order. Merchant bank deposits, net fees and chargebacks require the [Billplz Collection and Settlement reports](https://support.billplz.com/guide/account-statement). FPX funds cannot be recalled through the collection Bill. Billplz documents a separate Payment Order disbursement or support-assisted process with account details and limits. FeedX records returns and refund evidence through the existing Factory workflow. It does not issue refunds or bank transfers. Sources: [Billplz API](https://support.billplz.com/api), [callback guidance](https://support.billplz.com/guide/webhooks-and-callbacks), [refund guide](https://support.billplz.com/guide/issue-a-refund).


## Idamans Public Shop

Corporate Staging serves Public Shop at `/shop`, with the shared Shop BFF at `/api/shop` and [Agent Portal v1 public-shop contract](../contracts/agent-portal-v1.openapi.yaml). The BFF marks the verified Corporate surface so newly issued Billplz bills return to Corporate Staging `/track`. Existing bills keep their original return paths, and the legacy Shop and Agent tracking links remain valid. Corporate tracking accepts the original private links and preserves their referral code. The token stays in the browser fragment and never enters a Billplz URL. Direct and referred orders use the same Sandbox connection. The Agent Portal stays independently deployed. For Staging checkout, verify the programme's effective retail catalogue, active Factory retail customer, Shipping & Collection and the verified, enabled Sandbox collection. Inspect the per-order payment provider audit to distinguish a signed callback from later reconciliation. A return to the shop is never proof of payment.


### Billplz Payment Methods

Payment Integrations lets authorized staff refresh the collection's payment methods and active gateway codes, then save which quick options Public Shop displays for that Legal Entity and environment. FeedX takes the intersection of collection activation, supported gateway codes, current provider availability and local preferences. Discovery expires after 24 hours. A failed gateway-list lookup can still verify FPX banks through the provider's FPX endpoint. Other unavailable or unverified shortcuts stay hidden. Billplz's hosted method selector remains available and follows the collection's own settings.

For a new direct-routed bill, FeedX sends `Bank Code` in Billplz `reference_1_label`, the gateway code in `reference_1` and the canonical FeedX attempt ID in `reference_2`. The customer receives the verified Bill URL with `auto_submit=true`. Existing bills retain their original `reference_1` validation. A retry for a different method reuses the existing bill and opens its hosted selector. The payment record is created once, after FeedX verifies the bill ID, collection, amount, currency and attempt reference. Audit metadata records whether a signed callback or reconciliation first verified the payment.


### Dropshipping

Dropshipping reuses the active Legal Entity merchant configuration. FeedX verifies Agent membership, order ownership and the online payment snapshot before calling the shared worker with the exact agent and order IDs. Billplz receives the agent’s billing details. The recipient snapshot and recipient tracking bearer stay outside the payment flow. The Billplz return opens the authenticated Agent order. Only a validated provider observation can confirm payment. The existing attempt, expiry, late payment and reconciliation safeguards apply.

## Admin permission boundary

Payments owns legal-entity provider configuration grants in Role Management. View Provider Settings exposes provider metadata and online transaction status. Manage Provider Settings authorizes credentials, connection testing, gateway method preferences and receiving bank-transfer instructions where the operator also has Programme View. Verify & Reconcile Payments authorizes provider reconciliation with Provider View, and manual payment evidence and review with Agents View. Generic Role Management permissions carry no payment-provider authority. Worker and signed callback execution use their separate service boundaries.
