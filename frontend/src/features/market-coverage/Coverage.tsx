import { useEffect, useState, type FormEvent } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";
import "./coverage.css";
type Evidence = {
  id: string;
  category: string;
  category_url: string;
  source_url: string;
  evidence: string;
  recorded_at: string;
};
type Gap = {
  key: string;
  reason: string;
  start: string | null;
  end: string | null;
  evidence_hash: string;
};
type Source = {
  id: string;
  retrieved_at: string;
  start_date: string;
  end_date: string;
  source_url: string;
  response_sha256: string;
  calendar_version: string;
};
type Item = {
  symbol: {
    id: string;
    code: string;
    name: string;
    market: string;
    currency: string;
  };
  position: { quantity: string | null } | null;
  historical: boolean;
  status: string;
  verification: {
    id: string;
    provider_symbol: string;
    status: string;
    listing_status: string;
    calendar_id: string;
    evidence: string;
  } | null;
  listing: { id: string; listing_date: string; evidence: string } | null;
  evidence: Evidence | null;
  start: string;
  end: string | null;
  expected_sessions: string[];
  usable_dates: string[];
  fetch: Source | null;
  observation: {
    id: string;
    price: string;
    valuation_date: string;
    recorded_at: string;
    source_url: string;
    response_sha256: string;
    verification_id: string;
  } | null;
  freshness: {
    status: string;
    expected_session: string | null;
    reason: string;
  };
  attempts: Record<
    string,
    { id: string; status: string; reason: string; attempted_at: string } | null
  >;
  gaps: Gap[];
  calendar_version: string;
};
type Report = {
  id?: string;
  recorded_at: string;
  status: string;
  items: Item[];
  fingerprint: string;
};
type Decision = {
  id: string;
  symbol_id: string;
  gap_key: string;
  decision: string;
  explanation: string;
  recorded_at: string;
};
type Data = {
  current: Report;
  report: Report | null;
  reports: { id: string; recorded_at: string }[];
  decisions: Decision[];
  stale: string[];
};
const categories: Record<string, string> = {
  ordinary_equity: "Ordinary equity",
  ordinary_etf: "Ordinary ETF",
  leveraged_etf: "Leveraged ETF",
  inverse_etf: "Inverse ETF",
  other: "Other instrument",
};
const decisions: Record<string, string> = {
  pending: "Pending",
  confirmed_limitation: "Confirmed limitation",
  accepted_exception: "Accepted exception",
  remedied: "Reported remedied",
};
function EvidenceForm({
  item,
  onSave,
}: {
  item: Item;
  onSave: (body: unknown) => Promise<void>;
}) {
  const [form, setForm] = useState({
    category: "ordinary_equity",
    category_url: "",
    source_url: "",
    evidence: "",
    raw_verified: false,
  });
  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSave(form);
  }
  return (
    <details>
      <summary>Record category and source evidence</summary>
      <form onSubmit={submit}>
        <label>
          Instrument category
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {Object.entries(categories).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Category primary source URL
          <input
            required
            value={form.category_url}
            onChange={(e) => setForm({ ...form, category_url: e.target.value })}
          />
        </label>
        <label>
          Source terms and entitlement URL
          <input
            required
            value={form.source_url}
            onChange={(e) => setForm({ ...form, source_url: e.target.value })}
          />
        </label>
        <label>
          Source access and raw basis evidence
          <textarea
            required
            minLength={10}
            value={form.evidence}
            onChange={(e) => setForm({ ...form, evidence: e.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            required
            checked={form.raw_verified}
            onChange={(e) =>
              setForm({ ...form, raw_verified: e.target.checked })
            }
          />
          Raw as-traded OHLC and regular close basis verified
        </label>
        <p>
          Record checked terms, access and exact instrument evidence for{" "}
          {item.verification?.provider_symbol || "the verified mapping"}. Public
          URLs only. This records evidence without requesting data.
        </p>
        <button>Save coverage evidence</button>
      </form>
    </details>
  );
}
function GapDecision({
  gap,
  history,
  save,
}: {
  gap: Gap;
  history: Decision[];
  save: ((body: unknown) => Promise<void>) | null;
}) {
  const [choice, setChoice] = useState("pending"),
    [explanation, setExplanation] = useState("");
  return (
    <section className="coverage-gap" aria-label={`Gap ${gap.key}`}>
      <p>
        <strong>
          {gap.start ? `${gap.start} · ` : ""}
          {gap.reason}
        </strong>
        {gap.end && gap.end !== gap.start ? ` → ${gap.end}` : ""}
      </p>
      <details>
        <summary>Exact gap evidence</summary>
        <p>Evidence revision {gap.evidence_hash}</p>
        <p>
          Scope {gap.start || "This item"} →{" "}
          {gap.end || "This evidence revision"}
        </p>
      </details>
      {history.map((d) => (
        <p key={d.id}>
          {decisions[d.decision]} · {d.recorded_at} · {d.explanation} · Decision{" "}
          {d.id}
        </p>
      ))}
      {save && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save({ gap_key: gap.key, decision: choice, explanation });
          }}
        >
          <label>
            Gap decision
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              {Object.entries(decisions).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Decision explanation
            <textarea
              required
              minLength={10}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
            />
          </label>
          <button>Record gap decision</button>
        </form>
      )}
    </section>
  );
}
export function Coverage({ revision }: FeatureProps) {
  const [data, setData] = useState<Data | null>(null),
    [selected, setSelected] = useState(""),
    [search, setSearch] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load(id = "") {
    try {
      setData(
        await request<Data>(
          `/market/coverage${id ? `?report_id=${encodeURIComponent(id)}` : ""}`,
        ),
      );
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void load(selected);
  }, [revision, selected]);
  async function mutate(path: string, body: unknown) {
    setBusy(true);
    try {
      const d = await request<Data>(path, body);
      setData(d);
      setSelected(d.report?.id || "");
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const report = data?.report || data?.current;
  return (
    <section aria-label="Market coverage report" className="coverage-report">
      <p className="eyebrow">MARKET EVIDENCE</p>
      <h1>Market coverage</h1>
      <p>
        All local current positions and active historical BUY / SELL securities,
        across both currencies. Local reporting sends no provider requests.
      </p>
      <p>
        Actual provider acceptance pending. A local journal report does not
        establish the accepted full real universe or actual source coverage.
        Controlled regressions and actual source verification are separate.
      </p>
      <p>
        Manual valuation remains available in Holdings & valuation; manual
        prices do not satisfy provider coverage.
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        disabled={busy}
        onClick={() => void mutate("/market/coverage/reports", {})}
      >
        Save dated report
      </button>
      <button disabled={busy} onClick={() => void load(selected)}>
        Recheck retained evidence
      </button>
      <label>
        Saved report
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Current retained evidence</option>
          {data?.reports.map((r) => (
            <option key={r.id} value={r.id}>
              {r.recorded_at} · {r.id}
            </option>
          ))}
        </select>
      </label>
      {report && (
        <>
          <h2>{report.status}</h2>
          <p>
            {report.items.length} securities · HKD and USD ·{" "}
            {report.recorded_at}
          </p>
          {selected && (
            <>
              <p>
                Dated conclusion retained · Report {selected} · Evidence hash{" "}
                {report.fingerprint}
              </p>
              {!!data?.stale.length && (
                <p role="status">
                  Saved report is stale: {data.stale.join("; ")}. Its original
                  dated conclusion is unchanged. Decisions apply only to this
                  saved gap and evidence revision.
                </p>
              )}
            </>
          )}
          {!report.items.length && <p>No local securities to verify</p>}
          <p>
            Disclosed exceptions and reported remedies do not turn partial
            coverage into complete evidence. Save a new report after checking
            new data.
          </p>
          <label>
            Coverage search
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {report.items
            .filter((i) =>
              `${i.symbol.code} ${i.symbol.name}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            )
            .map((i) => (
              <article
                key={i.symbol.id}
                aria-label={`Coverage ${i.symbol.code}`}
              >
                <h2>
                  {i.symbol.code} · {i.symbol.name}
                </h2>
                <p>
                  {i.symbol.market} · {i.symbol.currency} ·{" "}
                  {i.position
                    ? `Current position · Quantity ${i.position.quantity ?? "unresolved"} · `
                    : ""}
                  {i.historical
                    ? "Historical executions"
                    : "Current acquisition only"}
                </p>
                <p>{i.status}</p>
                <p>
                  {i.verification
                    ? `${i.verification.status} · ${i.verification.provider_symbol} · Listing ${i.verification.listing_status} · ${i.verification.calendar_id}`
                    : "Identity unresolved · Unmapped"}
                </p>
                <p>
                  {i.evidence
                    ? categories[i.evidence.category]
                    : "Category unknown"}
                </p>
                {i.evidence && (
                  <details>
                    <summary>Category and source evidence</summary>
                    <p>{i.evidence.evidence}</p>
                    <p>
                      Category{" "}
                      <a href={i.evidence.category_url}>
                        {i.evidence.category_url}
                      </a>
                    </p>
                    <p>
                      Terms / access{" "}
                      <a href={i.evidence.source_url}>
                        {i.evidence.source_url}
                      </a>
                    </p>
                    <p>
                      Evidence {i.evidence.id} · {i.evidence.recorded_at}
                    </p>
                  </details>
                )}
                <p>
                  {i.listing
                    ? `Official listing ${i.listing.listing_date} · ${i.listing.evidence}`
                    : "Listing date unknown; first provider bar does not establish listing date"}
                </p>
                <h3>Current regular close</h3>
                {i.position ? (
                  <>
                    <p>
                      {i.freshness.status} · required after 60-minute grace{" "}
                      {i.freshness.expected_session || "Unknown"} ·{" "}
                      {i.freshness.reason}
                    </p>
                    {i.observation ? (
                      <p>
                        Retained close {i.observation.price} ·{" "}
                        {i.observation.valuation_date} · Retrieved{" "}
                        {i.observation.recorded_at} ·{" "}
                        {i.observation.verification_id === i.verification?.id
                          ? "Matches mapping"
                          : "Old mapping evidence"}
                      </p>
                    ) : (
                      <p>
                        No provider close; manual valuation does not establish
                        coverage
                      </p>
                    )}
                  </>
                ) : (
                  <p>Not required: no current position</p>
                )}
                <h3>Historical raw daily candles</h3>
                {i.historical ? (
                  <>
                    <p>
                      {i.usable_dates.length} / {i.expected_sessions.length}{" "}
                      usable required sessions
                    </p>
                    <p>
                      Required start {i.start} · first session{" "}
                      {i.expected_sessions[0] || "Unknown"} · completed end{" "}
                      {i.end || "Unknown"}
                    </p>
                    <p>
                      Actual usable {i.usable_dates[0] || "None"} →{" "}
                      {i.usable_dates.at(-1) || "None"}
                    </p>
                    <p>
                      Raw as-traded OHLC; adjusted reference cannot substitute.
                      Ambiguous OHLC excluded.
                    </p>
                  </>
                ) : (
                  <p>Not required: no active historical BUY / SELL</p>
                )}
                <p>Calendar {i.calendar_version}</p>
                {i.fetch && (
                  <details open>
                    <summary>Retained retrieval evidence</summary>
                    <p>
                      Retrieval {i.fetch.id} · Requested {i.fetch.start_date} →{" "}
                      {i.fetch.end_date} · Retrieved {i.fetch.retrieved_at}
                    </p>
                    <p>
                      Source {i.fetch.source_url} · SHA256{" "}
                      {i.fetch.response_sha256}
                    </p>
                  </details>
                )}
                {i.observation && (
                  <details>
                    <summary>Retained close evidence</summary>
                    <p>
                      Observation {i.observation.id} · Source{" "}
                      {i.observation.source_url} · SHA256{" "}
                      {i.observation.response_sha256}
                    </p>
                  </details>
                )}
                {Object.entries(i.attempts).map(([purpose, a]) => (
                  <p key={purpose}>
                    Latest {purpose} attempt:{" "}
                    {a
                      ? `${a.status} · ${a.attempted_at} · ${a.reason} · ${a.id}`
                      : "Not attempted"}
                  </p>
                ))}
                <p>
                  <a
                    href={`#symbols?currency=${i.symbol.currency}&symbol=${i.symbol.id}`}
                  >
                    View security history and source audit
                  </a>{" "}
                  · <span>Use Holdings & valuation for manual prices</span>
                </p>
                {!selected && (
                  <EvidenceForm
                    item={i}
                    onSave={(body) =>
                      mutate(`/market/coverage/evidence/${i.symbol.id}`, body)
                    }
                  />
                )}
                <details open={i.gaps.length < 10}>
                  <summary>Unresolved coverage gaps · {i.gaps.length}</summary>
                  {i.gaps.map((g) => (
                    <GapDecision
                      key={`${selected}:${i.symbol.id}:${g.key}`}
                      gap={g}
                      history={
                        data?.decisions.filter(
                          (d) =>
                            d.symbol_id === i.symbol.id && d.gap_key === g.key,
                        ) || []
                      }
                      save={
                        selected
                          ? (body) =>
                              mutate(
                                `/market/coverage/reports/${selected}/decisions`,
                                { ...(body as object), symbol_id: i.symbol.id },
                              )
                          : null
                      }
                    />
                  ))}
                </details>
                {!selected && !!i.gaps.length && (
                  <p>
                    Save dated report to record a decision bound to an exact
                    gap.
                  </p>
                )}
              </article>
            ))}
        </>
      )}
    </section>
  );
}
