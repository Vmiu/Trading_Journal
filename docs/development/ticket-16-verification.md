# Manual valuation contracts and evidence

Ticket 16 adds dated manual Price Observations, an explicitly selected Valuation Basis, coverage-aware holdings metrics and distribution within the valued portion. Provider refresh, readable export and complete backup/restore remain tickets 19, 17 and 18 respectively.

## Facts, persistence and selection

Migration `016-price-observations` adds append-only `price_observations` and current `valuation_selections`. Observation IDs are UUIDs and reference the stable security ID. An observation retains the original decimal-string `price`, `valuation_date`, UTC `recorded_at`, nullable `retrieved_at`, `source`, `source_kind`, nullable `provider` / `provider_symbol`, `adjustment_basis` and `manual` flag. The supported adjustment labels are `unadjusted`, `split_adjusted`, `total_return_adjusted` and `unspecified`; recording a label does not transform prices or executions.

- `POST /api/valuations/observations` accepts `symbol_id`, a nonnegative decimal-string `price` (known zero is valid), `valuation_date`, nonblank `source` and optional `adjustment_basis`. It appends a manual observation and returns its ID. It never changes the selection. Observations have no update/delete route: correct a price by adding an observation and explicitly selecting it.
- `POST /api/valuations/selections/{symbol_id}` accepts `observation_id`, or null to clear the basis. The observation must belong to that exact security. The selection retains UTC `selected_at` separately from observation input time.
- `GET /api/valuations?currency=HKD&as_of=YYYY-MM-DD` returns `positions`, all stored `observations` for that currency, `metrics` and distinct valued `valuation_dates`. The optional inclusive cutoff applies only to FIFO source facts; it does not silently filter or replace the selected price by date. The UI explicitly states this distinction.

The browser can record and select a price without a quote mapping or external network. Failed observation saves preserve entered price, source, date and adjustment basis for retry. Selection and observation history survive service restart. The audit history displays original exact price text alongside rounded summaries, source, valuation day, adjustment basis and input/retrieval timestamps.

## One authoritative quantity and cost replay

Valuation obtains holdings once from `executions.positions(db, currency, as_of)`, which uses the existing FIFO replay. It does not reconstruct costs from execution rows. Historical correction, order changes, unknown costs, estimated openings, oversell and unsupported Company Actions retain their established semantics.

Two additive Position fields expose surviving lot detail from that same replay:

- `known_remaining_cost`: the sum of known surviving lot costs, or null when no surviving lot has known cost. This is detail, not a substitute for complete `remaining_cost`.
- `unknown_cost_quantity`: surviving quantity whose lot cost is unknown. Known zero cost remains known.

Suspended positions expose null quantity, complete cost, average cost and both detail fields; no stale pre-suspension money is available for current metrics. The selected price can remain visible and persisted while all effective valuations are unavailable. A cutoff demonstrably before the suspension boundary retains valid earlier quantities and costs. Estimated surviving acquisition costs remain visibly marked and contribute an estimated-security count to each applicable metric.

## Independent metric coverage

Each metric returns `amount` (nullable decimal string), `included` security codes, `excluded` securities with reasons, total security count and `estimated_count`. Stable identities and market/currency remain on each returned Position; consumers must use Position IDs for identity rather than assume a code is globally unique.

| Metric | Included holdings |
| --- | --- |
| `market_value` | Valid quantity and a selected price, including holdings with unknown cost |
| `remaining_cost` | Valid quantity and complete remaining cost, including holdings with no selected price |
| `unrealized_pnl` | Valid quantity, complete remaining cost and selected price |
| `relative_cost_return` | Exactly the P&L set, divided by that same set's complete remaining cost |

No included holdings gives null / N/A. A known zero price/value remains included; a zero return denominator yields N/A and an explicit reason. Return exposes its same-set `denominator`. Never subtract independently covered market-value and cost totals. The independent A/B/C scenario produces market value 220, complete cost 150, P&L 20 and return 20%, with coverage 2/3, 2/3 and 1/3 respectively.

