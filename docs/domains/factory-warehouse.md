# Factory Warehouse

## Finished Goods product images

Product Details shows a read-only primary thumbnail and optional gallery. Edit Packaging SKU drafts up to eight ordered images for the selected SKU. Additions, replacements, removals, ordering and primary selection are applied by Save Packaging SKU. Cancel discards pending image edits before upload. Images are re-encoded as WebP at up to 1200 pixels on the longest side and stored in the private `finished-goods-images` bucket under the SKU's UUID. The save command validates the storage object, locks the SKU and checks the image revision. Removing the primary chooses the first remaining image. Image changes leave stock, recipes and commercial snapshots intact and write to the Factory audit ledger.

The existing storefront and Agent catalogue responses add current Product Master names, packaging and the ordered presentation of enrolled SKU images. The gateway signs only selected product objects for short-lived reads. Images and names are independent of quoted pricing and historical order records. Retired image links expire without changing order evidence. The catalogue exposes inner sachet dimensions when the current SKU has an explicit packaging declaration and its values reconcile to the net pack weight. These display values do not alter sales units, qualifying packs or published snapshots.

## Purpose And Scope

This domain owns Factory Finished Goods, Dispatch, product movements and stock checks, Raw Material Receiving, raw inventory, raw movements, raw stock checks, and the Factory physical-cash Petty Cash ledger.

The Assistant can page or count dispatch, raw-material stock-check and finished-product stock-check headers using the same human authorities as the corresponding warehouse registers. Filters apply to the recorded dispatch or check date. Existing dashboard summaries retain their own periods and measures, including stock-check variance lines; counting document headers does not count lines or stock quantities.

## Canonical Ownership

Current Factory warehouse services, migrations, lifecycle authorities, RLS, route contracts, and tests are authoritative.

The Native Assistant reads finished-product and raw-material movement history through the warehouse listing RPCs with the current human permission. Dated evidence preserves signed quantity and the historical balance after posting when available. Finished-product quantities use the register’s packaging-unit basis. Raw materials use the recorded material UOM. The matching count covers the filtered ledger, including subsequent pages. Current inventory and valuation remain separate authorities.

## Finished Product Storage Control Projection

Factory MeSTI Finished Product Storage Control is a read-only report over canonical completed Production rows and their `factory_finished_good_batch_balances` entries. It uses the completed Production actor and timestamp, Packaging SKU, Finished Good family, batch opening quantity, canonical storage location, manufacturing date, and expiry already captured by the Finished Goods workflow. It never creates or mutates warehouse inventory, movements, batches, or a duplicate MeSTI storage ledger.
Restaurant inventory remains a separate domain.
Factory Production owns production execution and batch creation; Factory Master Data owns products, storage, suppliers, and customers.

## Core Entities

- Raw material receipts, lots, storage state, balances, and movement evidence
- Raw issues/returns/transfers/adjustments and stock-check evidence
- Finished-goods receipts, lots/batches, balances, and movement evidence
- Dispatch orders, allocations, picks, shipments, confirmations, and exceptions
- Warehouse locations and inventory/read-model projections

## Lifecycle And Business Rules

