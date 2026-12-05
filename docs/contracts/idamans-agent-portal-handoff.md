# Idamans Agent Portal handoff

The Agent Portal lives in `~/Dev/idamans/modules/agent` in the canonical `shadowX-code/idamans` repository. The existing `idamans-staging` Vercel project deploys both surfaces on protected browser origins. Agent Staging uses `https://idamans-agent.vercel.app`; Corporate Staging uses `https://idamans-staging.vercel.app`. The hosted Agent API accepts its Agent origin and its verified deployment-specific origins. Agent cookies live on the hostname that issued them. The planned live Agent hostname is `agent.idamans.com`. Its server calls FeedX, which owns registration, identity binding, application and membership decisions, agreement evidence, policy selection, SKU eligibility and pricing. See the [Agent Portal v1 OpenAPI contract](agent-portal-v1.openapi.yaml) for methods and wire types.

## Environment

| Setting | Consumer | Staging value |
| --- | --- | --- |
| `FEEDX_AGENT_API_BASE_URL` | Portal server | `https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/agent-portal-v1` |
| `FEEDX_AGENT_PROGRAMME` | Portal server | `idamans` |
| `FEEDX_AUTH_URL` | Portal server | `https://ujkzdaaadnvcfayuldmh.supabase.co` |
| `FEEDX_AUTH_PUBLISHABLE_KEY` | Portal server | The publishable key for the same Supabase project, supplied by the environment owner |
| `AGENT_PORTAL_ENABLED_PROGRAMMES` | FeedX Edge Function | `idamans` during authorized integration testing |
| `AGENT_PORTAL_STAGING_TEST_EMAIL_SHA256` | FeedX Edge Function | Comma-separated SHA-256 digests of the approved test mailbox addresses, normalized with trim and lowercase |

The portal uses the same Supabase Auth infrastructure already assigned to its FeedX environment. The verifier derives the issuer from `FEEDX_AUTH_URL` plus `/auth/v1` and uses Supabase's native `authenticated` audience. The dedicated Auth role `feedx_portal_agent` and protected programme metadata provide authorization isolation. FeedX Auth verifies tokens directly. No separate issuer, API audience, JWKS or Auth hook is required. Keep Staging and Production URLs and publishable keys paired with their own environment. Staging requires both gateway settings and checks the authorized mailbox at OTP start, verification and authenticated requests. Provision only approved test addresses and enter neither addresses nor digests in Git.

The portal backend holds access and refresh tokens in the server session. Its browser uses a host-only session cookie and same-origin requests. The FeedX gateway accepts server-to-server calls and rejects browser Origin requests. The Agent Portal needs no FeedX Admin token, Supabase service key or direct database access. An agent signs in with a separate email address if their address already belongs to a FeedX employee or Admin account. Refresh portal-issued tokens through the same environment's public Auth client and discard a session FeedX denies. The public programme remains on Corporate `/agent`. Sign-in, applications, password setup and recovery are on the Agent origin.

### Staging email templates

The shared Staging Supabase Send Email Hook delivers Idamans mail through the verified Idamans sender. Supabase supplies a signup event for an unconfirmed account and a magic-link event for subsequent Agent ownership checks. FeedX uses the verified identity and its server-held challenge purpose to choose the brand and the registration, setup or recovery message. Each message carries the six-digit Supabase code. Admin invitation and recovery messages use FeedX links. The original Supabase templates are the documented rollback path. See the [transactional email contract](transactional-email.md).

An accepted auth-start request deliberately returns the same response for unknown or blocked addresses and suppressed sends. Check the Agent challenge and signed delivery event before requesting a code from the approved inbox. The per-address resend cooldown and the project-wide Auth email quota both apply. The dedicated Auth role and FeedX programme metadata govern access.

## Flow

