# First-time Payroll deductions

Date: 2026-12-07

## Changes

Keep the primary deduction form at type, amount and reason, with an effective date for recurring deductions. Record genuine supporting evidence only when the chosen lawful basis calls for it, or reuse applicable evidence already on file.

## Migration Impact

Apply the checksum-matched Staging migration `20261207105823` before the application. Production already has the manual deduction and saved-authorization prerequisites. The migration replaces function definitions without backfilling business records.

## Deployment Notes

Isolated verified Staging source `76a8ff6a92d9f82cc98499bfa40fb8a198639877` on Production baseline `d58cdfdf2fb083f53f122c6959f45525deba7afe`. Staging QA covers lawful first-time saves through Net Pay and payslip, and rejection of missing permissions. Production smoke is read-only.

## Temporary Environment Status

No temporary environments used.
