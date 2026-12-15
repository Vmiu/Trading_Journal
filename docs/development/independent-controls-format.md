# Compatible independent control documents

Prepare the expected file outside the journal, using source records and an independent worksheet/calculation. Do not generate it by copying the journal's actual calculations. Retain the independent method/version and original source hashes. This is an explicitly compatible format for existing independently prepared control files; conversion reshapes fields only and must not recompute expected values using the app.

The root has this shape. This intentionally incomplete, invented example demonstrates syntax and remains pending until all required controls and evidence are supplied:

```json
{
  "format": "independent-controls-v1",
  "source": "Synthetic independent worksheet",
  "version": "synthetic-v1",
  "method": "Hand worked from invented source records",
  "precision": 2,
  "counts": {
    "statements": 1,
    "events": 1,
    "BUY": 1,
    "SELL": 0,
    "IPO": 0,
    "statement_holdings": 0,
    "income_charges": 0,
    "account_snapshots": 0,
    "opening_proxies": 0
  },
  "money": {
    "HKD.buy_outlay.total": "100",
    "HKD.buy_outlay.known": "100",
    "HKD.buy_outlay.count": 1,
    "HKD.buy_outlay.unknown_count": 0,
    "HKD.HK.SYN.quantity": "10",
    "HKD.HK.SYN.remaining_cost": "100",
    "HKD.HK.SYN.realized_pnl": null
  },
  "sources": {
    "observations": 2,
    "documents": 2,
    "available_documents": 2
  },
  "boundary": {
    "synthetic-settlement-pair": {
      "category": "settlement_enrichment",
      "expected": {
        "effective_event_count": 1,
        "trade_date": "2031-01-30",
        "settlement_date": "2031-02-03",
        "report_periods": ["2031-01", "2031-02"]
      }
    }
  }
}
```

Counts are nonnegative JSON integers; money and quantities are decimal strings or null, including a known zero as `"0"`. Sample counts are integers and reliability flags booleans. All money compares at precision 2 with half-up rounding; exact audit strings remain retained. Quantities/counts compare exactly. Unknown, empty coverage and complete zero remain different. An extra expected control with no actual counterpart is pending, as is an omitted actual control.

For each HKD/USD currency, provide all four fields `total`, `known`, `count`, `unknown_count` for `buy_outlay`, `sell_proceeds`, `income_amount`, `charge_amount`. `total` is null when there is no sample or any sample is unknown. `known` sums only known samples and is null when none are known. A real recorded zero is still known.

For each security use `currency.market.original-code.field`, preserving code text/leading zeros. Fields: `quantity`, `remaining_cost`, `known_remaining_cost`, `unknown_cost_quantity`, `realized_pnl`, `known_realized_pnl`, `sale_count`, `estimated_sale_count`, `unknown_sale_count`, `unknown_acquisition_count`, `estimated_acquisition_count`, `estimated_remaining`, `suspended`. Closed quantities/costs are known zero. No sale coverage has null realized P&L. Suspended quantities/costs are null, and cannot be signed off as valid.

Source controls are `observations`, `associations`, `documents`, `available_documents`, `raw_versions`, `completed_versions`, `manual_correction_count`, plus these ordered arrays:

- `fact_associations`: section, ordinal, reference, source_keys (role:key strings), raw_settlement_date, raw_original_settlement, report_period. Retain all observations, including repeats, master-context and original/supplemental/continuation roles. Arrays follow saved intake order.
- `completed_facts`: kind, reference, revision_count, trade_date, settlement_date, report_period. One entry per stable observed fact in first-observation order; holding rows are embedded in their Statement and are not separate completed facts.
- `corrections`: kind, reference, report_period, revision, action, basis, origin (`manual` or `import`). Sorted by kind registry (Execution, IPO, Opening Position, Income/Charge, Statement, Account), original fact order and revision. Import ownership comes from persisted revision attribution, not a free-text basis.
- `conflict_decisions`: section, ordinal, fact_kind, choice, basis, changed_fields (sorted names), unresolved. Retained full field values, candidates and stable UUIDs remain in the actual audit; independent controls do not need to guess generated UUIDs.
- `order_assumptions`: code, currency, trade_date, basis, reset, member_count, in saved order-revision sequence.

One association count or an extraction `verified` flag cannot establish source completeness. Control arrays can come from independently prepared machine-readable provenance; this does not require a new manual worksheet. The separate human review attestation concerns the independent baseline as a whole, with source/case evidence where needed.

Every boundary entry has a user-chosen case ID, category and independent `expected` outcome. Outcomes may be scalars or structured JSON with exact types, nulls and source dates. Required categories are settlement_enrichment, repeat_idempotence, conflict_resolution, distinct_references, date_independence, unknown_ipo, order_assumption, opening_proxy and account_snapshot. Multiple case IDs may use one category to cover separate real references. Use meaningful outcomes (counts, settlement/trade/report dates, quantities, costs and resolved values), not a generic unchecked pass flag.

Upload separately documented **actual observations**, rather than expected controls, using this second shape:

```json
{
  "format": "independent-case-results-v1",
  "reporter": "Synthetic independent observer",
  "basis": "Disposable source inspection and browser run notebook",
  "source_review": {
    "basis": "Original pages compared to retained associations and versions",
    "source_evidence": [
      {
        "source_key": "synthetic-main",
        "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "locator": "Invented source page 1, row 2"
      }
    ]
  },
  "cases": {
    "synthetic-settlement-pair": {
      "observed": {
        "effective_event_count": 1,
        "trade_date": "2031-01-30",
        "settlement_date": "2031-02-03",
        "report_periods": ["2031-01", "2031-02"]
      },
      "premerge": true,
      "input_sha256": [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
      ],
      "execution_context": "Synthetic browser run, local application version and notebook location",
      "evidence": "Before/after records and downloads retained in independent notebook"
    }
  }
}
```

All hashes must describe real retained inputs in an actual acceptance run. The repeated letters above are syntax examples only. Settlement enrichment needs two distinct pre-completion/completed input hashes. The other categories need at least one original input hash; repeat of identical bytes and distinct references in one input do not require invented new hashes. The first four categories require explicit `premerge: true`. Every case needs case-specific evidence and execution context. All nonmaster originals require a matching source-key/hash and page/row locator; unavailable current originals remain pending.

The app displays these as uploaded independently documented observations. It does not rerun them or certify the truth of an uploaded assertion. Review/freeze and final signoff require separate personal attestations in the public workflow. Existing source-specific real scenarios still need actual documented execution and human acceptance. A report is bound to journal state when uploaded; journal changes require new documented current evidence and a new comparison.
