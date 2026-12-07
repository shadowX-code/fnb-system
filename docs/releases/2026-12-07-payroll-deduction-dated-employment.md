# Payroll deduction dated employment validation

Date: 2026-12-07.

## Changes

Use the Payroll period employment resolver for one-off deductions and the same dated People jurisdiction check at deduction entry and calculation. Distinguish missing employment evidence, missing jurisdiction and unsupported jurisdiction. Retain deduction authorization, limits, existing history and targeted refresh.

## Migration Impact

One forward migration, `20261207130945_payroll_deduction_dated_employment_scope.sql`. It changes database functions and does not write employee or Payroll business records.

## Deployment Notes

Staging source: `3b0a5624ece2fa78945da030aae358f1acb71891`. Apply the approved migration before releasing through main. Rehearsal and applied Staging rollback QA verify that missing jurisdiction is blocked and an eligible RM751 Other Deduction saves with the historical baseline retained. Use read-only Production smoke.

## Temporary Environment Status

No temporary environments were used. Test transactions on canonical Staging were rolled back.
