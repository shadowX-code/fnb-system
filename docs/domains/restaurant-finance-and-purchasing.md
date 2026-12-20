# Restaurant Finance And Purchasing

## Purpose And Scope

This domain owns outlet financial input, purchasing records, supplier-facing purchasing workflows, period reporting, and the controls that preserve historical financial meaning.
It groups related finance pages under one business authority rather than documenting each report or input screen separately.

## Canonical Ownership

The Assistant Sales Input read returns the exact count and pages of entered channel records for an authorized outlet and calendar month. An exact recorded channel name narrows both. Each amount stays attached to its channel. Reporting and Sales Comparison retain their existing revenue and deduction definitions.

Purchase Input owns monthly recorded entry amounts and supplier totals. Purchase Comparison can show each month and the recorded total across a calendar year, including months with purchases and no sales. Supplier totals group by recorded supplier identity across categories. Months without purchase entries have no recorded amount, while an entered zero is a recorded value. These figures describe recorded purchases, not disbursements, statutory expenses or stock-adjusted COGS. The Assistant uses the same amount calculations under the existing human, outlet and AI access policies.

The Assistant groups the same count-checked supplier snapshot by the Purchase Input display category and returns up to ten category amounts in descending order. The display label uses the saved category relationship, then the supplier category when necessary. Each group reports the number of fallback labels. Unavailable labels remain separate. Supplier and category projections describe the same entries and cannot be added together. Unit price and quantity decomposition requires other evidence.

For period summaries, the purchase owner formats the recorded total, the amounts for each requested month and the months with no entries from the same scoped read. A named supplier remains part of the displayed scope. A Voice summary includes individual amounts when requested.

Current services, migrations, trusted RPCs, and financial contract tests are authoritative.
The domain owns sales records, purchase records, sales channels, purchase categories, outlet tax configuration, operating expenses, supplier purchasing relationships, purchase orders, import batches, data health, alerts, and financial period snapshots.
Inventory receipt and stock movement ownership belongs to `inventory-and-assets.md`, even when initiated by purchasing.

## Core Entities

- Outlets and outlet-scoped configuration
- Sales and purchase records and their source/import metadata
- Sales channels, suppliers, categories, and purchase orders
- Tax configuration history and operating expenses
- Import batches, row validation, and correction evidence
- Financial periods, snapshots, reports, alerts, and analytics projections

## Lifecycle And Business Rules

Financial records begin as controlled manual or imported inputs and feed canonical period projections.
Imports validate and normalize data through the established batch authorities; partial browser-owned writes must not replace that lifecycle.
Period snapshot authorities freeze the business state required for reproducible reporting.
Later configuration or master-data edits must not silently rewrite historical period meaning.

Server authority owns protected totals, tax treatment, period calculations, snapshot state, and multi-write import behavior.
Reporting and analytics are read models over canonical finance and purchasing evidence.
Alerts may identify risk but do not become an alternative source for underlying values.

Native Assistant Operating Expenses uses `operating_expenses.view` and revalidates the selected outlet. It returns recorded monthly inputs and the sum of recorded values for an authorized month or calendar year in MYR, with missing months explicit. The grid records one monthly amount per outlet. The Assistant reads monthly totals only.

The yearly worksheet computes coverage, average, extrema and the 150% review threshold from recorded amounts including explicit zero. Blank inputs never create zero records. Duplicate Previous Month confirms one empty target and inserts only the immediately preceding recorded amount, including across years. It never copies notes or breakdowns or updates an existing month.

Operating Expenses optionally records explanatory category lines in `operating_expense_breakdowns` against a saved outlet/year/month. Viewing requires scoped `operating_expenses.view`, and changing lines additionally requires `operating_expenses.edit`. The worksheet respects month locks and checks revisions. The outlet-scoped `opex_categories` RPC derives tenancy from `organization_outlets`. Members with scoped view and edit permissions can create, rename, deactivate or reactivate shared categories with revision checks. Names are unique within the organization after whitespace and case normalization, including inactive names. Unmapped outlets retain the six default choices without shared management. Permanent deletion additionally requires `operating_expenses.delete` and a matching revision. Only unused custom categories qualify. A first-use reference survives removal of the line, and successful deletions are audited atomically. Stable IDs and original default labels resolve historical lines without rewriting them. Inactive references remain valid on existing lines but cannot be added or copied. Copy Previous Categories uses only distinct active categories missing from the current draft, including across calendar years. Repeated categories count once but all amounts contribute to coverage. Coverage is undefined for zero totals. A negative unclassified balance warns without changing the monthly amount. Reporting and Outlet P&L continue to use only `operating_expenses.amount`. Finance accounting expenses, cash movement, and operational P&L retain their own definitions and authorities.