1. Existing password users sign in with `POST /idamans/auth/password/sign-in` using email and password. The gateway confirms the Agent role and programme. For new applicants, collect email and a password, then send `POST /idamans/auth/password/start` with purpose `register`. FeedX can reserve a new portal-only Auth account and request an email code. Responses are generic across eligible and ineligible addresses.
2. Send `POST /idamans/auth/password/complete` with the email, six-digit code, chosen password and the original purpose. Only registration returns a session. Existing passwordless agents use `setup` and password users use `reset`. Agent challenges expire five minutes after delivery and enforce a 60-second resend interval. Both flows require a fresh code and keep the original Auth subject and membership. On success, send the user to password sign-in. Store tokens server-side, then call `GET /idamans/session` with the access token to resolve the user's destination. Keep pending passwords only in browser memory. Use at least 8 characters and at most 72 UTF-8 bytes for Idamans, preserving spaces. Other programmes keep their existing minimum. Legacy email-only routes are deprecated and are available only until the identity sets its password.
3. For `registration_required`, fetch `GET /idamans/agreement`. Collect the profile once. Submit its fields, the displayed `agreement_id` and explicit `accepted: true` to `POST /idamans/applications`. Missing or stale terms prevent submission.
4. For `information_requested`, load `GET /idamans/application`. Show the information request, prefill the saved profile and send the corrected application with its `application_revision` and current acceptance. Rejection reasons are private staff notes.
5. If terms change, `agreement_required` returns the applicant to the effective agreement. Record renewed acceptance through `POST /idamans/agreement/accept`. Individually issued supplements follow any required standard acceptance.
6. Approve & Activate uses one programme-locked Admin command. The session becomes active at the effective entry rank when prerequisites are satisfied. Show `activation_blocker` for an approved pending membership. Refresh session status while waiting and on return to the tab. An active session opens the dashboard. Suspension and termination still block commercial access.
7. Fetch `/idamans/policy`, then `/idamans/catalogue` and `/idamans/pricing?sku_id=…`. Render prices as decimal MYR per programme pack. Clear the catalogue cursor after a policy version change. An unavailable published policy or SKU returns 404.

### Request and response examples

```http
POST /functions/v1/agent-portal-v1/idamans/auth/password/start HTTP/1.1
Host: ujkzdaaadnvcfayuldmh.supabase.co
Content-Type: application/json

{"email":"agent@example.test","purpose":"register"}
```

```json
{"state":"code_requested"}
```

`POST /auth/password/complete` accepts `{"email":"agent@example.test","purpose":"register","code":"012345","password":"<chosen-password>"}`. Registration and successful `POST /auth/password/sign-in` return `access_token`, `refresh_token`, `expires_in` and `token_type` only to the portal server. `setup` and `reset` complete with `{"state":"password_updated"}`. The portal must never expose FeedX tokens to the browser.

Staging acceptance covers successful registration and application continuation, wrong or expired codes, wrong credentials, password login after setup, reset requiring a fresh code, old password denial, cookie refresh and logout. Check that anonymous and cross-origin calls fail, a second Agent cannot access the first Agent's application or commerce data, and Employee, Crew and Admin credentials cannot enter the Agent programme. Do not reuse existing business accounts as password fixtures.

```http
POST /functions/v1/agent-portal-v1/idamans/applications HTTP/1.1
Host: ujkzdaaadnvcfayuldmh.supabase.co
Authorization: Bearer <portal-access-token>
Content-Type: application/json

{"kind":"business","contact_name":"Example Agent","business_name":"Example Retail","sales_channels":["Retail","Online"],"accepted":true,"agreement_id":"9d999999-9999-4999-8999-999999999999"}
```

```json
{"application_id":"1a111111-1111-4111-8111-111111111111","status":"submitted","submitted_at":"2026-11-29T08:00:00Z"}
```

After approval and activation, `GET /idamans/policy` discloses only the caller's tier and modes. `GET /idamans/pricing` omits consignment if the agent lacks approval or a positive cap. The OpenAPI file includes the response examples.

## Orders, consignment and earnings

An active Agent with the current agreement can read `GET /idamans/workspace`. The response has `trade` and `earnings` summaries for that Agent. `POST /idamans/trade` and `POST /idamans/earnings` take `{action,data}`. The session supplies the programme and Agent. Use a fresh UUID `request_id` for new trade intent and resend the same ID only with the same input. IDs on detail routes are always checked against the caller. Avoid logging customer contact, payment references, private lookup tokens or evidence.

Wholesale and consignment checkout call `checkout_quote` with the mode and cart items. A missing or inactive Factory Customer link returns `checkout_customer_required`. An authorised programme operator links the verified record in Agentship → Agents. Submit the reviewed items and `quote_token` to `order_submit` or `consignment_request`. If FeedX returns `checkout_quote_changed`, refresh the terms and items, preserve quantities, and wait for explicit confirmation. If the outcome is uncertain, persist the original intent and replay its request ID and payload before creating another order. FeedX logs rejected checkout actions with the same reference returned to the Portal, the SQLSTATE and the public error code.

