# Direct Other Deduction for wage overpayments

Date: 2026-12-07

## Changes

Save employee wage overpayment recoveries directly under Other Deduction. Capture the original payment date and operator confirmation in the same save. Preserve the permit path, statutory caps, calculation and targeted refresh.

## Migration Impact

Apply only migration `20261207122745`. The existing manual deduction authorities are prerequisites already present in Production. The migration adds a scoped save overload and strengthens duplicate detection for internal references.

## Deployment Notes

Isolated from Staging `bf77ddc081e730d37647047c7a7c9e9c372b3d12` onto Production `83da1e371745d7c93517d6ae04914e218b024e65`. Rollback-only QA verified a lawful RM751 save, edit, reversal, Net Pay and draft payslip. Production smoke is read-only.

## Temporary Environment Status

No temporary environments used.
