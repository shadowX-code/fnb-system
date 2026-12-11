# Product Analytics Phase 2

Date prepared: 2026-12-11

## Changes

Product Analytics separates report parsing, complete scoped reads, and presentation. The release adds four primary KPIs, explicit rankings, category bars, the monthly crosshair trend, an aligned matrix, and evidence-based review groups. The source for the browser changes and SQL is Staging commit 0cafe4c78076a3075bcfb97317c6ec2e324bf4c9.

## Migration Impact

The required migrations are 20261211065616 followed by 20261211070416. The former is additive for the old frontend. The latter retires direct report and item writes while preserving the existing reads and the trusted RPC grants. Apply each version explicitly at its respective gate.

## Deployment Notes

1. Recheck the live Production SHA and current main. Obtain release authorization for the two Git deployments and the two migration gates.
2. Apply only 20261211065616. Confirm the save and delete operations are available and the old application's table grants remain.
3. Publish the Phase 1 compatibility commit 0a710a756948c5afff691434bbe7e5868e0f1a34 through the normal Git integration. Verify the Production alias is READY at that commit and record its deployment ID as the rollback target.
4. Publish the Phase 2 candidate through the normal Git integration. Verify the alias is READY at the intended commit. Check Product Analytics and the existing Reporting read surface, and account for browser sessions still holding the pre-Phase 1 frontend before retiring the direct writes.
5. Apply only 20261211070416. Verify the authenticated write grants are retired, Product Analytics RPCs remain callable under their existing permission and outlet checks, and the existing report and item reads are intact.

After step 5 an authorized rollback may use the verified Phase 1 compatibility artifact with final permissions in place. The pre-Phase 1 deployment uses a direct report delete and cannot supply that operation after step 5. Open tabs carrying pre-Phase 1 JavaScript need a reload. Keep the retirement gate open until the compatible rollback artifact is confirmed.

## Temporary Environment Status

The rehearsal uses disposable local PostgreSQL with synthetic rows and read-only Production schema evidence. No temporary cloud environment is needed.
