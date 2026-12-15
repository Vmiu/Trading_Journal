import { useEffect, useState, type FormEvent } from "react";
import { decimal, request } from "../../api";
import type { FeatureProps } from "../types";
import "./realized-analysis.css";

type Metrics = {
  sale_count: number;
  sample_count: number;
  wins: number;
  losses: number;
  breakeven: number;
  realized_pnl: string | null;
  matched_cost: string | null;
  net_proceeds: string | null;
  cost_weighted_return: string | null;
  win_rate: string | null;
  average_pnl: string | null;
  average_profit: string | null;
  average_loss: string | null;
  payoff_ratio: string | null;
};
type Group = Metrics & { id: string; label: string };
type Sale = {
  daily_activity_count: number;
  activity_group: string;
  duration_days: string | null;
  duration_group: string;
  duration_reason?: string;
  id: string;
  code: string;
  reference: string;
  trade_date: string;
  quantity: string;
  strategy_group: string;
  included: boolean;
  estimated: boolean;
  reasons: string[];
  matched_cost: string | null;
  net_proceeds: string | null;
  recorded_net_proceeds: string | null;
  realized_pnl: string | null;
  suspension?: { reason: string };
  matches: {
    quantity: string;
    cost: string | null;
    reference: string;
    estimated: boolean;
  }[];
};
type Point = {
  date: string;
  daily_pnl: string;
  cumulative_pnl: string;
  sample_count: number;
};
type Data = {
  summary: Metrics;
  estimated: Metrics;
  tagged_count: number;
  tagged_percent: string | null;
  sales: Sale[];
  by_activity: (Group & { activity_count: number })[];
  by_duration: Group[];
  by_security: Group[];
  by_strategy: Group[];
  curve: Point[];
  symbols: { id: string; code: string; name: string }[];
  strategies: { id: string; name: string }[];
  independent: {
    count: number;
    undated_excluded: number;
    income_amount: { amount: string | null; known_count: number };
    charge_amount: { amount: string | null; known_count: number };
  };
};
const value = (v: string | null, places = 2) =>
  v === null ? "N/A" : decimal(v, places);

