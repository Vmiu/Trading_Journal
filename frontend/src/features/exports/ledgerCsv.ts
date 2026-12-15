import { decimal } from "../../api";
import type { Execution, Sale } from "../symbols/Symbols";
import { downloadCsv, json, text } from "./csv";
const amount = (value: string | null, places = 2) =>
  value === null ? "" : decimal(value, places);
const factHeaders = [
  "Execution ID",
  "Security ID",
  "Original code",
  "Saved security name",
  "Original printed names JSON",
  "Market",
  "Currency",
  "Quote mapping",
  "Side",
  "Trade date",
  "Trade time",
  "Time zone",
  "Settlement date",
  "Report period",
  "Reference",
  "Quantity",
  "Execution price",
  "Supplied net settlement",
  "Effective net settlement",
  "Net settlement basis",
  "Fee disclosure",
  "Fee amount",
  "Fees complete",
  "Execution price exact",
  "Supplied net settlement exact",
  "Effective net settlement exact",
  "Fee amount exact",
  "Origin JSON",
];
function fact(e: Execution, currency: string) {
  return {
    "Execution ID": text(e.id),
    "Security ID": text(e.symbol_id),
    "Original code": text(e.code),
    "Saved security name": text(e.name),
    "Original printed names JSON": json(e.printed_names),
    Market: text(e.market),
    Currency: currency,
    "Quote mapping": text(e.quote_mapping),
    Side: e.side,
    "Trade date": e.trade_date,
    "Trade time": e.trade_time,
    "Time zone": text(e.timezone),
    "Settlement date": e.settlement_date,
    "Report period": text(e.report_period),
    Reference: text(e.reference),
    Quantity: e.quantity,
    "Execution price": amount(e.price, 4),
    "Supplied net settlement": amount(e.net_settlement),
    "Effective net settlement": amount(e.effective_net_settlement),
    "Net settlement basis": e.net_settlement_basis,
    "Fee disclosure": e.fee_status,
    "Fee amount": amount(e.fee_amount),
    "Fees complete": !!e.fees_complete,
    "Execution price exact": e.price,
    "Supplied net settlement exact": e.net_settlement,
    "Effective net settlement exact": e.effective_net_settlement,
    "Fee amount exact": e.fee_amount,
    "Origin JSON": json(e.origin),
  };
}
export function executionCsv(items: Execution[], currency: string) {
  downloadCsv(
    `executions-${currency}.csv`,
    factHeaders,
    items.map((e) => fact(e, currency)),
  );
}
export function saleCsv(
  items: Execution[],
  sales: Sale[],
  currency: string,
  excludeEstimated: boolean,
) {
  const byId = new Map(sales.map((s) => [s.id, s]));
  const rows = items.flatMap((e) => {
    const s = byId.get(e.id);
    if (!s || (excludeEstimated && s.estimated)) return [];
    return [
      {
        ...fact(e, currency),
        "Result status": s.suspension
          ? "Suspended"
          : s.exclusion_reason
            ? "Unknown"
            : s.estimated
              ? "Estimated"
              : "Known",
        Estimated: s.estimated,
        "Net proceeds": amount(s.net_proceeds),
        "Matched cost": amount(s.matched_cost),
        "Realized P&L": amount(s.realized_pnl),
        "Relative cost return percent": amount(s.relative_cost_return, 3),
        "Net proceeds exact": s.net_proceeds,
        "Matched cost exact": s.matched_cost,
        "Realized P&L exact": s.realized_pnl,
        "Relative cost return percent exact": s.relative_cost_return,
        "Return unavailable reason": text(
          s.relative_cost_return === null
            ? s.exclusion_reason || "Zero cost denominator"
            : "",
        ),
        "Exclusion reason": text(s.exclusion_reason),
        "Order status": text(s.order_status),
        "FIFO match count": s.matches.length,
        "FIFO matches JSON": json(s.matches),
        "Suspension JSON": json(s.suspension),
      },
    ];
  });
  downloadCsv(
    `sale-results-${currency}.csv`,
    factHeaders.concat(
      "Result status",
      "Estimated",
      "Net proceeds",
      "Matched cost",
      "Realized P&L",
      "Relative cost return percent",
      "Net proceeds exact",
      "Matched cost exact",
      "Realized P&L exact",
      "Relative cost return percent exact",
      "Return unavailable reason",
      "Exclusion reason",
      "Order status",
      "FIFO match count",
      "FIFO matches JSON",
      "Suspension JSON",
    ),
    rows,
  );
}
