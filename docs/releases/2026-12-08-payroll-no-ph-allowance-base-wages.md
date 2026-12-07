# Preserve hourly base wages when PH allowance is zero

Date: 2026-12-08.

## Changes

No Additional PH Pay now retains one Regular Pay line for approved hourly normal minutes, using the date-effective rate. Preview, calculation and draft payslip consume that line. Monthly inclusion, statutory warnings and saved approval evidence retain their existing rules.

## Migration Impact

Apply `20261207171738_payroll_preserve_hourly_wages_on_no_ph_allowance.sql` once. This changes pricing and aggregation functions without saving calculations, modifying decisions or repricing finalized runs.

## Deployment Notes

Isolated from verified Staging `362c08bb101843c02259bffb4f93590b511b3456`. The application already renders the existing server quote. Canonical Staging rollback QA confirmed RM72 Regular Pay, RM0 allowance and RM72 total for 540 approved minutes at RM8, with matching calculation and payslip.

## Temporary Environment Status

No temporary environments were used. Staging fixture transactions were rolled back.