Raw receiving validates supplier/reference, material, quantity, lot, and storage context before accepted stock becomes available. New Receiving selection and trusted saves require an active canonical Supplier ↔ Raw Material link; there is no fallback to all materials for an unlinked Supplier. Changing Supplier requires an explicit confirmation before incompatible draft rows are cleared. Completion freezes the selected material's Acceptance Procedure and Control Methods on every item, posts canonical stock evidence, and moves the document to Awaiting Verification. A separately permitted active employee verifies the document; the receiving actor cannot self-verify, and verification evidence is immutable and retry-safe. Existing historical receipts remain visible regardless of their current master-data link state.
Raw and finished-goods balances are server-derived from canonical posted evidence or established read models.
Transfers, issues, returns, adjustments, and stock checks use controlled lifecycle paths. Stock Check drafts support shared Count All and Skip All actions; a skipped row is excluded from the count snapshot, is never treated as a zero physical count, and may retain an optional operator note. Finished Goods drafts retain physical counts, including zero, and proposed batch allocations while reasons or reconciliation are incomplete. Submission requires complete counts or skips, variance reasons, reconciled SKU and batch balances, and exact shortage allocations against available batches in active storage-enabled Locations. Storage eligibility follows the Location flag and status across temperature types. Batch review and adjustment validation use the batch’s actual Location. The SKU default is used only when preparing a new reconciliation batch. The editor refreshes location warnings from batch availability, and Submit and Approval revalidate eligibility server-side. A positive Finished Goods Stock Check variance may credit a valid existing batch or, where no batch exists, create one traceable `adjustment` reconciliation batch only on approval. The reconciliation batch is linked to the Stock Check and SKU; it is never represented as Factory Production. Draft and submitted checks preserve only the proposed reconciliation intent and do not change inventory. Approval posts exactly one ledger movement per variance item through the canonical Finished Goods balance authority.
Positive Raw Material Stock Check variance is represented on approval by an active, source-linked `stock_check_adjustment` reconciliation batch when no existing valid batch is available. Its Malaysia-business-date reference is `ADJ-RMSC<YYMMDD>-<NN>` and it is eligible for the established FEFO allocation authority without impersonating Receiving. Legacy adjustment-batch repair is fail-closed: each forward repair must explicitly whitelist immutable batch IDs and assert approved Stock Check provenance, one linked movement, active storage, and aggregate-to-batch reconciliation before it can activate existing batch authority without changing inventory or adding movement evidence.
Raw Material Movement list and detail display project the immutable `raw_material_batch_balance_id` when present, so Receiving, Production, Stock Check Adjustment, and Transfer evidence use the same canonical batch identity without creating or inferring a new batch.

Finished Goods Stock Check approval saves the originating item and the exact credited batch on the movement. A reduction may use multiple batches and is reconstructed only from the originating item's saved splits. Product Movements uses these links for both new and historical documents. A missing authoritative link is unresolved, never inferred from a nearby SKU or Location. Batch Traceability separates opening stock from subsequent signed adjustments, transfers, dispatches, reversals and restocked returns. A destination balance created by a transfer shows the receipt as its opening rather than counting it twice.

A new reconciliation batch can have verified manufacturing and expiry dates or explicitly unknown dates. Verified dates require a physical evidence reference. The historical Stock Check date used as a manufacturing placeholder is not presented as verified, and historical rows are not rewritten. An authorized Stock Check approver with Batch Traceability access can fill only missing or unverified dates on an exact batch. The correction records the actor, previous and new metadata, and evidence reference without altering inventory quantities or historical Dispatch snapshots.
Internal Transfers move only positive, exact Raw Material or Finished Good batch balances between different active, storage-enabled Factory Locations. Each completed, immutable `TR<YYMMDD>-<NN>` document is request-id idempotent and atomically writes paired `Transfer Out` and `Transfer In` movement evidence. A destination balance is a provenance-linked location projection of the original batch: item/SKU identity, lot/batch number, manufacture and expiry data remain intact; no Production, Receiving, or Stock Check adjustment batch is created, and aggregate stock never changes. Source-balance locks prevent concurrent over-transfer.

Production consumption and output are coordinated with Factory Production without duplicating stock ownership.
Raw Material balances, batches, allocations, and deductions remain in each material's storage UOM. Recipe usage UOM and package-content metadata are consumed through the Factory Production conversion contract; Warehouse does not infer or backfill package factors from receipt or historical BOM quantities.
Dispatch reserves and moves eligible finished goods through the defined allocation and confirmation states. Dispatch allocation availability is the authoritative batch-balance projection filtered to active, storage-enabled Factory Locations; display taxonomy such as Room Temperature, Chiller, or Freezer does not alter eligibility. Batches without a canonical storage location remain unavailable for Dispatch until reconciled. Warehouse Dispatch shows the quantity committed to approved Agentship orders and capacity available after those commitments. The shared SKU lock serializes checkout, dispatch and stock reductions. Dispatch linked to a matching Agentship order can consume its own commitment after the existing dispatch and payment checks. An unrelated dispatch or stock reduction that would consume committed stock is rejected atomically. Transfers between eligible storage locations retain total capacity.

Consignment requires a recorded, non-expired expiry date as of the Malaysia business day. An undated batch remains physically on hand for reconciliation, but it is not offered for Consignment quotes, batch selection or allocation. Approval and linked fulfilment use the same stock capacity. Existing drafts with old undated picks remain visible so they can be corrected. Packing and handover revalidate eligibility and show the required, eligible and short quantities. Wholesale, manual Dispatch, and physical Stock Check rules are unchanged.

