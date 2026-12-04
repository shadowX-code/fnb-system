# FeedX transactional email

FeedX owns recipient selection, sender identity, templates and the delivery ledger. The reusable renderer produces HTML and plain text. The provider interface accepts the rendered message and an idempotency key. Resend is the first adapter. Verification secrets, passwords and message bodies never enter the application delivery ledger. Provider-side processing and retention require owner review.

Staging issues six-digit email codes. Agent registration, setup and recovery apply their own five-minute challenge limit and 60-second resend cooldown. Staff invitation, recovery and email-change links retain the shared provider expiry and secure link templates. Crew passcodes use a separate authority.

## Sender and environment setup

| Brand | Sender | Trusted resolution | Staging destination |
|---|---|---|---|
| FeedX | FeedX <noreply@feedx.my> | Signed native Auth user with authenticated role and no external Agent marker. Staff delivery outside the QA list requires the eligibility checks below. | FeedX Staging and explicitly configured staff origins |
| Idamans | Idamans <noreply@idamans.com> | Dedicated Agent role plus protected identity and programme metadata, or a database event joined to the matching confirmed Auth subject, issuer and programme | Idamans Agent Staging |

Each sender requires a separate domain-restricted Resend sending key. The Edge Function accepts only the canonical Staging backend. The Agent gateway, staff sign-in and Crew passcodes keep their existing identity authorities.

## Staging integration

Base URL is `https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email`.

| Suffix | Caller and authentication | Behaviour |
|---|---|---|
| /auth | Supabase Send Email Auth Hook, raw Standard Webhooks signature and timestamp | Synchronous delivery with stable keys per webhook and recipient. Agent codes and FeedX confirmation, invitation, recovery and security messages preserve their own flows. For Agents the recent server-held password challenge selects registration, setup or reset copy. Legacy verification uses a generic numeric code. Both destinations of secure email change are independently signed and delivered. Idamans sends a six-digit code to the current address and a native confirmation link to the new one. The FeedX Staff flow continues to send confirmation links to both addresses. |
| /events | Resend, signed Svix payload and timestamp | Accepts signed events carrying both the Staging service tag and a brand tag matching the exact sender. Acknowledges unrelated team events without recording them. Records each matching event once by its provider event ID. Join provider IDs to auth receipts or workflow deliveries, ordered by provider event time. Supports events arriving before send acknowledgement. |
| /dispatch | Approved scheduler, dedicated Bearer token | Claims at most eight events with leases. Each provider submission uses a stable outbox key. Retries stop after eight attempts or 24 hours from creation. Review failed, expired or suppressed rows before any manual resend. |

| Setting | Purpose |
|---|---|
| MAIL_RESEND_FEEDX_KEY, MAIL_RESEND_IDAMANS_KEY | Separate verified-domain sending keys |
| MAIL_AUTH_HOOK_SECRET, MAIL_RESEND_WEBHOOK_SECRET | Distinct signing secrets for Auth and provider delivery events |
| MAIL_WORKER_SECRET | Dedicated scheduler credential held in approved secrets storage |
| MAIL_QA_RECIPIENT_HASHES | Exact approved Agent Auth recipient hashes. Native staff Auth can also qualify through its server-side identity authority. |
| MAIL_OPERATIONAL_QA_RECIPIENT_HASHES | Separate exact SHA-256 hashes for approved operational Staging inboxes. An empty list sends no workflow messages. |
| MAIL_FEEDX_EXTRA_ORIGINS | Comma-separated, exact, owner-verified Admin or Crew Staging origins used for callbacks |
| MAIL_AUTH_ENABLED, MAIL_OPERATIONAL_ENABLED | Both default off in code. Staging enables Auth delivery permanently. Operational delivery and capture stay off. |
| SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY | Server-provided project identity and restricted delivery ledger RPC access |

### Staff Auth mail eligibility

For a recipient outside the exact QA list, the signed native Auth request must identify a FeedX staff-realm subject. The mail service binds the recipient to the signed action and calls a service-role-only eligibility RPC. It uses the canonical employee link and active role, supports the existing legacy identity paths, and recognizes a genuine Auth-admin invitation. Deleted, banned, anonymous and external Agent identities are ineligible for this path. A disabled employee cannot regain eligibility through an old invitation. Receipt of an email grants no employee, role or workspace access.

