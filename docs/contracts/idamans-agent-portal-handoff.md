# Idamans Agent Portal handoff

Phase 2B uses `~/Dev/idamans/agent`, planned repository `shadowX-code/idamans-agent`, and planned hostname `agent.idamans.com`. Deploy the portal independently. Its server calls FeedX, which owns registration, identity binding, application and membership decisions, agreement evidence, policy selection, SKU eligibility and pricing. See the [Agent Portal v1 OpenAPI contract](agent-portal-v1.openapi.yaml) for methods and wire types.

## Environment

| Setting | Consumer | Staging value |
| --- | --- | --- |
| `FEEDX_AGENT_API_BASE_URL` | Portal server | `https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/agent-portal-v1` |
| `FEEDX_AGENT_PROGRAMME` | Portal server | `idamans` |
| `FEEDX_AUTH_URL` | Portal server | `https://ujkzdaaadnvcfayuldmh.supabase.co` |
| `FEEDX_AUTH_PUBLISHABLE_KEY` | Portal server | The publishable key for the same Supabase project, supplied by the environment owner |
| `AGENT_PORTAL_ENABLED_PROGRAMMES` | FeedX Edge Function | Set to `idamans` in Phase 2C after mail and preflight checks |

The portal uses the same Supabase Auth infrastructure already assigned to its FeedX environment. The verifier derives the issuer from `FEEDX_AUTH_URL` plus `/auth/v1` and uses Supabase's native `authenticated` audience. The dedicated Auth role `feedx_portal_agent` and protected programme metadata provide authorization isolation. FeedX Auth verifies tokens directly. No separate issuer, API audience, JWKS or Auth hook is required. Keep Staging and Production URLs and publishable keys paired with their own environment.

The portal backend holds access and refresh tokens in the server session. Its browser uses the portal's own session cookie and same-origin requests. The FeedX gateway accepts server-to-server calls and rejects browser Origin requests. The Agent Portal needs no FeedX Admin token, Supabase service key or direct database access. An agent signs in with a separate email address if their address already belongs to a FeedX employee or Admin account. Use the same environment's public Auth client to refresh **only** the portal session obtained from the verification endpoint, and discard it if FeedX later denies it.

## Flow

1. Send `POST /idamans/auth/start` with the email. FeedX reserves a portal-only Supabase Auth account for new eligible addresses and requests an email code. A generic response prevents employee or account discovery.
2. Send `POST /idamans/auth/verify` with the email and code. Keep the returned session server-side. Call `GET /idamans/session` using its access token.
3. For `registration_required`, collect contact/business details and sales channels. Submit `POST /idamans/applications`. Use `GET /idamans/application` for the caller's current status. Verified sign-in supplies the email.
4. In FeedX Factory → Agentship → Agents → Applications, an authorized reviewer approves or rejects the application. Approval creates a separate membership pending activation and can link an existing Factory Customer.
5. For `agreement_required`, fetch `GET /idamans/agreement`, display the exact version and text, then submit `POST /idamans/agreement/accept` with its agreement ID and explicit acceptance. For `agreement_unavailable`, display operator setup pending.
6. In Registered Agents, activate the membership once the current agreement is accepted. On sign-in or refresh, an `active` session may fetch its profile, effective policy, catalogue and product pricing. A newer agreement can interrupt commercial access until accepted. Suspension and termination block commercial access.
7. Fetch `/idamans/policy`, then `/idamans/catalogue` and `/idamans/pricing?sku_id=…`. Render prices as decimal MYR per programme pack. Clear the catalogue cursor after a policy version change. An unavailable published policy or SKU returns 404.

### Request and response examples

```http
POST /functions/v1/agent-portal-v1/idamans/auth/start HTTP/1.1
Host: ujkzdaaadnvcfayuldmh.supabase.co
Content-Type: application/json

{"email":"agent@example.test"}
```

```json
{"state":"code_requested"}
```

The verification request uses `{"email":"agent@example.test","code":"<email-code>"}`. On success the server receives `access_token`, `refresh_token`, `expires_in` and `token_type`.

```http
POST /functions/v1/agent-portal-v1/idamans/applications HTTP/1.1
Host: ujkzdaaadnvcfayuldmh.supabase.co
Authorization: Bearer <portal-access-token>
Content-Type: application/json

{"kind":"business","contact_name":"Example Agent","business_name":"Example Retail","sales_channels":["Retail","Online"]}
```

```json
{"application_id":"1a111111-1111-4111-8111-111111111111","status":"submitted","submitted_at":"2026-11-29T08:00:00Z"}
```

After approval and activation, `GET /idamans/policy` discloses only the caller's tier and modes. `GET /idamans/pricing` omits consignment if the agent lacks approval or a positive cap. The OpenAPI file includes the response examples.

## Phase 2B and 2C acceptance

- **Phase 2B** builds the portal views and same-origin session handling against this contract. Use synthetic application, agreement and price examples for frontend development. Portal identity and the application are separate steps.
- **Phase 2C** checks the existing Staging Supabase email delivery path and that the Confirm Signup and Magic Link templates provide the email code for this flow. Preserve Employee invite/reset behavior. Enable `idamans` on the Staging gateway, then run live send, verify and refresh with approved disposable addresses. Confirm an Employee email cannot be claimed and the Agent token cannot make direct Data API calls with a database role.
- Verify missing, expired, wrong-environment, ordinary Admin and Crew tokens are denied. Sign in two separate agents and verify neither can read the other's profile or another programme's data.
- Register an individual and business, replay the same request, reject a changed duplicate and verify status reads. Exercise rejection, approval with existing Customer linkage, acceptance of the applicable agreement, activation, successor agreement, suspension, reactivation and termination.
- Verify 404 with no published policy, then test pricing using an approved fixture. Confirm one warehouse Pack contains six 20g sachets and callers cannot override prices, tier, approval or the effective clock.
- Verify the gateway responses are private and non-cacheable and the portal keeps tokens out of URLs, logs and browser storage.

The Idamans Staging commercial pilot needs an approved Legal Entity, a canonical 120g retail SKU for each eligible product, verified sachet composition, commercial reference prices, an effective agreement and a published policy. The existing S9 Dried Shrimp Sambal 1kg SKU is unsuitable.