| Trade actions | Request fields | Response |
| --- | --- | --- |
| `order_list`, `consignment_list`, `consignment_settlement_list` | Optional `after` and `limit` | `items` and `next_cursor`. Consignment also returns `exposure_packs`, `limit_packs` and `overdue_amount`. |
| `order_detail`, `consignment_detail`, `consignment_settlement_detail` | `id` | Current record and `allowed_actions`. Order lines retain the price snapshot. |
| `order_submit`, `consignment_request` | `request_id`, `items` of `{sku_id,quantity}` | Accepted record with frozen pricing and pack quantities. |
| `order_payment`, `consignment_settlement_payment` | `id`, `request_id`, `reference`, `evidence` | Submitted evidence for Factory review. |
| `order_cancel`, `consignment_cancel`, `consignment_receive` | `id`, `request_id` and a cancellation reason when applicable | Current record. |
| `order_return_request` | `id`, `request_id`, `reason`, `items` of `{sku_id,quantity}` | Record with pending return evidence. |
| `consignment_sale_declare`, `consignment_disposition_request` | `id`, `request_id`, `items` of `{lot_id,quantity}` plus `kind` and `reason` for a return, loss or damage | Record with pending declaration. |
| `trade_payment_instructions` | Empty object | `instructions`. Use the copy pinned to an existing record for that record's payment. |

`earnings_dashboard` accepts an optional Malaysia `month` in `YYYY-MM` format. Read a published calculation using `earnings_statement` with its `id`. `referral_link` returns the programme-scoped code for the current Agent. `notification_read` accepts a notice `id`. The dashboard separates estimated amounts from approved and settled statements.

## Referral storefront

`POST /idamans/storefront` takes `{action,data}` without an Agent session. The Idamans server authenticates its workload with a signed Vercel token forwarded in `X-FeedX-Storefront-OIDC`. FeedX verifies the exact Staging team, project and primary target. The browser receives no workload credential or Agent token. Each `data` object contains the 32-character lowercase hexadecimal referral `code`. The programme must be configured on FeedX Staging. The Agent portal opens the customer's checkout at `/shop?ref=<code>` on the protected Staging origin.

1. `storefront_catalogue` reads current eligible products and their retail reference prices.
2. `storefront_submit` accepts `request_id`, `lookup_token`, `customer` with name, email, optional phone and address, and `items` of `{sku_id,quantity}`. Generate 32 random bytes and serialize them as 64 lowercase hexadecimal characters for the lookup token. Retain it on the customer side outside URLs. The response contains `order_id`, `order_no`, `status`, authoritative `total`, items and payment instructions.
3. `storefront_status` accepts `order_id` and `lookup_token`. The response includes payment and fulfilment status without private Agent or buyer data.
4. `storefront_payment` adds `request_id`, `reference` and `evidence`. FeedX rate-limits public state-changing requests and verifies the order belongs to the referral code and lookup token. Payment instructions and evidence support manual settlement workflows.

## Phase 2B and 2C acceptance

- Use the consolidated Agent module for portal views and same-origin session handling. Synthetic application, agreement and price examples support local development. Portal identity and the application are separate steps.
- **Phase 2C** checks the existing Staging Supabase email delivery path and that the Confirm Signup and Magic Link templates provide the email code for this flow. Preserve Employee invite/reset behavior. Configure the Staging gateway for `idamans` and the approved mailbox digests, then run live send, verify, refresh and logout with those identities. Confirm an Employee email cannot be claimed and the Agent token cannot make direct Data API calls with a database role.
- Verify missing, expired, wrong-environment, ordinary Admin and Crew tokens are denied. Sign in two separate agents and verify neither can read the other's profile or another programme's data.
- Register an individual and business, replay the same request, reject a changed duplicate and verify status reads. Exercise rejection, current acceptance, information requests, approval with existing Customer linkage and automatic activation, successor agreement, suspension, reactivation and termination.
- Verify 404 with no published policy, then test pricing using an approved fixture. Confirm one warehouse Pack contains six 20g sachets and callers cannot override prices, tier, approval or the effective clock.
- Verify the gateway responses are private and non-cacheable and the portal keeps tokens out of URLs, logs and browser storage.