A new native invitation can arrive before GoTrue commits its user row. The admin-only invitation action authorizes its signed recipient in that case. Public signup alone does not authorize a new address. For an existing identity awaiting its first employee link, the permission-checked employee onboarding service can open a one-minute recovery authorization for that employee, subject and normalized address. Concurrent requests hold independent authorizations. Each request closes its authorization after sending, with expiry covering interrupted cleanup.

For secure email changes outside the QA list, both distinct destinations and both confirmations must be present. The service checks the current subject before dispatching either half, then sends to the signed current and proposed addresses. The verified previous address may receive the native post-change security notification. Agent Auth and operational messages continue to require their own exact QA recipients. Crew passcode authentication does not call the email hook.

The signed Auth handler shares a four-second request budget across its ledger and transport work. It submits both halves of secure email changes concurrently after checking both recipients. Transient failures return a retry interval. Retries reuse the same per-recipient key. Resend rejects a changed message under an existing key. A successful submission, a recipient-server delivery, and a person reading and redeeming the message are three different observations. [Supabase hook errors](https://supabase.com/docs/guides/auth/auth-hooks#error-handling) · [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Owner action checklist for Staging

1. **Use the existing Resend team.** The authenticated `theyadvisory` team uses Free. Before setup its dashboard showed zero of three domains and zero webhooks. The two Staging senders now use two domain slots and the service uses the single webhook slot. Free allows 100 transactional emails/day and 3,000/month. Check remaining send capacity before a test window. If higher limits become necessary, obtain paid approval before selecting Pro, which starts at US$20/month for 50,000 emails, ten domains and five webhooks. Supabase lists the Send Email Hook on Free and Pro. [Resend pricing](https://resend.com/pricing.md) · [Supabase hook availability](https://supabase.com/docs/guides/auth/auth-hooks)
2. **Use the existing domain registrations.** Under Resend → Domains, open `feedx.my` and `idamans.com` in the Tokyo region. Both domains support verified sending from their branded addresses. Check sender verification and open/click tracking after domain changes. [Resend domain setup](https://resend.com/docs/add-a-domain)
3. **Maintain the six published sending records.** Each Tokyo domain uses its own DKIM TXT record and the two sending CNAMEs at `rsend` and `send`. Use the DNS sheet to check them after any provider reissue or registrar change. Preserve existing inbound routing. For older Resend domains using a complete SPF MX/TXT pair, the API may also list a separate optional Forge activation CNAME. The readiness check distinguishes this legacy configuration from the Tokyo CNAME pair. Both domains also publish a monitoring policy at `_dmarc`. The DNS owner approved `p=none`. The record omits `rua` because no reporting mailbox was verified. Reverify the affected domain after a DNS change. [DNS record sheet and publication checks](../testing/resend-staging-sender-dns.md) · [Resend DNS guidance](https://resend.com/docs/knowledge-base/how-do-i-avoid-conflicting-with-my-mx-records)
4. **Maintain the existing sender keys and webhook.** Each brand has a separate **Sending access** API key restricted to its verified domain. Preserve the domain restriction when rotating either key. The existing enabled Staging webhook targets `https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/events` and subscribes to `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed` and `email.suppressed`. FeedX ingests only signed Staging messages with matching sender and service tags. [Key permissions](https://resend.com/docs/dashboard/api-keys/introduction) · [Resend events](https://resend.com/docs/webhooks/event-types)
5. **Keep provider credentials in FeedX Staging.** The two scoped sender keys and the webhook signing secret are installed as `MAIL_RESEND_FEEDX_KEY`, `MAIL_RESEND_IDAMANS_KEY` and `MAIL_RESEND_WEBHOOK_SECRET` in the Edge Function secrets for `fnb-system-staging` (`ujkzdaaadnvcfayuldmh`). Use a separate `MAIL_AUTH_HOOK_SECRET` for any authorized project hook window. Keep all secret values in the secret manager and Staging runtime. Frontend variables, Git, command arguments and chat are unsuitable for these values. [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets) · [Supabase Send Email Hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook)
6. **Operate the shared Staging hook.** The permanent Auth cutover is complete. Use the monitoring and rollback procedure below. Confirm the project and record rollback settings before each change. For staff acceptance, use an owner-controlled, disposable sign-in address and an unused second address for secure email changes. Leave both outside the QA hashes to exercise staff eligibility. For an Agent or an operational delivery, validate the exact recipient allowlist and check the Agent gateway allowlist independently where applicable. [Permanent Staging activation](#permanent-staging-activation) · [Operator verification and rollback](#operator-verification-and-rollback)

### DNS publication evidence

Checked with the authoritative nameservers on 30 November 2026. DNS can change independently of this repository.

| Domain | Authoritative service and existing mail | Before publication |
|---|---|---|
| feedx.my | ns184/185/186.mschosting.com. Apex MX priority 0 points to feedx.my. No apex SPF observed. | No records at the default return-path or Resend DKIM names. No DMARC TXT observed. |
| idamans.com | dns1/dns2.registrar-servers.com. Five Namecheap forwarding MX records and apex SPF `v=spf1 include:spf.efwd.registrar-servers.com ~all`. | No records at the default return-path or Resend DKIM names. No DMARC TXT observed. |

At 12:49 UTC all six proposed names returned authoritative NXDOMAIN for A, AAAA, TXT, CNAME and MX. After publication at 12:57 UTC, all three FeedX authorities and both Idamans authorities served their domain’s exact DKIM public key and both Tokyo CNAME targets. All 25 post-publication checks matched the expected records, including the original apex MX and SPF for both brands. [Published records](../testing/resend-staging-sender-dns.md)

### Staging verification on 30 November 2026

| Check | Observed result |
|---|---|
| Project delivery path | The management API reported the Send Email Hook disabled with no URI, built-in mail delivery, email confirmation required, eight-digit OTPs and secure email change enabled. Existing confirmation and magic-link templates support codes and links. Invitation and recovery templates contain confirmation links. The shared Send Email Hook was temporarily enabled 13:11:23–13:13:10 UTC for sign-in checks and 13:15:40–13:16:43 UTC for recovery. The operator verified restoration of the prior project configuration after each window. |
| Email service | Version 8 deployed to the existing Staging function. Before provider provisioning, the Auth endpoint returned 503, dispatch returned 403, and unsigned provider events returned 401. Both channels had capture disabled. Idamans was bound to the Staging issuer. The baseline contained zero queued messages, Auth receipts and provider events. |
| FeedX staff | An existing authorized Admin session opened the Restaurant workspace dashboard during the second hook window and remained active afterward. Fresh privileged Admin sign-in was outside this check. A disposable staff-realm user redeemed the genuine invitation and recovery links on Staging. Both targeted the Staging Supabase `/auth/v1/verify` endpoint and returned to FeedX `/setup-password`. The native screens saved distinct passwords. Sign-in after recovery succeeded and conferred no employee or workspace rights. |
| Crew | Before cutover and again during the first shared-hook window, the real Crew RPC issued an opaque session scoped to the fixture’s outlet. The employee had no linked Supabase Auth subject. Revocation denied further access. The fixture rolled back. |
| Idamans Agent | The Agent Portal redeemed both genuine eight-digit codes. Registration reached the application screen. The Agent recovered the account, signed in using the new password, retained its session on reload and signed out. Testing stopped before application submission. |
| Resend transport rehearsal | Real provider run `1796044190573-01ce09435f` returned HTTP 200 for all four simulator submissions and their same-run replays. Four unique submission receipts correlated with eight signed events in the Staging ledger. Both senders recorded `email.sent` for each route. FeedX recorded `email.delivered` and `email.bounced` at 13:10:02 and 13:10:05 UTC. Idamans recorded the same outcomes at 13:10:06 UTC. The provider simulator accepted the run. Real inbox results are recorded below. |

**Inbox placement and sender isolation.** All four messages reached the intended Gmail Inbox with the correct From and To. Gmail showed `noreply@idamans.com` for Idamans and `noreply@feedx.my` for FeedX. On an inspected message from each brand, Gmail reported TLS and the corresponding signed-by and mailed-by domains (`idamans.com` / `rsend.idamans.com` for Idamans and `feedx.my` / `rsend.feedx.my` for FeedX). All four were redeemed through the appropriate Staging origin. The later staff-eligibility rehearsal below verified both halves of secure email change.

**Receiving-provider authentication.** Before DMARC publication, Gmail reported SPF PASS, DKIM PASS and DMARC FAIL for both recovery messages. On 30 November 2026, all five authoritative nameservers, Google Public DNS and Cloudflare returned one `_dmarc` TXT record with `v=DMARC1; p=none;` for each domain. The existing inbound MX, apex SPF, Resend DKIM and sending CNAME records matched the pre-publication inventory. [Published DMARC records and mail sources](../testing/resend-staging-sender-dns.md#published-dmarc-monitoring)

Two fresh Staging notifications then reached the approved Gmail Inbox. **Show original** returned the following results. The signed provider events and the Gmail header checks refer to the same messages. The rehearsal used non-actionable password notification templates. It changed no account passwords. The project Auth Hook stayed disabled throughout, and the Edge sending switch was restored at 13:46:11 UTC.

| Visible sender | Resend email ID | Signed delivered event (UTC) | Gmail SPF | Gmail DKIM | Gmail DMARC |
|---|---|---|---|---|---|
| `noreply@feedx.my` | `01a22cb4-937b-7ede-8746-d41b945e4eee` | 13:46:03.596 | PASS | PASS, `d=feedx.my` | PASS |
| `noreply@idamans.com` | `01a22cb4-a27c-7ba2-8153-d1db06e4d529` | 13:46:07.348 | PASS | PASS, `d=idamans.com` | PASS |

| Real inbox flow | Resend email ID | Accepted UTC | Signed delivered event UTC |
|---|---|---|---|
| FeedX invitation | `01a22c95-4811-7efa-86f0-72016bf67fbe` | 13:11:50.793 | 13:11:52.602 |
| Idamans registration | `01a22c95-637e-7661-80f4-0a2261b1eaef` | 13:11:57.770 | 13:11:59.157 |
| Idamans recovery | `01a22c99-68dd-7ee8-b22d-d5bc9cae2848` | 13:16:21.287 | 13:16:22.756 |
| FeedX recovery | `01a22c99-7ccc-7584-ad93-e61651cee451` | 13:16:26.383 | 13:16:28.059 |

**Cleanup after the invitation and recovery windows.** GoTrue returned 404 for both disposable QA identities. The checks found zero fixture sessions, staff refresh tokens, Agent challenges or throttles, staff grants, Agent applications or memberships. The two existing Agent accounts remained distinct and confirmed. The mail allowlist returned to its original six recipient fingerprints and the Agent gateway to its original two. Final readback showed the shared hook disabled with its prior empty URI and signing configuration, both Edge delivery flags absent, and capture disabled for both operational channels. The durable Staging sender keys and signing secrets were retained. Before the subsequent DMARC delivery checks, the ledger contained eight Auth receipts, sixteen signed delivery events and zero operational outbox rows.

### Staff eligibility and secure email-change acceptance

Migration `20261130120700` and the Staging `transactional-email` v23 and `employee-auth-onboarding` v93 functions were verified on 30 November 2026. The email service retains signed endpoint authentication and employee onboarding retains its JWT requirement. A read-only check of the installed recipient authority accepted all seven active, linked staff and the existing native invitation at their own addresses. It denied the three uninvited fixtures, both external Agents and all thirteen mismatched addresses. The test sent no email to the existing staff population.

The owner approved two disposable addresses outside the QA list. GoTrue invoked the shared Send Email Hook for three time-limited windows. Each window ended after the requested send. The tester redeemed the delivered links after the original Staging mail path had been restored.

| Action | Hook window (UTC) | Resend message ID | Signed delivery (UTC) |
|---|---|---|---|
| Native staff invitation | 14:04:12–14:04:56 | `01a22cc5-a57c-7d0b-8b7d-5000e29bcab7` | 14:04:42.087 |
| Native staff recovery | 14:09:35–14:10:11 | `01a22cca-a44e-7001-9a43-a73e9df39dc6` | 14:10:09.200 |
| Secure change, two confirmations | 14:14:30–14:15:31 | `01a22ccf-6015-736f-8dd1-8f0968248db0`, `01a22ccf-6017-7f15-9622-12c2df309a74` | 14:15:20.019 and 14:15:19.444, respectively |

The genuine invitation and recovery opened the native FeedX password form. Fresh sign-in with the recovered password succeeded. The ordinary signed-in client requested an email change. Gmail delivered a distinct confirmation to each intended address. After the first link, the original address was still current and the new address remained pending. After the second link, the same Auth subject owned the new address and the pending change cleared. Fresh sign-in rejected the old address, accepted the new address for the same subject, and global sign-out succeeded. The fixture had zero employee or workspace role grants throughout. After cleanup, GoTrue returned 404 for its subject. Neither address matched an Auth or employee record, and checks found zero fixture sessions, refresh tokens or role grants.

The shared Staging hook was disabled again with its prior empty URI and signing settings. The original mail and Agent recipient hashes matched their pre-test values. Both sending switches were absent and capture was off for both channels. The final ledger for those windows held 14 Auth receipts, 28 signed provider events, zero operational outbox rows and zero staff setup authorizations. The QA recipient restrictions for Agent and operational mail still apply.

### Permanent Staging activation

FeedX handles native staff invitation and recovery callbacks on the password setup screen. It validates the link session before displaying the form and binds the save to the same Auth subject. Invitations show **Create your password** and recovery shows **Reset your password**. After a successful save, the usual employee access checks determine which workspace the person can open.

The owner approved permanent activation conditional on two fresh sign-ins. An invited staff fixture must set its first password and use it to sign in from a signed-out browser. A privileged Admin must also sign in from a signed-out browser and open the protected workspace. A persisted Admin session verifies continuity only. Neither gate requires password recovery or a change to role grants.

On 1 December 2026 (MYT), the controlled test window closed at 02:28:44. Resend accepted the native FeedX invitation at 02:28:22 and recorded signed delivery at 02:28:24, message `01a22db7-12d2-75b1-b55d-f5591beea018`. The invitation arrived in the owner-controlled Gmail inbox and targeted the Staging verification endpoint and canonical FeedX `/setup-password` redirect.

The native invitation passed on canonical Staging revision `14484b845`. The first browser session used `otp` at 02:36:23 MYT. The tester set the first password, signed out and entered that same password on the standard FeedX sign-in screen. Supabase recorded a distinct session with authentication method `password` at 02:38:09 MYT. The fixture never requested recovery and had zero employee links and workspace grants. Workspace access was denied after both authentications.

Cleanup removed the disposable identity, its sessions and refresh tokens. GoTrue returned 404 for the fixture. At 02:39 MYT the pilot monitor showed one accepted and delivered FeedX invitation, zero new delivery failures and zero Auth hook errors. The managed hook and both sending switches were off. The mail and Agent gateway recipient lists matched their pre-window values.

The owner signed in from the signed-out Staging tab and opened the protected dashboard. Supabase recorded a fresh password session for an active, linked employee with the protected Owner role at **07:32:35 MYT** on 1 December 2026.

The shared Staging Send Email Hook was permanently enabled at **07:33:30 MYT** (30 November, 23:33:30 UTC). Readback verified the signed endpoint, the Auth delivery switch and the existing recipient restrictions. Operational delivery and capture stayed off. The cutover installed no expiry timer.

One post-cutover Agent password setup request produced one Idamans message. Resend accepted it at 07:33:53 MYT and recorded signed delivery at 07:33:55 MYT, provider ID `01a22ece-c94a-7166-bdec-56659ddd118e`. Gmail showed the message in the approved QA Inbox from `noreply@idamans.com`. The code was left unredeemed and the Agent remained passwordless. Staging logs recorded one successful native mail request and one hook invocation. The initial readback found zero Auth errors, hook errors or rate limits.

## Operator verification and rollback

**Check provider configuration.** From the repository root run `node qa/staging/transactionalEmailReadiness.mjs --dns-only` for public inventory. It deliberately exits incomplete because DNS cannot identify the owner’s Resend configuration. Use one of the following for a complete provider comparison.

- With existing authorized operator access, inject `RESEND_READINESS_API_KEY` into the local process and set `RESEND_FEEDX_DOMAIN_ID`, `RESEND_IDAMANS_DOMAIN_ID` and `RESEND_STAGING_WEBHOOK_ID` from the dashboard. Run `node qa/staging/transactionalEmailReadiness.mjs --provider`. The command reads those three named resources and prints only checks. Runtime sender keys are for sending only.
- Alternatively, create a local JSON file with a `domains` array containing both public domain detail objects and a `webhook` object containing only `endpoint`, `status`, and `events`. Retain each domain’s `name`, `status`, `capabilities`, `click_tracking`, `open_tracking` and `records`. Each record needs its `record`, `type`, `name`, `value`, `status` and MX `priority` if applicable. Omit the webhook signing secret. Run `node qa/staging/transactionalEmailReadiness.mjs --manifest /private/path/resend-public.json`. The tool compares the supplied snapshot with current public DNS. [Domain response](https://resend.com/docs/api-reference/domains/get-domain) · [Webhook response](https://resend.com/docs/api-reference/webhooks/get-webhook)

**Rehearse transport during initial commissioning or after an authorized rollback.** Run `node qa/staging/transactionalEmailRehearsal.mjs plan` to obtain a run ID and the four simulator hashes. With sender credentials and the allowlist in place, set only the Edge Function switch `MAIL_AUTH_ENABLED=true`. Leave the project’s Auth → Hooks → Send Email Hook disabled. From a secure operator session with the matching hook secret injected, run `node qa/staging/transactionalEmailRehearsal.mjs send RUN_ID`. It sends a non-actionable notification from each brand to Resend’s delivered and bounced simulators. Run `node qa/staging/transactionalEmailRehearsal.mjs sql RUN_ID` and execute the resulting read-only SQL in the Staging SQL editor. Wait for four rows showing `provider_accepted=true` and `expected_event_received=true`. A retry for the same run reuses its four idempotency keys. Retry within the tool’s 20-hour window. The webhook may arrive before the submission receipt. Investigate missing events using the Resend dashboard and the tagged Staging message ID. [Provider test addresses](https://resend.com/docs/dashboard/emails/send-test-emails)

**Verify the current authentication path first.** Use authorized disposable identities on the normal Admin, Crew and Agent entry points. Record completion of each relevant flow in the following table before connecting the shared project hook. Keep links, OTPs, passwords and session tokens out of logs. For regression coverage the rollback-only SQL fixtures are `qa/staging/transactionalEmailCrew.rollback.sql`, `supabase/tests/factory_agent_portal_password_auth.sql` and `qa/staging/transactionalEmail.rollback.sql`. Run each against the verified Staging project.

| Flow | Required observation on the normal entry point |
|---|---|
| FeedX Admin | Existing staff can sign in. A disposable authorized staff-realm invitation and recovery both redeem through `https://fnb-system-staging.vercel.app/setup-password`. Sign in again after recovery. |
| Crew | Mobile number and passcode issue an opaque Crew session with the correct outlet. Logout or revoke it and confirm the session is denied. No email step is expected. |
| Idamans Agent | Register a disposable Agent, redeem the numeric code, sign in with the chosen password, refresh and sign out. For an existing OTP-only fixture, verify setup preserves its identity. Recover the password, redeem the reset code and sign in again. Use two fixtures to verify their sessions remain separate. |

**Connect and verify real inboxes.** Once the current flows and transport rehearsal pass, in Staging Authentication → Hooks create or enable the HTTPS *Send Email* hook at `https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/auth` with the matching Auth signing secret. Keep built-in SMTP/templates intact for rollback. Repeat the table through normal flows. Inspect received originals for the correct visible From address, the brand-specific copy, SPF/DKIM results, DMARC alignment, and delivery folder. Confirm Agent registration and recovery codes work on the Agent origin and staff recovery opens only the FeedX setup screen. With a disposable staff account and two authorized inboxes, exercise secure email change and redeem both messages. Check that replay causes one delivery per recipient and that no staff message contains Agent branding. Record redacted outcomes with provider IDs, event types and UTC times separately from inbox observations.

**Restore the prior path on failure or at the end of a temporary window.** First disable the project Send Email Hook. Confirm a fresh controlled Auth action uses the previous delivery path. Then turn off `MAIL_AUTH_ENABLED`, restore the previous allowlist and retire temporary secrets or simulator access according to their custody plan. Disabling only the Edge switch while the project hook is active would interrupt mail. Accepted submissions can still receive signed provider events. A hard bounce or complaint is recorded for review and does not trigger an automatic resend.

**Monitor the shared hook.** Record the cutover time in UTC. Run the read-only health query against FeedX Staging with that time in its `settings` CTE. It counts accepted messages, signed deliveries, delays, bounces, complaints, suppressions, failures and receipts still waiting for a terminal event after five minutes. It also surfaces adverse events for older messages. For failures before Resend accepts a message, inspect Staging Auth and `transactional-email` function logs for hook errors, timeouts and rate limits over the same interval. Investigate a missing delivery via its provider ID. Roll back for systemic delivery failures or brand misrouting. Keep operational delivery and capture separate from this Auth cutover. [Read-only delivery health query](../../qa/staging/transactionalEmailAuthHealth.sql)

## Idamans operational lifecycle

The current channel must match the authoritative Idamans legal entity and exact Staging Auth issuer. Order-linked messages resolve the entity through the order's policy snapshot. The worker also checks the confirmed Agent identity or the canonical buyer/recipient snapshot. Neither a brand field nor an email in an incoming request can select a sender.

| Audience | Canonical milestones and destinations |
|---|---|
| Direct and Affiliate buyer | Order received during review, order confirmed, verified or rejected payment, one pre-deadline reminder, cancellation/rejection/expiry, dispatch or ready for collection, delivery or collection, recorded refund. Private Corporate `/track` includes order-specific attribution for Affiliate orders. |
| Wholesale and Dropshipping Agent | Status, confirmation, verified or rejected agent payment, one pre-deadline reminder, cancellation/expiry and logistics or recorded refund. The Agent Portal link requires a valid session. |
| Dropshipping recipient | Delivery-only dispatch and delivery when the Agent supplied a consented recipient address. The private `/delivery` link and message have no pricing, payment, margin, or evidence. The financial buyer and recipient are separate. |
| Consignment Agent | Request, review and stock activity. Only an issued confirmed-sales statement asks the Agent to inspect a payable balance. Settlement is reflected once the statement is settled. |
| Agent membership and payouts | Application status, membership changes, and recorded Affiliate Commission or Monthly Rebate payouts. Draft statements and Agent Referral generate no messages. |

Capture records semantic events with unique keys in the same transaction as FeedX evidence. A received-in-review message is suppressed if the order has already left that stage before claim. Reminders are eligible in the last four hours before payment expiry and are checked again on claim. Pending slip review and uncertain, creating, reviewed or paid provider attempts suppress reminders. Accepted messages are never automatically resent on bounce, complaint or webhook replay. Tracking grants remain separate from the original checkout and agent-generated delivery tokens. No raw bearer, address or rendered content is saved in the outbox. Keep provider link rewriting disabled for private tracking mail.

Operational capture and the Edge send switch require an explicit Staging recipient approval. The scheduled tick is inert while capture is closed or the `feedx_staging_transactional_email_worker` Vault credential is missing. Use the permanent worker and the exact operational recipient hashes. A limited approval requires an end time. A standing approval authorizes a null capture end time until expressly revoked. The Auth Hook and its allowlist are independent.

Read [operational email health](../../qa/staging/idamansOperationalEmailHealth.sql) for pending, retry, accepted, delivered, suppression and adverse provider outcomes. Investigate terminal failures via the diagnostic code and provider ID. Transient sends keep the same idempotency key and are bounded by the original retry window. An unresolved provider attempt cannot be safely reset after that window. Reconcile against the provider before any separately authorized resend.

Run [the rollback-only event fixture](../../qa/staging/idamansOperationalEmail.rollback.sql) on FeedX Staging after any change affecting operational email.

### Permanent Staging worker and operator monitoring

**Ownership.** FeedX Platform maintains the dedicated operational worker for Supabase Staging project `ujkzdaaadnvcfayuldmh`. Use the same randomly generated 256-bit credential in the Staging Vault entry `feedx_staging_transactional_email_worker` and the Staging Edge Function secret `MAIL_WORKER_SECRET`. Keep both provider-native copies access-controlled. The Idamans programme owner approves the exact recipients, permitted uses and duration. The worker credential does not authorize Auth mail, read Admin data, or authenticate to Resend. [Supabase Vault](https://supabase.com/docs/guides/database/vault) · [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)

**Verify without sending.** From a privileged Staging maintenance session, run `select transactional_mail.request_operational_worker('worker-health')` and inspect only its response status and `operational_enabled` field. The scheduler uses a route-bound HMAC valid for 60 seconds, so the permanent credential is never written into the shared HTTP queue. [Supabase HTTP queue visibility](https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net-ad6357) Expect HTTP 200 and `false` while paused. Missing or invalid authorization returns 403. The health route cannot claim jobs or send email. An authenticated `/dispatch` request returns 403 while the Edge send switch is off or the allowlist has no valid hashes. Check that the configured minute job `feedx_staging_operational_email` succeeds in `cron.job_run_details`. With capture closed, the scheduler exits before posting any dispatch request.

**Rotate or revoke.** Close Idamans operational capture and remove `MAIL_OPERATIONAL_ENABLED`. Confirm dispatch denies work and let in-flight claims finish before replacing both credential copies. Generate a fresh 32-byte random value through the approved secure maintenance session, update the existing Vault record with `vault.update_secret`, and set just the matching Edge secret from a private temporary env file. Remove the file after upload. Never place the cleartext value in a command argument, Git, ticket, query log, or transcript. Re-run the Vault-backed health check and confirm the old bearer receives 403. If rotation cannot complete, keep capture and the Edge switch closed, then reconcile both credential copies before requesting activation. Leave the Auth Hook and sender secrets in place.

**Monitoring.** Open **System → Transactional Email** in FeedX Staging with `audit_logs.view`. Overview shows the open queue, recent outcomes, FeedX-observed daily/monthly accepts by brand in Malaysia time, and separately attributed Resend account quota and estimated email cost. Delivery Logs searches authenticated Auth receipts and Idamans operational delivery evidence. Configuration shows the actual runtime switches, exact approved recipient count, worker setup, scheduler evidence and most recent signed delivery event. The monitor omits addresses, message bodies, Auth codes, tracking grants and credentials. Legacy Auth receipts may have no type and display the original available evidence.

**Delivery history.** Order removal detaches the redacted operational record and deletes its private tracking grant. Undispatched notifications are suppressed. A signed provider acceptance already in flight may still attach to its original lease. The reference and signed evidence remain inspectable without the source order. For pre-fix QA archives, the monitor joins server-written audit evidence to the existing signed provider ledger. It never recreates a delivery from an audit note alone.

**Quotas and cost.** The provider card shows a dated console observation when live usage is unavailable. A verified live connection uses Resend `GET /usage` only with a separately authorized `MAIL_RESEND_USAGE_KEY`. The endpoint requires full-account access. Keep that credential distinct from the domain-scoped send keys. An authorized operator can record the actual plan and a redacted snapshot from the Resend Usage dashboard in the private `transactional_mail.provider_observation` row. Record only quota counters, plan, verified email rates, and observation time. The cost estimate uses verified plan and email-overage rates, excluding taxes and other charges. Local counts never substitute for provider totals. Quota warnings do not change billing or subscriptions. [Resend Usage API](https://resend.com/changelog/account-usage-api) · [Resend pricing](https://resend.com/pricing)

**Recipient approval before activation.**

1. Record each exact Staging mailbox or alias, permitted uses (buyer, agent or Dropshipping delivery recipient), owner approval, and duration in the protected Staging Audit Logs. Standing approval must explicitly say it lasts until revoked. Keep exact addresses out of the public repository and exclude unapproved aliases and domains.
2. FeedX Platform verifies the Staging project and legal entity binding. Load only the approved, lowercased, trimmed SHA-256 address hashes into `MAIL_OPERATIONAL_QA_RECIPIENT_HASHES`. Confirm unexpected addresses remain denied.
3. Review pending and retrying entries and existing orders approaching payment deadlines before opening capture. Do not replay expired or ambiguous attempts. Set `MAIL_OPERATIONAL_ENABLED=true` and set the agreed `capture_until`, or leave it null for a standing approval.
4. Verify that the scheduled worker processes isolated events and signed delivery and suppression outcomes appear in **System → Transactional Email → Delivery Logs**. When an approval ends or is revoked, remove the corresponding exact address hash. If it was the last approved address, close capture and unset the operational switch and allowlist. Keep the permanent worker credential in the approved stores and confirm dormant dispatch.

The Idamans Staging standing approval and any revocation are recorded in the protected Audit Logs under the Transactional Email module.

### Production Idamans preparation

The dormant Live candidate resolves Idamans mail origin, Auth issuer, legal entity, worker request URL and Vault key from the approved Production deployment. The installed schedule identity is retained for lease and execution history. Its binding is project-local. The migration binds the existing inactive Idamans channel to the verified Billplz operator and leaves capture and cron unchanged. The matching Production worker credential belongs in Vault as `feedx_production_transactional_email_worker` and in Edge secrets as `MAIL_WORKER_SECRET`.

Production Agent password mail uses native GoTrue token issuance for an already established Agent realm identity, then reuses the Idamans Resend adapter, templates and receipt authority. The issuer, Agent identity, challenge reservation and recipient gate are checked before delivery. This path is separate from the shared Production Auth Hook and the incumbent Admin and Crew mail paths. Registration and recovery display the eight-digit Production code while the DB challenge remains valid for five minutes. The approved Idamans sending key is a Production Edge secret named `MAIL_RESEND_IDAMANS_KEY`. The candidate sender is `Idamans <noreply@idamans.com>`. The toggle `MAIL_IDAMANS_AGENT_AUTH_ENABLED` remains unset until the owner approves recipient-scoped UAT.

Production signed delivery events require the Production webhook secret and `transactional_email_production` tag. Keep the existing Staging webhook and tag in place. Operational delivery also requires approved exact recipient hashes, capture, an authenticated worker and both operational enable switches. A health probe cannot claim or deliver mail. Production capture, sending, and cron require independent approval. See the [controlled verification checklist](../releases/idamans-live-commerce-readiness.md).
