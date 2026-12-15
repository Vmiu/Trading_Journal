# Nullable execution amounts and IPO acquisitions

Ticket 04 extends the single FIFO projection. Execution price and authoritative net settlement can independently be null; decimal strings, including known zero, remain exact. Quantity continues through unknown-cost lots in FIFO order. Any unknown matched cost makes the whole sale's matched cost, P&L and return unknown while keeping known match details. Missing proceeds leave matched costs and independent remaining lots computable. Fully consumed unknown lots do not contaminate later known lots.

IPO is a separate versioned acquisition fact, never an inserted BUY. `/api/ipos` supports create, list, detail/history, correction and confirmed deletion. A stable IPO UUID feeds the projection with `source_kind: IPO`, `source_id`, `estimated: false`, nullable `actual_acquisition_date` and null `buy_execution_id`. Source evidence is required; cost completion also requires a correction basis. Every original/corrected/deleted version remains available with its timestamp and basis. Revision checks reject stale changes. Deleted allocations are omitted from replay and remain queryable for recovery. Actual acquisition date is independent of the effective IPO date.

The nullable SQLite migration rebuild copies both stable execution IDs and original rowids explicitly, preserving statement ordering. No execution references are regenerated. The inclusive `positions(db, currency, as_of=None)` cutoff remains before FIFO replay for all fact loaders.

## Browser evidence

The new full-browser scenario initially failed because the execution price field blocked an incomplete BUY. It passed after nullable persistence, rendering and FIFO consumption were implemented. The IPO completion scenario initially failed because IPO navigation did not exist; it passed after the independent IPO fact lifecycle was added.

Six synthetic browser scenarios verify mixed known/unknown costs with retained known match detail and whole-sale exclusion; 100 unknown shares sold in parts with correct remaining quantity; missing proceeds consuming known cost; independent later known batches; known-zero proceeds; IPO cost completion recalculating sales and positions without a new BUY; original unknown history; evidence-required edits; failed-save retry with retained input; independent currencies; confirmed deletion and recovery history after service restart and external-network loss; and mixed opening/IPO/BUY lots with whole-sale estimate filtering and metric-specific known coverage.

Before integration composition, `npm test` passed TypeScript, production build and all 23 browser flows. The editor, version history and recalculated sale screens were captured as ignored screenshots and inspected. Integration composition with accepted tickets 03/08 passed 31 browser flows before summary coverage checks were added. A browser RED then demonstrated that an entirely unknown matched-cost summary incorrectly appeared as 0.00; GREEN now shows Unknown with 0/1 coverage while preserving known proceeds with 1/1 coverage. Empty included sets still show zero with 0/0 coverage. Known-portion totals have separate coverage for proceeds, complete matched costs and complete whole-sale P&L; they are never subtracted across different coverage sets. Final combined checks are recorded in the local ticket handoff.

A separate synthetic browser migration check started the original `86452e4` frontend/backend, entered two same-day BUYs and a SELL, then restarted the same journal under this branch. All three original execution IDs, original FIFO source ordering, matched cost 200, P&L 100 and remaining quantity 5/cost 100 survived. A subsequent incomplete BUY saved successfully. The check used only public browser entry/query paths; no database internals or private records were inspected.

## Scope boundaries

This ticket retains the existing rejection of changes that would create an oversell. Saving and isolating oversold history belongs to ticket 05, including deletion of already-consumed IPO allocations. The preserved deletion history supplies recovery evidence; full backup/restore belongs to ticket 18. Evidence text records the user's source basis; this increment does not verify private documents or perform real-data migration. Same-day execution order is preserved; IPO date-only availability precedes executions on that date until ticket 05 provides the full source-order controls.


## Complete total-fee entry

PRD daily-entry section 4.2 also permits net derivation from explicitly known total fees. Execution facts retain a separate `fees_complete` confirmation, false by default for existing fee disclosures. Only an absent authoritative net with known price, quantity and confirmed complete fees derives an effective amount: BUY gross plus fees; SELL gross minus fees. Original net remains null and execution details disclose the derived basis. Known-zero fees and proceeds remain calculable; partial/unconfirmed fees or missing price leave a missing net unknown. Supplied net always takes precedence and fees are not charged again.

The complete-fee browser scenario first failed at the absent explicit confirmation control. GREEN verifies cost 102 for 10 × 10 plus total fees 2, sale net 47 for 4 × 12 less total fees 1, matched cost 40.80 and P&L 6.20, remaining cost 61.20, and authoritative later proceeds 80 unaffected by a disclosed fee of 100. It also checks zero fees/proceeds, partial fee disclosure, preserved original-null versus effective amounts and restart persistence.

Final composed `npm test` passed TypeScript, the production build and all 33 Chromium browser flows. Accepted income/charge, opening-position and snapshot workflows remain passing. Tracked inputs and expected values are synthetic; no real migration or private financial documents were added.
