import { useEffect, useState, type FormEvent } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";
import "./company-actions.css";

type Symbol = { id: string; code: string; name: string };
type Action = {
  id: string;
  code: string;
  name: string;
  symbol: { code: string; name: string; market: string; currency: string };
  details: string;
  source: string;
  effective_date: string | null;
  effective_time: string | null;
  timezone: string | null;
  effective_information: string;
  reference: string;
  report_period: string;
  created_at: string;
  origin: { metadata: string; source_order: number | null; sequence: number };
  affected_records: {
    id: string;
    kind: string;
    reference: string;
    date: string | null;
  }[];
};

export function CompanyActions({
  currency,
  revision,
  onChanged,
}: FeatureProps) {
  const [records, setRecords] = useState<Action[]>([]);
  const [symbols, setSymbols] = useState<Symbol[]>([]);
  const [newSymbol, setNewSymbol] = useState(false);
  const [show, setShow] = useState(false),
    [saving, setSaving] = useState(false);
  const [error, setError] = useState(""),
    [status, setStatus] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([
      request<{ records: Action[] }>(`/company-actions?currency=${currency}`),
      request<Symbol[]>(`/symbols?currency=${currency}`),
    ])
      .then(([data, symbols]) => {
        if (active) {
          setRecords(data.records);
          setSymbols(symbols);
          setError("");
        }
      })
      .catch((e) => {
        if (active)
          setError(
            `Could not refresh company actions. Displayed facts may be out of date. ${e.message}`,
          );
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    const data = new FormData(event.currentTarget),
      value = (key: string) => String(data.get(key) || "");
    try {
      await request("/company-actions", {
        ...(value("symbol_id") === "new"
          ? {
              symbol: {
                code: value("code"),
                name: value("name"),
                market: value("market"),
                currency,
                quote_mapping: "",
              },
            }
          : { symbol_id: value("symbol_id") }),
        details: value("details"),
        source: value("source"),
        effective_information: value("effective_information"),
        effective_date: value("effective_date") || null,
        effective_time: value("effective_time") || null,
        timezone: value("timezone") || null,
        reference: value("reference"),
        report_period: value("report_period"),
      });
      setShow(false);
      setStatus(
        "Company action saved. Affected calculations remain suspended.",
      );
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="company-actions">
      <header className="page-header">
        <div>
          <p className="eyebrow">ORIGINAL FACTS</p>
          <h1>Company actions</h1>
          <p>
            Preserve unsupported events and their evidence. Quantity, cost and
            P&amp;L remain suspended from the impact boundary.
          </p>
        </div>
        <button
          className="primary"
          onClick={() => {
            setNewSymbol(false);
            setShow(true);
            setStatus("");
          }}
        >
          Record company action
        </button>
      </header>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {status && (
        <div role="status" className="success">
          {status}
        </div>
      )}
      <p>
        Saving facts or entering a ratio does not process an event. This version
        cannot adjust quantities or costs, resolve suspension or delete an event
        to bypass it. Later executions remain original facts.
      </p>
      {show && (
        <section className="panel" aria-label="Record company action">
          <h2>Record company action</h2>
          <form onSubmit={save}>
            <div className="form-grid">
              <label>
                Affected security
                <select
                  name="symbol_id"
                  required
                  defaultValue=""
                  onChange={(e) => setNewSymbol(e.target.value === "new")}
                >
                  <option value="" disabled>
                    Select security
                  </option>
                  <option value="new">New security from original facts</option>
                  {symbols.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name}
                    </option>
                  ))}
                </select>
              </label>
              {newSymbol && (
                <>
                  <label>
                    Original symbol
                    <input name="code" required maxLength={40} />
                  </label>
                  <label>
                    Original name
                    <input name="name" required maxLength={200} />
                  </label>
                  <label>
                    Market
                    <select
                      name="market"
                      defaultValue={currency === "HKD" ? "HK" : "US"}
                    >
                      <option value="HK">HK</option>
                      <option value="US">US</option>
                    </select>
                  </label>
                </>
              )}
              <label>
                Original event details
                <textarea name="details" required maxLength={8000} />
              </label>
              <label>
                Effective date
                <input name="effective_date" type="date" />
              </label>
              <label>
                Effective time
                <input name="effective_time" type="time" step="1" />
              </label>
              <label>
                Effective timezone
                <input
                  name="timezone"
                  placeholder="Unknown, or IANA timezone"
                />
              </label>
              <label>
                Original effective information
                <textarea
                  name="effective_information"
                  required
                  maxLength={4000}
                />
              </label>
              <label>
                Source evidence
                <textarea name="source" required maxLength={4000} />
              </label>
              <label>
                Reference
                <input name="reference" maxLength={200} />
              </label>
              <label>
                Report period
                <input name="report_period" maxLength={200} />
              </label>
            </div>
            <p>
              Leave unavailable dates and times blank. An unknown date suspends
              the entire uncertain history; a date without time includes that
              whole day. Timed events preserve only demonstrably earlier records
              in the established order. No timestamp is invented.
            </p>
            <div className="form-actions">
              <button className="primary" disabled={saving} type="submit">
                {saving ? "Saving…" : "Save company action"}
              </button>
              <button type="button" onClick={() => setShow(false)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
      <section aria-label="Company action facts">
        <h2>Saved company-action facts</h2>
        {records.length === 0 && (
          <p>No company actions recorded for {currency}.</p>
        )}
        {records.map((r) => (
          <article className="panel" key={r.id}>
            <h3>
              {r.code} · {r.name}{" "}
              <span className="badge">Calculations suspended</span>
            </h3>
            <p>{r.details}</p>
            <p>
              Effective: {r.effective_date || "Unknown date"} ·{" "}
              {r.effective_time || "Date only / time unknown"} ·{" "}
              {r.timezone || "Timezone unknown"}
            </p>
            <p>{r.effective_information}</p>
            <p>Source evidence: {r.source}</p>
            <p>
              Affected scope:{" "}
              {r.effective_date
                ? `From ${r.effective_date}${r.effective_time ? ` at ${r.effective_time}, subject to missing or incomparable-time uncertainty` : ", including the whole day"}`
                : "Entire history: effective date unknown"}
              . Earlier demonstrably valid history and other securities remain
              available.
            </p>
            <ul>
              {r.affected_records.map((f) => (
                <li key={f.id}>
                  {f.date || "Unknown date"} · {f.kind} · {f.reference || f.id}
                </li>
              ))}
            </ul>
            <details>
              <summary>Original source and recording details</summary>
              <p>Stable event ID: {r.id}</p>
              <p>
                Original security: {r.symbol.code} · {r.symbol.name} ·{" "}
                {r.symbol.market} · {r.symbol.currency}
              </p>
              <p>Recorded: {r.created_at}</p>
              <p>
                Reference: {r.reference || "Not supplied"} · Report period:{" "}
                {r.report_period || "Not supplied"}
              </p>
              <p>
                Original source order: {r.origin.source_order ?? "Not supplied"}{" "}
                · Entry sequence: {r.origin.sequence}
              </p>
              <pre>{r.origin.metadata}</pre>
            </details>
          </article>
        ))}
      </section>
    </div>
  );
}