Current operational P&L semantics are explicit: Financial Revenue is the sales-channel aggregation (channel amounts less recorded adjustments); `purchase_based_cogs` is the matching-period `purchase_records` total; operating expenses are separately recorded; and the management-facing EBITDA measure is server-derived as `revenue - purchase_based_cogs - opex`. Existing read-contract fields retain their `netProfit` name for compatibility, while Outlet P&L and Reports consistently display the measure as EBITDA and its rate as EBITDA Margin. These are management reporting projections over source records, not an accounting ledger or a substitute for inventory valuation. There is no month-close/finalization authority: missing source evidence is not RM0 and makes the financial period incomplete.

The canonical Reporting read boundary is the authenticated, outlet-scoped server contract exposed through `reportingService`. Its monthly financial contract returns each source as an amount plus `present`/`missing` state and returns `complete` only when Revenue, purchase-based COGS, and OpEx are all present. The yearly/YTD dataset reuses that monthly contract for a fixed January–December grid; missing or future months remain null, and incomplete years are explicitly YTD/incomplete rather than finalized yearly P&L.

The Assistant's existing operational-financial READ can retrieve the page’s annual/YTD report. It uses the same yearly Reporting RPC and Outlet P&L projection. Each metric retains its recorded-month coverage. The ranking projection identifies outlets without comparable peers and excludes their individual amounts from the ranking. Their named annual reports retain those amounts. Cross-outlet extrema compare only outlets with identical EBITDA month coverage and disclose excluded or failed outlets. The result retains the page’s management EBITDA and purchase-based cost definitions.

### Restaurant Dashboard

Dashboard financials use recorded monthly Restaurant Sales and Purchase Input totals and the canonical Net Sales definition, including deductions. The Dashboard uses the signed-in user's existing active outlet scope and complete reads under existing source permissions. Missing or failed reads are not recorded zeros. Totals disclose the count of outlets with records. All Outlets month-over-month changes require the same recorded outlet cohort in both periods and a positive baseline. Purchase Ratio and Gross Profit Est. combine only outlets with both inputs in the same month. Purchase Ratio requires positive matched Net Sales and does not represent inventory-adjusted Actual COGS. Monthly Trend uses a six- or twelve-month window ending in the selected month. Its tooltips report recorded or matched outlet coverage for each series, and unavailable values leave gaps.

Needs Attention prioritizes issues supported by records and shows missing evidence separately. Maintenance, assets and inspections reflect current records. Workforce reflects the selected month and discloses roster coverage. Product Signals use completed POS product reports and canonical Product Analytics aggregation. The current top seller requires positive net sales and units sold. Change and sustained low-sales signals compare the same product in the same outlets with records in both months. Sales gains are ranked by ringgit increase and require at least RM100 and five units in the prior month. Sustained low sales requires positive net sales and units sold in both months and a value below either threshold in each month. Products with units sold and zero net sales are counted separately.

Native Assistant text questions that explicitly name an outlet and a calendar month can use the registered Purchase Comparison or Restaurant Alerts read directly. Purchase Ratio questions use recorded Net Sales and purchases from the same month. Alerts use the same recorded baselines and rules as Dashboard. Both reads retain their existing AI connection, human data permissions, and outlet checks. Missing amounts and unavailable comparisons remain explicit in the reply.

### Purchase Comparison

Purchase Comparison reads the selected and preceding calendar years in one authorized outlet snapshot. The read includes a fixed 24-month grid, monthly Net Sales from the shared Restaurant Reporting calculation, and monthly purchases grouped by supplier and category. It checks `purchase_comparison.view` and outlet scope. Raw sales records and channels keep their separate permissions. The page withholds results if the snapshot or any monthly purchase breakdown is incomplete.

A month with either source recorded remains visible. Missing sales or purchases are distinct from recorded zero. Period Purchase Ratio is total purchases divided by total Net Sales across months with both records. Gross Profit Est. subtracts those same matched purchases from matched Net Sales. Monthly or period Purchase Ratio is unavailable where its Net Sales denominator is non-positive.

Previous Month and Previous Year use one matching calendar month. The 3-Month Average requires all three preceding calendar months and includes recorded zeros in the average. A missing or non-positive baseline makes the corresponding change unavailable. Period comparisons use the recorded months with usable baselines and disclose coverage. Spend rankings use the displayed period or month shown in Insights. Most Stable requires at least two suppliers with records for the same set of purchase months and at least two months of history.