The Idamans Staging commercial pilot needs an approved Legal Entity, a canonical 120g retail SKU for each eligible product, verified sachet composition, commercial reference prices, an effective agreement and a published policy. The existing S9 Dried Shrimp Sambal 1kg SKU is unsuitable.


## V1.3 authenticated workspace

The Idamans server forwards the signed-in Agent's session for every command. Internal Portal navigation retains the shell, revalidates data per route, and rechecks membership when the browser regains visibility or returns from its page cache. Sign-out, revocation and identity changes clear the workspace.

The catalogue includes resolved per-pack prices for allowed modes. Orders accept optional status and mode filters. Consignment lists expose committed, unsold and sold-unpaid quantities. Settlement lists include issued payable balance, nearest due date, confirmed sales awaiting a statement, and historic settled total across the scoped list. The programme response includes effective rank benefits. Agreement history belongs only to the signed-in member.

Use earnings action `agent_invitation` with empty data to obtain a direct Agent invitation after clearance. Share the Agent origin's `/apply?invite=<code>`. Send `invitation_code` alongside the new application profile. Keep the Customer Referral storefront on its existing separate route. The earnings dashboard returns personal verified volume, applicable minimum, direct application statuses, statement history and six months of personal product volume.

Use `simulate` with the eligible SKU, wholesale packs, settled consignment packs, customer referral packs, direct active agent count, average monthly eligible packs per direct agent, and selected direct transaction mode. Model one SKU at a time. A personal consignment quantity or direct consignment basis requires consignment pricing access under the caller’s approved membership ceiling. The result is hypothetical, uses the caller's effective per-pack prices for scenario assumptions and creates no payable records. Missing policy or reference price returns 404. See the [versioned contract](agent-portal-v1.openapi.yaml) and [rollback acceptance scenarios](../../qa/staging/factoryAgentshipV2.rollback.sql).

## V1.4 retail sell-through

The policy exposes optional `wholesale_sell_through`. A paid and delivered wholesale order under that policy returns `retail_reporting` and its scoped `retail_receipts`. POST trade with action `retail_submit` and data containing request_id, order id, line_id, sold_on (Malaysia business date), whole packs, receipt reference and a redacted evidence reference. Example data uses 3 packs, a paid marketplace transaction reference and the order's own line UUID. Retrying the same request returns the original receipt ID and status. Factory reviewers approve, reject or record partial retail refunds through the existing manage permission. Reviewers enter the original third-party seller and transaction reference. The same verified reference and SKU can be approved only once across the programme. A FeedX order number cannot serve as independent retail evidence. Read back the order for review outcome and refunded packs. The simulator accepts optional `verified_wholesale` within the entered wholesale volume for applicable policies. Direct wholesale volumes represent reviewed sell-through for those policies. Storefront, Agent identity and session scopes remain as defined above. The [transactional mail contract](transactional-email.md) covers the separate server-to-server integration.

## V1.26 membership identity and payout accounts

`GET account` returns the caller's approved Agent Profile, masked current or onboarding bank details, the Malaysian bank registry and account change history.

The contact update endpoint accepts contact name, phone and a list of sales channels. Profile requests keep the same legal party and require Admin approval and an effective date. A different owner, Account Type or confirmed business registration requires a separate Agent application and verified identity. Existing Factory Customer linkage, liabilities, stock custody, rewards and historical snapshots stay on the original membership.

`POST account/change` uses a client-generated request UUID. Documents are optional at submission. When an authorized reviewer requests evidence, the Agent supplies one PDF, JPEG or PNG up to 750 KB against the same request UUID with `provide_evidence: true`. Admin cannot approve a request with outstanding evidence. Masked reads omit the private file and full bank number.

The first bank destination can be saved after application submission or in Account. Later destinations require approval. Saving or approving without ownership evidence does not verify ownership. A pending bank change blocks positive payouts. Finance reconciles the recipient for the bank version when recording its first payout; FeedX checks the current version and records the actor, reconciliation and destination snapshot atomically. Bank numbers stay in Vault. Authorized access to evidence and full account numbers is audited.