A completed Dispatch may only be corrected through the trusted Dispatch Reversal authority. Reversal preserves the original document, allocations, and negative movements; it records immutable reversal header/detail evidence and positive movements against each exact original batch and Location. It never creates a replacement batch or follows stock that was subsequently transferred. A reversed Dispatch remains historical but is excluded from active completed-dispatch totals.
Completed warehouse movements and dispatch evidence are not silently rewritten; corrections use explicit adjustment, reversal, or superseding evidence.

## Petty Cash Ledger

Factory Petty Cash records physical operational cash only. Its current and running balances are projections of Posted immutable `Cash In`, `Expense`, and signed `Adjustment` rows; no independently editable balance is stored. Drafts remain editable/deletable, while a correction to a Posted transaction creates one linked, Posted reversal Adjustment and preserves the original row.

References use the Malaysia business date and a transaction-locked daily `PC<YYMMDD>-<NN>` sequence. Expense Categories are active/inactive master records with retained historical references. Receipts are optional private image/PDF objects exposed through short-lived signed URLs to users with Petty Cash view access. Image receipts are signature-validated; reasonably sized images remain unchanged, while materially oversized images are resized once to an approximately 2000px long edge with readability-first encoding. PDFs remain unchanged. Superseded or deleted Draft evidence is removed only after it is no longer referenced; Posted evidence remains immutable through reversal. All mutations use permission-checked trusted RPCs and write audit evidence.

Petty Cash does not create or modify Receiving, inventory, supplier payable, Recipe costing, Production, General Ledger, Accounts Payable, Profit and Loss, or bank-reconciliation records. Future physical cash counts may create explicit Adjustment evidence; they must not rewrite ledger history.

## Permissions, Snapshots, And Audit

Admin access requires the relevant raw material, finished goods, stock, or dispatch permission plus scope.
Trusted authorities validate state, quantity, storage, and actor server-side.
Receipts, movements, checks, allocations, dispatch confirmations, and corrections retain traceable evidence and pinned references where required.

## Workflows And Integrations

Warehouse users receive raw materials, manage storage and movements, perform stock checks, receive production output, prepare dispatch, and confirm movement or shipment states.
Factory Production requests/records consumption and output through established contracts.
Factory Master Data supplies materials, products, storage-enabled Factory Locations, supplier, customer, recipe, and unit references.
Finished Goods Print / Export consumes the complete current filtered dataset before UI pagination, or its intersection with selected product-family identities. Canonical Finished Goods export permission gates the action. Cost and margin additionally require their existing Recipe and Receiving source permissions; financial columns are always unchecked initially. Shared A4 table composition measures row heights, repeats headers, preserves bilingual identities and continues excessive columns in readable column bands rather than clipping or reducing print type. Preview, PDF and Print consume the same paginated document; this is a read-only projection, not a new stock or costing authority.

Native Assistant consumes the module-owned READ v1 contract in `supabase/functions/_shared/factory/finishedGoodsRead.js`. It retains the authenticated-human ID snapshot and aggregate projection, `factory_finished_goods.view`, scope rechecks, max 1,000 source IDs and 20 returned matches. Text and Voice share the same dispatcher; no stock mutation or MCP machine authority is introduced. The historical evidence source URL and capability identifier remain stable.

## Compatibility And Deferred Scope

Finished Goods, Dispatch, Raw Material, movement, inventory, and stock-check pages remain grouped under Factory Warehouse.
Do not merge restaurant and factory stock authorities because of similar labels.
Carrier integrations, barcode automation, and third-party WMS synchronization are deferred unless current contracts introduce them.

## External Agent read evidence

Gateway View Records grants expose saved stock-check counts and their canonical batch-adjustment allocations, using the parent stock-check business date. Positive-adjustment confirmation and saved receiving unit/total costs are readable without contacts, invoice files, personal actors or variance remarks. Batch, material, supplier and Location references require their owning navigation-module grant. Costs remain saved source values; missing costs and historical stock valuation are not invented. Gateway policy is owned by `../architecture/trusted-authorities.md`.

### External Agent lifecycle actions

