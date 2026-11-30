# FeedX transactional email

FeedX owns recipient selection, sender identity, templates and the delivery ledger. The reusable renderer produces HTML and plain text. The provider interface accepts the rendered message and an idempotency key. Resend is the first adapter. Verification secrets, passwords and message bodies never enter the application delivery ledger. Provider-side processing and retention require owner review.

## Sender and environment setup

| Brand | Sender | Trusted resolution | Staging destination |
|---|---|---|---|
| FeedX | FeedX <noreply@feedx.my> | Signed Auth user with authenticated role and no external Agent marker | FeedX Staging and explicitly configured staff origins |
| Idamans | Idamans <noreply@idamans.com> | Dedicated Agent role plus protected identity and programme metadata, or a database event joined to the matching confirmed Auth subject, issuer and programme | Idamans Agent Staging |

The function checks the known Staging backend before handling traffic. Configure each sending domain separately in Resend, with independently scoped sending keys. Obtain the actual verification records from the chosen provider region. Have the DNS owner review the DKIM and sending subdomain SPF/MX values, existing DMARC alignment and current mail routing. Do not replace existing inbound MX or copy example DNS values. The sender names, verified domains, account access, DNS authority and billing approval remain owner decisions.

## Staging integration

Base URL is `https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email`.

| Suffix | Caller and authentication | Behaviour |
|---|---|---|
| /auth | Supabase Send Email Auth Hook, raw Standard Webhooks signature and timestamp | Synchronous delivery with stable keys per webhook and recipient. Agent codes and FeedX confirmation, invitation, recovery and security messages preserve their own flows. For Agents the recent server-held password challenge selects registration, setup or reset copy. Legacy verification uses a generic numeric code. Both destinations of secure email change are independently signed and delivered. |
| /events | Resend, signed Svix payload and timestamp | Records accepted provider events once by event ID. Join provider IDs to auth receipts or workflow deliveries, ordered by provider event time. Supports events arriving before send acknowledgement. |
| /dispatch | Approved scheduler, dedicated Bearer token | Claims at most eight events with leases. Each provider submission uses a stable outbox key. Retries stop after eight attempts or 24 hours from creation. Review failed, expired or suppressed rows before any manual resend. |

| Setting | Purpose |
|---|---|
| MAIL_RESEND_FEEDX_KEY, MAIL_RESEND_IDAMANS_KEY | Separate verified-domain sending keys |
| MAIL_AUTH_HOOK_SECRET, MAIL_RESEND_WEBHOOK_SECRET | Distinct signing secrets for Auth and provider delivery events |
| MAIL_WORKER_SECRET | Dedicated scheduler credential held in approved secrets storage |
| MAIL_QA_RECIPIENT_HASHES | Comma-separated SHA-256 hashes of approved lowercased and trimmed Staging email addresses |
| MAIL_FEEDX_EXTRA_ORIGINS | Comma-separated, exact, owner-verified Admin or Crew Staging origins used for callbacks |
| MAIL_AUTH_ENABLED, MAIL_OPERATIONAL_ENABLED | Both default off. Require explicit enablement for scoped acceptance |
| SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY | Server-provided project identity and restricted delivery ledger RPC access |

1. Confirm all current staff/crew redirect paths and email types, verified sending domains, test recipients and actual provider signing keys. Ensure the previous Auth delivery configuration is recorded for rollback. The Staging allowlist must cover everyone expected to authenticate during the test window. A shared Auth Hook routes all project email.
2. Register provider events at /events. Exercise fixtures for codes, staff recovery, secure email change, rejected signatures, delivery and bounce. Confirm inbox placement in approved mailboxes.
3. For workflow UAT explicitly set the Idamans channel's auth_issuer to the exact Staging issuer and turn on capture in the private transactional_mail.channels table. Enable the worker and schedule a signed POST to /dispatch each minute using the existing authorised scheduler. Rows are created only for new events while capture is on. Review queue depth, age, failure and bounce types with the platform operator.
4. Only after separate staff/crew and agent acceptance, enable the hook in the Staging Auth dashboard with its signing secret and MAIL_AUTH_ENABLED. Smoke-test registration, password setup, recovery, sign-in and logout. To roll back, disable the Auth Hook first so the previous SMTP path resumes, then disable worker, capture and flags. The hook does not automatically fall back to SMTP when delivery fails. [Supabase Auth Hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook)
5. Review operational retention and provider costs before Live. Keep provider events and submission receipts distinct from inbox receipt. The provider's retry protection expires after 24 hours. [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys) and [delivery events](https://resend.com/docs/webhooks/event-types)
