import { useEffect, useState, type FormEvent } from "react";
import { request, type Currency } from "../../api";
import type { FeatureProps } from "../types";
import "./snapshots.css";
import { AccountSnapshots } from "./AccountSnapshots";
import { Field, Details, shown, type SnapshotRecord } from "./shared";

type Holding = {
  symbol_id: string | null;
  code: string;
  description_as_printed: string;
  market: string;
  currency: Currency;
  opening_quantity: string | null;
  closing_quantity: string | null;
  market_unit_price: string | null;
  reported_market_value: string | null;
};
type Amount = { currency: Currency; amount: string | null };
type Statement = {
  reporting_currency: Currency;
  report_period: string | null;
  start_date: string | null;
  end_date: string | null;
  period_basis: string | null;
  quantity_basis: string;
  hkd_per_usd: string | null;
  holdings: Holding[];
  reported_portfolio_values: Amount[];
  notes: string;
};
type Symbol = {
  id: string;
  code: string;
  name: string;
  market: string;
  currency: Currency;
};
const blankHolding = (currency: Currency): Holding => ({
  symbol_id: null,
  code: "",
  description_as_printed: "",
  market: currency === "HKD" ? "HK" : "US",
  currency,
  opening_quantity: null,
  closing_quantity: null,
  market_unit_price: null,
  reported_market_value: null,
});
const blankStatement = (currency: Currency): Statement => ({
  reporting_currency: currency,
  report_period: null,
  start_date: null,
  end_date: null,
  period_basis: null,
  quantity_basis: "unspecified",
  hkd_per_usd: null,
  holdings: [blankHolding(currency)],
  reported_portfolio_values: [],
  notes: "",
});
export function Snapshots({ currency, revision, onChanged }: FeatureProps) {
  const [statements, setStatements] = useState<SnapshotRecord<Statement>[]>([]);
  const [symbols, setSymbols] = useState<Symbol[]>([]);
  const [accountEditing, setAccountEditing] = useState(false);
  const [draft, setDraft] = useState<Statement | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    revision: number;
  } | null>(null);
  const [basis, setBasis] = useState("");
  const [detail, setDetail] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      request<SnapshotRecord<Statement>[]>(
        `/snapshots/statements?currency=${currency}`,
      ),
      Promise.all([
        request<Symbol[]>("/symbols?currency=HKD"),
        request<Symbol[]>("/symbols?currency=USD"),
      ]).then((groups) => groups.flat()),
    ])
      .then(([s, y]) => {
        if (active) {
          setStatements(s);
          setSymbols(y);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await request(`/snapshots/statements${editing ? `/${editing.id}` : ""}`, {
        fact: draft,
        basis,
        base_revision: editing?.revision ?? null,
      });
      setDraft(null);
      onChanged();
      setStatus(
        editing
          ? "Correction saved; previous revisions retained."
          : "Statement saved to your local journal.",
      );
      setEditing(null);
    } catch (e) {
      setError(
        `Snapshot could not be saved. ${e instanceof Error ? e.message : "Please retry."}`,
      );
    } finally {
      setSaving(false);
    }
  }
  const current = statements.find((s) => s.id === detail);
  return (
    <div className="snapshots">
      <header className="page-header">
        <div>
          <p className="eyebrow">REPORTED FACTS</p>
          <h1>Statement & account snapshots</h1>
          <p>Keep original balances, dates and reporting basis.</p>
        </div>
        <button
          disabled={accountEditing || !!draft}
          onClick={() => {
            setEditing(null);
            setDraft(blankStatement(currency));
            setBasis("");
            setStatus("");
            setError("");
          }}
        >
          Record statement
        </button>
      </header>
      <p className="snapshot-notice">
        Snapshots preserve reported facts. Corrections never create executions
        or change trade-derived positions. Cash is a dated snapshot only; it is
        never extrapolated into historical balances or return denominators.
      </p>
      {error && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
      <div role="status" className="status">
        {status}
      </div>
      {draft && (
        <section className="panel">
          <div className="section-heading">
            <h2>
              {editing
                ? "Correct statement snapshot"
                : "Record statement snapshot"}
            </h2>
            <button className="quiet" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
          <form onSubmit={save}>
            <fieldset disabled={saving}>
              <legend>Original report</legend>
              <p className="snapshot-hint">
                Leave absent fields blank. Report periods stay exactly as
                entered; dates and FX are never inferred.
              </p>
              <div className="form-grid">
                <Field
                  label="Original report period"
                  value={draft.report_period}
                  onChange={(v) => setDraft({ ...draft, report_period: v })}
                />
                <Field
                  label="Period basis"
                  value={draft.period_basis}
                  onChange={(v) => setDraft({ ...draft, period_basis: v })}
                />
                <Field
                  label="Start date"
                  type="date"
                  value={draft.start_date}
                  onChange={(v) => setDraft({ ...draft, start_date: v })}
                />
                <Field
                  label="End date"
                  type="date"
                  value={draft.end_date}
                  onChange={(v) => setDraft({ ...draft, end_date: v })}
                />
                <label>
                  Quantity basis
                  <select
                    aria-label="Quantity basis"
                    value={draft.quantity_basis}
                    onChange={(e) =>
                      setDraft({ ...draft, quantity_basis: e.target.value })
                    }
                  >
                    <option value="unspecified">Not specified</option>
                    <option value="settlement">Bank settlement basis</option>
                    <option value="trade-date">Trade-date basis</option>
                    <option value="other">
                      Other (describe in period basis)
                    </option>
                  </select>
                </label>
                <Field
                  label="HKD per USD"
                  value={draft.hkd_per_usd}
                  money
                  onChange={(v) => setDraft({ ...draft, hkd_per_usd: v })}
                />
              </div>
            </fieldset>
            {draft.holdings.map((h, i) => {
              const update = (patch: Partial<Holding>) =>
                setDraft({
                  ...draft,
                  holdings: draft.holdings.map((item, j) =>
                    j === i ? { ...item, ...patch } : item,
                  ),
                });
              return (
                <fieldset disabled={saving} key={i} className="snapshot-row">
                  <legend>Reported holding {i + 1}</legend>
                  <div className="form-grid">
                    <label className="wide">
                      Link saved security
                      <select
                        aria-label="Link saved security"
                        value={h.symbol_id ?? ""}
                        onChange={(e) => {
                          const s = symbols.find(
                            (s) => s.id === e.target.value,
                          );
                          update(
                            s
                              ? {
                                  symbol_id: s.id,
                                  code: h.code || s.code,
                                  description_as_printed:
                                    h.description_as_printed || s.name,
                                }
                              : { symbol_id: null },
                          );
                        }}
                      >
                        <option value="">Unlinked original security</option>
                        {symbols
                          .filter((s) => s.currency === h.currency)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} · {s.name}
                            </option>
                          ))}
                      </select>
                      <small>
                        Link for comparison. Original printed fields are
                        retained independently.
                      </small>
                    </label>
                    <Field
                      label="Original symbol"
                      value={h.code}
                      required
                      onChange={(v) => update({ code: v || "" })}
                    />
                    <Field
                      label="Description as printed"
                      value={h.description_as_printed}
                      required
                      onChange={(v) =>
                        update({ description_as_printed: v || "" })
                      }
                    />
                    <label>
                      Holding currency
                      <select
                        aria-label="Holding currency"
                        value={h.currency}
                        onChange={(e) =>
                          update({
                            currency: e.target.value as Currency,
                            symbol_id: null,
                          })
                        }
                      >
                        <option>HKD</option>
                        <option>USD</option>
                      </select>
                    </label>
                    <label>
                      Market
                      <select
                        aria-label="Market"
                        value={h.market}
                        onChange={(e) =>
                          update({ market: e.target.value, symbol_id: null })
                        }
                      >
                        <option value="HK">Hong Kong</option>
                        <option value="US">United States</option>
                      </select>
                    </label>
                    {(
                      [
                        ["opening_quantity", "Opening quantity"],
                        ["closing_quantity", "Closing quantity"],
                        ["market_unit_price", "Reported market unit price"],
                        ["reported_market_value", "Reported market value"],
                      ] as const
                    ).map(([key, label]) => (
                      <Field
                        key={key}
                        label={label}
                        value={h[key]}
                        money
                        onChange={(v) => update({ [key]: v })}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        holdings: draft.holdings.filter((_, j) => j !== i),
                      })
                    }
                  >
                    Remove holding {i + 1}
                  </button>
                </fieldset>
              );
            })}
            <button
              type="button"
              className="quiet"
              onClick={() =>
                setDraft({
                  ...draft,
                  holdings: [...draft.holdings, blankHolding(currency)],
                })
              }
            >
              Add holding
            </button>
            <fieldset disabled={saving}>
              <legend>Reported portfolio values</legend>
              {draft.reported_portfolio_values.map((a, i) => (
                <div className="snapshot-amount-row" key={i}>
                  <label>
                    Portfolio value currency
                    <select
                      aria-label="Portfolio value currency"
                      value={a.currency}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          reported_portfolio_values:
                            draft.reported_portfolio_values.map((item, j) =>
                              j === i
                                ? {
                                    ...item,
                                    currency: e.target.value as Currency,
                                  }
                                : item,
                            ),
                        })
                      }
                    >
                      <option>HKD</option>
                      <option>USD</option>
                    </select>
                  </label>
                  <Field
                    label="Reported portfolio amount"
                    value={a.amount}
                    money
                    onChange={(v) =>
                      setDraft({
                        ...draft,
                        reported_portfolio_values:
                          draft.reported_portfolio_values.map((item, j) =>
                            j === i ? { ...item, amount: v } : item,
                          ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="quiet"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        reported_portfolio_values:
                          draft.reported_portfolio_values.filter(
                            (_, j) => j !== i,
                          ),
                      })
                    }
                  >
                    Remove portfolio value {i + 1}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  setDraft({
                    ...draft,
                    reported_portfolio_values: [
                      ...draft.reported_portfolio_values,
                      { currency, amount: null },
                    ],
                  })
                }
              >
                Add reported portfolio value
              </button>
            </fieldset>
            <fieldset disabled={saving}>
              <legend>Evidence</legend>
              <div className="form-grid">
                <Field
                  label="Record basis"
                  value={basis}
                  required
                  onChange={(v) => setBasis(v || "")}
                />
                <Field
                  label="Statement notes"
                  value={draft.notes}
                  onChange={(v) => setDraft({ ...draft, notes: v || "" })}
                />
              </div>
            </fieldset>
            <div className="form-footer">
              <p>Original values are independent of market prices.</p>
              <button disabled={saving}>
                {editing ? "Save correction" : "Save statement"}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel">
        <div className="section-heading">
          <h2>Statement snapshots</h2>
          <span className="badge">
            {currency} · {statements.length} records
          </span>
        </div>
        {!statements.length ? (
          <p className="panel-note">
            No statement snapshots in {currency} yet.
          </p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Original report period</th>
                  <th>Report end date</th>
                  <th>Basis</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {statements.map((s) => {
                  const r = s.revisions[0];
                  return (
                    <tr key={s.id}>
                      <td>{shown(r.fact.report_period)}</td>
                      <td>{shown(r.fact.end_date)}</td>
                      <td>{r.fact.quantity_basis}</td>
                      <td>
                        <button
                          className="quiet"
                          aria-label={`View statement ${r.fact.report_period ?? "period not reported"}`}
                          onClick={() => setDetail(s.id)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <AccountSnapshots
        statementEditing={!!draft}
        onEditing={setAccountEditing}
        currency={currency}
        revision={revision}
        onChanged={onChanged}
        onStatus={setStatus}
        onError={setError}
      />
      {current && (
        <section className="panel" aria-label="Statement snapshot details">
          <div className="section-heading">
            <h2>Statement snapshot details</h2>
            <button
              type="button"
              className="quiet"
              disabled={accountEditing || !!draft}
              onClick={() => {
                setEditing({
                  id: current.id,
                  revision: current.revisions[0].revision,
                });
                setDraft(structuredClone(current.revisions[0].fact));
                setBasis("");
                setStatus("");
                setError("");
              }}
            >
              Correct statement
            </button>
            <button className="quiet" onClick={() => setDetail(null)}>
              Close details
            </button>
          </div>
          {current.revisions.map((r) => (
            <section aria-label={`Revision ${r.revision}`} key={r.revision}>
              <h3 className="snapshot-revision">
                Revision {r.revision}
                {r.revision === current.revisions[0].revision
                  ? " · Current"
                  : " · Retained original"}
              </h3>
              <Details
                values={[
                  ["Original report period", r.fact.report_period],
                  ["Start date", r.fact.start_date],
                  ["End date", r.fact.end_date],
                  ["Period basis", r.fact.period_basis],
                  ["Quantity basis", r.fact.quantity_basis],
                  ["HKD per USD", r.fact.hkd_per_usd],
                  ["Record basis", r.basis],
                  ["Recorded at (UTC)", r.recorded_at],
                  ["Notes", r.fact.notes],
                ]}
              />
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Reported security</th>
                      <th>Opening quantity</th>
                      <th>Closing quantity</th>
                      <th>Reported unit price</th>
                      <th>Reported market value</th>
                      <th>Trade-date comparison</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.fact.holdings.map(
                      (h, i) =>
                        h.currency === currency && (
                          <tr key={i}>
                            <td>
                              {h.code}
                              <span className="security-name">
                                {h.description_as_printed} · {h.currency}
                              </span>
                            </td>
                            <td>{shown(h.opening_quantity)}</td>
                            <td>{shown(h.closing_quantity)}</td>
                            <td>{shown(h.market_unit_price)}</td>
                            <td>{shown(h.reported_market_value)}</td>
                            <td>
                              {r.comparisons?.[i]?.available ? (
                                <>
                                  <span>
                                    Trade-date quantity:{" "}
                                    {r.comparisons[i].quantity}
                                  </span>
                                  <small>
                                    As of {r.fact.end_date}; inclusive trade
                                    date
                                  </small>
                                  <p>
                                    Difference (reported − trade-date):{" "}
                                    {r.comparisons[i].difference ??
                                      "Not reported"}
                                  </p>
                                  {r.fact.quantity_basis === "settlement" && (
                                    <small>
                                      Bank settlement basis can differ from
                                      trade-date quantities; executions are
                                      unchanged.
                                    </small>
                                  )}
                                </>
                              ) : (
                                r.comparisons?.[i]?.reason
                              )}
                            </td>
                          </tr>
                        ),
                    )}
                  </tbody>
                </table>
              </div>
              {r.fact.reported_portfolio_values
                .filter((a) => a.currency === currency)
                .map((a, i) => (
                  <p className="panel-note" key={i}>
                    Reported portfolio value · {a.currency}: {shown(a.amount)}
                  </p>
                ))}
            </section>
          ))}
        </section>
      )}
    </div>
  );
}
