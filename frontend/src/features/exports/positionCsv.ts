import { decimal } from "../../api";
import type { Valuation } from "../valuations/Valuations";
import { downloadCsv, json, text } from "./csv";

const amount = (value: string | null, places = 2) =>
  value === null ? "" : decimal(value, places);

export function positionCsv(data: Valuation) {
  const coverage = (key: string) =>
    `${data.metrics[key].included.length}/${data.metrics[key].total}`;
  const rows = data.positions.map((h) => {
    const o = h.selected_observation;
    const suspended = h.suspension
      ? `Quantity suspended: ${h.suspension.reason}`
      : "";
    const missingCost =
      h.remaining_cost === null ? "Unknown remaining cost" : "";
    const missingPrice = o ? "" : "No selected price";
    const pnlReason =
      suspended || [missingCost, missingPrice].filter(Boolean).join("; ");
    return {
      "Security ID": text(h.id),
      "Original code": text(h.code),
      "Saved security name": text(h.name),
      Market: text(h.market),
      Currency: data.currency,
      "Quote mapping": text(h.quote_mapping),
      "Position cutoff": data.as_of || "All saved FIFO facts",
      Quantity: h.quantity,
      "Cost status": h.suspension
        ? "Suspended"
        : h.remaining_cost === null
          ? "Unknown"
          : h.estimated
            ? "Estimated"
            : "Known",
      Estimated: h.estimated,
      "Remaining cost": amount(h.remaining_cost),
      "Average unit cost": amount(h.average_cost, 4),
      "Known lot cost detail": amount(h.known_remaining_cost),
      "Unknown cost quantity": h.unknown_cost_quantity,
      "Observation ID": text(o?.id),
      "Selected unit price": amount(o?.price ?? null, 4),
      "Price date": o?.valuation_date,
      "Price source": text(o?.source),
      "Price source kind": text(o?.source_kind),
      "Price adjustment basis": text(o?.adjustment_basis),
      "Price provider": text(o?.provider),
      "Price provider symbol": text(o?.provider_symbol),
      "Manual price": o ? !!o.manual : null,
      "Price recorded at": o?.recorded_at,
      "Price retrieved at": o?.retrieved_at,
      "Price selected at": h.selected_at,
      "Market value": amount(h.market_value),
      "Unrealized P&L": amount(h.unrealized_pnl),
      "Relative cost return percent": amount(h.relative_cost_return, 3),
      "Weight within valued portion percent": amount(h.weight, 3),
      "Market value unavailable reason": text(suspended || missingPrice),
      "Cost unavailable reason": text(suspended || missingCost),
      "P&L unavailable reason": text(pnlReason),
      "Return unavailable reason": text(
        pnlReason ||
          (h.relative_cost_return === null ? "Zero cost denominator" : ""),
      ),
      "Weight unavailable reason": text(
        suspended ||
          missingPrice ||
          (h.weight === null ? "Zero valued-portion denominator" : ""),
      ),
      "Known market value coverage": coverage("market_value"),
      "Complete remaining cost coverage": coverage("remaining_cost"),
      "Unrealized P&L coverage": coverage("unrealized_pnl"),
      "Relative cost return coverage": coverage("relative_cost_return"),
      "Valued price dates JSON": json(data.valuation_dates),
      "Coverage metrics JSON": json(data.metrics),
      "Suspension JSON": json(h.suspension),
      "Remaining cost exact": h.remaining_cost,
      "Average unit cost exact": h.average_cost,
      "Known lot cost detail exact": h.known_remaining_cost,
      "Selected unit price exact": o?.price,
      "Market value exact": h.market_value,
      "Unrealized P&L exact": h.unrealized_pnl,
      "Relative cost return percent exact": h.relative_cost_return,
      "Weight within valued portion percent exact": h.weight,
    };
  });
  // Keep the same schema for an empty currency/date without inventing a holding.
  const headers = [
    "Security ID",
    "Original code",
    "Saved security name",
    "Market",
    "Currency",
    "Quote mapping",
    "Position cutoff",
    "Quantity",
    "Cost status",
    "Estimated",
    "Remaining cost",
    "Average unit cost",
    "Known lot cost detail",
    "Unknown cost quantity",
    "Observation ID",
    "Selected unit price",
    "Price date",
    "Price source",
    "Price source kind",
    "Price adjustment basis",
    "Price provider",
    "Price provider symbol",
    "Manual price",
    "Price recorded at",
    "Price retrieved at",
    "Price selected at",
    "Market value",
    "Unrealized P&L",
    "Relative cost return percent",
    "Weight within valued portion percent",
    "Market value unavailable reason",
    "Cost unavailable reason",
    "P&L unavailable reason",
    "Return unavailable reason",
    "Weight unavailable reason",
    "Known market value coverage",
    "Complete remaining cost coverage",
    "Unrealized P&L coverage",
    "Relative cost return coverage",
    "Valued price dates JSON",
    "Coverage metrics JSON",
    "Suspension JSON",
    "Remaining cost exact",
    "Average unit cost exact",
    "Known lot cost detail exact",
    "Selected unit price exact",
    "Market value exact",
    "Unrealized P&L exact",
    "Relative cost return percent exact",
    "Weight within valued portion percent exact",
  ];
  downloadCsv(`positions-${data.currency}.csv`, headers, rows);
}
