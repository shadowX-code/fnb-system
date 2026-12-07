# Manual Payroll Deductions

Date: 2026-12-07

## Changes

One-off deductions use the existing Draft Adjustment command. Recurring deductions use Payroll Profiles and their effective-dated component history. Employee Review shows separate actions and breakdowns for earnings, manual deductions and statutory deductions.

The server records employer-specific authorization references, validates the amount and checks applicable monthly limits. Net-pay deductions leave gross earnings and statutory contribution bases intact.

## Migration Impact

Apply `20261207094222_payroll_manual_deduction_controls.sql` once before deploying the app. It adds five Pay Components and validation to the existing calculation and append-only authorities. The existing Payroll Summary, scoped preparation and roster evidence migrations are already present.

## Deployment Notes

Source: Staging `4a952937ca77909d48cf60a6e4017ed17f374f46`. Isolated Production baseline: `269257340c0bb01615ccee7111078b1d2c01e3a6`. Production smoke uses read-only catalogue and deployed client checks. Editable Payroll Runs can automatically calculate on entry.

## Temporary Environment Status

No temporary environment was created. The rollback-only Staging rehearsal used the same affected function definitions and compatible schema.
