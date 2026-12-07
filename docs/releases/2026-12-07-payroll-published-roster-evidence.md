# Payroll published roster evidence

Date: 2026-12-07

## Changes

Draft Payroll uses the latest applicable published roster for time proposals. Saved clocks, rosters and approvals remain in review history. Identical republishes preserve approval validity. Material changes to approved time require date-level reconciliation.

This isolates the verified Payroll changes from Staging commit `784324a5e537d5d3221d0a1ee44e1757a5c9c946` on Production baseline `d4ea6d3b059cd93226717ee75c5a662b21be384a`.

## Migration Impact

Apply `20261207030242_payroll_use_current_published_roster_evidence.sql` once before the application deployment. This replaces functions and adds a private evidence comparison helper. Existing Payroll rows and finalized snapshots are untouched. The saved approval and correction authorization contracts remain in effect.

## Deployment Notes

Use the normal main-triggered Production deployment. Verify the nine confirmed dates through read-only evidence projections. Opening editable Prepare can synchronize evidence and is excluded from the release smoke. Existing compact Summary and employee-scoped detail routes remain in use.

## Temporary Environment Status

No temporary environments were created. The migration was rehearsed in a rollback-only transaction on canonical Staging.