Product Analytics remains a separate authority: completed product-sales reports/items provide the Monthly poster's product ranking, product quantities, category contribution projection, and period total product sales revenue only, never Financial Revenue. Rankings preserve category/product/variant identity; Top 10 is sales revenue descending, and the Reporting product-sales projection also returns category sales totals sorted by sales revenue. Product and category contribution percentages use that canonical product-sales total as their denominator. Missing or incomplete Product Analytics data does not block a financial report.

Product Analytics current/comparison and yearly item projections, and Dashboard product signals, use completeness-checked paginated report/item reads. Scope changes invalidate stale product results; pending or incomplete reads withhold product KPIs and export and show a loading/error state. Dashboard financial Sales Input totals remain independent of product-read availability. Product item reads keep exact counts and stable item ordering within each report, with at most three report reads in flight per request; this bounds yearly RLS/count work without accepting partial results. Requested report IDs are deduplicated, and item/report identities are checked across the complete result.


Product Analytics upload requires Upload permission and outlet access. Replacing a saved report requires both Upload and Manage, and deletion requires Manage and outlet access. The trusted save and delete RPCs record report changes and audit evidence in the same transaction. Quantity and Net Sales must be valid numbers, with explicit zero accepted. A detected source date outside the selected month blocks saving so the administrator can correct the period or file.

Page analytics use completed reports. Full-period KPIs use all completed reports in the selected scope with coverage disclosed. Period changes use the same reporting outlets on both sides and require a positive baseline for the metric. A recorded zero remains visible, while a missing period shows unavailable totals and chart gaps. CSV exports protect text cells from spreadsheet formula evaluation and retain numeric signs.

Product Analytics reads the selected year and any comparison report outside that year together, with each report ID read once per scope. Net Sales, Units Sold, Net Sales per Unit and Discounts retain all completed POS rows. Product rankings state the selected measure. Explicit staff meals and fees, and recorded units with zero net sales, are reviewed separately from menu sales. Category bars preserve published source labels, including the categories listed inside the Other subtotal. The product matrix uses the same average units and net sales thresholds to place and classify points. Review evidence consists of observed units and net sales in completed reporting periods.

The Restaurant Admin `Reports` module is the current Reporting consumer. It uses `reports.view` and generates a Monthly P&L or Yearly/YTD P&L poster preview only when the Admin selects Generate. Its scope selector supports an individual accessible outlet or `All Outlets`. `All Outlets` is a server-derived set of only the caller's authorized outlets, never a browser loop or an unrestricted outlet set. The Reporting scope RPCs consolidate financial totals and product/category rows server-side; a financial metric remains missing when any scoped outlet lacks that source period, and Product Analytics remains unavailable/incomplete until every scoped outlet has an eligible completed source report. Outlet-list visibility for Reports is separately RLS-scoped by the same `reports.view` plus server outlet-scope predicate as the Reporting RPCs. The fixed-ratio React/HTML posters consume the `reportingService` dataset without direct Supabase queries or financial recomputation. Incomplete financial inputs and unavailable product data remain visible states, rather than being coerced to RM0 or blocking financial output.

Staging-only poster QA uses a deterministic, explicitly labelled `QA Demo — Reporting Posters` outlet and ordinary Staging source evidence (sales, purchase, expense, and completed Product Analytics records). The guarded seed and verifier scripts refuse any Supabase target other than the canonical Staging ref and verify the existing Reporting RPC outputs; they do not become a Reporting authority, a browser mock mode, a Production runtime dependency, or a source of Production business data.

Monthly and Yearly posters share a fixed-canvas editorial visual system: presentation primitives own the brand-neutral poster typography, canonical outlet identity treatment, financial story, ranking, trend, table, and status while the Admin page continues to own controls and preview containment. An Admin with `reports.export` can download the currently generated poster as a high-resolution PNG or single-page PDF. Both Monthly Profit and Yearly P&L use one canonical A4 portrait composition across preview and export: PDF is a single 210 × 297 mm page and PNG is 2480 × 3508 px. Both formats capture that same fixed logical React/HTML poster canvas and its current `reportingService` dataset; export neither re-queries Reporting nor recalculates finance. Poster sharing and scheduled poster exports remain deferred.

### Private monthly reviews

On Staging, Reports offers optional monthly reviews for individual outlets. The shared notification bell links to Reports with `reviewOutlet`, which is resolved only against the viewer's accessible outlets. A link never grants scope. The server requires the current active Admin identity, `reports.view`, outlet access and the enabled Assistant financial READ connection for setup, evaluation, history and acknowledgement. The public `assistant_monthly_review` RPC derives ownership from Auth. Review tables use RLS and have no direct client grants. No schedules are enabled by default.