Position `weight` uses only the valued portion's total market value. A zero denominator gives null weights. Distribution lists all unvalued securities and reasons and labels these as partial internal weights. Multiple valued price dates produce a visible warning and cannot represent a common valuation time. All queries and totals are currency scoped; no FX conversion or mixed-currency sum is performed.

## Extension contracts for 17, 18 and 19

- **17 export:** use the existing projection and valuation response, including selected observation metadata, nulls, reliability/suspension, partial coverage and independent position/price dates. Keep the distinct cost and P&L sets; do not derive an overall P&L from independent totals or reinterpret known lot detail as full cost.
- **18 backup:** include both new tables, all observation IDs and decimal strings, source/provider metadata and timestamps, explicit cleared selections and `selected_at`. Restore security and observation references before selections. Restoring must preserve the selected basis and recalculate from source facts; do not store a derived valuation as a replacement for FIFO. This ticket does not implement or claim a complete restore.
- **19 provider prices:** the observation schema already has `source_kind`, `provider`, `provider_symbol`, `retrieved_at`, price day and adjustment basis, allowing provider observations to coexist with manual ones. Extend observation insertion with provider facts; provider refresh must never upsert `valuation_selections` or mutate prior observations, source executions, statement snapshots or account snapshots. Manual observations use `source_kind='manual'`, `manual=1` and null provider/retrieval fields. A future provider writer should use a distinct source kind and `manual=0` with actual retrieval metadata. The current public append endpoint is deliberately manual-only. Controlled and real-provider refresh/coverage verification belongs to 19–21; recording another manual price here proves selection isolation, not real-provider coverage or a completed refresh implementation.

## Browser verification and limits

The approved test boundary is the running application's public browser interface with disposable synthetic journals. The seven valuation flows verify independent coverage, unknown surviving cost detail, zero values and denominators, exact observation audit and failed-save retry, retained selection after later observation/offline restart, Company Action suspension and inclusive prior cutoff, estimated plus real FIFO lots, unchanged statement/account facts and populated currency separation.

Fresh-resume meaningful RED: an observation entered as `12.12345678` was retained but history exposed only a four-decimal summary. The browser failed the original-price audit assertion, then passed after the exact original price and valuation date were added to the detail. The first network-error wording assertion was corrected to the existing message before this meaningful RED was recorded. The missing Company Action navigation was separately demonstrated before merging accepted ticket 07; combined flows passed after retaining both app registrations and navigation entries.

Desktop screenshots are produced for the partial A/B/C summary, manual entry and retained audit selection, suspended current holdings and an independent statement snapshot. Browser artifacts and temporary journals remain ignored. They contain synthetic test data only. No private statement, real holding, account identifier, source image or path was added. No real migration, independently reviewed migration baseline, provider/network coverage, full backup or final human signoff is claimed.

Fresh-resume verification after merging ticket 07: `npm test` passed TypeScript, production build and all 59 browser flows (1.5 minutes); scoped Ruff lint/format and whitespace checks passed. The implementer actually viewed the desktop partial-summary, suspended-current, manual-entry, retained exact-price audit and independent-statement screenshots. The wide holdings table intentionally scrolls horizontally. These are local synthetic checks, separate from merger acceptance and any later integration changes.

Final combined validation after merging accepted ticket 09 (`5200f732b126490c12f7ddbe7971edd837a58e3c`): `npm test` passed TypeScript, production build and all 64 browser flows (1.6 minutes), including all five structured intake flows and seven valuation flows. Both intake and valuation app/registry entries, caller-owned initial writers, durable source storage and profile metadata are retained. Scoped Ruff lint/format for valuation/app/shared projection, Prettier checks for the valuation UI/tests and whitespace checks passed. The final combined partial-summary screenshot was viewed again with the Historical intake navigation present.
