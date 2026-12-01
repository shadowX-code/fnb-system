# Factory Agent Programme

## Ownership

Factory Admin → Agentship → Programme Settings opens `/factory/agent-programme/settings`. The collapsible Agentship group sits between Raw Material and MeSTI. It contains Overview, Agents, Orders, Consignment, Settlements and Programme Settings. Applications, Registered Agents and Agreements are views within Agents. Referral orders and storefront settings are views within Orders. Consignment balances, monthly rebates and referral commission are views within Settlements.

Overview shows delivered orders against the programme order count. Consignment distinguishes batch custody, available packs and expiry. Settlement summaries cover the statements visible under the current list, period and filters. Programme Settings keeps one draft across tabs, with resolved prices above optional SKU overrides and a shared rank matrix.

A stable programme code identifies each operator's tenant. The policy version owns the display name, operating Legal Entity, catalogue, commercial rules and rebate terms. Idamans is the first programme. Its external portal is part of the `shadowX-code/idamans` repository under `modules/agent` and has a separate browser origin from the corporate website. FeedX owns the data and business decisions.

| Existing authority | Agent Programme use |
| --- | --- |
| People Legal Entities | Select an active operating Legal Entity. Publication freezes its identity. The settings picker exposes only IDs, labels and active status. |
| Factory Finished Goods | Enrol canonical packaging SKUs. One SKU inventory unit counts as one programme pack. Idamans requires a 120g retail-pack SKU and explicit confirmation of six 20g sachets per pack. |
| Factory Customers | An agent account belongs to one programme and can link an existing Factory Customer. Factory Customers owns that identity. Application review can reuse a match without creating a second customer record. |
| Factory Warehouse | Dispatch and the finished-goods movement ledger own stock, allocations and fulfillment evidence. Stock dispatched on consignment is inventory in custody until a sale is confirmed. |
| Sales and Finance | Restaurant sales and Marketing price projections are outlet/brand-scoped. They supply no Factory Agent Programme price, sale or payment evidence. Finance provider/subledger evidence can be consumed after the relevant Legal Entity, sales document, payment or settlement and line linkage is verified. Dispatch completion, a bank movement, and imported GL lines on their own establish no agent receivable or settled consignment sale. |
| Admin and Crew identity | Factory settings require an active linked Admin employee and the canonical permissions. Agent business login is bound through issuer and subject to an agent account in one programme. It neither creates an employee nor uses a Crew session. Factory machine integrations use their own separate contracts. |

The private schema stores programme relationships and independent consignment approval state. A tier is a commercial level. Wholesale, Consignment and Direct Referral are transaction modes. Consignment additionally requires programme eligibility, explicit account approval and availability under the applicable tier limit. An agent can have a tier without being approved for consignment. An agent-specific limit caps the applicable tier limit. Blank uses the tier limit. A zero limit prevents consignment even with approval.

## Applications, Membership And Agreements

Agents View and Manage are independent of Programme Settings permissions. View permits reviewing the directory and agreement evidence. Manage plus View permits application decisions, membership changes, consignment settings and agreement publication. The programme scopes each record and links a portal subject by verified issuer and subject. The application preserves the submitted profile and review evidence. The registered profile separately stores contact and business details and sales channels. The verified provider supplies the login email.

An application moves from Submitted to Approved or Rejected. Approval creates a separate membership Pending activation. The Admin activates it once the agent has accepted the applicable agreement. An Active membership can be Suspended, then Reactivated after agreement acceptance. Termination revokes portal membership and is final. Server-originated review and membership events are audited. Customer linkage is optional and uses a selected existing active record. Creating a future trading customer stays with the Factory Customer authority.

Agreement versions are published with a Malaysia effective date and exact terms. Acceptance records the applicable version ID, server time and verified portal subject. Replacement agreements have strictly later effective dates. A new applicable agreement must be accepted before commercial access can resume. Registration and acceptance are retry-safe. Membership and profile edits use a revision check.

## Settings And Publication

The programme code is permanent. Admins can start one draft per programme, including by copying the latest published policy. Programme View permits reading and running published price previews. Manage plus View allows programme creation, draft edits and publication. These are Factory-wide permissions on the Admin platform. Agent accounts and portal membership are never within this Admin settings projection. The canonical RBAC catalogue and `audit_logs` own permission assignments and settings action evidence.

Programme Settings uses General, Pricing & Products, Ranks & Rebate and Order & Settlement tabs over one draft. The rank register uses shared table columns. Pricing & Products shows the three authoritative resolved amounts per SKU and marks whether each uses a programme default, rank override or product override. Draft previews include unsaved edits and show incomplete or disabled rules in place.

