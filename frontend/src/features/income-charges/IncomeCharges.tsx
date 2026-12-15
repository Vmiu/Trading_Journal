import { useEffect, useState, type FormEvent } from "react";
import { request, decimal, type Currency } from "../../api";
import type { FeatureProps } from "../types";
import "./income-charges.css";

interface SymbolFact {
  id: string;
  code: string;
  name: string;
  market: string;
  currency: string;
}
interface SourceFact {
  label: string;
  status: "available" | "unavailable";
  text: string | null;
}
interface Fact {
  category: string;
  event_date: string | null;
  currency: Currency;
  income_amount: string | null;
  charge_amount: string | null;
  reference: string;
  symbol_id: string | null;
  symbol: SymbolFact | null;
  description: string;
  report_period: string;
  notes: string;
  sources: SourceFact[];
}
interface RecordFact extends Fact {
  id: string;
  revision: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}
interface Revision {
  revision: number;
  action: string;
  recorded_at: string;
  basis: string;
  fact: Fact;
}
interface Detail extends RecordFact {
  history: Revision[];
}
interface Ledger {
  records: RecordFact[];
  deleted_records: RecordFact[];
  summary: {
    income_amount: string | null;
    charge_amount: string | null;
    unknown_income_count: number;
    unknown_charge_count: number;
  };
}
const types: Record<string, string> = {
  dividend: "Dividend",
  rebate: "Commission rebate",
  account_charge: "Account charge",
};
const actions: Record<string, string> = {
  created: "Created",
  corrected: "Corrected",
  deleted: "Deleted",
};
const securityLabel = (s: SymbolFact) => `${s.code} · ${s.name} · ${s.market}`;
const money = (value: string | null) =>
  value === null ? "Unknown" : decimal(value);

function SourceFields({
  index,
  source,
}: {
  index: number;
  source?: SourceFact;
}) {
  const [availability, setAvailability] = useState(
    source?.status || "not_recorded",
  );
  const title =
    index === 0
      ? "Source"
      : index === 1
        ? "Continuation source"
        : `Source ${index + 1}`;
  return (
    <>
      <label>
        {title} availability
        <select
          aria-label={`${title} availability`}
          name={`source_${index}_status`}
          value={availability}
          onChange={(e) => setAvailability(e.target.value)}
        >
          <option value="not_recorded">Not recorded</option>
          <option value="available">Available text evidence</option>
          <option value="unavailable">Source unavailable</option>
        </select>
      </label>
      {availability !== "not_recorded" && (
        <label>
          {title} label
          <input
            aria-label={`${title} label`}
            name={`source_${index}_label`}
            defaultValue={source?.label}
            required
            maxLength={200}
          />
        </label>
      )}
      {availability === "available" && (
        <label className="wide">
          {title} evidence
          <textarea
            aria-label={`${title} evidence`}
            name={`source_${index}_text`}
            defaultValue={source?.text || ""}
            required
            maxLength={20000}
            rows={3}
          />
          <small>
            Paste the original source text to preserve it locally. A temporary
            file path alone does not preserve evidence.
          </small>
        </label>
      )}
    </>
  );
}

