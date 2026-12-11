# Restaurant Dashboard

Date: 2026-12-11

## Changes

- Report recorded monthly Net Sales, purchases, Purchase Ratio and estimated Gross Profit with explicit outlet coverage.
- Use matched baselines for financial comparisons, distinguish missing inputs from zero, and prioritize supported financial and operational alerts.
- Add shared chart and selector controls, current asset and selected-month workforce evidence, and comparable Product Signals.

## Migration Impact

No schema migrations or Edge Function deployments are required. The Dashboard uses existing scoped Restaurant reads and Product Analytics reports.

## Deployment Notes

The release selects the Dashboard and required browser dependencies verified on canonical Staging at `3abd1bff4420d8b9a0cf8b1fd91caf91fe44ffdb`. Production uses its existing authentication and outlet permissions. Native Assistant and its configuration are outside the release scope.

## Temporary Environment Status

No temporary environments were used.
