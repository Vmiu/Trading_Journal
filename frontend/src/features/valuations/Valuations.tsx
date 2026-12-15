import { useEffect, useState, type FormEvent } from "react";
import { decimal, request } from "../../api";
import type { FeatureProps } from "../types";
import "./valuations.css";
import { QuoteCloses } from "./QuoteCloses";
import { positionCsv } from "../exports/positionCsv";
import { CsvHelp } from "../exports/csv";

type Observation = {
  id: string;
  symbol_id: string;
  price: string;
  valuation_date: string;
  recorded_at: string;
  retrieved_at: string | null;
  source: string;
  source_kind: string;
  provider: string | null;
  provider_symbol: string | null;
  adjustment_basis: string;
  manual: boolean;
};
type Holding = {
  id: string;
  code: string;
  name: string;
  market: string;
  quote_mapping: string | null;
  quantity: string | null;
  remaining_cost: string | null;
  average_cost: string | null;
  known_remaining_cost: string | null;
  unknown_cost_quantity: string | null;
  estimated: boolean;
  selected_observation: Observation | null;
  selected_at: string | null;
  market_value: string | null;
  unrealized_pnl: string | null;
  relative_cost_return: string | null;
  weight: string | null;
  suspension?: { reason: string };
};
type Metric = {
  amount: string | null;
  included: string[];
  excluded: { code: string; reasons: string[] }[];
  total: number;
  estimated_count: number;
  denominator?: string | null;
};
export type Valuation = {
  currency: string;
  as_of: string | null;
  positions: Holding[];
  observations: Observation[];
  metrics: Record<string, Metric>;
  valuation_dates: string[];
};
type Security = { id: string; code: string; name: string };
const money = (value: string | null) =>
  value === null ? "N/A" : decimal(value);
const percent = (value: string | null) =>
  value === null ? "N/A" : `${decimal(value, 3)}%`;
const basisLabel: Record<string, string> = {
  unadjusted: "Unadjusted",
  split_adjusted: "Split adjusted",
  total_return_adjusted: "Total return adjusted",
  unspecified: "Unspecified",
};