export function RealizedAnalysis({ currency, revision }: FeatureProps) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState("");
  const [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [symbol, setSymbol] = useState(""),
    [strategy, setStrategy] = useState(""),
    [exclude, setExclude] = useState(false);
  const [options, setOptions] = useState<Pick<Data, "symbols" | "strategies">>({
    symbols: [],
    strategies: [],
  });
  const [query, setQuery] = useState(""),
    [retry, setRetry] = useState(0),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setData(null);
    request<Data>(`/realized-analysis?currency=${currency}${query}`)
      .then((d) => {
        if (live) {
          setData(d);
          setOptions({ symbols: d.symbols, strategies: d.strategies });
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [currency, revision, query, retry]);
  function apply(event: FormEvent) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (start) params.set("start", start);
    if (end) params.set("end", end);
    if (symbol) params.set("symbol_id", symbol);
    if (strategy) params.set("strategy_id", strategy);
    params.set("exclude_estimated", String(exclude));
    setQuery(`&${params}`);
    setRetry((r) => r + 1);
  }
  const money = (v: string | null) =>
    v === null ? "N/A" : `${currency} ${value(v)}`;
  const percent = (v: string | null) =>
    v === null ? "N/A" : `${value(v, 3)}%`;
  function grouped(
    title: string,
    rows: (Group & { activity_count?: number })[],
    activity = false,
  ) {
    return (
      <section className="panel" aria-label={title}>
        <div className="section-heading">
          <h2>{title}</h2>
          <span className="badge">One sample per SELL</span>
        </div>
        <div className="table-scroll">
          <table className="analysis-group-table" aria-label={title}>
            <thead>
              <tr>
                <th>Group</th>
                {activity && <th>Original BUY + SELL count</th>}
                <th>Calculable / sales</th>
                <th>Realized P&L</th>
                <th>Cost-weighted return</th>
                <th>Win rate</th>
                <th>Average P&L</th>
                <th>Average profit</th>
                <th>Average loss</th>
                <th>Payoff ratio</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.id}>
                  <th scope="row">{g.label}</th>
                  {activity && <td>{g.activity_count}</td>}
                  <td>
                    {g.sample_count} / {g.sale_count}
                  </td>
                  <td>{money(g.realized_pnl)}</td>
                  <td>{percent(g.cost_weighted_return)}</td>
                  <td>{percent(g.win_rate)}</td>
                  <td>{money(g.average_pnl)}</td>
                  <td>{money(g.average_profit)}</td>
                  <td>{money(g.average_loss)}</td>
                  <td>{value(g.payoff_ratio, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <p className="analysis-note">No sales in this result selection.</p>
          )}
        </div>
      </section>
    );
  }
  return (
    <div className="realized-analysis">
      <header className="page-header">
        <div>
          <p className="eyebrow">SALE RESULTS · {currency}</p>
          <h1>Realized analysis</h1>
          <p>
            Understand completed exits, including partial sales from open
            positions.
          </p>
        </div>
      </header>
      <section className="panel" aria-label="Analysis filters">
        <div className="section-heading">
          <h2>Result selection</h2>
          <span className="badge">FIFO always replays full history</span>
        </div>
        <form onSubmit={apply}>
          <div className="analysis-filters">
            <label>
              Start trade date
              <input
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              End trade date
              <input
                type="date"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
            <label>
              Analysis security
              <select
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
              >
                <option value="">All securities</option>
                {options.symbols.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              SELL primary strategy
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value)}
              >
                <option value="">All strategies</option>
                <option value="untagged">Untagged</option>
                {options.strategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="analysis-filter-footer">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={exclude}
                onChange={(e) => setExclude(e.target.checked)}
              />
              Exclude estimated sales in full
            </label>
            <button type="submit" disabled={loading}>
              Apply analysis filters
            </button>
          </div>
        </form>
      </section>
      {loading && <p role="status">Loading sale results…</p>}
      {error && (
        <div role="alert" className="alert">
          {error}{" "}
          <button className="quiet" onClick={() => setRetry((r) => r + 1)}>
            Retry analysis
          </button>
        </div>
      )}
      {data && (
        <>
          <div className="analysis-metrics">
            {(
              [
                ["Realized P&L", money(data.summary.realized_pnl)],
                [
                  "Cost-weighted realized return",
                  percent(data.summary.cost_weighted_return),
                ],
                ["Win rate", percent(data.summary.win_rate)],
                ["Average P&L", money(data.summary.average_pnl)],
                ["Average profit", money(data.summary.average_profit)],
                ["Average loss", money(data.summary.average_loss)],
                ["Payoff ratio", value(data.summary.payoff_ratio, 3)],
                [
                  "Calculable sales",
                  `${data.summary.sample_count} / ${data.summary.sale_count}`,
                ],
              ] as const
            ).map(([label, amount]) => (
              <section
                className="analysis-metric"
                role="region"
                aria-label={label}
                key={label}
              >
                <h2>{label}</h2>
                <strong>{amount}</strong>
              </section>
            ))}
          </div>
          <section className="panel" aria-label="Sample completeness">
            <div className="section-heading">
              <h2>Sample completeness</h2>
              <span className="badge">
                {data.summary.sample_count} / {data.summary.sale_count}{" "}
                calculable sales
              </span>
            </div>
            <div className="analysis-note">
              <p>
                {data.summary.wins} wins · {data.summary.losses} losses ·{" "}
                {data.summary.breakeven} breakeven. Breakeven sales stay in the
                win-rate denominator.
              </p>
              <p>
                Excluded: {data.sales.filter((s) => !s.included).length} sales.
                Unknown cost:{" "}
                {
                  data.sales.filter((s) =>
                    s.reasons.includes("Unknown matched cost"),
                  ).length
                }{" "}
                · Unknown proceeds:{" "}
                {
                  data.sales.filter((s) =>
                    s.reasons.includes("Unknown net proceeds"),
                  ).length
                }{" "}
                · Suspended: {data.sales.filter((s) => s.suspension).length}.
                Reasons may overlap.
              </p>
              <p>
                Estimated impact: {data.estimated.sale_count} whole sales;{" "}
                {data.estimated.sample_count} calculable · P&L{" "}
                {money(data.estimated.realized_pnl)} · matched cost{" "}
                {money(data.estimated.matched_cost)} · proceeds{" "}
                {money(data.estimated.net_proceeds)}.{" "}
                {query.includes("exclude_estimated=true")
                  ? "Excluded in full."
                  : "Included by default when complete."}
              </p>
              <p>
                SELL tag coverage: {data.tagged_count} /{" "}
                {data.summary.sale_count} selected sales (
                {percent(data.tagged_percent)}). Untagged is explicit; BUY and
                cycle tags are never inferred.
              </p>
            </div>
            <p className="panel-note">
              Cost-weighted return = calculable realized P&L / the same sales’
              matched costs ({money(data.summary.matched_cost)}). Capital may be
              reused between trades. Percentages are never added. These are sale
              statistics, not account return; unrealized P&L is shown separately
              in Holdings & valuation.
            </p>
          </section>
          <section className="panel" aria-label="Cumulative realized curve">
            <div className="section-heading">
              <h2>Cumulative realized P&L</h2>
              <span className="badge">SELL trade date · {currency}</span>
            </div>
            {data.curve.length ? (
              <>
                <Curve points={data.curve} currency={currency} />
                <div className="table-scroll">
                  <table aria-label="Daily cumulative realized P&L">
                    <thead>
                      <tr>
                        <th>SELL trade date</th>
                        <th>Calculable sales</th>
                        <th>Daily realized P&L</th>
                        <th>Cumulative realized P&L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.curve.map((p) => (
                        <tr key={p.date}>
                          <th scope="row">{p.date}</th>
                          <td>{p.sample_count}</td>
                          <td>{money(p.daily_pnl)}</td>
                          <td>{money(p.cumulative_pnl)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="analysis-note">
                No calculable sales. Cumulative realized P&L: N/A.
              </p>
            )}
            <p className="panel-note">
              Starts at zero for the selected results; the final point equals
              this selection’s realized P&L. Income and charges are separate.
              This curve is not account equity.
            </p>
          </section>
          {grouped("By daily activity", data.by_activity, true)}
          <p className="analysis-note">
            Original BUY + SELL count includes all active executions across
            securities in {currency}, by their original market trade date.
            Unknown amounts still count. Opening positions, IPO allocations,
            company actions, income and charges do not count. Date bounds limit
            the displayed days; security, SELL strategy and estimate filters
            only limit sale results. Calculable / sales shows selected
            whole-sale completeness. These groups describe recorded activity and
            outcomes; they do not establish cause or personality.
          </p>
          {grouped("By holding duration", data.by_duration)}
          <p className="analysis-note">
            Quantity-weighted natural days between original market trade dates.
            Any unknown or inconsistent actual acquisition date makes the whole
            sale Unknown; opening observation dates are never substituted.
            Groups use unrounded duration. Descriptive sale statistics only.
          </p>
          {grouped("By security", data.by_security)}
          {grouped("By SELL strategy", data.by_strategy)}
          <section className="panel" aria-label="Selected sale audit">
            <div className="section-heading">
              <h2>Selected sales</h2>
              <span className="badge">Complete, unknown and excluded</span>
            </div>
            <div className="table-scroll">
              <table aria-label="Selected sale audit">
                <thead>
                  <tr>
                    <th>Sale</th>
                    <th>SELL strategy</th>
                    <th>Daily activity</th>
                    <th>Holding duration</th>
                    <th>Coverage</th>
                    <th>Matched cost</th>
                    <th>Net proceeds</th>
                    <th>Realized P&L</th>
                    <th>Known details</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sales.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">
                        {s.reference || s.code}
                        <span className="security-name">
                          {s.code} · {s.trade_date} · {decimal(s.quantity, 4)}{" "}
                          units
                        </span>
                      </th>
                      <td>{s.strategy_group}</td>
                      <td>
                        {s.daily_activity_count} executions · {s.activity_group}
                      </td>
                      <td>
                        {s.duration_days === null
                          ? "Unknown"
                          : `${value(s.duration_days)} days · ${s.duration_group}`}
                        {s.duration_reason && (
                          <span className="security-name">
                            {s.duration_reason}
                          </span>
                        )}
                      </td>
                      <td>
                        {s.included ? "Included" : s.reasons.join("; ")}
                        {s.estimated && (
                          <span className="security-name">
                            Estimated · whole sale
                          </span>
                        )}
                        {s.suspension && <p>{s.suspension.reason}</p>}
                      </td>
                      <td>{money(s.matched_cost)}</td>
                      <td>{money(s.net_proceeds)}</td>
                      <td>{money(s.realized_pnl)}</td>
                      <td>
                        <details>
                          <summary>
                            Source amounts & FIFO matches ({s.matches.length})
                          </summary>
                          <p>
                            Recorded effective proceeds:{" "}
                            {money(s.recorded_net_proceeds)}
                            {s.suspension
                              ? " · recorded fact only; calculation suspended"
                              : ""}
                          </p>
                          {s.matches.map((m, i) => (
                            <p key={i}>
                              {m.reference || "Acquisition"} ·{" "}
                              {decimal(m.quantity, 4)} units · cost{" "}
                              {money(m.cost)}
                              {m.estimated ? " · Estimated" : ""}
                            </p>
                          ))}
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.sales.length && (
                <p className="analysis-note">No selected sales.</p>
              )}
            </div>
          </section>
          <section
            className="panel"
            aria-label="Independent income and charges"
          >
            <div className="section-heading">
              <h2>Independent income & charges</h2>
              <span className="badge">Separate from sale results</span>
            </div>
            <div className="analysis-note">
              <p>
                Income: {money(data.independent.income_amount.amount)} (
                {data.independent.income_amount.known_count} /{" "}
                {data.independent.count} known). Charges:{" "}
                {money(data.independent.charge_amount.amount)} (
                {data.independent.charge_amount.known_count} /{" "}
                {data.independent.count} known).
              </p>
              <p>
                Current currency and date selection only; security, strategy and
                estimate filters apply to sales. Undated records excluded by a
                date filter: {data.independent.undated_excluded}. Missing
                amounts remain unknown. Settlement fees are already included in
                sale results and are not deducted again.
              </p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
function Curve({ points, currency }: { points: Point[]; currency: string }) {
  const values = points.map((p) => Number(p.cumulative_pnl)),
    min = Math.min(0, ...values),
    max = Math.max(0, ...values),
    range = max - min || 1;
  const first = Date.parse(points[0].date),
    last = Date.parse(points.at(-1)!.date),
    span = last - first || 1;
  const x = (p: Point) => 60 + ((Date.parse(p.date) - first) / span) * 820,
    y = (v: number) => 180 - ((v - min) / range) * 140;
  return (
    <figure className="realized-curve">
      <svg
        viewBox="0 0 940 225"
        role="img"
        aria-label={`Cumulative realized P&L chart in ${currency}`}
      >
        <title>Cumulative realized P&L by SELL trade date</title>
        <desc>
          Exact daily amounts and sample counts are available in the adjacent
          table. Only calculable selected sales are included.
        </desc>
        <line
          x1="60"
          x2="880"
          y1={y(0)}
          y2={y(0)}
          stroke="#b6c8bd"
          strokeDasharray="4 4"
        />
        <polyline
          points={points.map((p, i) => `${x(p)},${y(values[i])}`).join(" ")}
          fill="none"
          stroke="#24634c"
          strokeWidth="3"
        />
        {points.map((p, i) => (
          <circle key={p.date} cx={x(p)} cy={y(values[i])} r="4" fill="#24634c">
            <title>
              {p.date}: {currency} {value(p.cumulative_pnl)}
            </title>
          </circle>
        ))}
        <text x="60" y="211">
          {points[0].date}
        </text>
        <text x="880" y="211" textAnchor="end">
          {points.at(-1)!.date}
        </text>
        <text x="60" y="22">
          {currency}{" "}
          {value(
            values.some((v) => v > 0)
              ? points[values.indexOf(max)].cumulative_pnl
              : "0",
          )}
        </text>
        <text x="880" y="22" textAnchor="end">
          Final: {currency} {value(points.at(-1)!.cumulative_pnl)}
        </text>
      </svg>
      <figcaption>
        Daily cumulative realized P&L · selected calculable sales
      </figcaption>
    </figure>
  );
}
