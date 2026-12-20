# Restaurant OpEx Breakdown

2026-12-20

## Changes

Scoped from Staging 5e95e77f0 onto 9940f62cc. Includes the monthly worksheet, recorded-month statistics, guarded copying, category management and the read-only Outlet P&L drawer. Monthly totals remain the sole P&L input.

## Migration Impact

Apply 20261220053115, 20261220064430, 20261220065851 and 20261220074301 in that order. Preserve existing monthly records, financial RPCs and outlet scope. Verify the monthly table and all authorized yearly Reporting results before and after.

## Deployment Notes

Use the main Git deployment. The previous frontend 9940f62cc (dpl_AvsE6CxEvQX9UH6HZ7oLB3KgsHKM) can still read and write monthly totals with the additive migrations present. Retain the schema and any saved detail if an authorized frontend rollback is required.

## Temporary Environment Status

No temporary environments. Reuse the existing release worktree and dependencies.