Each watch compares the last elapsed Malaysia calendar month with its predecessor through `reporting_monthly_scope_financials`. Setup runs immediately. A private scheduler checks due watches in batches of 20 every 15 minutes, with daily refreshes due from 06:00 Malaysia time. It revalidates each subscriber's current access before reading. A watch can be paused and its prior snapshots remain private. Configuration requires the current revision. Each owner can enable up to 24 watches.

The review flags a configurable Purchase Ratio limit and month-over-month Revenue decline, negative management EBITDA, or rising Revenue with falling management EBITDA. Only present comparable inputs participate. Revenue denominators must be positive. Stock publication and incomplete financial input warnings are separate coverage signals. These checks do not establish business causes or inventory-adjusted Actual COGS. The latest two months of source evidence and thresholds are compared on each check. Only changes append a version. Reports shows the latest 24 snapshots per outlet and the bell includes the latest unacknowledged version per active outlet. Acknowledgement, follow-up and closure timestamps are private review receipts. They do not change source records.

Scheduled evaluation makes no paid provider calls. **Investigate with AI** opens the shared Assistant report flow with an editable objective. The Assistant retrieves current authorized data independently. [Staging rollback checks](../testing/assistant-monthly-reviews.sql) exercise the authority, worker, evidence, retries and permission isolation.

## Permissions And Audit

The monthly Outlet P&L OpEx drill-down uses `outlet_pnl_opex_breakdown` on demand. It requires `outlet_pnl.view`, resolves the same authorized Reporting scope, and exposes categories and notes only with `operating_expenses.view`. It resolves historical default labels and current category IDs from the existing OpEx records. Category shares and classified coverage use all recorded monthly amounts, including outlets without lines. A partial scope exposes a labelled subtotal, never a replacement P&L figure. Zero has no percentage denominator. Authorized editors follow the Operating Expenses route with `outletId` and `opexPeriod` (YYYY-MM). The drill-down cannot write.

Outlet P&L consumes the same canonical Reporting financial RPCs, not browser source-table totals. The Outlet P&L projection sums recorded months separately for Revenue, Gross Profit and EBITDA and discloses each metric’s coverage. Gross Profit requires Revenue and COGS in the same month. EBITDA requires those inputs and OpEx, and its margin and cost mix use the same months for every amount. Prior-year changes use matching months for each metric, while trends preserve missing months as gaps and display recorded zeros. All Outlets retains the server’s full-scope monthly evidence rules. Financial reads accept the existing `outlet_pnl.view` or `reports.view` permission and retain server outlet scope; Product Analytics remains `reports.view` only. Data Health is a loaded-source completeness review, not a Month Closing authority. It offers no Lock/Unlock/Frozen state and does not manufacture audit actors or read-time events.

Each Monthly P&L card displays Closing Stock below EBITDA. The scoped Reporting response reads the current Inventory publication for that outlet and accounting month. The selected Closing Month determines placement. A Partial publication shows the known subtotal and valued/total coverage. The monthly card shows Closing Stock divided by monthly revenue to one decimal place when both figures are available and revenue is nonzero. Actual count dates remain in Stock Check history. All Outlets shows a publication only when every outlet in the viewer's Reporting scope has approved a close, sums known amounts and marks the result Partial if any outlet is partial. Unpublished or wholly unvalued amounts display as — and a genuine zero displays as RM 0.00. Closing Stock is a monthly reference outside COGS, EBITDA, margins, financial completeness, trends and totals. Authorized closing submission and updates publish from Inventory, which owns the revision history. Eligible historical audits require an explicit publication action. An unknown actual count date stays unrecorded.

Admin access requires the relevant finance, purchasing, import, supplier, or reporting permission plus outlet scope. Reporting reads and the Reports page require `reports.view`; downloading a generated report requires `reports.export`.
Cross-outlet comparisons must return only outlets visible to the caller.
Material imports, snapshot transitions, configuration changes, and protected purchasing actions retain business audit evidence.

## Workflows And Integrations

Admins configure source data, enter or import records, resolve validation issues, operate purchase orders, and review period outcomes.
There is no direct Crew mobile mutation surface owned by this domain.
Purchasing may hand off accepted quantities to inventory through existing contracts.
People/RBAC supplies identity and scope; product analytics and dashboards consume canonical read models.
Purchase Order draft, suggestion conversion, submit, supplier confirmation, cancel and completion commands share the trusted Restaurant Inventory lifecycle boundary. Receipt posting remains the Inventory authority and creates canonical receipt and Purchase movement evidence. The token-bound Crew Inventory Gateway delegates its permitted PO actions to the same core; PO cancellation and manual closure remain Admin-only. There is no Crew PO mobile UI yet.

