# Content Management publication-state sync

Date: 2026-12-12

## Changes

- Port only the Content Management publication-state fix and its regression tests from canonical Staging commit `e9d059e16b0a2de813e8c7d0474d43acaf5a8ef6`.
- Keep the list and open drawer aligned during channel delivery, isolate detail errors, and distinguish verified Meta publication time from receipt confirmation.
- Preserve read scope, revision identity, write safeguards, and provider availability semantics.

## Migration Impact

None. No database, Edge Function, permissions, or configuration changes.

## Deployment Notes

- Production baseline and frontend rollback: `6c283db19624fa5538b86d3a1265fb134467da43` (READY deployment `dpl_8gFjF88pUYdirSB9L9Dnbcs54bMy`).
- Publish through the Production Git integration. Verify that the Production domain serves the release SHA and smoke-test the authorized Content Management list and existing post drawer read-only. Do not send another post to verify the release.
- Canonical Staging QA covered the Facebook-first, Instagram-second transition while the drawer was open. The Production port uses the same six file blobs.

## Temporary Environment Status

No temporary deployment or database was used. The release candidate was prepared and checked in a local Git checkout.