export function Valuations({ currency, revision, onChanged }: FeatureProps) {
  const [data, setData] = useState<Valuation | null>(null);
  const [symbols, setSymbols] = useState<Security[]>([]);
  const [asOf, setAsOf] = useState("");
  const [draft, setDraft] = useState<{
    symbol_id: string;
    price: string;
    valuation_date: string;
    source: string;
    adjustment_basis: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    Promise.all([
      request<Valuation>(
        `/valuations?currency=${currency}${asOf ? `&as_of=${asOf}` : ""}`,
      ),
      request<Security[]>(`/symbols?currency=${currency}`),
    ])
      .then(([value, security]) => {
        if (active) {
          setData(value);
          setSymbols(security);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [currency, revision, asOf, reload]);
  useEffect(() => {
    setDraft(null);
    setStatus("");
  }, [currency]);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await request("/valuations/observations", draft);
      setDraft(null);
      onChanged();
      setStatus(
        "Price observation saved. Select it below to change the valuation basis.",
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Price could not be saved. Please retry.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function select(holding: Holding, observationId: string) {
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await request(`/valuations/selections/${holding.id}`, {
        observation_id: observationId || null,
      });
      onChanged();
      setStatus("Valuation basis saved. Other observations are retained.");
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Selection could not be saved. Please retry.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="valuations">
      <header className="page-header">
        <div>
          <p className="eyebrow">DATED PRICE BASIS</p>
          <h1>Holdings & valuation</h1>
          <p>
            FIFO remaining holdings · {currency} only · selected observations
          </p>
        </div>
        <button
          disabled={!!draft || saving || symbols.length === 0}
          onClick={() => {
            setStatus("");
            setDraft({
              symbol_id: "",
              price: "",
              valuation_date: "",
              source: "",
              adjustment_basis: "unspecified",
            });
          }}
        >
          Record manual price
        </button>
      </header>
      {error && (
        <div role="alert" className="alert">
          {error}{" "}
          <button className="quiet" onClick={() => setReload((v) => v + 1)}>
            Retry loading
          </button>
        </div>
      )}
      <div role="status" className="status">
        {status}
      </div>
      {draft && (
        <section className="card" aria-label="Manual price observation">
          <div className="card-heading">
            <h2>Record a manual price</h2>
            <p>
              Saving retains history. Choose the observation separately below.
            </p>
          </div>
          <form onSubmit={save}>
            <div className="form-grid">
              <label>
                Price security
                <select
                  aria-label="Price security"
                  required
                  value={draft.symbol_id}
                  onChange={(e) =>
                    setDraft({ ...draft, symbol_id: e.target.value })
                  }
                >
                  <option value="">Choose security</option>
                  {symbols.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Manual unit price
                <input
                  aria-label="Manual unit price"
                  required
                  inputMode="decimal"
                  pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                  value={draft.price}
                  onChange={(e) =>
                    setDraft({ ...draft, price: e.target.value })
                  }
                />
                <small>A known zero price is valid.</small>
              </label>
              <label>
                Valuation date
                <input
                  required
                  type="date"
                  value={draft.valuation_date}
                  onChange={(e) =>
                    setDraft({ ...draft, valuation_date: e.target.value })
                  }
                />
              </label>
              <label>
                Adjustment basis
                <select
                  aria-label="Adjustment basis"
                  value={draft.adjustment_basis}
                  onChange={(e) =>
                    setDraft({ ...draft, adjustment_basis: e.target.value })
                  }
                >
                  {Object.entries(basisLabel).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="wide">
                Price source
                <input
                  required
                  maxLength={1000}
                  value={draft.source}
                  onChange={(e) =>
                    setDraft({ ...draft, source: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="form-footer">
              <button
                type="button"
                className="quiet"
                disabled={saving}
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
              <button disabled={saving}>Save price observation</button>
            </div>
          </form>
        </section>
      )}
      <QuoteCloses
        currency={currency}
        revision={revision}
        onChanged={onChanged}
      />
      <div className="valuation-date">
        <label>
          Position as of
          <input
            type="date"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
          />
        </label>
        <p>
          {asOf
            ? `Includes FIFO facts through ${asOf}.`
            : "Includes all saved FIFO facts."}{" "}
          Selected price dates remain independent. Statement and account
          snapshots retain their original facts.
        </p>
      </div>
      {data && (
        <>
          <section aria-label="Position export" className="card">
            <div className="card-heading">
              <h2>Readable Position export</h2>
              <p>
                Download {currency} holdings at the displayed position cutoff,
                using the selected prices and the same partial coverage.
              </p>
            </div>
            <button className="quiet" onClick={() => positionCsv(data)}>
              Download Position CSV
            </button>
            <CsvHelp />
          </section>
          <div className="valuation-metrics">
            {[
              ["market_value", "Known market value"],
              ["remaining_cost", "Complete remaining cost"],
              ["unrealized_pnl", "Unrealized P&L"],
              ["relative_cost_return", "Relative cost return"],
            ].map(([key, label]) => {
              const metric = data.metrics[key];
              return (
                <section
                  className="valuation-metric"
                  key={key}
                  aria-label={label}
                >
                  <h2>{label}</h2>
                  <strong>
                    {key === "relative_cost_return"
                      ? percent(metric.amount)
                      : metric.amount === null
                        ? "N/A"
                        : `${currency} ${money(metric.amount)}`}
                  </strong>
                  <p>
                    Known portion · {metric.included.length} / {metric.total}{" "}
                    securities
                  </p>
                  <small>
                    Included: {metric.included.join(", ") || "None"}
                    {metric.estimated_count
                      ? ` · ${metric.estimated_count} with estimated cost`
                      : ""}
                  </small>
                  {key === "relative_cost_return" && (
                    <small>
                      Same P&L set · cost denominator{" "}
                      {metric.denominator === null
                        ? "N/A"
                        : `${currency} ${money(metric.denominator ?? null)}`}
                      {metric.denominator !== null && metric.amount === null
                        ? " · Zero denominator"
                        : ""}
                    </small>
                  )}
                  <ul>
                    {metric.excluded.map((item) => (
                      <li key={item.code}>
                        {item.code}: {item.reasons.join("; ")}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
          {data.valuation_dates.length > 1 && (
            <p className="valuation-warning">
              Mixed valuation dates: {data.valuation_dates.join(", ")}. These
              amounts do not represent one common valuation date.
            </p>
          )}
          <section className="card" aria-label="Holdings valuation">
            <div className="card-heading">
              <h2>Remaining holdings</h2>
              <p>
                Unknown costs and suspended quantities remain visible. Amounts
                use the selected observation.
              </p>
            </div>
            <div className="table-scroll">
              <table aria-label="Valued holdings">
                <thead>
                  <tr>
                    <th>Security / price basis</th>
                    <th>Quantity</th>
                    <th>Full remaining cost</th>
                    <th>Average unit cost</th>
                    <th>Selected price</th>
                    <th>Market value</th>
                    <th>Unrealized P&L</th>
                    <th>Cost return</th>
                  </tr>
                </thead>
                <tbody>
                  {data.positions.map((h) => (
                    <tr key={h.id}>
                      <td>
                        <strong>{h.code}</strong>
                        <span className="security-name">
                          {h.name} · {h.market}
                        </span>
                        {h.estimated && (
                          <small>Estimated acquisition cost included</small>
                        )}
                        {h.suspension && (
                          <small className="valuation-suspended">
                            Quantity suspended: {h.suspension.reason}
                          </small>
                        )}
                        <label className="price-select">
                          Selected price for {h.code}
                          <select
                            aria-label={`Selected price for ${h.code}`}
                            disabled={saving}
                            value={h.selected_observation?.id || ""}
                            onChange={(e) => select(h, e.target.value)}
                          >
                            <option value="">No selected price</option>
                            {data.observations
                              .filter((o) => o.symbol_id === h.id)
                              .map((o, index) => (
                                <option key={o.id} value={o.id}>
                                  {o.manual ? "Manual" : o.source_kind} ·{" "}
                                  {o.valuation_date} · {o.price} ·{" "}
                                  {basisLabel[o.adjustment_basis] ||
                                    o.adjustment_basis}{" "}
                                  · observation {index + 1}
                                </option>
                              ))}
                          </select>
                        </label>
                        {h.selected_observation && (
                          <small>
                            {h.selected_observation.source}
                            <br />
                            Recorded: {h.selected_observation.recorded_at}
                            <br />
                            {h.selected_observation.retrieved_at
                              ? `Retrieved: ${h.selected_observation.retrieved_at}`
                              : "Manual input · not retrieved from a provider"}
                            <br />
                            Selected: {h.selected_at}
                          </small>
                        )}
                      </td>
                      <td className="numeric">{h.quantity ?? "N/A"}</td>
                      <td className="numeric">
                        {h.quantity === null
                          ? "N/A"
                          : h.remaining_cost === null
                            ? "Unknown"
                            : money(h.remaining_cost)}
                        {h.remaining_cost === null && h.quantity !== null && (
                          <small>
                            Known lot cost {money(h.known_remaining_cost)} ·{" "}
                            {h.unknown_cost_quantity} units with unknown cost
                          </small>
                        )}
                      </td>
                      <td className="numeric">
                        {h.average_cost === null
                          ? "N/A"
                          : decimal(h.average_cost, 4)}
                      </td>
                      <td className="numeric">
                        {h.selected_observation
                          ? `${decimal(h.selected_observation.price, 4)} · ${h.selected_observation.valuation_date}`
                          : "N/A"}
                      </td>
                      <td className="numeric">{money(h.market_value)}</td>
                      <td className="numeric">{money(h.unrealized_pnl)}</td>
                      <td className="numeric">
                        {percent(h.relative_cost_return)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.positions.length === 0 && (
              <p className="valuation-empty">
                No holdings for this currency and position date.
              </p>
            )}
          </section>
          <section
            className="card"
            aria-label="Distribution within valued holdings"
          >
            <div className="card-heading">
              <h2>Distribution within valued holdings</h2>
              <p>
                Partial internal weights ·{" "}
                {data.metrics.market_value.included.length} /{" "}
                {data.positions.length} securities · priced dates{" "}
                {data.valuation_dates.join(", ") || "N/A"}. These weights
                describe only the valued portion.
              </p>
            </div>
            <div className="distribution-list">
              {data.positions
                .filter((h) => h.market_value !== null)
                .map((h) => (
                  <div className="distribution-item" key={h.id}>
                    <span>{h.code}</span>
                    <span className="distribution-track">
                      <span style={{ width: `${h.weight ?? "0"}%` }} />
                    </span>
                    <strong>{percent(h.weight)}</strong>
                    <span>
                      {currency} {money(h.market_value)}
                    </span>
                  </div>
                ))}
              {data.metrics.market_value.excluded.map((h) => (
                <p key={h.code}>
                  {h.code}: {h.reasons.join("; ")}
                </p>
              ))}
              {data.metrics.market_value.amount !== null &&
                data.positions.every((h) => h.weight === null) && (
                  <p>Weights N/A: the valued portion has a zero denominator.</p>
                )}
              {data.metrics.market_value.amount === null && (
                <p>Distribution N/A: no valued holdings.</p>
              )}
            </div>
          </section>
          <section className="card" aria-label="Stored price observations">
            <div className="card-heading">
              <h2>Price observation history</h2>
              <p>
                All saved observations for {currency}; recording a new price
                leaves the selected basis unchanged.
              </p>
            </div>
            <div className="observation-history">
              {data.observations.map((o) => (
                <details key={o.id}>
                  <summary>
                    {symbols.find((s) => s.id === o.symbol_id)?.code} ·{" "}
                    {o.valuation_date} · {decimal(o.price, 4)} ·{" "}
                    {o.manual ? "Manual" : o.source_kind}
                  </summary>
                  <dl>
                    <dt>Original unit price</dt>
                    <dd>{o.price}</dd>
                    <dt>Valuation date</dt>
                    <dd>{o.valuation_date}</dd>
                    <dt>Price source</dt>
                    <dd>{o.source}</dd>
                    <dt>Adjustment basis</dt>
                    <dd>
                      {basisLabel[o.adjustment_basis] || o.adjustment_basis}
                    </dd>
                    <dt>Recorded time</dt>
                    <dd>{o.recorded_at}</dd>
                    <dt>Retrieved time</dt>
                    <dd>{o.retrieved_at || "N/A · manual input"}</dd>
                    <dt>Observation ID</dt>
                    <dd>{o.id}</dd>
                  </dl>
                </details>
              ))}
              {!data.observations.length && <p>No saved price observations.</p>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