The Idamans V2.0 commercial proposal remains an editable, unpublished policy revision. It retains a ten-pack minimum wholesale order, weekly consignment settlement and separate consignment approval. One programme pack is the retail pouch of six 20g sachets.

| Rank | Monthly packs | Wholesale discount | Consignment discount | Customer Referral | Monthly rebate | Agent Referral | Maximum consignment packs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Starter | 0 | 20% | 15% | 15% | 0% | 1% | 20 |
| Silver | 100 | 20% | 15% | 15% | 2% | 1% | 50 |
| Gold | 500 | 20% | 15% | 15% | 4% | 2% | 150 |
| Platinum | 1,000 | 20% | 15% | 15% | 5% | 3% | 300 |

Publication requires an active Legal Entity, at least one active Factory SKU and a positive reference price for each SKU using a percentage rule in an enabled mode. An eligible SKU can inherit or override each rule independently. Draft editing uses revision checks. Publication serializes by programme, freezes the policy and SKU/Legal Entity snapshots, and accepts only today or a future date strictly after any published date. A published version is immutable, including when scheduled. Effective dates use `Asia/Kuala_Lumpur`. Resolution chooses the latest applicable policy whose effective business date and publication instant have both arrived. Same-day publication only applies from the instant it is published. A forward version supersedes its predecessor at the next effective boundary; earlier records continue to refer to their original policy.

## Pricing And Rebate Evidence

The private `factory_agent_programme.resolve_price` prices one SKU pack using the trusted programme ID, SKU ID, mode, pricing instant and tier key. The resolver tries the SKU override, optional membership rank percentage and programme default in that order. Wholesale and Consignment percentage discounts multiply the policy's per-SKU reference price by one minus the discount. Direct Referral percentage commission multiplies that same reference price by the commission rate. Fixed rules return the configured MYR amount per pack. All results round once per pack to two MYR decimals. The reference amount is explicit Agent Programme policy data because Factory SKU B2B amounts and outlet sales evidence do not establish the approved retail reference for this programme. The resolver reads published pricing only. Retail promotions and later master-data edits cannot change those prices.

Idamans product publication verifies the current SKU is a warehouse Pack with both retail quantity and base conversion equal to 120g, then requires the explicit six-sachet confirmation and freezes these values. Catalogue visibility rechecks that the live SKU supports the verified pack. No warehouse unit or stock conversion is changed. Orders and tier evidence must count one retail pack as one programme pack and use the frozen inventory conversion rather than counting the six sachets as six packs.

The returned v1 snapshot includes stable programme/policy identity, version and timing, frozen operator and SKU, resolved mode and rule, reference and unit amounts, currency, tier terms, minimum, consignment eligibility and limit, settlement cycle and rebate terms. The trade command derives the pricing instant and tier server-side, validates current master data and membership, and persists the resolved snapshot and quantity as immutable line evidence. A displayed quote is informational. Returns and adjustments reference the original lines.

## Orders And Consignment

Wholesale orders enforce the policy minimum across the submitted pack quantities. Admin approves or rejects an order, reviews its payment evidence, links its canonical completed Warehouse dispatch and confirms delivery. Pre-dispatch cancellation with verified payment requires refund evidence. Returns use quantities from the original order. A physical return uses the original batch and canonical Warehouse movement authority when eligible. Evidence is recorded against each command and a retry with the same request ID and payload converges on the same result.

Consignment requires current membership, independent approval and headroom under the tier and any Agent cap. Exposure includes requested and committed stock and approved sales pending settlement. An overdue unpaid confirmed sale blocks replenishment. Warehouse Dispatch and its batch allocations provide custody history and expiry evidence. Receipt confirmation opens declarations for the Agent. Admin verifies sales, returns, loss and damage. Unsold stock remains Factory-owned while in custody. Settlement statements group confirmed unsettled sales and retain the due date and payment instructions. Payment review records settlement evidence. These workflows reuse the existing Warehouse stock and movement authority.

## Rebates, Referral And Settlement

Rebates use the net eligible product amount after cancellations and returns. Wholesale qualifies after delivery and verified payment. Consignment qualifies after confirmed sale and settlement. Unsold packs and shipping are excluded. Referral uses its frozen commission and only contributes to rebate when its transaction policy explicitly opts in. Thresholds and quantities use whole programme packs.

