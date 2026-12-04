# Idamans Live commerce readiness

The controlled candidate is separate from Production activation. Billplz Live collection `kncwbv2w` and the owner-approved 50-pack Wholesale minimum are inputs. Both the payment gate and the tester gates are empty or closed by default. Existing Admin and Crew Auth, Programme drafts and historical evidence remain under their existing authorities.

## Exact bindings for operator review

| Binding | Production value |
| --- | --- |
| FeedX project and Auth issuer | `oyfobxdoyfuzsodogpgs` · `https://oyfobxdoyfuzsodogpgs.supabase.co/auth/v1` |
| Agent Vercel project and scope | `prj_D0d0nEiuwAbVG4P97tpgMVT3XmyM` · `IDAMANS_LIVE_RC_SCOPE=agent` · `IDAMANS_LIVE_RC_AGENT_PROJECT_ID=prj_D0d0nEiuwAbVG4P97tpgMVT3XmyM` |
| Agent Vercel backend | `FEEDX_AGENT_API_BASE_URL=https://oyfobxdoyfuzsodogpgs.supabase.co/functions/v1/agent-portal-v1` · `FEEDX_AUTH_URL=https://oyfobxdoyfuzsodogpgs.supabase.co` · `FEEDX_AGENT_PROGRAMME=idamans` · existing Production `FEEDX_AUTH_PUBLISHABLE_KEY` |
| Corporate Vercel project and scope | `prj_lrmF35QS9xnRpKqQLfhAg5kOFVSO` · `IDAMANS_LIVE_RC_SCOPE=corporate` |
| Vercel workload authority | Owner `team_4Xt5PL4r56PxeproAxgfJgqa` · issuer `https://oidc.vercel.com/shadowxs-projects-5e91a0d4` · audience `https://vercel.com/shadowxs-projects-5e91a0d4` · `production` target · matching surface project |
| Exact prepared Agent GoTrue redirect | `https://agent.idamans.com/portal/profile`. Keep existing Admin/Crew entries and Site URL. Install only the approved exact URL. Agent Email Change remains independently restricted to Staging. |
| Billplz signed callback | `https://oyfobxdoyfuzsodogpgs.supabase.co/functions/v1/payment-integrations/callback/billplz/<attempt-id>` |
| Billplz returns | `https://idamans.com/track` for Shop · `https://agent.idamans.com/portal/orders?id=<order-id>` for Dropshipping. Return URLs contain no guest tracking bearer. |
| Resend | `noreply@idamans.com` sender · exact Production Edge `MAIL_RESEND_IDAMANS_KEY` · signed callback `https://oyfobxdoyfuzsodogpgs.supabase.co/functions/v1/transactional-email/events` · `MAIL_RESEND_WEBHOOK_SECRET` |
| Operational worker | Vault `feedx_production_transactional_email_worker` and matching Edge `MAIL_WORKER_SECRET` · project-bound `/worker-health` and `/dispatch` · retain the disabled historical cron record `feedx_staging_operational_email` |

## Owner approval checklist

1. **Approve the exact dormant release candidates and migration.** Verify migration `20261204062154` is already applied before releasing the FeedX Agent and email Edge bundles and the independent Idamans candidates. Do not reapply it. Preserve existing source branches and only use governed deployment paths. Preflight that the original draft, verified merchant, worker state and irreversible customer events are unaffected. Review the one new migration and the candidate checksums. Set the shared Production Email OTP length to six and install the exact approved Agent redirect after candidate smoke. Preserve all other Auth settings, flags and credentials. Staging already uses six.
2. **Approve the commercial and legal inputs.** Confirm the physical S30 six-by-20g pack and eligible stock, approve the current unpublished policy and its publication date, and review the bilingual consumer drafts. Confirm seller and privacy contacts, delivery commitment, returns address and handling, refund rules and the effective MYT date. Confirm Agent Agreement V1 applies to the rehearsal. Authorize a future immutable consumer terms version for the Idamans operator, with terms, privacy, shipping and returns in `ms` and `en`. Keep unresolved copy unpublished. The final checkpoint rejects missing or mismatched consent for online checkout and records the accepted version, language and timestamp.
3. **Approve temporary Live access and secrets through owner custody.** Name the exact Agent, retail buyer and delivery-recipient addresses, tested channels, MYT start/end (maximum two hours), maximum shipping-inclusive bill amount, refund procedure and operators. Approve issuing separate 32-byte random tester enrollment codes per Vercel project, Production Idamans Resend sending rights and a signed events webhook. Confirm recovery copies before installation. Provide only the SHA-256 of each enrollment code to the relevant Vercel project as `IDAMANS_LIVE_UAT_COOKIE_SHA256`. Share the codes with named testers through the approved secure channel. Load `IDAMANS_LIVE_UAT_ENABLED=true` and `IDAMANS_LIVE_UAT_UNTIL` (ISO 8601 with offset) only for the window. Testers enter the code at `/api/uat-access` on their canonical surface. FeedX requires the matching expiry `IDAMANS_LIVE_UAT_UNTIL`, `AGENT_PORTAL_ENABLED_PROGRAMMES=idamans`, scoped flags `AGENT_PORTAL_LIVE_UAT_ENABLED` / `IDAMANS_LIVE_SHOP_UAT_ENABLED`, and exact lowercase normalized mailbox digests under `AGENT_PORTAL_LIVE_UAT_EMAIL_SHA256` / `IDAMANS_LIVE_SHOP_UAT_EMAIL_SHA256`. Keep these flags unset until approved. Keep the Production shared Auth Hook off. Enable Idamans Agent Auth mail independently with `MAIL_IDAMANS_AGENT_AUTH_ENABLED` for the controlled test.
4. **Authorize Live bills and email separately from access.** The privileged release operator inserts exactly one `feedx_integrations.live_payment_uat` row for the verified merchant. Set `opens_at`, `closes_at`, `buyer_email_sha256` and `max_amount_minor` from owner approval. The migration seeds no row. Admin checkout remains disabled. Operational sending additionally requires approved `MAIL_OPERATIONAL_QA_RECIPIENT_HASHES`, bounded channel capture, an authenticated worker and both `MAIL_OPERATIONAL_ENABLED` and `MAIL_IDAMANS_OPERATIONAL_LIVE_ENABLED` for the controlled rehearsal. Keep cron disabled. Recheck dormant worker health using only its signed health route before any mail-send approval. Record signed Resend receipts, provider events and inbox observations separately.
5. **Approve public activation only after controlled evidence.** Review exception handling, cleanup and the final signed payment and email traces. A separate release must replace tester-only controls for public traffic. This candidate has no public activation switch. Operational scheduling and two-mailbox Agent email changes have separate release gates.

