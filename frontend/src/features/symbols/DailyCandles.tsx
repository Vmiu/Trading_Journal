import { useEffect, useState, type FormEvent } from "react";
import { decimal, request } from "../../api";
import type { Execution, Sale } from "./Symbols";
import "./candles.css";

type Bar = {
  id: string;
  trade_date: string;
  open: string;
  high: string;
  low: string;
  close: string;
  adjusted_close: string | null;
  regular_close_at: string;
  source_record_json: string;
  quality_warning: string;
};
type Fetch = {
  id: string;
  provider_symbol: string;
  matches_mapping: boolean;
  start_date: string;
  end_date: string;
  retrieved_at: string;
  source_url: string;
  response_sha256: string;
  calendar_id: string;
  calendar_version: string;
  candles: Bar[];
  issues: { date: string | null; reason: string }[];
};
type Data = {
  verification: {
    provider_symbol: string;
    calendar_id: string;
    listing_status: string;
    status: string;
    evidence: string;
  } | null;
  listing: { listing_date: string; evidence: string } | null;
  configured: boolean;
  reason: string | null;
  start: string;
  end: string | null;
  expected_sessions: string[];
  fetches: Fetch[];
  attempt: { status: string; reason: string; attempted_at: string } | null;
  company_actions: {
    effective_date: string | null;
    details: string;
    source: string;
  }[];
};
const dayValue = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86400000;
export function DailyCandles({
  symbolId,
  market,
  executions,
  sales,
  currency,
}: {
  symbolId: string;
  market: string;
  executions: Execution[];
  sales: Sale[];
  currency: string;
}) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState(""),
    [expanded, setExpanded] = useState<string[]>([]);
  const [mapping, setMapping] = useState({
    provider_symbol: "",
    calendar_id: market === "HK" ? "XHKG" : "XNYS",
    listing_status: "normal",
    evidence: "",
    confirmed: false,
  });
  const [listing, setListing] = useState({
    listing_date: "",
    evidence: "",
    confirmed: false,
  });
  useEffect(() => {
    let active = true;
    setData(null);
    setSelected("");
    setExpanded([]);
    setError("");
    request<Data>(`/market/candles/${symbolId}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [symbolId, retry]);
  async function mutate(path: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      const value = await request<Data>(path, body, 30000);
      setData(value);
      setSelected("");
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Daily history could not be saved. Retained history remains available.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveMapping(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request(`/market/mappings/${symbolId}`, mapping);
      setData(await request<Data>(`/market/candles/${symbolId}`));
      setSelected("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Mapping could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  const fetch =
    data?.fetches.find((f) => f.id === selected) ||
    data?.fetches.find((f) => f.matches_mapping) ||
    data?.fetches[0];
  const sourceBars = fetch?.candles || [];
  const bars = sourceBars.filter((b) => !b.quality_warning);
  const ambiguous = sourceBars.length - bars.length;
  const barDates = new Set(bars.map((b) => b.trade_date));
  const missing =
    data?.expected_sessions.filter(
      (d) => !fetch?.matches_mapping || !barDates.has(d),
    ) || [];
  const executionDays = [
    ...new Set(executions.map((e) => e.trade_date)),
  ].sort();
  const allDays = [
    ...new Set([
      ...bars.map((b) => b.trade_date),
      ...executionDays,
      ...(data?.expected_sessions || []),
    ]),
  ].sort();
  const first = allDays[0] || data?.start || "2025-03-01",
    last = allDays.at(-1) || first;
  const span = Math.max(1, dayValue(last) - dayValue(first)),
    width = Math.max(850, span * 18 + 90);
  const x = (day: string) =>
    50 + ((dayValue(day) - dayValue(first)) * (width - 90)) / span;
  // Binary floats affect SVG coordinates only. Exact source decimal strings remain in the audit and accounting stays local.
  const values = bars.flatMap((b) => [
    Number(b.open),
    Number(b.high),
    Number(b.low),
    Number(b.close),
  ]);
  const low = Math.min(...values),
    high = Math.max(...values),
    range = high - low || 1;
  const y = (value: string) => 50 + ((high - Number(value)) * 200) / range;
  function toggle(day: string) {
    setExpanded((v) =>
      v.includes(day) ? v.filter((d) => d !== day) : [...v, day],
    );
  }
  return (
    <section className="daily-candles" aria-label="Daily candles">
      <div className="section-heading">
        <h3>Daily candles · {currency}</h3>
        <button
          disabled={busy || !data}
          onClick={() => mutate(`/market/candles/${symbolId}/refresh`, {})}
        >
          {busy ? "Fetching daily history…" : "Fetch daily candles"}
        </button>
      </div>
      <p>
        Raw OHLC · unadjusted, as traded. Adjusted close is a separate
        split/dividend-adjusted reference, never an OHLC substitute. Corporate
        actions can create raw price jumps; provider field eligibility and
        historical execution prices may differ. Executions and FIFO are never
        rewritten.
      </p>
      <p>
        Only the verified public identifier and the common historical range
        leave this computer. Execution dates, quantities, references and account
        records stay local. Checked calendars: 2025–2026; HK conservative
        auction terminal 16:10 / half-day 12:10.
      </p>
      {error && (
        <p role="alert" className="alert">
          {error}{" "}
          <button onClick={() => setRetry((r) => r + 1)}>
            Reload saved daily history
          </button>
        </p>
      )}
      {!data && !error && <p>Loading saved daily history…</p>}
      {data && (
        <>
          <p>
            <strong>
              {data.verification?.status === "verified"
                ? `Verified · ${data.verification.provider_symbol}`
                : "Unmapped"}
            </strong>
            {data.verification &&
              ` · ${data.verification.calendar_id} · ${data.verification.listing_status}`}
          </p>
          {data.reason && (
            <p className="alert">
              {data.reason} The execution table remains available.
            </p>
          )}
          {!data.configured && (
            <p className="alert">
              EODHD is not configured. A backend API key and appropriate history
              entitlement are required. Actual provider coverage is unverified.
            </p>
          )}
          <details>
            <summary>Verify daily mapping</summary>
            <p>
              Check the exact public code, exchange, currency, provider
              correspondence and normal listing in primary sources. A matching
              name is insufficient. This also updates the shared close mapping.
            </p>
            {data.verification && (
              <p>Stored mapping evidence: {data.verification.evidence}</p>
            )}
            <form onSubmit={saveMapping}>
              <div className="form-grid">
                <label>
                  Daily provider symbol
                  <input
                    required
                    value={mapping.provider_symbol}
                    onChange={(e) =>
                      setMapping({
                        ...mapping,
                        provider_symbol: e.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Daily exchange calendar
                  <select
                    value={mapping.calendar_id}
                    onChange={(e) =>
                      setMapping({ ...mapping, calendar_id: e.target.value })
                    }
                  >
                    <option value="XHKG">Hong Kong · XHKG</option>
                    <option value="XNYS">NYSE · XNYS</option>
                    <option value="XNAS">Nasdaq · XNAS</option>
                    <option value="ARCX">NYSE Arca · ARCX</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </label>
                <label>
                  Daily listing status
                  <select
                    value={mapping.listing_status}
                    onChange={(e) =>
                      setMapping({ ...mapping, listing_status: e.target.value })
                    }
                  >
                    <option value="normal">Normal</option>
                    <option value="delisted">Delisted</option>
                    <option value="suspended">Suspended</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </label>
                <label className="wide">
                  Daily identity evidence
                  <textarea
                    required
                    minLength={10}
                    maxLength={4000}
                    value={mapping.evidence}
                    onChange={(e) =>
                      setMapping({ ...mapping, evidence: e.target.value })
                    }
                  />
                </label>
              </div>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  required
                  checked={mapping.confirmed}
                  onChange={(e) =>
                    setMapping({ ...mapping, confirmed: e.target.checked })
                  }
                />
                I checked the exact daily security identity
              </label>
              <button disabled={busy}>Save daily mapping</button>
            </form>
          </details>
          <p>
            Required range: {data.start} →{" "}
            {data.end || "No verified completed session"}.{" "}
            {data.listing
              ? `Official listing date: ${data.listing.listing_date}. ${data.listing.evidence}`
              : "Listing date unknown: no late-listing exemption. The provider's first bar is not listing evidence."}{" "}
            Weekends and full holidays require no candle.
          </p>
          <details>
            <summary>Record official listing date</summary>
            <p>
              Use public primary listing evidence. Never infer the listing date
              from provider firstTradeDate or the first returned candle. New
              mapping verification requires new listing evidence.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                mutate(`/market/candles/${symbolId}/listing`, listing);
              }}
            >
              <div className="form-grid">
                <label>
                  Official listing date
                  <input
                    type="date"
                    required
                    value={listing.listing_date}
                    onChange={(e) =>
                      setListing({ ...listing, listing_date: e.target.value })
                    }
                  />
                </label>
                <label>
                  Official listing evidence
                  <textarea
                    required
                    minLength={10}
                    maxLength={4000}
                    value={listing.evidence}
                    onChange={(e) =>
                      setListing({ ...listing, evidence: e.target.value })
                    }
                  />
                </label>
              </div>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  required
                  checked={listing.confirmed}
                  onChange={(e) =>
                    setListing({ ...listing, confirmed: e.target.checked })
                  }
                />
                I checked the official listing date in a primary source
              </label>
              <button disabled={busy}>Save listing evidence</button>
            </form>
          </details>
          {data.attempt && (
            <p className={data.attempt.status === "success" ? "" : "alert"}>
              Last daily fetch: {data.attempt.status} ·{" "}
              {data.attempt.attempted_at} · {data.attempt.reason}
            </p>
          )}
          {data.company_actions.map((a, i) => (
            <p className="alert" key={i}>
              Company action boundary · {a.effective_date || "Date unknown"} ·{" "}
              {a.details} · {a.source}. Its effect on raw history is
              unexplained; no adjustment or execution rewrite is applied.
            </p>
          ))}
          {data.fetches.length > 0 && (
            <label>
              History retrieval
              <select
                value={fetch?.id || ""}
                onChange={(e) => setSelected(e.target.value)}
              >
                {data.fetches.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.retrieved_at} · {f.provider_symbol} · {f.candles.length}{" "}
                    candles{f.matches_mapping ? "" : " · earlier mapping"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>
            <strong>
              {
                bars.filter(
                  (b) =>
                    fetch?.matches_mapping &&
                    data.expected_sessions.includes(b.trade_date),
                ).length
              }{" "}
              / {data.expected_sessions.length} expected sessions
            </strong>{" "}
            with usable raw OHLC. {missing.length} missing. This local calendar
            comparison does not establish actual provider coverage or
            entitlement.
          </p>
          {ambiguous > 0 && (
            <p className="alert">
              {ambiguous} ambiguous source{" "}
              {ambiguous === 1 ? "bar excluded" : "bars excluded"} from candles
              and coverage. Exact source fields remain in the audit; differing
              field eligibility may explain an OHLC range conflict. No repair or
              guessed cause is applied.
            </p>
          )}
          {fetch && !fetch.matches_mapping && (
            <p className="alert">
              Retained history belongs to an earlier mapping. It does not
              establish coverage for the current identity.
            </p>
          )}
          {fetch && (
            <p>
              Retrieved: {fetch.retrieved_at} · EODHD {fetch.provider_symbol} ·
              raw unadjusted · regular daily session. Saved range{" "}
              {fetch.start_date} → {fetch.end_date}.
            </p>
          )}
          {missing.length > 0 && (
            <details>
              <summary>
                Missing completed-session candles · {missing.length}
              </summary>
              <p>{missing.join(" · ")}</p>
              <p>
                Missing rows, listing uncertainty, entitlement or source gaps
                require investigation; no filling or date snapping is applied.
              </p>
            </details>
          )}
          {fetch?.issues.length !== 0 && fetch?.issues && (
            <details>
              <summary>
                Retrieval gaps and ignored rows · {fetch.issues.length}
              </summary>
              {fetch.issues.map((i, n) => (
                <p key={n}>
                  {i.date || "Provider response"} · {i.reason}
                </p>
              ))}
            </details>
          )}
        </>
      )}
      {bars.length > 0 ? (
        <div
          className="candle-scroll"
          tabIndex={0}
          aria-label="Scrollable daily timeline"
        >
          <svg
            role="img"
            aria-label="Daily raw OHLC chart"
            width={width}
            height={345}
            viewBox={`0 0 ${width} 345`}
          >
            <text x={5} y={25}>
              {decimal(high.toFixed(8), 4)}
            </text>
            <text x={5} y={280}>
              {decimal(low.toFixed(8), 4)}
            </text>
            <line x1={45} x2={width - 20} y1={270} y2={270} stroke="#82918d" />
            {bars.map((b) => (
              <g
                key={b.id}
                className={
                  Number(b.close) >= Number(b.open)
                    ? "candle-up"
                    : "candle-down"
                }
              >
                <title>
                  {b.trade_date} · O {b.open} H {b.high} L {b.low} C {b.close}
                  {b.quality_warning ? ` · ${b.quality_warning}` : ""}
                </title>
                <line
                  x1={x(b.trade_date)}
                  x2={x(b.trade_date)}
                  y1={y(b.high)}
                  y2={y(b.low)}
                />
                <rect
                  x={x(b.trade_date) - 5}
                  width={10}
                  y={Math.min(y(b.open), y(b.close))}
                  height={Math.max(2, Math.abs(y(b.close) - y(b.open)))}
                />
                {b.quality_warning && (
                  <text x={x(b.trade_date) - 3} y={35}>
                    !
                  </text>
                )}
              </g>
            ))}
            {allDays
              .filter(
                (d, i) =>
                  allDays.length < 12 ||
                  i === 0 ||
                  i === allDays.length - 1 ||
                  d.endsWith("-01"),
              )
              .map((d) => (
                <text key={d} x={x(d)} y={335} textAnchor="middle">
                  {d}
                </text>
              ))}
            {executionDays.map((d) => (
              <g
                key={d}
                role="button"
                tabIndex={0}
                aria-label={`Chart executions ${d}`}
                onClick={() => toggle(d)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggle(d);
                  }
                }}
              >
                <rect
                  x={x(d) - 12}
                  y={288}
                  width={24}
                  height={24}
                  rx={4}
                  fill={barDates.has(d) ? "#1d6258" : "#974b24"}
                />
                <text x={x(d)} y={305} textAnchor="middle" fill="white">
                  {executions.filter((e) => e.trade_date === d).length}
                </text>
                <title>
                  {d} · date-level execution markers
                  {barDates.has(d) ? "" : " · no candle on this date"}
                </title>
              </g>
            ))}
          </svg>
        </div>
      ) : (
        <p>No retained daily candles. Executions remain available below.</p>
      )}
      <p>
        Date-level execution markers use original trade dates only, including
        dates without a candle. Counts expand every BUY / SELL; marker placement
        implies no minute, sequence or price precision. Scroll the timeline to
        see the full saved range.
      </p>
      <div className="execution-days">
        {executionDays.map((day) => (
          <div key={day}>
            <button
              className="quiet"
              aria-expanded={expanded.includes(day)}
              onClick={() => toggle(day)}
            >{`Executions on ${day} · ${executions.filter((e) => e.trade_date === day).length}`}</button>
            {!barDates.has(day) && (
              <span className="badge">No candle on original trade date</span>
            )}
            {expanded.includes(day) && (
              <section aria-label={`Executions on ${day}`}>
                {executions
                  .filter((e) => e.trade_date === day)
                  .map((e) => {
                    const sale = sales.find((s) => s.id === e.id);
                    return (
                      <article key={e.id}>
                        <a
                          href={`#symbols?${new URLSearchParams({ currency, execution: e.id })}`}
                        >
                          {e.side} · {e.reference || "No reference"}
                        </a>
                        <p>
                          Quantity {e.quantity} · Execution price{" "}
                          {e.price === null ? "Unknown" : e.price} ·{" "}
                          {e.trade_date} ·{" "}
                          {e.trade_time
                            ? `Recorded time ${e.trade_time} ${e.timezone || "Zone unknown"} · chart remains date-level`
                            : "Date only · time not recorded"}
                        </p>
                        {e.side === "SELL" && (
                          <p>
                            Net proceeds {decimal(sale?.net_proceeds ?? null)} ·
                            Matched cost {decimal(sale?.matched_cost ?? null)} ·
                            Realized P&amp;L{" "}
                            {decimal(sale?.realized_pnl ?? null)} ·{" "}
                            {sale?.suspension
                              ? `Suspended: ${sale.suspension.reason}`
                              : sale?.exclusion_reason ||
                                "Authoritative FIFO Sale Result"}
                            {sale?.estimated ? " · Estimated" : ""}
                          </p>
                        )}
                      </article>
                    );
                  })}
              </section>
            )}
          </div>
        ))}
      </div>
      {fetch && (
        <details>
          <summary>Stored candle audit</summary>
          <p>
            {fetch.source_url} · Response SHA-256 {fetch.response_sha256}
          </p>
          <p>
            {fetch.calendar_id} · {fetch.calendar_version} · Retrieval{" "}
            {fetch.id}
          </p>
          <div className="table-scroll">
            <table
              className="daily-audit"
              aria-label="Stored raw daily candles"
            >
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Open</th>
                  <th>High</th>
                  <th>Low</th>
                  <th>Raw close</th>
                  <th>Adjusted close (reference only)</th>
                  <th>Regular close / quality</th>
                </tr>
              </thead>
              <tbody>
                {sourceBars.map((b) => (
                  <tr key={b.id}>
                    <td>{b.trade_date}</td>
                    <td>{b.open}</td>
                    <td>{b.high}</td>
                    <td>{b.low}</td>
                    <td>{b.close}</td>
                    <td>{b.adjusted_close || "Unavailable"}</td>
                    <td>
                      {b.regular_close_at} {b.quality_warning}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Only these validated source price/date fields are retained, with
            exact decimals, retrieval time and response hash. Arbitrary provider
            fields and credentials are discarded. No source values are widened
            or repaired.
          </p>
        </details>
      )}
    </section>
  );
}
