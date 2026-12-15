import { Fragment, useEffect, useState, type FormEvent } from "react";
import { request, decimal } from "../../api";
import type { FeatureProps } from "../types";
interface Symbol {
  id: string;
  code: string;
  name: string;
  market: string;
  currency: string;
  quote_mapping: string;
}
interface Position {
  id: string;
  code: string;
  name: string;
  market: string;
  quantity: string | null;
  suspension?: {
    date: string | null;
    execution_id?: string;
    company_action_id?: string;
    source?: string;
    details?: string;
    effective_information?: string;
    reason: string;
    requested?: string;
    available?: string;
    affected_records: {
      kind: string;
      id: string;
      side: string;
      reference: string;
      date: string;
    }[];
  };
  estimated: boolean;
  remaining_cost: string | null;
  average_cost: string | null;
}

interface SaleResult {
  id: string;
  code: string;
  trade_date: string;
  reference: string;
  quantity: string;
  net_proceeds: string | null;
  matched_cost: string | null;
  realized_pnl: string | null;
  relative_cost_return: string | null;
  exclusion_reason: string | null;
  order_status?: string;
  suspension?: {
    date: string | null;
    execution_id?: string;
    company_action_id?: string;
    source?: string;
    details?: string;
    effective_information?: string;
    reason: string;
    requested?: string;
    available?: string;
    affected_records: {
      kind: string;
      id: string;
      side: string;
      reference: string;
      date: string;
    }[];
  };
  estimated: boolean;
  matches: {
    buy_execution_id: string | null;
    source_kind: string;
    source_id: string;
    suspension?: {
      date: string;
      execution_id: string;
      reason: string;
      requested: string;
      available: string;
      affected_records: {
        kind: string;
        id: string;
        side: string;
        reference: string;
        date: string;
      }[];
    };
    estimated: boolean;
    actual_acquisition_date: string | null;
    reference: string;
    trade_date: string;
    quantity: string;
    cost: string | null;
  }[];
}
interface SaleSummary {
  sale_count: number;
  estimated_count: number;
  excluded_count: number;
  matched_cost: string | null;
  realized_pnl: string | null;
  net_proceeds: string | null;
  coverage: {
    net_proceeds: number;
    matched_cost: number;
    realized_pnl: number;
  };
}
interface Execution {
  side: "BUY" | "SELL";
  id: string;
  code: string;
  name: string;
  market: string;
  quote_mapping: string;
  quantity: string;
  price: string | null;
  net_settlement: string | null;
  effective_net_settlement: string | null;
  net_settlement_basis: "authoritative" | "derived_total_fees" | "unknown";
  fees_complete: boolean;
  net_adjustment: string | null;
  trade_date: string;
  trade_time: string | null;
  timezone: string | null;
  settlement_date: string | null;
  reference: string;
  report_period: string;
  fee_status: string;
  fee_amount: string | null;
}

