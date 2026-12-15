import { useEffect, useState, type FormEvent } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";

type Verification = {
  id: string;
  provider_symbol: string;
  calendar_id: string;
  listing_status: string;
  evidence: string;
  verified_at: string;
  status: string;
  identity_json: string;
};
type Quote = {
  id: string;
  code: string;
  name: string;
  market: string;
  currency: string;
  suspended: boolean;
  verification: Verification | null;
  observation_matches_mapping: boolean;
  observation: {
    id: string;
    price: string;
    valuation_date: string;
    retrieved_at: string;
    source: string;
    adjustment_basis: string;
    calendar_id: string;
    calendar_version: string;
    regular_close_at: string;
    session_scope: string;
    source_url: string;
    response_sha256: string;
    source_record_json: string;
  } | null;
  attempt: { status: string; reason: string; attempted_at: string } | null;
  freshness: {
    status: string;
    reason: string;
    expected_session: string | null;
  };
};
type Data = {
  configured: boolean;
  calendar_version: string;
  positions: Quote[];
};
export function QuoteCloses({ currency, revision, onChanged }: FeatureProps) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    provider_symbol: "",
    calendar_id: "XHKG",
    listing_status: "normal",
    evidence: "",
    confirmed: false,
  });
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    setEditing(null);
    request<Data>(`/market?currency=${currency}`)
      .then((v) => {
        if (active) setData(v);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function refresh() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const value = await request<Data>(
        "/market/refresh",
        { currency },
        180000,
      );
      setData(value);
      onChanged();
      setStatus(
        "Close refresh finished. Review each security; selected valuation bases are unchanged.",
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Close refresh failed. Stored prices remain available.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent, id: string) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request(`/market/mappings/${id}`, draft);
      setEditing(null);
      const value = await request<Data>(`/market?currency=${currency}`);
      setData(value);
      setStatus(
        "Verified mapping saved with evidence. Original security facts are retained.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Mapping could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="card quote-closes"
      aria-label="Provider completed closes"
    >
      <div className="card-heading">
        <h2>Latest completed regular closes</h2>
        <p>
          Provider observations stay separate from your selected valuation
          basis. Only verified, normally listed current positions are requested.
        </p>
        <button disabled={busy || !data?.positions.length} onClick={refresh}>
          {busy ? "Refreshing closes…" : "Refresh completed closes"}
        </button>
      </div>
      <p>
        Only public provider identifiers leave this computer. Quantities,
        transactions, holdings and account records stay local.
      </p>
      {data && !data.configured && (
        <p className="valuation-warning">
          EODHD is not configured. A local API key and appropriate data plan are
          required. Manual prices remain available.
        </p>
      )}
      <p className="quote-calendar">
        Regular-session close + 60 minutes determines staleness; weekends and
        full holidays add no expiry. Hong Kong uses the conservative auction
        terminal 16:10 / half-day 12:10. Checked calendar horizon: 2025–2026.
      </p>
      {error && <p role="alert">{error}</p>}
      {status && <p className="status">{status}</p>}
      <div className="quote-list">
        {data?.positions.map((q) => (
          <section
            className="quote-item"
            aria-label={`Close quote ${q.code}`}
            key={q.id}
          >
            <div>
              <strong>
                {q.code} · {q.name}
              </strong>
              <p>
                Original market: {q.market} · Currency: {q.currency}
              </p>
            </div>
            <p>
              {q.verification?.status === "verified"
                ? "Verified"
                : q.verification
                  ? "Needs reverification"
                  : "Unmapped"}
              {q.verification &&
                ` · EODHD ${q.verification.provider_symbol} · ${q.verification.calendar_id} · ${q.verification.listing_status}`}
              {q.suspended ? " · Quantity suspended" : ""}
            </p>
            {q.verification && (
              <details>
                <summary>Mapping verification evidence</summary>
                <p>{q.verification.evidence}</p>
                <p>Verified: {q.verification.verified_at}</p>
                <p>
                  Original identity at verification:{" "}
                  {q.verification.identity_json}
                </p>
              </details>
            )}
            <p
              className={
                q.freshness.status === "Stale" ? "valuation-warning" : ""
              }
            >
              <strong>{q.freshness.status}</strong> · {q.freshness.reason}
              {q.freshness.expected_session &&
                ` · Expected session: ${q.freshness.expected_session}`}
            </p>
            {q.observation ? (
              <>
                <p>
                  Stored provider close: {q.observation.price} ·{" "}
                  {q.observation.valuation_date}
                </p>
                <p>
                  Retrieved: {q.observation.retrieved_at} ·{" "}
                  {q.observation.source} · {q.observation.adjustment_basis} ·{" "}
                  {q.observation.session_scope}
                </p>
                {!q.observation_matches_mapping && (
                  <p className="valuation-warning">
                    Retained observation belongs to an earlier mapping. Verify
                    and refresh before relying on this identity.
                  </p>
                )}
                <details>
                  <summary>Close provenance</summary>
                  <p>{q.observation.source_url}</p>
                  <p>Regular close: {q.observation.regular_close_at}</p>
                  <p>
                    Calendar: {q.observation.calendar_id} ·{" "}
                    {q.observation.calendar_version}
                  </p>
                  <p>Response SHA-256: {q.observation.response_sha256}</p>
                  <p>
                    Retained source fields: {q.observation.source_record_json}
                  </p>
                  <p>Observation: {q.observation.id}</p>
                </details>
              </>
            ) : (
              <p>No stored provider close.</p>
            )}
            {q.attempt && (
              <p>
                Last refresh: {q.attempt.status} · {q.attempt.attempted_at} ·{" "}
                {q.attempt.reason}
              </p>
            )}
            {editing === q.id ? (
              <form onSubmit={(e) => save(e, q.id)}>
                <div className="form-grid">
                  <label>
                    Provider symbol
                    <input
                      aria-label="Provider symbol"
                      required
                      maxLength={100}
                      value={draft.provider_symbol}
                      onChange={(e) =>
                        setDraft({ ...draft, provider_symbol: e.target.value })
                      }
                    />
                    <small>
                      Exact EODHD identifier, including .HK or .US; never
                      inferred from the name.
                    </small>
                  </label>
                  <label>
                    Exchange calendar
                    <select
                      aria-label="Exchange calendar"
                      value={draft.calendar_id}
                      onChange={(e) =>
                        setDraft({ ...draft, calendar_id: e.target.value })
                      }
                    >
                      <option value="XHKG">Hong Kong · XHKG</option>
                      <option value="XNYS">NYSE · XNYS</option>
                      <option value="XNAS">Nasdaq · XNAS</option>
                      <option value="ARCX">NYSE Arca · ARCX</option>
                      <option value="unknown">Unknown calendar</option>
                    </select>
                  </label>
                  <label>
                    Listing status
                    <select
                      aria-label="Listing status"
                      value={draft.listing_status}
                      onChange={(e) =>
                        setDraft({ ...draft, listing_status: e.target.value })
                      }
                    >
                      <option value="normal">Normal listing</option>
                      <option value="suspended">Suspended</option>
                      <option value="delisted">Delisted</option>
                      <option value="unknown">Unknown</option>
                    </select>
                  </label>
                  <label className="wide">
                    Verification evidence
                    <textarea
                      aria-label="Verification evidence"
                      required
                      minLength={10}
                      maxLength={4000}
                      value={draft.evidence}
                      onChange={(e) =>
                        setDraft({ ...draft, evidence: e.target.value })
                      }
                    />
                    <small>
                      Record exact public code, exchange, currency and provider
                      correspondence, with primary source links and
                      listing-status evidence. A matching name alone is
                      insufficient.
                    </small>
                  </label>
                </div>
                <label className="quote-confirm">
                  <input
                    type="checkbox"
                    required
                    checked={draft.confirmed}
                    onChange={(e) =>
                      setDraft({ ...draft, confirmed: e.target.checked })
                    }
                  />
                  I verified this exact security and its current listing status
                </label>
                <div className="form-footer">
                  <button
                    className="quiet"
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(null)}
                  >
                    Cancel mapping
                  </button>
                  <button disabled={busy}>Save verified mapping</button>
                </div>
              </form>
            ) : (
              <button
                className="quiet"
                disabled={busy}
                onClick={() => {
                  setEditing(q.id);
                  setDraft({
                    provider_symbol: q.verification?.provider_symbol || "",
                    calendar_id:
                      q.verification?.calendar_id ||
                      (q.market === "HK" ? "XHKG" : "XNYS"),
                    listing_status: q.verification?.listing_status || "normal",
                    evidence: q.verification?.evidence || "",
                    confirmed: false,
                  });
                }}
              >
                Verify quote mapping
              </button>
            )}
          </section>
        ))}
      </div>
      {data?.positions.length === 0 && (
        <p>No current positions in this currency.</p>
      )}
    </section>
  );
}
