# Payroll deduction simplification

Date: 2026-12-07

## Changes

One-off deductions start with type, amount and reason. Recurring deductions also retain their effective date. The existing Payroll authority reuses applicable documented authorization within its employer scope and limits, and prompts for evidence when required.

## Migration Impact

Apply the SQL verified at Staging migration `20261207102207` before deploying the application. The migration adds authorization lookup and compatible save overloads. It does not backfill existing records. The prior manual deduction controls are already deployed.

## Deployment Notes

Isolated from Staging `7d82de3c06e3ff03595919e256c2597ab6bbe145` onto live Production `6d3a03815a076e95d18dfcb3ffd18bb6e6d71668`. Production smoke is read-only. Staging QA covers authorization reuse, limits, retry behavior, calculation and payslip output.

## Temporary Environment Status

No temporary environments used.