Email changes verify a six-digit code at the current inbox and a native confirmation link at the new inbox. The existing address remains the sign-in address until both are verified. The Account response exposes `email_change_available` for the authenticated Agent. Production uses `AGENT_PORTAL_LIVE_EMAIL_CHANGE_ENABLED` independently of the Agent registration and recovery switches. The existing Idamans Resend transport delivers both GoTrue proofs with independent receipt keys. The Production flow has a 60-second issuance cooldown and a five-minute confirmation window. After both proofs succeed, FeedX retains the same Auth subject and Agent membership, revokes existing Auth sessions and requires a fresh password sign-in with the new address. The restricted Production smoke setting `AGENT_PORTAL_LIVE_EMAIL_CHANGE_TEST_EMAIL_SHA256` allows only the specified mailbox hashes as both actors and destinations while the public switch is off. Staging continues to use the signed Auth Hook. Production Admin/Crew mail routing and shared Auth settings are independent of this switch. To pause Production issuance, clear the public switch and any test allowlist. Pending requests expire after five minutes. For immediate revocation, expire those reservations in place and retain the rows so the Auth trigger rejects outstanding links.

## V1.27 effective rank and restricted membership

The Policy response exposes the effective tier and its effective date, plus current-month qualification, the projected next-month rank and the next threshold. Earnings exposes the current effective rank alongside the selected month's progress. The applicable commercial policy and saved order pricing remain authoritative. Consignment's approval states include `suspended`, which closes consignment requests independently of other sales channels.

A verified subject whose Session reports `suspended` or `terminated` has scoped access to their own existing orders, stock receipts and returns, payment obligations, rewards, agreements and Account. Restrict navigation to those workflows. FeedX denies new checkout, stock requests, sales declarations and Affiliate issuance even if a caller uses a bookmarked route or a direct API call. Existing disabled subjects continue to receive access denial. Suspended Agents can accept updated agreement terms to meet the reactivation prerequisite. Bank approvals and payout execution remain subject to FeedX review.

## Private Contacts

Use authenticated `POST contacts/search` with `{ q, page }` to search the Agent's active contacts and `GET contacts/detail?id=…` to load saved addresses. Use `POST contacts` with a client UUID to create, `PATCH contacts` with the current revision to edit and `POST contacts/archive` with ID and revision to archive. Only the owning active membership with current agreement acceptance can read or change a contact. Archived and out-of-scope IDs return 404.

Keep contact IDs out of checkout quotes and fulfilment. Use the selected contact and address to populate the existing Dropshipping `fulfilment.address` fields. If the Agent explicitly opts to save a new contact, add `save_contact: { email: null }` to Dropshipping `order_submit.data`, or supply the optional contact email. Never use this field for any other trade action. Notification email remains a separate, consented `fulfilment.recipient_email`. Use the unchanged checkout request ID on ambiguous retries.

## Business references

Display FeedX's supplied `number`, `agent_code`, `application_code`, `reference_code`, `payment_code` and `payout_reference` where available. Some legacy daily and monthly records only have the prior reference or external evidence. Do not parse reference text to identify a sales channel, infer a date or construct a tracking link. Keep UUID and private lookup-token routes unchanged. Retail tracking can display the authorized payment or return record code and still uses the existing receipt grant.

## Production controlled verification

Live Agent uses `agent.idamans.com` on Vercel project `prj_D0d0nEiuwAbVG4P97tpgMVT3XmyM`. Live Shop uses `idamans.com` on `prj_lrmF35QS9xnRpKqQLfhAg5kOFVSO`. Production server requests use the exact deployment owner, project, issuer, audience and Vercel Production target. A Vercel token for either project cannot enter the other surface or enter Staging. The browser receives only its host-local opaque session cookie. Live Agentship is limited to explicitly approved Agent mailboxes during a controlled window.

Both Live surfaces default closed. The protected test entry is `/api/uat-access` on each canonical origin. The deployment flag, expiry and SHA-256 of the independently issued 256-bit enrollment code must all match. The code is submitted only in a same-origin POST. The Secure, HttpOnly, host-only cookie expires at the window close. Pages and BFF check it independently. The FeedX gateway also requires its own expiry and scope gates. The Shop gateway restricts submission to the approved test buyer mailboxes.

Live Agent registration and password setup/recovery use six-digit codes in both environments. The canonical password challenge registry enforces the five-minute binding, intent, identity and replay rules. Live verification mail uses the dedicated Idamans sender in the existing shared email relay. The approved Agent Auth redirect is `https://agent.idamans.com/portal/profile`, used for the new-address confirmation link. Password verification uses numeric codes and does not depend on this redirect.

See the [controlled verification checklist](../releases/idamans-live-commerce-readiness.md) for exact installation fields, owner approvals and rollback.