## Finance Workspace Convergence

Finance is the long-term workspace owner for statements and intelligence. Its Phase 1 Statements entry opens the existing Reports owner for Monthly/Yearly P&L, preserving these Reporting contracts, permissions and calculations. Finance Overview consumes the same financial-only scope read through an Operational adapter; it does not infer labour, accounting balances or legal-entity totals from outlet reporting. Provider-neutral contracts and integration gates live in [`finance.md`](finance.md).

## Compatibility And Deferred Scope

Legacy report labels or routes may remain compatibility entry points but do not define separate domains.
Do not infer accounting-ledger, banking, payroll, or external ERP scope unless current contracts explicitly introduce it.

### Outlet service information and product knowledge consumers

Restaurant owns one `outlet_service_profiles` record per canonical Outlet: public contact details, IANA timezone, seven-day regular hours, at most 30 special-date overrides, explicit overnight opening periods and supplemental service policies. Restaurant Outlet Master exposes one canonical drawer with General, Contact & Hours, Service Policies and Attendance & GPS sections. Drafts survive section navigation; fixed Save/Cancel actions retain the existing Outlet save and independent revision-bound service-information save. A failed service save does not replay an already successful Outlet update. The editor validates changed authorities before writing, routes validation to the exact section/field and keeps Save feedback visible at desktop/mobile sizes. Equal same-day times require correction; a full-day period is accepted only with explicit next-day closing. Server failures preserve drafts and service request identity; successful receipts replace the service baseline and clear dirty state. Dine-in, Takeaway, Delivery and Reservation controls serialize explicit manager-confirmed declarations into the existing service-policy text contract; unmatched legacy text remains intact. Branding is owned by Brand Master, not Outlet Master. Brand Knowledge consumes the same current records read-only and deep-links to the relevant accessible Outlet. The canonical Outlets route owns `outletId` and `section` query state; it resolves only against the authorized Outlet list and never grants access from a URL. Copy to selected days / Apply to All Days changes only the unsaved regular schedule, preserves independent period values and never changes special-date exceptions. All copied changes still require an explicit validated save. Writes require existing `outlets.edit` and Outlet access, an expected revision and retry-safe request ID; immutable history preserves actor and prior versions. A Marketing Brand relationship grants scoped service-metadata visibility, not Outlet editing or financial access. Canonical addresses remain in the existing Outlet Master editor. Unknown hours/contact data is never auto-filled.

Marketing reads latest completed Product Analytics identity through canonical Brand–Outlet mappings; it receives no sales amounts/quantities. POS history establishes an observation, not current availability or retail price. Only one explicit same-Outlet active Recipe mapping with a positive configured price can supply an unvaried product price; default zero, variants and ambiguous mappings remain unavailable. Marketing owns supplemental descriptions and customer-facing inclusion separately, with source-change invalidation; it cannot alter Restaurant product names, price or availability.

## Restaurant Agent Read And Purchasing Access

Outlet P&L Agent access is read-only and delegates to the existing `reporting_monthly_outlet_financials` body through a shared explicit-principal core. The Human RPC contract is unchanged. Agents can query a month or the twelve canonical monthly states for a year, discover recorded periods and compare separately authorized outlets. Missing sources remain incomplete. Existing management `net_profit`/EBITDA semantics remain unchanged; no independent financial calculation or P&L mutation is introduced.

The shared Restaurant Purchasing Action capabilities bind to the existing PO Save/Transition/Receive authorities. They preserve supplier/outlet and source-stock-check validation, ordered transitions, immutable received evidence, canonical receiving stock movements and idempotent receipts. Capability grants are separate from module View and canonical outlet scope; no new capability is automatically assigned. See `inventory-and-assets.md` and `../architecture/trusted-authorities.md` for supported actions and evidence boundaries.

### Product Sales Analytics Agent reads

`query_product_sales_analytics` provides explicitly granted outlet-scoped periods,
complete product/variant/category metrics, rankings, quantities, net sales,
discounts and period comparisons. Admin and Gateway share normalization,
aggregation, ranking and complete-read validation under `supabase/functions/_shared`.
The source RPC binds every page to an authorized outlet and report-window digest;
count, overlap, premature truncation or source revision failures prevent partial
aggregates. Product-result pagination is applied after full source aggregation.
Missing report periods and non-completed source reports remain explicit rather
than implying a complete POS reporting period. Upload/replacement/deletion and all
source sales data remain outside the Agent capability.
