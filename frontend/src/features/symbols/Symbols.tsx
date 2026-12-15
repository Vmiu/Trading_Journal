import { useEffect, useState } from "react";
import { decimal, request } from "../../api";
import type { FeatureProps } from "../types";
import "./symbols.css";
import { DailyCandles } from "./DailyCandles";
import { executionCsv, saleCsv } from "../exports/ledgerCsv";
import { CsvHelp } from "../exports/csv";

type Security = {
  id: string;
  code: string;
  name: string;
  market: string;
  quote_mapping: string;
};
type Attachment = {
  id: string;
  filename: string;
  size: number;
  created_at: string;
};
export type Execution = Security & {
  origin: unknown;
  symbol_id: string;
  side: string;
  trade_date: string;
  trade_time: string | null;
  timezone: string | null;
  quantity: string;
  price: string | null;
  net_settlement: string | null;
  effective_net_settlement: string | null;
  net_settlement_basis: string;
  settlement_date: string | null;
  reference: string;
  report_period: string;
  fee_status: string;
  fee_amount: string | null;
  fees_complete: boolean;
  deleted_at: string | null;
  strategy_group: string;
  reason: string | null;
  notes: string | null;
  recorded_at: string | null;
  modified_at: string | null;
  attachments: Attachment[];
  printed_names: { name: string; batch_id: string; locator: string }[];
};
type Suspension = {
  reason: string;
  date: string | null;
  details?: string;
  source?: string;
  effective_information?: string;
};
export type Sale = {
  id: string;
  net_proceeds: string | null;
  matched_cost: string | null;
  realized_pnl: string | null;
  relative_cost_return: string | null;
  estimated: boolean;
  exclusion_reason: string | null;
  order_status?: string;
  suspension?: Suspension;
  matches: {
    source_kind: string;
    source_id: string;
    reference: string;
    trade_date: string;
    actual_acquisition_date: string | null;
    quantity: string;
    cost: string | null;
    estimated: boolean;
  }[];
};
type Cycle = {
  id: string;
  symbol_id: string;
  start_date: string | null;
  observation_date: string | null;
  end_date: string | null;
  status: string;
  sale_ids: string[];
  realized_pnl: string | null;
  known_sale_count: number;
  estimated: boolean;
  exclusion_reasons: string[];
  suspension?: Suspension;
  events: {
    id: string;
    kind: string;
    side: string;
    trade_date: string | null;
    trade_time: string | null;
    timezone: string | null;
    reference: string;
    quantity: string;
    quantity_after: string | null;
    order_status: string | null;
  }[];
};
type Data = {
  symbols: Security[];
  executions: Execution[];
  sales: Sale[];
  cycles: Cycle[];
  positions: {
    id: string;
    quantity: string | null;
    remaining_cost: string | null;
    average_cost: string | null;
    estimated: boolean;
    suspension?: Suspension;
  }[];
};
function locationSelection() {
  return new URLSearchParams(window.location.hash.split("?")[1] || "");
}
function Review({
  item,
  onError,
}: {
  item: Execution;
  onError: (message: string) => void;
}) {
  const [visible, setVisible] = useState<string[]>([]);
  return (
    <section
      className="symbol-review"
      aria-label={`Saved review ${item.reference || item.id}`}
    >
      <h3>
        Review <span className="badge">{item.strategy_group}</span>
      </h3>
      <dl className="review-content">
        <dt>Buy / sell reason</dt>
        <dd>{item.reason || "No reason recorded"}</dd>
        <dt>Review notes</dt>
        <dd>{item.notes || "No notes recorded"}</dd>
      </dl>
      <p className="panel-note">
        Recorded at {item.recorded_at || "Not recorded"} · Modified at{" "}
        {item.modified_at || "Not recorded"}. Review entry times are UTC, after
        the fact.
      </p>
      {item.attachments.map((a) => (
        <div className="review-attachment" key={a.id}>
          <p>
            {a.filename} · {a.size} bytes · Added {a.created_at}
          </p>
          <button
            className="quiet"
            onClick={() =>
              setVisible((v) =>
                v.includes(a.id) ? v.filter((id) => id !== a.id) : [...v, a.id],
              )
            }
          >
            {visible.includes(a.id) ? "Hide" : "View"} {a.filename}
          </button>{" "}
          <a href={`/api/reviews/attachments/${a.id}?download=true`} download>
            Download {a.filename}
          </a>
          {visible.includes(a.id) && (
            <img
              src={`/api/reviews/attachments/${a.id}`}
              alt={a.filename}
              onError={() =>
                onError(
                  `Could not view ${a.filename}. Retry downloading the local screenshot.`,
                )
              }
            />
          )}
        </div>
      ))}
      {item.attachments.length === 0 && (
        <p className="panel-note">No screenshots recorded.</p>
      )}
    </section>
  );
}
function SaleResult({ sale, currency }: { sale: Sale; currency: string }) {
  return (
    <section className="symbol-sale" aria-label="Sale result">
      <h3>Sale Result · {currency}</h3>
      {sale.suspension && (
        <p className="alert">
          Suspended · {sale.suspension.reason} {sale.suspension.details}{" "}
          {sale.suspension.source}
        </p>
      )}
      <p>
        Net proceeds {decimal(sale.net_proceeds)} · Matched cost{" "}
        {decimal(sale.matched_cost)} · Realized P&amp;L{" "}
        {decimal(sale.realized_pnl)} · Relative cost return{" "}
        {sale.relative_cost_return === null
          ? "N/A"
          : `${decimal(sale.relative_cost_return, 3)}%`}
      </p>
      <p>
        {sale.order_status}
        {sale.estimated && <span className="badge">Estimated</span>}
        {sale.exclusion_reason && (
          <span className="badge">{sale.exclusion_reason}</span>
        )}
      </p>
      {sale.matches.length > 0 && (
        <div className="table-scroll">
          <table aria-label="FIFO matches">
            <thead>
              <tr>
                <th>Cost lot</th>
                <th>Dates</th>
                <th>Quantity</th>
                <th>Matched cost · {currency}</th>
              </tr>
            </thead>
            <tbody>
              {sale.matches.map((m) => (
                <tr key={`${m.source_kind}:${m.source_id}`}>
                  <td>
                    {m.source_kind} · {m.reference || "No reference"}
                    {m.estimated && <span className="badge">Estimated</span>}
                  </td>
                  <td>
                    {m.source_kind === "OPENING_POSITION"
                      ? "Observed "
                      : "Recorded "}
                    {m.trade_date}
                    <span className="security-name">
                      Actual acquisition:{" "}
                      {m.actual_acquisition_date || "Unknown"}
                    </span>
                  </td>
                  <td>{m.quantity}</td>
                  <td title={m.cost || undefined}>{decimal(m.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="panel-note">
        One SELL is one Sale Result. Cost lots before any search date remain
        included.
      </p>
    </section>
  );
}
export function Symbols({ currency, revision }: FeatureProps) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [retry, setRetry] = useState(0);
  const [excludeEstimated, setExcludeEstimated] = useState(false);
  const [selection, setSelection] = useState(locationSelection);
  const [security, setSecurity] = useState(""),
    [from, setFrom] = useState(""),
    [through, setThrough] = useState(""),
    [side, setSide] = useState(""),
    [reference, setReference] = useState(""),
    [strategy, setStrategy] = useState(""),
    [notes, setNotes] = useState("");
  useEffect(() => {
    const changed = () => setSelection(locationSelection());
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setData(null);
    setError("");
    request<Data>(`/ledger?currency=${currency}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currency, revision, retry]);
  const link = (values: Record<string, string>) =>
    `#symbols?${new URLSearchParams({ currency, ...values })}`;
  const detail = data?.executions.find(
    (e) => e.id === selection.get("execution"),
  );
  const symbol = data?.symbols.find(
    (s) => s.id === (selection.get("symbol") || detail?.symbol_id),
  );
  const cycle = data?.cycles.find(
    (c) => c.id === selection.get("cycle") && c.symbol_id === symbol?.id,
  );
  const cycleFor = (id: string) =>
    data?.cycles.find((c) =>
      c.events.some((e) => e.kind === "EXECUTION" && e.id === id),
    );
  const saleFor = (id: string) => data?.sales.find((s) => s.id === id);
  const includes = (value: string | null, query: string) =>
    (value || "")
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
  const badDates = !!(from && through && from > through);
  const results =
    data?.executions.filter(
      (e) =>
        !e.deleted_at &&
        !badDates &&
        includes(
          `${e.code} ${e.name} ${e.market} ${e.printed_names.map((n) => n.name).join(" ")}`,
          security,
        ) &&
        (!from || e.trade_date >= from) &&
        (!through || e.trade_date <= through) &&
        (!side || e.side === side) &&
        includes(e.reference, reference) &&
        includes(e.strategy_group, strategy) &&
        includes(`${e.notes || ""} ${e.reason || ""}`, notes),
    ) || [];
  const symbolExecutions =
    data?.executions.filter(
      (e) => e.symbol_id === symbol?.id && !e.deleted_at,
    ) || [];
  const symbolCycles =
    data?.cycles.filter((c) => c.symbol_id === symbol?.id) || [];
  const position = data?.positions.find((p) => p.id === symbol?.id);
  function executionTable(items: Execution[]) {
    return (
      <div className="table-scroll">
        <table aria-label="Executions">
          <thead>
            <tr>
              <th>Execution</th>
              <th>Original security</th>
              <th>Trade date / time</th>
              <th>Quantity</th>
              <th>Sale P&amp;L · {currency}</th>
              <th>Strategy</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id}>
                <td>
                  <a
                    href={link({ execution: e.id })}
                    aria-label={`Open execution ${e.reference || e.id}`}
                  >
                    {e.side} · {e.reference || "No reference"}
                  </a>
                </td>
                <td>
                  <a href={link({ symbol: e.symbol_id })}>{e.code}</a>
                  <span className="security-name">
                    {e.printed_names.length
                      ? [...new Set(e.printed_names.map((n) => n.name))].join(
                          " · ",
                        )
                      : e.name}
                  </span>
                </td>
                <td>
                  {e.trade_date}
                  <span className="security-name">
                    {e.trade_time
                      ? `${e.trade_time} ${e.timezone || "(zone not recorded)"}`
                      : "Date only · time not recorded"}
                  </span>
                </td>
                <td>{e.quantity}</td>
                <td>
                  {e.side === "SELL"
                    ? saleFor(e.id)?.suspension
                      ? "Suspended"
                      : decimal(saleFor(e.id)?.realized_pnl ?? null)
                    : "—"}
                </td>
                <td>{e.strategy_group}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="symbols-feature">
      <header className="page-header">
        <div>
          <p className="eyebrow">FACTS &amp; REFLECTIONS · {currency}</p>
          <h1>Symbols &amp; search</h1>
          <p>
            Find an Execution, follow its FIFO result and review the security’s
            holding process.
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="alert">
          {error}{" "}
          <button className="quiet" onClick={() => setRetry((r) => r + 1)}>
            Retry loading history
          </button>
        </p>
      )}
      {loading && <p role="status">Loading saved history…</p>}
      <section className="panel" aria-label="Search executions">
        <h2>Search executions</h2>
        <p className="panel-note">
          Filters combine. Dates select results, while FIFO uses the full
          earlier history. Single-security history and cycles show all dates.
        </p>
        <div className="form-grid">
          <label>
            Security search
            <input
              value={security}
              onChange={(e) => setSecurity(e.target.value)}
              placeholder="Original symbol, name or market"
            />
          </label>
          <label>
            Direction
            <select value={side} onChange={(e) => setSide(e.target.value)}>
              <option value="">BUY &amp; SELL</option>
              <option>BUY</option>
              <option>SELL</option>
            </select>
          </label>
          <label>
            From trade date
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            Through trade date
            <input
              type="date"
              value={through}
              onChange={(e) => setThrough(e.target.value)}
            />
          </label>
          <label>
            Reference search
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
          <label>
            Strategy search
            <input
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
              placeholder="Includes Untagged"
            />
          </label>
          <label className="wide">
            Notes search
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Saved review notes or reason"
            />
          </label>
        </div>
        {badDates && (
          <p role="alert" className="alert">
            From trade date must be on or before Through trade date.
          </p>
        )}
        <button
          className="quiet"
          onClick={() => {
            setSecurity("");
            setFrom("");
            setThrough("");
            setSide("");
            setReference("");
            setStrategy("");
            setNotes("");
          }}
        >
          Clear filters
        </button>
      </section>
      {data && (
        <section className="panel" aria-label="Search results">
          <h2>
            Search results{" "}
            <span className="badge">
              {results.length} execution{results.length !== 1 && "s"}
            </span>
          </h2>
          <p>
            Downloads follow the search filters and {currency} currency. Sale
            Results keep full-history FIFO; the estimate option affects only the
            Sale Result download.
          </p>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={excludeEstimated}
              onChange={(e) => setExcludeEstimated(e.target.checked)}
            />
            Exclude whole estimated Sale Results from download
          </label>
          <div className="section-heading">
            <button
              className="quiet"
              disabled={badDates}
              onClick={() => executionCsv(results, currency)}
            >
              Download Execution CSV
            </button>
            <button
              className="quiet"
              disabled={badDates}
              onClick={() =>
                saleCsv(results, data.sales, currency, excludeEstimated)
              }
            >
              Download Sale Result CSV
            </button>
          </div>
          <CsvHelp />
          {results.length ? (
            executionTable(results)
          ) : (
            <p>No executions match these filters.</p>
          )}
        </section>
      )}
      {data && !symbol && !selection.get("execution") && (
        <section className="panel" aria-label="Securities">
          <h2>Securities</h2>
          <div className="symbol-catalogue">
            {data.symbols.map((s) => (
              <a key={s.id} href={link({ symbol: s.id })}>
                <strong>{s.code}</strong>
                <span>{s.name}</span>
                <small>
                  {s.market} · {currency}
                </small>
              </a>
            ))}
          </div>
          {data.symbols.length === 0 && (
            <p>No securities recorded in {currency}.</p>
          )}
        </section>
      )}
      {data && selection.get("execution") && !detail && (
        <p role="alert" className="alert">
          This Execution is unavailable in {currency}. Check the currency or
          search again.
        </p>
      )}
      {detail && (
        <section className="panel" aria-label="Execution detail">
          <div className="section-heading">
            <h2>
              {detail.side} · {detail.reference || detail.code}
            </h2>
            <a href={link({})}>Back to search</a>
          </div>
          <p>
            <a href={link({ symbol: detail.symbol_id })}>
              Security history {detail.code}
            </a>
            {cycleFor(detail.id) && (
              <>
                {" "}
                ·{" "}
                <a
                  href={link({
                    symbol: detail.symbol_id,
                    cycle: cycleFor(detail.id)!.id,
                  })}
                >
                  Position cycle
                </a>
              </>
            )}
          </p>
          {detail.deleted_at && (
            <p className="alert">
              Deleted fact · retained details and review. Excluded from active
              results and cycles.
            </p>
          )}
          <dl className="details">
            {Object.entries({
              "Stable Execution ID": detail.id,
              "Original symbol": detail.code,
              "Saved security name": detail.name,
              Market: detail.market,
              Currency: currency,
              "Trade date": detail.trade_date,
              "Trade time": detail.trade_time || "Not recorded (date only)",
              "Time zone": detail.timezone || "Not recorded",
              "Settlement date": detail.settlement_date || "Not recorded",
              Reference: detail.reference || "Not recorded",
              "Report period": detail.report_period || "Not recorded",
              Quantity: detail.quantity,
              "Execution price": decimal(detail.price, 4),
              "Supplied net settlement": decimal(detail.net_settlement),
              "Effective net settlement": decimal(
                detail.effective_net_settlement,
              ),
              "Net basis": detail.net_settlement_basis,
              "Fee disclosure":
                detail.fee_status === "known"
                  ? decimal(detail.fee_amount)
                  : "Not disclosed",
              "Total fees": detail.fees_complete
                ? "Confirmed complete"
                : "Not confirmed complete",
              "Quote mapping": detail.quote_mapping || "Unmapped",
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {saleFor(detail.id) && (
            <SaleResult sale={saleFor(detail.id)!} currency={currency} />
          )}
          {detail.printed_names.length > 0 && (
            <section
              aria-label="Original printed names"
              className="symbol-originals"
            >
              <h3>Original printed names</h3>
              <p className="panel-note">
                Retained source wording for this Execution; saved security
                identity is shown separately above.
              </p>
              <ul>
                {detail.printed_names.map((n, i) => (
                  <li key={`${n.batch_id}:${n.locator}:${i}`}>
                    {n.name || "(empty original name)"} · Original source{" "}
                    {n.locator} · Batch {n.batch_id}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Review key={detail.id} item={detail} onError={setError} />
        </section>
      )}
      {symbol && !detail && (
        <section className="panel" aria-label="Security history">
          <div className="section-heading">
            <div>
              <h2>
                {symbol.code} · {symbol.name}
              </h2>
              <p>
                {symbol.market} · {currency} · Original security identity
              </p>
            </div>
            <a href={link({})}>Back to search</a>
          </div>
          <div className="symbol-position">
            <h3>Current Position</h3>
            {position?.suspension ? (
              <p className="alert">
                Suspended · {position.suspension.reason}{" "}
                {position.suspension.details}
              </p>
            ) : (
              <p>
                Current quantity {position?.quantity || "0"} · Remaining cost{" "}
                {position ? decimal(position.remaining_cost) : "0.00"} · Average
                cost {position ? decimal(position.average_cost, 4) : "N/A"}
                {position?.estimated && (
                  <span className="badge">Estimated</span>
                )}
              </p>
            )}
          </div>
          <DailyCandles
            key={symbol.id}
            symbolId={symbol.id}
            market={symbol.market}
            currency={currency}
            executions={symbolExecutions}
            sales={data?.sales || []}
          />
          <h3>Executions · all dates</h3>
          {symbolExecutions.length ? (
            executionTable(symbolExecutions)
          ) : (
            <p>No active BUY or SELL Executions.</p>
          )}
          <h3>Position Cycles</h3>
          <p className="panel-note">
            Zero position to zero position. Opening holdings can have an unknown
            actual start. Cycles add no extra P&amp;L or win/loss samples.
          </p>
          <div className="cycle-list">
            {symbolCycles.map((c, i) => (
              <article key={c.id}>
                <a href={link({ symbol: symbol.id, cycle: c.id })}>
                  View position cycle {i + 1}
                </a>
                <span className="badge">{c.status}</span>
                <p>
                  {c.start_date || "Actual start unknown"} →{" "}
                  {c.end_date ||
                    (c.status === "Suspended"
                      ? "Unresolved interval"
                      : "Still held")}
                </p>
                <p>
                  {c.sale_ids.length} sale result
                  {c.sale_ids.length !== 1 && "s"} ·{" "}
                  {c.status === "Suspended"
                    ? "Unavailable cycle result"
                    : c.realized_pnl === null
                      ? `Unavailable cycle result: ${c.exclusion_reasons.join("; ")}`
                      : c.sale_ids.length
                        ? `Recorded sale P&L ${decimal(c.realized_pnl)}`
                        : "No sale results yet"}
                </p>
              </article>
            ))}
          </div>
          {selection.get("cycle") && !cycle && (
            <p role="alert">
              This cycle is no longer present after historical changes. Review
              the current cycles above.
            </p>
          )}
          {cycle && (
            <section
              className="symbol-cycle"
              aria-label="Position cycle detail"
            >
              <h3>
                Position cycle detail{" "}
                <span className="badge">{cycle.status}</span>
              </h3>
              <p>
                Actual start {cycle.start_date || "unknown"} · First observation{" "}
                {cycle.observation_date || "unknown"} · End{" "}
                {cycle.end_date || "Not closed"}
              </p>
              {cycle.suspension ? (
                <p className="alert">
                  Unavailable cycle result · {cycle.suspension.reason}{" "}
                  {cycle.suspension.details} {cycle.suspension.source}
                </p>
              ) : (
                <p>
                  {cycle.realized_pnl === null
                    ? `Unavailable cycle result: ${cycle.exclusion_reasons.join("; ")}`
                    : cycle.sale_ids.length
                      ? `Realized P&L ${decimal(cycle.realized_pnl)} from recorded sales`
                      : "No sale results yet"}
                  {cycle.estimated && <span className="badge">Estimated</span>}
                </p>
              )}
              <p>
                {cycle.sale_ids.length} sale result
                {cycle.sale_ids.length !== 1 && "s"} · Known P&amp;L{" "}
                {cycle.known_sale_count} / {cycle.sale_ids.length}. Cycles add
                no extra P&amp;L or win/loss samples. An open cycle includes
                partial sales; it is not a final holding outcome.
              </p>
              <div className="table-scroll">
                <table aria-label="Cycle transitions">
                  <thead>
                    <tr>
                      <th>Fact</th>
                      <th>Original date / time</th>
                      <th>Quantity</th>
                      <th>Quantity after</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cycle.events.map((e) => (
                      <tr key={e.kind + e.id}>
                        <td>
                          {e.kind === "EXECUTION" ? (
                            <a href={link({ execution: e.id })}>
                              {e.side} · {e.reference || e.id}
                            </a>
                          ) : (
                            `${e.side} · ${e.reference || e.id}`
                          )}
                          {e.order_status && (
                            <span className="security-name">
                              {e.order_status}
                            </span>
                          )}
                        </td>
                        <td>
                          {e.trade_date || "Unknown date"}
                          <span className="security-name">
                            {e.trade_time
                              ? `${e.trade_time} ${e.timezone || ""}`
                              : "Time not recorded"}
                          </span>
                        </td>
                        <td>{e.quantity}</td>
                        <td>{e.quantity_after ?? "Suspended"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <h3>Reviews · saved on each Execution</h3>
          {symbolExecutions.map((e) => (
            <details key={e.id} open className="symbol-review-disclosure">
              <summary>
                {e.side} · {e.reference || e.id} · {e.trade_date}
              </summary>
              <Review item={e} onError={setError} />
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
