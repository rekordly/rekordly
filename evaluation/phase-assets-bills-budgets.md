# Assets, bills and budgets evaluation

## Assets

Static inspection covered the shared list and detail pages, tenant-scoped routes, fixed-asset acquisitions, supplier payables, depreciation, rental income, disposal and private receipt attachment. The implementation uses the existing asset and supplier bill ledger source types. The new asset API serializes posted money in minor units as strings.

Unit and integration tests were written for depreciation rounding, balanced posting, replays, payables, rent, gain or loss, and workspace isolation. No tests or builds were run under the brief’s no-test rule.