Receiving Create/Update, Complete, Verify and draft-only Cancel, and Product/Raw Stock Check Create/Update/Submit/Approve reuse their canonical trusted transactions. Machine action grants and module View are separate from human permissions. Physical receipt/count evidence and approvals require exact human confirmation before Agent execution. Existing supplier/material links, expiry/location evidence, stock locks, variance/allocation requirements, immutable posted evidence and independent review still apply. Retry receipts prevent repeated stock posting; no generic inventory writer is exposed. See Trusted Authorities → Factory operational actions.

Finished Goods READ v2 retains the same capability and human authority. Summary returns complete explicit catalogue/filter counts, list pages twenty matches, and detail matches an exact SKU. Existing query/availability callers default to list/page1. Count-checked 1,000-product safety bound, scope recheck and non-atomic snapshot limitation remain. No company/outlet filter, reserved-stock calculation or historical inventory is invented. Unknown/nonpositive minimum thresholds remain unknown, never healthy. List lengths are never complete totals.

Grouped-product counts use the same product and packaging filters as the Finished Goods grouped view. A matching family counts once even if several packaging SKUs match. A configured family with no SKUs can match its own name, status and category. Tags are family assignments. A named category or tag resolves through the human-authorized Factory source before the filter applies. The grouped view’s Out of Stock selector uses its SKU balance classification. Below-minimum thresholds and numeric stock rankings remain SKU measures.

The same filtered group set also supplies 20-row pages ordered by group name and identity. Each row reports the number of matching packaging SKUs, including zero for an empty configured family. A standalone SKU constitutes one group. Group pages do not sum quantities across units.
Native Assistant Finished Goods and Raw Material Inventory use the Factory master ID snapshot and current authenticated row visibility. Ranking applies to the complete matching catalogue before pagination, within one recorded stock unit. Mixed units require a unit selection. Rankings exclude unknown balances or unknown units, retain the actual unit and use stable name/ID tie breaks. No automatic conversion, value ranking, historical stock, reserved stock, ATP or attribution to a site is inferred. Raw Material low stock uses the inventory page rule (positive balance at or below a positive minimum), with zero or negative classified separately. Finished Goods retains its strictly below-minimum rule.
## Order-driven fulfilment

Pending Fulfilment lists approved Agentship and Public Shop orders with confirmed shipping or collection details. Paid channels require verified payment. Consignment requires its own active eligibility and credit checks and stays outside upfront payment. Orders and Warehouse open the same preparation workflow. The Warehouse creates one draft per source order with locked customer, reference, SKUs and quantities. Search, Sales Channel, Delivery Method and Fulfilment Status filter the queue before pagination. The linked drawer leads with the stored destination and method-specific progress, then shows required, reserved and allocated quantities in one Dispatch Items table. Preparation and actual stock-out timestamps are displayed separately. Dispatch History uses the read-only `factory_finished_good_dispatch_methods` projection for linked rows. It returns only the stored method, never a private order or destination snapshot, and is restricted to active staff with Dispatch view access. Staff use the shared batch allocator and the stage actions in the drawer footer to save picks, verify packing or reopen it.

Packing and marking pickup ready leave the quantity commitment in place. Confirm Dispatch or Confirm Collection posts the canonical dispatch and movement ledger using the linked order's commitment. Courier orders retain a separate delivery confirmation. Consignment retains independent receipt confirmation, custody and sales settlement. Orders and private tracking show fulfilment separately from payment and commercial approval. Packing slips use only shipment and product details. Manual dispatches and historical documents keep their existing workflow.

Delivery handover and existing tracking edits use one searchable Malaysian courier registry. FeedX stores the selected courier identifier and the display name used in tracking. Other requires a custom name. Historical names remain as recorded, and Self Pickup has no courier. The tracking reference is optional at delivery handover and required when staff use the tracking-edit action.

### Native Assistant stock and receiving evidence

The current raw-material master provides the recorded balance and minimum in the item’s stock unit. Historical stock movement evidence describes posted events and exposes their material, batch and business reference. Completed receiving evidence has its own source. Link the sources by verified material, receipt or batch identity and align date and unit before comparing quantities. Keep a genuine zero matching movement count within its exact filters. Receiving status, available stock, open jobs and the cause of a shortage require their respective evidence. [Factory production evidence](factory-production.md#native-assistant-production-evidence)