function FactDetails({ fact, raw = false }: { fact: Fact; raw?: boolean }) {
  const amount = (value: string | null) =>
    value === null ? "Unknown" : raw ? value : decimal(value);
  return (
    <>
      <dl className="details">
        {Object.entries({
          Type: types[fact.category],
          Date: fact.event_date || "Unknown date",
          Currency: fact.currency,
          Income: amount(fact.income_amount),
          Charge: amount(fact.charge_amount),
          Security: fact.symbol
            ? securityLabel(fact.symbol)
            : "Not recorded / account level",
          Reference: fact.reference || "Not recorded",
          "Original description": fact.description || "Not recorded",
          "Report period": fact.report_period || "Not recorded",
          Notes: fact.notes || "Not recorded",
        }).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="source-evidence">
        <h3>Preserved sources</h3>
        {fact.sources?.length ? (
          fact.sources.map((source, i) => (
            <div key={i}>
              <strong>{source.label}</strong>
              <p>
                {source.status === "available"
                  ? source.text
                  : "Source unavailable"}
              </p>
            </div>
          ))
        ) : (
          <p>No source recorded.</p>
        )}
      </div>
    </>
  );
}

export function IncomeCharges({ currency, revision, onChanged }: FeatureProps) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [symbols, setSymbols] = useState<SymbolFact[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [editing, setEditing] = useState<Detail | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [recordCurrency, setRecordCurrency] = useState<Currency>(currency);
  const [sourceCount, setSourceCount] = useState(2);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      request<Ledger>(`/income-charges?currency=${currency}`),
      request<SymbolFact[]>("/symbols?currency=HKD"),
      request<SymbolFact[]>("/symbols?currency=USD"),
    ])
      .then(([data, hk, us]) => {
        if (active) {
          setLedger(data);
          setSymbols([...hk, ...us]);
          setError("");
        }
      })
      .catch((e) => {
        if (active)
          setError(
            `Could not refresh income and charges. Displayed records may be out of date. ${e.message}`,
          );
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function view(record: RecordFact) {
    setError("");
    setShowForm(false);
    setDeleting(false);
    setDetail(null);
    try {
      setDetail(await request<Detail>(`/income-charges/${record.id}`));
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not load record history. Retry opening the record.",
      );
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) || "");
    const sources = Array.from({ length: sourceCount }, (_, i) => i).flatMap(
      (index) => {
        const prefix = `source_${index}`,
          status = value(`${prefix}_status`);
        return status === "not_recorded"
          ? []
          : [
              {
                label: value(`${prefix}_label`),
                status,
                text: status === "available" ? value(`${prefix}_text`) : null,
              },
            ];
      },
    );
    const record = {
      category: value("category"),
      event_date: value("event_date") || null,
      currency: recordCurrency,
      income_amount: value("income_amount") || null,
      charge_amount: value("charge_amount") || null,
      reference: value("reference"),
      symbol_id: value("symbol_id") || null,
      description: value("description"),
      report_period: value("report_period"),
      notes: value("notes"),
      sources,
    };
    try {
      await request(
        editing ? `/income-charges/${editing.id}` : "/income-charges",
        editing
          ? {
              expected_revision: editing.revision,
              basis: value("basis"),
              record,
            }
          : record,
      );
      setShowForm(false);
      setEditing(null);
      setDetail(null);
      setStatus(
        `Record saved locally.${recordCurrency !== currency ? ` View ${recordCurrency} to find it.` : ""}`,
      );
      onChanged();
    } catch (e) {
      setError(
        `Record could not be saved. ${e instanceof Error ? e.message : "Please retry."}`,
      );
    } finally {
      setSaving(false);
    }
  }
  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    const basis = String(new FormData(event.currentTarget).get("basis") || "");
    try {
      await request(`/income-charges/${detail!.id}/delete`, {
        expected_revision: detail!.revision,
        confirmed: true,
        basis,
      });
      setDeleting(false);
      setDetail(null);
      setStatus(
        "Record deleted. Its versions and deletion basis remain in deleted records.",
      );
      onChanged();
    } catch (e) {
      setError(
        `Record could not be deleted. ${e instanceof Error ? e.message : "Please retry."}`,
      );
    } finally {
      setSaving(false);
    }
  }
  function startForm(record: Detail | null) {
    setEditing(record);
    setShowForm(true);
    setRecordCurrency(record?.currency || currency);
    setSourceCount(Math.max(2, record?.sources.length || 0));
    setStatus("");
    setError("");
    setDeleting(false);
    setDetail(null);
  }
  const shown = ledger
    ? [...ledger.records, ...(showDeleted ? ledger.deleted_records : [])]
    : [];
  return (
    <div className="income-charges">
      <header className="page-header">
        <div>
          <p className="eyebrow">INDEPENDENT FACTS</p>
          <h1>Income & charges</h1>
          <p>Dividends, rebates and account charges in {currency}.</p>
        </div>
        <button disabled={saving} onClick={() => startForm(null)}>
          Record income or charge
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
              {editing ? "Edit income or charge" : "Record income or charge"}
            </h2>
            <button
              disabled={saving}
              className="quiet"
              onClick={() => {
                setShowForm(false);
                setEditing(null);
              }}
            >
              Cancel
            </button>
          </div>
          <form key={editing?.id || "new"} onSubmit={save}>
            <fieldset disabled={saving}>
              <legend>Original facts</legend>
              <div className="form-grid">
                <label>
                  Record type
                  <select
                    name="category"
                    aria-label="Record type"
                    defaultValue={editing?.category}
                  >
                    {Object.entries(types).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Record currency
                  <select
                    name="currency"
                    aria-label="Record currency"
                    value={recordCurrency}
                    onChange={(e) =>
                      setRecordCurrency(e.target.value as Currency)
                    }
                  >
                    <option>HKD</option>
                    <option>USD</option>
                  </select>
                </label>
                <label>
                  Record date
                  <input
                    aria-label="Record date"
                    name="event_date"
                    type="date"
                    defaultValue={editing?.event_date || ""}
                  />
                  <small>Leave blank when the original date is unknown.</small>
                </label>
                <label>
                  Reference
                  <input
                    name="reference"
                    defaultValue={editing?.reference}
                    maxLength={200}
                  />
                </label>
                <label>
                  Income amount
                  <input
                    aria-label="Income amount"
                    name="income_amount"
                    defaultValue={editing?.income_amount ?? ""}
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                  />
                  <small>
                    Blank means unknown; enter 0 only for known zero.
                  </small>
                </label>
                <label>
                  Charge amount
                  <input
                    aria-label="Charge amount"
                    name="charge_amount"
                    defaultValue={editing?.charge_amount ?? ""}
                    inputMode="decimal"
                    pattern="[0-9]{1,18}(\.[0-9]{1,8})?"
                  />
                  <small>
                    Blank means unknown; enter 0 only for known zero.
                  </small>
                </label>
                <label className="wide">
                  Security association
                  <select
                    key={recordCurrency}
                    aria-label="Security association"
                    name="symbol_id"
                    defaultValue={
                      editing?.currency === recordCurrency
                        ? editing.symbol_id || ""
                        : ""
                    }
                  >
                    <option value="">Not recorded / account level</option>
                    {symbols
                      .filter((s) => s.currency === recordCurrency)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {securityLabel(s)}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="wide">
                  Original description
                  <input
                    name="description"
                    defaultValue={editing?.description}
                    maxLength={2000}
                  />
                </label>
                <label className="wide">
                  Report period
                  <input
                    name="report_period"
                    defaultValue={editing?.report_period}
                    maxLength={200}
                  />
                </label>
                {Array.from({ length: sourceCount }, (_, i) => (
                  <SourceFields
                    key={`${editing?.id || "new"}-${i}`}
                    index={i}
                    source={editing?.sources[i]}
                  />
                ))}
                {sourceCount < 20 && (
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setSourceCount((c) => c + 1)}
                  >
                    Add another source
                  </button>
                )}
                <label className="wide">
                  Notes
                  <textarea
                    name="notes"
                    defaultValue={editing?.notes}
                    maxLength={4000}
                    rows={2}
                  />
                </label>
                {editing && (
                  <label className="wide">
                    Change basis
                    <textarea
                      aria-label="Change basis"
                      name="basis"
                      maxLength={4000}
                      required
                      rows={2}
                    />
                    <small>
                      The original version remains available in revision
                      history.
                    </small>
                  </label>
                )}
              </div>
            </fieldset>
            <div className="form-footer">
              <p>
                Only independent charges belong here. Fees already included in
                execution settlement are not deducted again.
              </p>
              <button disabled={saving}>
                {saving ? "Saving…" : "Save record"}
              </button>
            </div>
          </form>
        </section>
      )}
      {ledger && (
        <>
          <section className="panel" aria-label="Income and charge totals">
            <div className="income-totals">
              <div>
                <span>Income · {currency}</span>
                <strong>
                  {ledger.summary.income_amount === null
                    ? "N/A"
                    : decimal(ledger.summary.income_amount)}
                </strong>
              </div>
              <div>
                <span>Charges · {currency}</span>
                <strong>
                  {ledger.summary.charge_amount === null
                    ? "N/A"
                    : decimal(ledger.summary.charge_amount)}
                </strong>
              </div>
            </div>
            <p className="panel-note">
              Known amounts only · {ledger.summary.unknown_income_count} unknown
              income amount(s) · {ledger.summary.unknown_charge_count} unknown
              charge amount(s). Separate from execution profit and cost. These
              totals do not represent an account return.
            </p>
          </section>
          <section className="panel">
            <div className="section-heading">
              <h2>Income and charge records</h2>
              <span className="badge">
                {ledger.records.length} active records · {currency}
              </span>
            </div>
            <label className="show-deleted">
              <input
                type="checkbox"
                checked={showDeleted}
                onChange={(e) => setShowDeleted(e.target.checked)}
              />
              Show deleted records
            </label>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type / reference</th>
                    <th className="numeric">Income · {currency}</th>
                    <th className="numeric">Charge · {currency}</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((record) => (
                    <tr key={record.id}>
                      <td>
                        {record.event_date || "Unknown date"}
                        {record.deleted_at && (
                          <span className="security-name">
                            Deleted · excluded from totals
                          </span>
                        )}
                      </td>
                      <td>
                        <strong>{types[record.category]}</strong>
                        <span className="security-name">
                          {record.reference || "No reference"}
                        </span>
                      </td>
                      <td className="numeric">{money(record.income_amount)}</td>
                      <td className="numeric">{money(record.charge_amount)}</td>
                      <td>
                        <button
                          className="quiet"
                          aria-label={`View record ${record.reference || record.id}`}
                          onClick={() => view(record)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!shown.length && (
              <p className="panel-note">
                No independent income or charge records in {currency}.
              </p>
            )}
          </section>
        </>
      )}
      {detail && (
        <section className="panel" aria-label="Income or charge details">
          <div className="section-heading">
            <h2>Income or charge details</h2>
            <div className="record-actions">
              {!detail.deleted_at && (
                <>
                  <button
                    disabled={saving}
                    className="quiet"
                    onClick={() => startForm(detail)}
                  >
                    Edit record
                  </button>
                  <button
                    disabled={saving}
                    className="quiet"
                    onClick={() => setDeleting(true)}
                  >
                    Delete record
                  </button>
                </>
              )}
              <button
                disabled={saving}
                className="quiet"
                onClick={() => {
                  setDetail(null);
                  setDeleting(false);
                }}
              >
                Close details
              </button>
            </div>
          </div>
          <dl className="details">
            {Object.entries({
              "Record ID": detail.id,
              Revision: detail.revision,
              "Created at": detail.created_at,
              "Modified at": detail.updated_at,
              Status: detail.deleted_at
                ? "Deleted · excluded from totals"
                : "Active",
            }).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <FactDetails fact={detail} />
        </section>
      )}
      {detail && deleting && (
        <section className="panel" aria-label="Confirm record deletion">
          <div className="section-heading">
            <h2>Confirm record deletion</h2>
          </div>
          <form onSubmit={remove}>
            <p>
              Delete {types[detail.category].toLowerCase()}{" "}
              {detail.reference || detail.id}? Income{" "}
              {money(detail.income_amount)} {detail.currency} and charge{" "}
              {money(detail.charge_amount)} {detail.currency} will be excluded
              from totals.
            </p>
            <p>
              All versions, timestamps, source evidence and this deletion basis
              remain available under deleted records.
            </p>
            <fieldset disabled={saving}>
              <label>
                Deletion basis
                <textarea
                  aria-label="Deletion basis"
                  name="basis"
                  required
                  rows={2}
                  maxLength={4000}
                />
              </label>
            </fieldset>
            <div className="form-footer">
              <button
                disabled={saving}
                type="button"
                className="quiet"
                onClick={() => setDeleting(false)}
              >
                Keep record
              </button>
              <button disabled={saving}>Confirm deletion</button>
            </div>
          </form>
        </section>
      )}
      {detail && (
        <section className="panel" aria-label="Record revision history">
          <div className="section-heading">
            <h2>Record revision history</h2>
          </div>
          <p className="panel-note">
            These preserved versions provide the original facts and evidence for
            recovery. Historical amounts below retain their full original
            precision.
          </p>
          {detail.history.map((version) => (
            <article
              className="record-version"
              key={version.revision}
              aria-label={`Revision ${version.revision}`}
            >
              <div className="version-heading">
                <h3>
                  Revision {version.revision} · {actions[version.action]}
                </h3>
                <time dateTime={version.recorded_at}>
                  {version.recorded_at}
                </time>
                <p>{version.basis}</p>
              </div>
              <FactDetails fact={version.fact} raw />
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