export function Executions({ currency, revision, onChanged }: FeatureProps) {
  const [excludeEstimated, setExcludeEstimated] = useState(false);
  const [summary, setSummary] = useState<SaleSummary | null>(null);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [expandedSale, setExpandedSale] = useState<string | null>(null);
  const [sales, setSales] = useState<SaleResult[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [symbols, setSymbols] = useState<Symbol[]>([]);
  const [editing, setEditing] = useState<Symbol | null>(null);
  const [selected, setSelected] = useState<Symbol | null>(null);
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [detail, setDetail] = useState<Execution | null>(null);
  const [feeStatus, setFeeStatus] = useState("undisclosed");
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      request<Position[]>(`/positions?currency=${currency}`),
      request<Execution[]>(`/executions?currency=${currency}`),
      request<Symbol[]>(`/symbols?currency=${currency}`),
      request<SaleResult[]>(
        `/sale-results?currency=${currency}&exclude_estimated=${excludeEstimated}`,
      ),
      request<SaleSummary>(
        `/sale-result-summary?currency=${currency}&exclude_estimated=${excludeEstimated}`,
      ),
    ])
      .then(([positions, executions, symbols, sales, summary]) => {
        if (active) {
          setPositions(positions);
          setSales(sales);
          setSummary(summary);
          setExecutions(executions);
          setSymbols(symbols);
          setError("");
        }
      })
      .catch((e) => {
        if (active)
          setError(
            `Could not refresh the journal. Displayed results may be out of date. ${e.message}`,
          );
      });
    return () => {
      active = false;
    };
  }, [currency, revision, excludeEstimated]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatus("");
    setSaving(true);
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) || "");
    try {
      await request(`/executions/${side === "buy" ? "buys" : "sells"}`, {
        symbol: {
          code: value("code"),
          name: value("name"),
          market: value("market"),
          currency,
          quote_mapping: value("quote_mapping"),
        },
        trade_date: value("trade_date"),
        quantity: value("quantity"),
        price: value("price") || null,
        net_settlement: value("net_settlement") || null,
        trade_time: value("trade_time") || null,
        timezone: value("timezone") || null,
        settlement_date: value("settlement_date") || null,
        reference: value("reference"),
        report_period: value("report_period"),
        fee_status: feeStatus,
        fee_amount: feeStatus === "known" ? value("fee_amount") : null,
        fees_complete:
          feeStatus === "known" && form.get("fees_complete") === "on",
      });
      onChanged();
      setShowForm(false);
      setStatus(
        `${side === "buy" ? "Buy" : "Sell"} saved to your local journal.`,
      );
    } catch (e) {
      setError(
        `${side === "buy" ? "Buy" : "Sell"} could not be saved. ${e instanceof Error ? e.message : "Please try again."}`,
      );
    } finally {
      setSaving(false);
    }
  }
  async function saveSecurity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    const form = new FormData(event.currentTarget);
    try {
      await request(`/symbols/${editing!.id}`, {
        code: String(form.get("code")),
        name: String(form.get("name")),
        market: String(form.get("market")),
        currency,
        quote_mapping: String(form.get("quote_mapping") || ""),
      });
      setEditing(null);
      setDetail(null);
      onChanged();
      setStatus("Security saved locally.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Security could not be saved.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">YOUR LOCAL LEDGER</p>
          <h1>Executions & positions</h1>
          <p>Keep the facts. Understand the cost of what you hold.</p>
        </div>
        <button
          onClick={() => {
            setSide("buy");
            setShowForm(true);
            setStatus("");
            setFeeStatus("undisclosed");
            setSelected(null);
            setEditing(null);
          }}
        >
          Record buy <span aria-hidden="true">＋</span>
        </button>
        <button
          className="quiet"
          onClick={() => {
            setSide("sell");
            setShowForm(true);
            setStatus("");
            setFeeStatus("undisclosed");
            setSelected(null);
            setEditing(null);
          }}
        >
          Record sell
        </button>
      </header>
      {error && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
      <div role="status" className="status">
        {status}
      </div>
      {editing && (
        <section className="panel">
          <div className="section-heading">
            <h2>Edit security</h2>
            <button className="quiet" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
          <form onSubmit={saveSecurity}>
            <fieldset disabled={saving}>
              <legend>Security identity</legend>
              <div className="form-grid">
                <label>
                  Original symbol
                  <input
                    name="code"
                    defaultValue={editing.code}
                    required
                    maxLength={40}
                  />
                </label>
                <label>
                  Original name
                  <input
                    name="name"
                    defaultValue={editing.name}
                    required
                    maxLength={200}
                  />
                </label>
                <label>
                  Market
                  <select
                    aria-label="Market"
                    name="market"
                    defaultValue={editing.market}
                  >
                    <option value="HK">Hong Kong</option>
                    <option value="US">United States</option>
                  </select>
                </label>
                <label>
                  Currency
                  <input value={currency} readOnly />
                </label>
                <label className="wide">
                  Quote mapping
                  <input
                    name="quote_mapping"
                    defaultValue={editing.quote_mapping}
                    maxLength={100}
                  />
                </label>
              </div>
            </fieldset>
            <div className="form-footer">
              <p>Updates security metadata on its linked executions.</p>
              <button disabled={saving}>Save security</button>
            </div>
          </form>
        </section>
      )}
      {showForm && (
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">NEW EXECUTION</p>
              <h2>Record a {side}</h2>
            </div>
            <button
              type="button"
              className="quiet"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </button>
          </div>
          <form onSubmit={save}>
            <label className="existing-security">
              Use existing security
              <select
                aria-label="Use existing security"
                value={selected?.id || ""}
                onChange={(e) =>
                  setSelected(
                    symbols.find((s) => s.id === e.target.value) || null,
                  )
                }
              >
                <option value="">Create a new security</option>
                {symbols.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} · {s.market}
                  </option>
                ))}
              </select>
            </label>
            <fieldset key={selected?.id || "new"} disabled={saving}>
              <legend>Security identity</legend>
              <div className="form-grid">
                <label>
                  Original symbol
                  <input
                    name="code"
                    defaultValue={selected?.code}
                    readOnly={!!selected}
                    required
                    maxLength={40}
                  />
                </label>
                <label>
                  Original name
                  <input
                    name="name"
                    defaultValue={selected?.name}
                    readOnly={!!selected}
                    required
                    maxLength={200}
                  />
                </label>
                <label>
                  Market
                  <select
                    aria-label="Market"
                    name="market"
                    defaultValue={
                      selected?.market || (currency === "HKD" ? "HK" : "US")
                    }
                  >
                    <option value="HK">Hong Kong</option>
                    <option value="US">United States</option>
                  </select>
                </label>
                <label>
                  Currency
                  <input value={currency} readOnly />
                </label>
                <label className="wide">
                  Quote mapping <span className="optional">optional</span>
                  <input
                    name="quote_mapping"
                    defaultValue={selected?.quote_mapping}
                    readOnly={!!selected}
                    maxLength={100}
                  />
                  <small>
                    A separate provider identifier. No identity is inferred from
                    a name.
                  </small>
                </label>
              </div>
            </fieldset>
            <fieldset disabled={saving}>
              <legend>{side === "buy" ? "Buy" : "Sell"} details</legend>
              <div className="form-grid">
                <label>
                  Trade date
                  <input name="trade_date" type="date" required />
                </label>
                <label>
                  Quantity
                  <input
                    name="quantity"
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                    required
                  />
                </label>
                <label>
                  Execution price
                  <input
                    name="price"
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]+(\.[0-9]{1,8})?"
                  />
                </label>
                <label>
                  Net settlement {side === "buy" ? "outflow" : "inflow"}
                  <input
                    name="net_settlement"
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]+(\.[0-9]{1,8})?"
                  />
                  <small>
                    Leave blank for unknown; enter 0 only when known zero. Total{" "}
                    {side === "buy" ? "paid" : "received"} in {currency},
                    including any fees already included.
                  </small>
                </label>
                <label>
                  Fee disclosure
                  <select
                    aria-label="Fee disclosure"
                    name="fee_status"
                    value={feeStatus}
                    onChange={(e) => setFeeStatus(e.target.value)}
                  >
                    <option value="undisclosed">Not disclosed</option>
                    <option value="known">Known amount (including zero)</option>
                  </select>
                </label>
                {feeStatus === "known" && (
                  <>
                    <label>
                      Disclosed fee amount
                      <input
                        name="fee_amount"
                        inputMode="decimal"
                        pattern="[0-9]+(\.[0-9]{1,8})?"
                        required
                      />
                      <small>
                        May be partial. It is never charged again when a net
                        settlement is supplied.
                      </small>
                    </label>
                    <label className="checkbox-label">
                      <input type="checkbox" name="fees_complete" />
                      Confirm all fees are included in this amount
                    </label>
                    <small className="wide">
                      With no supplied net settlement, confirmed total fees and
                      price derive BUY outflow (price × quantity + fees) or SELL
                      inflow (price × quantity − fees). Leave unconfirmed when
                      any fees are missing.
                    </small>
                  </>
                )}
              </div>
            </fieldset>
            <fieldset disabled={saving}>
              <legend>
                Original document details{" "}
                <span className="optional">optional</span>
              </legend>
              <div className="form-grid">
                <label>
                  Trade time
                  <input
                    aria-label="Trade time"
                    name="trade_time"
                    type="time"
                    step="1"
                  />
                </label>
                <label>
                  Time zone
                  <input
                    aria-label="Time zone"
                    name="timezone"
                    placeholder="e.g. Asia/Hong_Kong"
                  />
                  <small>
                    Leave blank if the source does not specify a zone.
                  </small>
                </label>
                <label>
                  Settlement date
                  <input name="settlement_date" type="date" />
                </label>
                <label>
                  Reference
                  <input name="reference" maxLength={200} />
                </label>
                <label className="wide">
                  Report period
                  <input name="report_period" maxLength={200} />
                  <small>
                    Preserve the source description, including nonstandard
                    boundaries.
                  </small>
                </label>
              </div>
            </fieldset>
            <div className="form-footer">
              <p>
                Net settlement is authoritative. Included fees are never charged
                again.
              </p>
              <button disabled={saving}>
                {saving ? "Saving…" : `Save ${side}`}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel" aria-label="Current positions">
        <div className="section-heading">
          <div>
            <p className="eyebrow">{currency} · COST BASIS</p>
            <h2>Current positions</h2>
          </div>
          <span className="badge">{positions.length} securities</span>
        </div>
        {positions.length === 0 ? (
          <div className="empty">
            <span aria-hidden="true">↗</span>
            <h3>Your journal starts with a buy.</h3>
            <p>
              Record a security and execution to see its quantity and remaining
              cost.
            </p>
            <p className="muted">
              No opening capital or account balance needed.
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Security</th>
                  <th>Market</th>
                  <th className="numeric">Quantity</th>
                  <th className="numeric">Remaining cost · {currency}</th>
                  <th className="numeric">Average unit cost · {currency}</th>
                  <th>Security</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.code}</strong>
                      <span className="security-name">{p.name}</span>
                      {p.estimated && (
                        <span className="badge">Estimated cost</span>
                      )}
                    </td>
                    <td>{p.market}</td>
                    <td className="numeric">
                      {p.suspension ? "Suspended" : p.quantity}
                      {p.suspension && (
                        <span className="security-name">
                          From {p.suspension.date || "unknown effective date"}:{" "}
                          {p.suspension.company_action_id ? (
                            ""
                          ) : (
                            <>
                              requested {p.suspension.requested}, available{" "}
                              {p.suspension.available}.{" "}
                            </>
                          )}
                          {p.suspension.reason}
                        </span>
                      )}
                    </td>
                    <td className="numeric">{decimal(p.remaining_cost)}</td>
                    <td className="numeric">{decimal(p.average_cost, 4)}</td>
                    <td>
                      <button
                        className="quiet"
                        aria-label={`Edit security ${p.code}`}
                        onClick={() => {
                          setEditing(symbols.find((s) => s.id === p.id)!);
                          setShowForm(false);
                          setStatus("");
                        }}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="panel-note">
          Remaining cost reflects unconsumed FIFO cost lots. Sale returns use
          matched cost; market value is not available yet.
        </p>
      </section>
      <section className="panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">ORIGINAL FACTS</p>
            <h2>Executions</h2>
          </div>
          <span className="badge">
            {executions.length} records · {currency}
          </span>
        </div>
        {executions.length === 0 ? (
          <p className="panel-note">No executions in {currency} yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Trade date</th>
                  <th>Security / reference</th>
                  <th>Side</th>
                  <th className="numeric">Quantity</th>
                  <th className="numeric">Effective net amount · {currency}</th>
                  <th>Fees</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {executions.map((e) => (
                  <tr key={e.id}>
                    <td>{e.trade_date}</td>
                    <td>
                      <strong>{e.code}</strong>
                      <span className="security-name">
                        {e.reference || "No reference"}
                      </span>
                    </td>
                    <td>{e.side}</td>
                    <td className="numeric">{e.quantity}</td>
                    <td className="numeric">
                      {decimal(e.effective_net_settlement)}
                      {e.net_settlement_basis === "derived_total_fees" && (
                        <span className="security-name">
                          Derived from total fees
                        </span>
                      )}
                    </td>
                    <td>
                      {e.fee_status === "undisclosed"
                        ? "Not disclosed"
                        : /^0(?:\.0*)?$/.test(e.fee_amount!)
                          ? "Known zero"
                          : decimal(e.fee_amount!)}
                    </td>
                    <td>
                      <button
                        className="quiet"
                        aria-label={`View ${e.side.toLowerCase()} ${e.reference || e.code}`}
                        onClick={() => setDetail(e)}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel" aria-label="Sale results">
        <div className="section-heading">
          <div>
            <p className="eyebrow">{currency} · REALIZED</p>
            <h2>Sale results</h2>
          </div>
          <span className="badge">{sales.length} sales</span>
        </div>
        {["unknown matched cost", "unknown net proceeds"].map((reason) => {
          const count = sales.filter(
            (s) => s.exclusion_reason === reason,
          ).length;
          return count ? (
            <p className="panel-note" key={reason}>
              {count} excluded: {reason}. Whole-sale profit, return and win/loss
              are undetermined.
            </p>
          ) : null;
        })}
        <div className="result-filter">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={excludeEstimated}
              onChange={(e) => setExcludeEstimated(e.target.checked)}
            />
            Exclude estimated sales
          </label>
          {summary && (
            <p>
              {summary.estimated_count} estimated sale
              {summary.estimated_count === 1 ? "" : "s"} ·{" "}
              {summary.excluded_count} estimated sale
              {summary.excluded_count === 1 ? "" : "s"} excluded
            </p>
          )}
        </div>
        {summary && (
          <p className="panel-note" aria-label="Result totals">
            Known portions · Net proceeds{" "}
            {summary.sale_count === 0 ? "N/A" : decimal(summary.net_proceeds)} (
            {summary.coverage.net_proceeds}/{summary.sale_count} sales) ·
            Matched cost{" "}
            {summary.sale_count === 0 ? "N/A" : decimal(summary.matched_cost)} (
            {summary.coverage.matched_cost}/{summary.sale_count} sales) ·
            Realized P&amp;L{" "}
            {summary.sale_count === 0 ? "N/A" : decimal(summary.realized_pnl)} (
            {summary.coverage.realized_pnl}/{summary.sale_count} sales) ·{" "}
            {currency}. Each metric uses its own known sale coverage; P&amp;L
            includes only complete whole-sale results.
          </p>
        )}
        {sales.length === 0 ? (
          <p className="panel-note">No sale results in {currency} yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Sale / trade date</th>
                  <th className="numeric">Quantity</th>
                  <th className="numeric">Net proceeds · {currency}</th>
                  <th className="numeric">Matched cost · {currency}</th>
                  <th className="numeric">Realized P&amp;L · {currency}</th>
                  <th className="numeric">Relative cost return</th>
                  <th>FIFO</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => (
                  <Fragment key={s.id}>
                    <tr>
                      <td>
                        <strong>
                          {s.code} · {s.reference || "No reference"}
                        </strong>
                        <span className="security-name">{s.trade_date}</span>
                        {s.suspension && (
                          <>
                            <span className="badge">
                              Suspended from{" "}
                              {s.suspension.date || "unknown effective date"}
                            </span>
                            <details>
                              <summary
                                aria-label={`Suspension details ${s.reference || s.id}`}
                                role="button"
                              >
                                Suspension details
                              </summary>
                              <section
                                aria-label={`Suspension evidence ${s.reference || s.id}`}
                              >
                                <p>
                                  {s.suspension.company_action_id ? (
                                    <>
                                      Company action{" "}
                                      {s.suspension.company_action_id}.{" "}
                                      {s.suspension.details} Source:{" "}
                                      {s.suspension.source}.{" "}
                                      {s.suspension.effective_information}{" "}
                                    </>
                                  ) : (
                                    <>
                                      First invalid sale{" "}
                                      {s.suspension.execution_id}: requested{" "}
                                      {s.suspension.requested}, available{" "}
                                      {s.suspension.available}.{" "}
                                    </>
                                  )}
                                  {s.suspension.reason}
                                </p>
                                <p>
                                  Effective quantity, cost and P&amp;L stay
                                  unavailable from this point. Original source
                                  quantities remain facts.
                                </p>
                                <ul>
                                  {s.suspension.affected_records.map((f) => (
                                    <li key={f.kind + f.id}>
                                      {f.date} · {f.side} ·{" "}
                                      {f.reference || f.kind} · {f.id}
                                    </li>
                                  ))}
                                </ul>
                              </section>
                            </details>
                          </>
                        )}
                        {s.order_status &&
                          s.order_status !== "Recorded times" && (
                            <span className="badge">{s.order_status}</span>
                          )}
                        {s.estimated && (
                          <span className="badge">Estimated</span>
                        )}
                      </td>
                      <td className="numeric">{s.quantity}</td>
                      <td className="numeric">{decimal(s.net_proceeds)}</td>
                      <td className="numeric">{decimal(s.matched_cost)}</td>
                      <td className="numeric">{decimal(s.realized_pnl)}</td>
                      <td className="numeric">
                        {s.relative_cost_return === null
                          ? "N/A"
                          : `${decimal(s.relative_cost_return, 3)}%`}
                      </td>
                      <td>
                        <button
                          className="quiet"
                          aria-expanded={expandedSale === s.id}
                          aria-controls={`fifo-${s.id}`}
                          onClick={() =>
                            setExpandedSale(expandedSale === s.id ? null : s.id)
                          }
                        >
                          FIFO matches ({s.matches.length})
                        </button>
                      </td>
                    </tr>
                    {expandedSale === s.id && (
                      <tr id={`fifo-${s.id}`}>
                        <td colSpan={7}>
                          <table
                            aria-label={`FIFO matches ${s.reference || s.id}`}
                          >
                            <thead>
                              <tr>
                                <th>Cost lot / buy date</th>
                                <th>Quantity</th>
                                <th>Matched cost · {currency}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {s.matches.map((m) => (
                                <tr key={`${m.source_kind}-${m.source_id}`}>
                                  <td>
                                    {m.source_kind === "OPENING_POSITION"
                                      ? "Opening Position"
                                      : m.source_kind}{" "}
                                    · {m.reference || "No reference"}
                                    <span className="security-name">
                                      {m.source_kind === "OPENING_POSITION"
                                        ? `Observation date: ${m.trade_date}`
                                        : m.trade_date}
                                    </span>
                                    {m.estimated && (
                                      <span className="badge">Estimated</span>
                                    )}
                                    {m.source_kind !== "BUY" && (
                                      <span className="security-name">
                                        Actual acquisition date:{" "}
                                        {m.actual_acquisition_date || "Unknown"}
                                      </span>
                                    )}
                                  </td>
                                  <td>{m.quantity}</td>
                                  <td title={m.cost ?? undefined}>
                                    {decimal(m.cost)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="panel-note">
          Each sell is one sale result, including partial sales. Net proceeds
          minus FIFO matched cost gives realized P&amp;L. Returns are relative
          to matched cost. Hover a FIFO match cost to inspect its unrounded
          allocation; displayed amounts round independently.
        </p>
      </section>
      {detail && (
        <section className="panel" aria-label="Execution details">
          <div className="section-heading">
            <h2>Execution details</h2>
            <button className="quiet" onClick={() => setDetail(null)}>
              Close details
            </button>
          </div>
          <dl className="details">
            {Object.entries({
              "Stable execution ID": detail.id,
              "Original symbol": detail.code,
              "Original name": detail.name,
              Market: detail.market,
              Currency: currency,
              "Quote mapping": detail.quote_mapping || "Unmapped",
              Side: detail.side,
              "Trade date": detail.trade_date,
              "Trade time": detail.trade_time || "Not recorded (date only)",
              "Time zone": detail.timezone || "Not recorded",
              "Settlement date": detail.settlement_date || "Not recorded",
              Reference: detail.reference || "Not recorded",
              "Report period": detail.report_period || "Not recorded",
              Quantity: detail.quantity,
              "Execution price": decimal(detail.price, 4),
              [detail.side === "BUY"
                ? "Net settlement outflow"
                : "Net settlement inflow"]: decimal(detail.net_settlement),
              "Effective net amount": decimal(detail.effective_net_settlement),
              "Net amount basis":
                detail.net_settlement_basis === "authoritative"
                  ? "Supplied authoritative net settlement"
                  : detail.net_settlement_basis === "derived_total_fees"
                    ? "Derived from price, quantity and confirmed total fees"
                    : "Unknown: net amount or complete derivation inputs missing",
              "Total fees confirmation": detail.fees_complete
                ? "Confirmed complete total fees"
                : "Not confirmed complete; disclosed amount may be partial",
              "Fees / adjustments difference": `${decimal(detail.net_adjustment)} ${currency} (price × quantity compared with net settlement; not necessarily commission)`,
              "Fee disclosure":
                detail.fee_status === "undisclosed"
                  ? "Not disclosed"
                  : /^0(?:\.0*)?$/.test(detail.fee_amount!)
                    ? "Known zero"
                    : `Known: ${decimal(detail.fee_amount!)} ${currency}`,
            }).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}
