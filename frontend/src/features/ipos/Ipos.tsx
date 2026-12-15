import { useEffect, useState, type FormEvent } from "react";
import { request, decimal } from "../../api";
import { useHistoryChange } from "../history/History";
import type { FeatureProps } from "../types";
import "./ipos.css";

type SymbolFact = {
  id?: string;
  code: string;
  name: string;
  market: string;
  currency: string;
  quote_mapping: string;
};
type Fact = {
  symbol: SymbolFact;
  event_date: string;
  actual_acquisition_date: string | null;
  quantity: string;
  total_cost: string | null;
  reference: string;
  source: string;
  report_period: string;
};
type Record = Fact & {
  id: string;
  revision: number;
  deleted_at: string | null;
};
type Detail = Record & {
  history: {
    revision: number;
    action: string;
    recorded_at: string;
    basis: string;
    fact: Fact;
  }[];
};

export function Ipos({ currency, revision, onChanged }: FeatureProps) {
  const changes = useHistoryChange(onChanged);
  const [records, setRecords] = useState<Record[]>([]),
    [deleted, setDeleted] = useState<Record[]>([]);
  const [symbols, setSymbols] = useState<SymbolFact[]>([]),
    [selected, setSelected] = useState<SymbolFact | null>(null);
  const [editing, setEditing] = useState<Record | null>(null),
    [showForm, setShowForm] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null),
    [deleting, setDeleting] = useState<Record | null>(null);
  const [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    setShowForm(false);
    setDetail(null);
    setDeleting(null);
    Promise.all([
      request<{ records: Record[]; deleted_records: Record[] }>(
        `/ipos?currency=${currency}`,
      ),
      request<SymbolFact[]>(`/symbols?currency=${currency}`),
    ])
      .then(([result, symbols]) => {
        if (active) {
          setRecords(result.records);
          setDeleted(result.deleted_records);
          setSymbols(symbols);
          setError("");
        }
      })
      .catch((e) => {
        if (active)
          setError(
            `Could not refresh IPO records. Displayed facts may be out of date. ${e.message}`,
          );
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function view(r: Record) {
    try {
      setDetail(await request<Detail>(`/ipos/${r.id}`));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    const form = new FormData(event.currentTarget),
      value = (key: string) => String(form.get(key) || "");
    const record: Fact = {
      symbol: {
        code: value("code"),
        name: value("name"),
        market: value("market"),
        currency,
        quote_mapping: value("quote_mapping"),
      },
      event_date: value("event_date"),
      actual_acquisition_date: value("actual_acquisition_date") || null,
      quantity: value("quantity"),
      total_cost: value("total_cost") || null,
      reference: value("reference"),
      source: value("source"),
      report_period: value("report_period"),
    };
    try {
      if (editing) {
        if (
          !(await changes.review({
            kind: "IPO",
            id: editing.id,
            expected_revision: editing.revision,
            action: "corrected",
            basis: value("basis"),
            record,
          }))
        )
          return;
      } else await request("/ipos", record);
      setShowForm(false);
      setDetail(null);
      onChanged();
      setStatus(
        "IPO saved locally. FIFO costs and affected sale results recalculated.",
      );
    } catch (e) {
      setError(`IPO could not be saved. ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }
  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    const form = new FormData(event.currentTarget);
    try {
      if (
        !(await changes.review({
          kind: "IPO",
          id: deleting!.id,
          expected_revision: deleting!.revision,
          action: "deleted",
          basis: String(form.get("basis") || ""),
          record: {},
        }))
      )
        return;
      setDeleting(null);
      setDetail(null);
      onChanged();
      setStatus(
        "IPO deleted. Original facts and deletion basis remain available in recovery history.",
      );
    } catch (e) {
      setError(`IPO could not be deleted. ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }
  function edit(r: Record | null) {
    setEditing(r);
    setSelected(r?.symbol || null);
    setShowForm(true);
    setDetail(null);
    setDeleting(null);
    setStatus("");
  }
  return (
    <div className="ipos">
      {changes.panel}
      <header className="page-header">
        <div>
          <p className="eyebrow">ACQUISITION FACTS</p>
          <h1>IPO records</h1>
          <p>
            Preserve allocations and their evidence. Complete costs when they
            become known.
          </p>
        </div>
        <button onClick={() => edit(null)}>Record IPO</button>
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
            <h2>{editing ? "Edit IPO" : "Record IPO"}</h2>
            <button className="quiet" onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
          <form onSubmit={save} key={editing?.id || "new"}>
            <fieldset disabled={saving}>
              <legend>Allocation facts · {currency}</legend>
              <label>
                Use existing security
                <select
                  value={selected?.id || ""}
                  onChange={(e) =>
                    setSelected(
                      symbols.find((s) => s.id === e.target.value) || null,
                    )
                  }
                >
                  <option value="">Enter security identity</option>
                  {symbols.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name} · {s.market}
                    </option>
                  ))}
                </select>
              </label>
              <div
                className="form-grid"
                key={selected?.id || selected?.code || "new"}
              >
                <label>
                  Original symbol
                  <input
                    name="code"
                    defaultValue={selected?.code}
                    required
                    maxLength={40}
                  />
                </label>
                <label>
                  Original name
                  <input
                    name="name"
                    defaultValue={selected?.name}
                    required
                    maxLength={200}
                  />
                </label>
                <label>
                  Market
                  <select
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
                  Quote mapping
                  <input
                    name="quote_mapping"
                    defaultValue={selected?.quote_mapping}
                    maxLength={100}
                  />
                </label>
                <label>
                  IPO date
                  <input
                    name="event_date"
                    type="date"
                    required
                    defaultValue={editing?.event_date}
                  />
                  <small>Quantity is available from this date.</small>
                </label>
                <label>
                  Actual acquisition date
                  <input
                    name="actual_acquisition_date"
                    type="date"
                    defaultValue={editing?.actual_acquisition_date || ""}
                  />
                  <small>Leave blank when unknown.</small>
                </label>
                <label>
                  Quantity
                  <input
                    name="quantity"
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                    required
                    defaultValue={editing?.quantity}
                  />
                </label>
                <label>
                  Total acquisition cost
                  <input
                    name="total_cost"
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                    defaultValue={editing?.total_cost ?? ""}
                  />
                  <small>
                    Blank means unknown. Enter 0 only for evidenced known zero.
                  </small>
                </label>
                <label>
                  Reference
                  <input
                    name="reference"
                    maxLength={200}
                    defaultValue={editing?.reference}
                  />
                </label>
                <label>
                  Report period
                  <input
                    name="report_period"
                    maxLength={200}
                    defaultValue={editing?.report_period}
                  />
                </label>
                <label className="wide">
                  Source / evidence
                  <textarea
                    name="source"
                    required
                    maxLength={4000}
                    defaultValue={editing?.source}
                  />
                  <small>
                    Preserve the source description and evidence for known cost
                    or remaining uncertainty.
                  </small>
                </label>
                {editing && (
                  <label className="wide">
                    Correction basis
                    <textarea name="basis" required maxLength={4000} />
                    <small>
                      Explain the supporting evidence for this change. Earlier
                      versions remain preserved.
                    </small>
                  </label>
                )}
              </div>
            </fieldset>
            <div className="form-footer">
              <p>An IPO is separate from BUY / SELL execution counts.</p>
              <button disabled={saving}>Save IPO</button>
            </div>
          </form>
        </section>
      )}
      {deleting && (
        <section className="panel" aria-label="Confirm IPO deletion">
          <h2>Delete IPO {deleting.reference || deleting.symbol.code}?</h2>
          <p>
            Removes this allocation from FIFO. Original facts remain in recovery
            history.
          </p>
          <form onSubmit={remove}>
            <fieldset disabled={saving}>
              <label>
                Deletion basis
                <textarea name="basis" required maxLength={4000} />
              </label>
              <label>
                <input type="checkbox" name="confirmed" required />I confirm
                deletion of this IPO
              </label>
            </fieldset>
            <div className="form-footer">
              <button
                type="button"
                className="quiet"
                onClick={() => setDeleting(null)}
              >
                Cancel deletion
              </button>
              <button disabled={saving}>Confirm delete IPO</button>
            </div>
          </form>
        </section>
      )}
      <section className="panel" aria-label="IPO facts">
        <div className="section-heading">
          <h2>Allocations · {currency}</h2>
          <span className="badge">{records.length} IPO records</span>
        </div>
        {!records.length ? (
          <p className="panel-note">
            No IPO allocations recorded in {currency}.
          </p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Security / reference</th>
                  <th>IPO date</th>
                  <th>Quantity</th>
                  <th>Total cost · {currency}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>
                        {r.symbol.code} · {r.reference || "No reference"}
                      </strong>
                      <span className="security-name">{r.symbol.name}</span>
                    </td>
                    <td>{r.event_date}</td>
                    <td>{r.quantity}</td>
                    <td>{decimal(r.total_cost)}</td>
                    <td>
                      <button
                        className="quiet"
                        aria-label={`View IPO ${r.reference || r.id}`}
                        onClick={() => view(r)}
                      >
                        View
                      </button>
                      <button
                        className="quiet"
                        aria-label={`Edit IPO ${r.reference || r.id}`}
                        onClick={() => edit(r)}
                      >
                        Edit
                      </button>
                      <button
                        className="quiet"
                        aria-label={`Delete IPO ${r.reference || r.id}`}
                        onClick={() => {
                          setDeleting(r);
                          setShowForm(false);
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {deleted.length > 0 && (
        <section className="panel">
          <h2>Deleted IPO recovery history</h2>
          {deleted.map((r) => (
            <p key={r.id}>
              {r.symbol.code} · {r.reference || r.id} · {r.quantity} shares{" "}
              <button
                className="quiet"
                aria-label={`View deleted IPO ${r.reference || r.id}`}
                onClick={() => view(r)}
              >
                View recovery basis
              </button>
            </p>
          ))}
        </section>
      )}
      {detail && (
        <section className="panel" aria-label="IPO history">
          <div className="section-heading">
            <h2>IPO history · {detail.reference || detail.id}</h2>
            <button className="quiet" onClick={() => setDetail(null)}>
              Close history
            </button>
          </div>
          <p>
            Stable source ID: {detail.id}.{" "}
            {detail.deleted_at
              ? "Deleted; retained for recovery."
              : "Active IPO acquisition; not a BUY execution."}
          </p>
          {detail.history.map((h) => (
            <article key={h.revision}>
              <h3>
                Version {h.revision} · {h.action}
              </h3>
              <p>{h.recorded_at}</p>
              <dl className="details">
                {Object.entries({
                  "Original symbol": h.fact.symbol.code,
                  "Original name": h.fact.symbol.name,
                  Currency: h.fact.symbol.currency,
                  "IPO date": h.fact.event_date,
                  "Actual acquisition date":
                    h.fact.actual_acquisition_date || "Unknown",
                  Quantity: h.fact.quantity,
                  "Total cost": decimal(h.fact.total_cost),
                  Reference: h.fact.reference || "Not recorded",
                  "Report period": h.fact.report_period || "Not recorded",
                  "Source / evidence": h.fact.source,
                  "Change basis": h.basis,
                }).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
