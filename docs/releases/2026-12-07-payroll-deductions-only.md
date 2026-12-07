# Payroll deductions only

Date: 2026-12-07

## Changes

Allow direct confirmation of an interest-free wage advance using the existing Payroll deduction form. Retain free-text Reason, automatic audit metadata and legally required evidence and limits.

## Migration Impact

Apply only `20261207120500_payroll_operator_deductions.sql`. It extracts the deduction authorities from verified Staging migration `20261207114119`. The Staging-only Payroll Leave entry and removal migrations are outside this release. Existing prerequisites are already deployed.

## Deployment Notes

Isolated from verified Staging `527633983b88add891c90043c2cea99f91af93fb` onto live Production `129f226338ebd759299351734e6f67414687dff4`. The exact extracted SQL passed rollback-only rehearsal against functions matching Production. Production smoke is read-only.

## Temporary Environment Status

No temporary environments used.
