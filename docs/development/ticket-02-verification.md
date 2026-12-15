# FIFO sale results

Ticket 02 extends the local execution ledger with complete-amount SELL facts. Every SELL has one Sale Result with expandable FIFO matches; partial sales realize results immediately. Positions and sales are derived by the same replay of persisted execution facts.

## Contracts

- `POST /api/executions/sells` accepts the same complete decimal-string facts and metadata as the buy endpoint, preserving stable execution IDs. Validation or persistence failure rolls back the entire save and retains browser input.
- `GET /api/sale-results?currency=HKD` returns one result per sell: `id`, `symbol_id`, `code`, `trade_date`, `reference`, `quantity`, `net_proceeds`, `matched_cost`, `realized_pnl`, `relative_cost_return` (percent string or null), and `matches`. Each match contains `buy_execution_id`, source reference/date, quantity and allocated cost.
- `positions(db, currency, as_of=None)` retains its position fields. The optional ISO date cutoff is inclusive and filters facts before FIFO, for snapshot trade-date comparisons. A fully consumed position is absent.
- No schema migration is required. Monetary facts and derived values remain decimal strings. A 60-digit Decimal context allocates each partial match against the original lot proportion; final consumption takes the exact remaining cost. Two-decimal display amounts round independently; hover a match cost to inspect the full allocation.
- Net settlement is authoritative. Disclosed fees remain informational; execution detail separately labels the price-times-quantity/net difference as fees / adjustments, without assuming it is commission.
- Positive cost with known-zero proceeds yields a known loss and -100% return. Zero matched cost yields N/A return while preserving known P&L.

## Browser evidence

All fixtures use synthetic identities and independently specified expected literals. Tests observe the complete browser flow and rendered output, never database internals.

| Slice | RED evidence | GREEN evidence |
|---|---|---|
| Two-lot partial FIFO sale | Record sell was absent | Buys 10 / 1,000 and 10 / 1,200; sell 15 / 1,950 gives one result, cost 1,600, P&L 350, return 21.875%, remaining 5 / 600; matches expand; service restart retains results |
| Net settlement and adjustments | Details omitted the adjustment basis | Buy net 1,002 and sell 4 / 438 produces cost 400.80, P&L 37.20, remaining cost 601.20 despite disclosed fees |
| Zero inputs | Existing shared implementation passed the new regression immediately | Known-zero proceeds: -100.00 / -100.000%; known-zero cost: known P&L and N/A return |
| Fractional quantities and large decimals | Existing Decimal path passed the new regression immediately | Fractional sales conserve a 9,007,199,254,740,993.03 lot and retain cent-level gains; HKD/USD views remain separate |
| Final residual | Unrounded allocation was unavailable; then residual landed in the second allocation | Three equal matches consume a cost of 1; first two retain repeating thirds, final match absorbs the remaining final digit |
| Failed sell retry | Existing save-error handling passed the new regression immediately | Zero quantity rejected; stopped service preserves fractional input; retry creates exactly one sale |

The complete suite passed all 13 browser flows, including the 7 buy regressions, with TypeScript checking and production build. Actual Chromium visual inspection at 1440 × 1100 found that nesting match details in the final sale column squeezed the table; matches now expand into a full-width row beneath the sale. The corrected rendered layout was inspected again and the complete suite passed again.

## Current limits

This increment accepts complete known amounts only. Unknown costs, estimated opening costs, history correction, order assumption display/manual ordering and saved oversell isolation belong to later tickets. An oversell is currently rejected transactionally with an explanatory error; it cannot create negative or misleading normal-sale results. Date-only or mixed-time days currently retain source insertion order; all-timed days use recorded local time. User order controls arrive with history correction. No analysis statistics, valuation, migration or real-data acceptance is claimed.