## Controlled UAT evidence sequence

- From signed-out browsers, prove Shop, tracking and Agent pages and APIs fail before admission. Wrong host, wrong tester code, wrong workload identity and expired window must fail closed. Confirm Production remains isolated from Staging and Sandbox.
- For Agent, verify approved inbox delivery, six-digit code redemption, replay/expiration, initial password sign-in, native recovery, published agreement acknowledgement, approval and trade eligibility. Reject unapproved addresses and existing staff identities. Verify Admin/Crew sign-in and established email routes separately. Do not use the shared send hook for the rehearsal.
- For Shop, use a one-pack S30 transaction for an approved buyer, once with the agreed retailer/affiliate view if required. Verify shipping or pickup, approved bilingual terms in checkout, saved tracking token and accepted immutable version. For Dropshipping, verify Agent price and separate delivery recipient. Use hosted FPX, given the confirmed collection methods, and the preapproved cap. Confirm reservation and one attempt before completing the genuine Live payment. Reject altered or unsigned callbacks and a replay without a duplicate record. Record the valid signed callback, provider bill, gross amount and first authoritative verification source. Return to the private tracking page in the same browser, then verify private link reentry and direct reconciliation. A polling/reconciliation result is recorded separately from genuine signed success. Leave stock movement and refunds to their existing owner-approved procedures.
- Use only approved mail recipients. Check sender, correct brand, private tracking return, financial details restricted to the buyer and blind-delivery messages excluding agent financial figures. Capture signed Resend outcomes and the actual inbox shows for receipt, payment and dispatch cases. Exercise a synthetic rejected webhook with no live side effect. Keep the recurring worker disabled.
- Close the test window and remove admission/recipient switches before public release. Keep callbacks, existing bill observations and audit records available for resolution. Reconcile all issued bills before expiry or stock release. Report any money still outstanding and any retained test audit evidence. Leave public routes and all new schedulers closed. Prefer candidate rollback or a forward fix. Full database restore requires separate owner approval.

## Production soft launch

The independent Agent and Corporate builds use their exact Vercel Production
project identities. Agent signup and recovery use six-digit native Supabase Auth
codes and the Idamans Resend sender without changing the shared Auth Hook. Email
Change remains independently disabled. Public Shop uses the merchant enable
switch, current terms acceptance and hosted Live FPX. The checkout authority
fails closed when merchant, legal entity, verified collection or FPX capabilities
do not match. Callback verification and reconciliation use their original
payment authority. The prior time window, tester admission and payment cap are
retained only in historical UAT data.

Pause new online payments by disabling the Idamans merchant in FeedX Payments.
Keep callback verification and payment reconciliation available for issued
bills. Stop Agent admission by disabling the Production gateway switch.
Use the previous Vercel alias targets for application rollback. The operating
programme policy, orders and recorded payments have their own lifecycle and
must never be reverted as part of an application rollback.

Production operational mail requires the dedicated scheduler credential both in
Vault (feedx_production_transactional_email_worker) and Edge (MAIL_WORKER_SECRET),
with a secured recovery copy, read-only worker health and signed delivery
verification before enabling event capture or scheduled dispatch.