The Malaysia calendar month is the earnings period. A versioned policy may use the month's qualifying volume or the transaction's recorded tier to select rebate terms. Monthly earned tiers and configurable benefits remain separate from the assigned membership tier. The system builds earnings statements from authoritative qualifying lines and adjustments. Admin can regenerate and adjust a draft, approve its exact current snapshot and record settlement evidence. Later returns appear as offsets in a subsequent statement. The Agent sees estimates, approved amounts and settled evidence as separate states.

Each Agent may generate a scoped referral code and share the Idamans checkout link or QR code. Checkout verifies the code, snapshots the applicable price and commission, and creates a Factory trade order attributed to the Agent. A configured active Factory Customer anchors the dispatch while buyer details stay private to the order. The buyer uses a private lookup token to read status and submit payment evidence. Factory Admin owns payment verification and fulfilment. The portal displays programme marketing materials and in-app notices for approved and settled earnings. Payment and settlement actions record evidence for manual operations.

## Portal Integration

The [Agent Portal API v1](../contracts/agent-portal-v1.openapi.yaml) uses FeedX's existing Supabase Auth for Agent email and password sign-in. Numeric email codes verify ownership for registration, password setup and recovery. Passwords live in Supabase Auth. Existing email-only Agents retain their Auth subject, application and membership when setting a password. Agent users are provisioned with the reserved `feedx_portal_agent` Auth role and a server-assigned programme. That role has no PostgreSQL counterpart. The Auth row guard protects the portal realm at commit, and the gateway verifies the token with the current environment's Auth service and rechecks the account's programme and separation from Employee/legacy Admin identity. Crew sessions and Factory machine credentials have independent boundaries.

The gateway's service-only SQL commands scope registration, application status, agreement acceptance and profile access to the current agent. An active membership with the current agreement can access its trade records, earnings, published policy and eligible prices. The referral storefront uses a separate constrained service-only RPC and a buyer lookup token for order access. The Idamans server enforces its own origin for browser mutations and retains Agent tokens server-side.

The Idamans owner-review draft enrols active S40, Dried Shrimp Sambal - 120g Pack, at provisional RM13.90 per six-sachet retail pouch. The unrelated ABC operator was detached from the unpublished draft. Publication requires the exact active Idamans Food Industry Sdn Bhd entity. Its registered office and company registration number are outstanding. The 1kg SKU S9 remains separate. An earlier agreement v1 exists. The [proposed membership agreement](../releases/idamans-owner-review/membership-agreement.md) awaits separate operator and legal approval. The Staging gateway requires explicit programme activation and checks an allowlist of hashed, approved mailbox addresses before sending a verification code or authorizing an external session. See the [Idamans portal handoff](../contracts/idamans-agent-portal-handoff.md), [lifecycle rollback test](../../qa/staging/factoryAgentManagement.rollback.sql) and [Auth boundary rollback test](../../qa/staging/factoryAgentSharedAuth.rollback.sql).


## Direct Agent Referral

An invitation belongs to one active Agent in one programme. Acceptance binds a new application to the inviter once. Attribution persists across monthly periods. An existing member cannot acquire a parent. The public store uses a different code and records Customer Referral orders independently.

The draft monthly floor is ten verified personal retail packs. Delivered and paid Customer Referral orders and confirmed, settled consignment sales supply evidence. Wholesale purchasing alone contributes zero verified retail packs. Under a sell-through policy Agents submit paid retail receipt references against a delivered wholesale line. Factory reviews receipts independently. Only verified quantities count, capped at net delivered stock and reduced by verified customer refunds. The approval timestamp determines the Malaysia qualification month. Earlier policies preserve their frozen transaction basis. Monthly personal rank/rebate calculations retain their existing eligibility rules. Direct or team volume contributes nothing to personal rank.

Each eligible direct child's transaction uses its frozen policy, approved product-only net amount and the referrer's own verified volume for that Malaysia calendar month. The Idamans draft requires verified retail receipts for wholesale direct rewards. Settled consignment and paid, delivered customer orders also supply eligible transactions. Shipping, cancellations, unpaid stock and returns yield no reward. A single level is payable. Approved or settled statements are immutable. A subsequent return, including loss of personal qualification, creates a difference against the original lines in a later monthly statement. The next month starts with a fresh qualification count.

A policy-specific clearance records owner evidence for qualifying channels, eligible transaction basis and Malaysian regulatory review. Only an authorized operational release may record it. Publication alone cannot create invitations or Agent Referral rewards. The authenticated read-only simulator uses applicable prices and reports resale margin, Customer Referral, rebate and direct commission separately. The draft itself grants no portal terms.
