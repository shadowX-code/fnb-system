# Payroll PH confirmation and terminal employment

Date: 2026-12-07.

## Changes

Preserve PH approvals after a directly linked confirmation of previously missing jurisdiction with unchanged material evidence. Refresh Summary from the existing confirmation calculation. Exclude unchanged terminal follow-ups from the assignment-change blocker while preserving end dates and real conflicts.

## Migration Impact

Apply `20261207145151_payroll_ph_confirmation_and_terminal_employment.sql` once. The migration replaces function definitions and does not write business records.

## Deployment Notes

Isolated from verified Staging `22271adfc9a7f60c11b3322b89a18ca7a910c28e`. Release the application through main after the migration. Canonical Staging rollback fixtures confirmed PH save-to-Ready, immutable approval history, stable terminal follow-up and preservation of real rehire blockers.

## Temporary Environment Status

No temporary environments were used. Canonical Staging QA was rolled back.
