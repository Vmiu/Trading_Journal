import { useEffect, useState, type FormEvent } from "react";
import { request, decimal } from "../../api";
import { useHistoryChange } from "../history/History";
import type { FeatureProps } from "../types";
interface Security {
  id: string;
  code: string;
  name: string;
  market: string;
  quote_mapping: string;
}
interface Opening extends Security {
  revision: number;
  symbol_id: string;
  observation_date: string;
  quantity: string;
  proxy_price: string;
  proxy_cost: string;
  price_source_date: string;
  price_source: string;
  estimation_basis: string;
  actual_acquisition_date: string | null;
  recorded_at: string;
  reason: string;
}
export function OpeningPositions({
  currency,
  revision,
  onChanged,
}: FeatureProps) {
  const changes = useHistoryChange(onChanged);
  const [editing, setEditing] = useState<Opening | null>(null);
  const [history, setHistory] = useState<Opening[] | null>(null);
  const [facts, setFacts] = useState<Opening[]>([]);
  const [symbols, setSymbols] = useState<Security[]>([]);
  const [selected, setSelected] = useState<Security | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      request<Opening[]>(`/opening-positions?currency=${currency}`),
      request<Security[]>(`/symbols?currency=${currency}`),
    ])
      .then(([f, s]) => {
        if (active) {
          setFacts(f);
          setSymbols(s);
          setError("");
        }
      })
      .catch((e) => {
        if (active)
          setError(
            `Could not refresh opening positions. Displayed facts may be out of date. ${e.message}`,
          );
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatus("");
    setSaving(true);
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) || "");
    try {
      const record = {
        symbol: {
          code: value("code"),
          name: value("name"),
          market: selected?.market || value("market"),
          currency,
          quote_mapping: value("quote_mapping"),
        },
        observation_date: value("observation_date"),
        quantity: value("quantity"),
        proxy_price: value("proxy_price"),
        price_source_date: value("price_source_date"),
        price_source: value("price_source"),
        estimation_basis: value("estimation_basis"),
        actual_acquisition_date: value("actual_acquisition_date") || null,
      };
      if (editing) {
        if (
          !(await changes.review({
            kind: "OPENING_POSITION",
            id: editing.id,
            expected_revision: editing.revision,
            action: "corrected",
            basis: value("correction_reason"),
            record,
          }))
        )
          return;
      } else await request("/opening-positions", record);
      setShowForm(false);
      setHistory(null);
      onChanged();
      setStatus(
        editing
          ? "Opening position corrected locally."
          : "Opening position saved locally.",
      );
      setEditing(null);
    } catch (e) {
      setError(
        `Opening position could not be saved. ${e instanceof Error ? e.message : "Please retry."}`,
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">OBSERVATION START · {currency}</p>
          <h1>Opening positions</h1>
          <p>
            Estimated starting costs with their sources. Actual acquisition
            dates may be unknown.
          </p>
        </div>
        <button
          onClick={() => {
            setShowForm(true);
            setEditing(null);
            setSelected(null);
            setStatus("");
          }}
        >
          Add opening position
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
      {showForm && (
        <section className="panel">
          <div className="section-heading">
            <h2>
              {editing ? "Correct opening position" : "Add opening position"}
            </h2>
            <button className="quiet" onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
          <form key={editing?.id || "new"} onSubmit={save}>
            {!editing && (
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
            )}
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
                    disabled={!!selected}
                    defaultValue={
                      selected?.market || (currency === "HKD" ? "HK" : "US")
                    }
                  >
                    <option value="HK">Hong Kong</option>
                    <option value="US">United States</option>
                  </select>
                </label>
                <label>
                  Quote mapping <span className="optional">optional</span>
                  <input
                    name="quote_mapping"
                    defaultValue={selected?.quote_mapping}
                    readOnly={!!selected}
                    maxLength={100}
                  />
                </label>
              </div>
            </fieldset>
            <fieldset disabled={saving}>
              <legend>Estimated opening cost</legend>
              <div className="form-grid">
                <label>
                  Observation date
                  <input
                    name="observation_date"
                    defaultValue={editing?.observation_date || ""}
                    type="date"
                    required
                  />
                </label>
                <label>
                  Quantity
                  <input
                    name="quantity"
                    defaultValue={editing?.quantity || ""}
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                    required
                  />
                </label>
                <label>
                  Proxy unit price
                  <input
                    name="proxy_price"
                    defaultValue={editing?.proxy_price || ""}
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                    required
                  />
                </label>
                <label>
                  Price source date
                  <input
                    name="price_source_date"
                    defaultValue={editing?.price_source_date || ""}
                    type="date"
                    required
                  />
                </label>
                <label className="wide">
                  Price source
                  <input
                    name="price_source"
                    defaultValue={editing?.price_source || ""}
                    required
                    maxLength={2000}
                  />
                </label>
                <label className="wide">
                  Estimation basis
                  <input
                    name="estimation_basis"
                    defaultValue={editing?.estimation_basis || ""}
                    required
                    maxLength={4000}
                  />
                </label>
                <label>
                  Actual acquisition date{" "}
                  <span className="optional">optional</span>
                  <input
                    name="actual_acquisition_date"
                    defaultValue={editing?.actual_acquisition_date || ""}
                    type="date"
                  />
                  <small>
                    Leave blank when unknown. Observation date is not a true buy
                    date.
                  </small>
                </label>
                {editing && (
                  <label className="wide">
                    Correction reason
                    <input name="correction_reason" required maxLength={4000} />
                  </label>
                )}
              </div>
            </fieldset>
            <div className="form-footer">
              <p>
                An opening estimate is separate from BUY executions and trading
                frequency.
              </p>
              <button disabled={saving}>
                {saving
                  ? "Saving…"
                  : editing
                    ? "Save correction"
                    : "Save opening position"}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel" aria-label="Opening position facts">
        <div className="section-heading">
          <h2>Opening position facts</h2>
          <span className="badge">
            {facts.length} estimates · {currency}
          </span>
        </div>
        {facts.length === 0 ? (
          <p className="panel-note">No opening positions in {currency} yet.</p>
        ) : (
          facts.map((f) => (
            <article key={f.id} className="opening-fact">
              <h3>
                {f.code} · {f.name} <span className="badge">Estimated</span>
              </h3>
              <dl className="details">
                {Object.entries({
                  "Opening position ID": f.id,
                  "Observation date": f.observation_date,
                  Quantity: f.quantity,
                  "Proxy unit price": decimal(f.proxy_price, 4),
                  "Estimated cost": decimal(f.proxy_cost),
                  "Price source date": f.price_source_date,
                  "Price source": f.price_source,
                  "Estimation basis": f.estimation_basis,
                  "Actual acquisition date":
                    f.actual_acquisition_date || "Unknown",
                  "Recorded at": f.recorded_at,
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="form-footer">
                <button
                  className="quiet"
                  aria-label={`Correct opening ${f.code}`}
                  onClick={() => {
                    setEditing(f);
                    setSelected({ ...f, id: f.symbol_id });
                    setShowForm(true);
                    setStatus("");
                    setHistory(null);
                  }}
                >
                  Correct
                </button>
                <button
                  className="quiet"
                  aria-label={`Version history ${f.code}`}
                  onClick={async () => {
                    try {
                      setHistory(
                        await request<Opening[]>(
                          `/opening-positions/${f.id}/revisions`,
                        ),
                      );
                    } catch (e) {
                      setError(
                        `Could not load versions. ${e instanceof Error ? e.message : "Please retry."}`,
                      );
                    }
                  }}
                >
                  Version history
                </button>
              </div>
            </article>
          ))
        )}
        <p className="panel-note">
          These are observation-start proxies, not verified historical purchase
          prices.
        </p>
      </section>
      {changes.panel}
      {history && (
        <section className="panel" aria-label="Opening revision history">
          <div className="section-heading">
            <h2>Opening revision history</h2>
            <button className="quiet" onClick={() => setHistory(null)}>
              Close history
            </button>
          </div>
          {history.map((v, i) => (
            <article className="opening-fact" key={v.id}>
              <h3>
                Version {i + 1} · {v.reason}
              </h3>
              <p>Recorded at: {v.recorded_at}</p>
              <dl className="details">
                {Object.entries({
                  Quantity: v.quantity,
                  "Proxy unit price": decimal(v.proxy_price, 4),
                  "Estimated cost": decimal(v.proxy_cost),
                  "Observation date": v.observation_date,
                  "Price source date": v.price_source_date,
                  "Price source": v.price_source,
                  "Estimation basis": v.estimation_basis,
                  "Actual acquisition date":
                    v.actual_acquisition_date || "Unknown",
                }).map(([k, value]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
        </section>
      )}
    </>
  );
}
