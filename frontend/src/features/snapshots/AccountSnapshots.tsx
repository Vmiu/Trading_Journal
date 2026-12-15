import { useEffect, useState, type FormEvent } from "react";
import { request, type Currency } from "../../api";
import type { FeatureProps } from "../types";
import { Details, Field, shown, type SnapshotRecord } from "./shared";

type Component = {
  category: string;
  currency: Currency;
  reported_balance: string | null;
  reported_hkd_equivalent: string | null;
};
type Account = {
  reporting_currency: Currency;
  as_of_date: string;
  date_basis: string;
  components: Component[];
  reported_totals: { currency: Currency; amount: string | null }[];
  notes: string;
};
const blankComponent = (currency: Currency): Component => ({
  category: "",
  currency,
  reported_balance: null,
  reported_hkd_equivalent: null,
});
const signedPattern = "-?[0-9]{1,18}(\\.[0-9]{1,8})?";
function BalanceField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <label>
      {label}
      <input
        aria-label={label}
        inputMode="decimal"
        pattern={signedPattern}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </label>
  );
}

export function AccountSnapshots({
  currency,
  revision,
  onChanged,
  onStatus,
  onError,
  statementEditing,
  onEditing,
}: FeatureProps & {
  statementEditing: boolean;
  onEditing: (value: boolean) => void;
  onStatus: (value: string) => void;
  onError: (value: string) => void;
}) {
  const [records, setRecords] = useState<SnapshotRecord<Account>[]>([]);
  const [draft, setDraft] = useState<Account | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    revision: number;
  } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [basis, setBasis] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    request<SnapshotRecord<Account>[]>(
      `/snapshots/accounts?currency=${currency}`,
    )
      .then((r) => {
        if (active) setRecords(r);
      })
      .catch((e) => {
        if (active) onError(e.message);
      });
    return () => {
      active = false;
    };
  }, [currency, revision, onError]);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    onError("");
    onStatus("");
    try {
      await request(`/snapshots/accounts${editing ? `/${editing.id}` : ""}`, {
        fact: draft,
        basis,
        base_revision: editing?.revision ?? null,
      });
      setDraft(null);
      onChanged();
      onStatus(
        editing
          ? "Account correction saved; previous revisions retained."
          : "Account snapshot saved to your local journal.",
      );
      setEditing(null);
    } catch (e) {
      onError(
        `Account snapshot could not be saved. ${e instanceof Error ? e.message : "Please retry."}`,
      );
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    onEditing(draft !== null);
  }, [draft, onEditing]);
  const current = records.find((r) => r.id === detail);
  return (
    <>
      <section className="panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">DATED OBSERVATIONS</p>
            <h2>Account snapshots</h2>
          </div>
          <button
            disabled={statementEditing || !!draft}
            onClick={() => {
              setDraft({
                reporting_currency: currency,
                as_of_date: "",
                date_basis: "",
                components: [blankComponent(currency)],
                reported_totals: [],
                notes: "",
              });
              setEditing(null);
              setBasis("");
              onError("");
              onStatus("");
            }}
          >
            Record account snapshot
          </button>
        </div>
        {!records.length ? (
          <p className="panel-note">No account snapshots in {currency} yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>As-of date</th>
                  <th>Date basis</th>
                  <th>Revision</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id}>
                    <td>{r.revisions[0].fact.as_of_date}</td>
                    <td>{r.revisions[0].fact.date_basis}</td>
                    <td>{r.revisions[0].revision}</td>
                    <td>
                      <button
                        className="quiet"
                        aria-label={`View account snapshot ${r.revisions[0].fact.as_of_date}`}
                        onClick={() => setDetail(r.id)}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="panel-note">
          Cash is not extrapolated to any other date or used as a return
          denominator. Reported totals remain source facts.
        </p>
      </section>
      {draft && (
        <section className="panel">
          <div className="section-heading">
            <h2>
              {editing ? "Correct account snapshot" : "Record account snapshot"}
            </h2>
            <button className="quiet" onClick={() => setDraft(null)}>
              Cancel account entry
            </button>
          </div>
          <form onSubmit={save}>
            <fieldset disabled={saving}>
              <legend>Observation date</legend>
              <div className="form-grid">
                <Field
                  label="As-of date"
                  type="date"
                  value={draft.as_of_date}
                  required
                  onChange={(v) => setDraft({ ...draft, as_of_date: v || "" })}
                />
                <Field
                  label="Date basis"
                  value={draft.date_basis}
                  required
                  onChange={(v) => setDraft({ ...draft, date_basis: v || "" })}
                />
              </div>
            </fieldset>
            {draft.components.map((c, i) => {
              const update = (patch: Partial<Component>) =>
                setDraft({
                  ...draft,
                  components: draft.components.map((item, j) =>
                    j === i ? { ...item, ...patch } : item,
                  ),
                });
              return (
                <fieldset disabled={saving} className="snapshot-row" key={i}>
                  <legend>Reported component {i + 1}</legend>
                  <div className="form-grid">
                    <Field
                      label="Component category"
                      value={c.category}
                      required
                      onChange={(v) => update({ category: v || "" })}
                    />
                    <label>
                      Component currency
                      <select
                        aria-label="Component currency"
                        value={c.currency}
                        onChange={(e) =>
                          update({ currency: e.target.value as Currency })
                        }
                      >
                        <option>HKD</option>
                        <option>USD</option>
                      </select>
                    </label>
                    <BalanceField
                      label="Reported balance"
                      value={c.reported_balance}
                      onChange={(v) => update({ reported_balance: v })}
                    />
                    <BalanceField
                      label="Reported HKD equivalent"
                      value={c.reported_hkd_equivalent}
                      onChange={(v) => update({ reported_hkd_equivalent: v })}
                    />
                  </div>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        components: draft.components.filter((_, j) => j !== i),
                      })
                    }
                  >
                    Remove component {i + 1}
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
                  components: [...draft.components, blankComponent(currency)],
                })
              }
            >
              Add component
            </button>
            <fieldset disabled={saving}>
              <legend>Reported totals</legend>
              <p className="snapshot-hint">
                Copy totals from the source. Component sums and exchange rates
                never overwrite these values.
              </p>
              {draft.reported_totals.map((a, i) => (
                <div className="snapshot-amount-row" key={i}>
                  <label>
                    Total currency
                    <select
                      aria-label="Total currency"
                      value={a.currency}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          reported_totals: draft.reported_totals.map(
                            (item, j) =>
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
                  <BalanceField
                    label="Reported account total amount"
                    value={a.amount}
                    onChange={(v) =>
                      setDraft({
                        ...draft,
                        reported_totals: draft.reported_totals.map((item, j) =>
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
                        reported_totals: draft.reported_totals.filter(
                          (_, j) => j !== i,
                        ),
                      })
                    }
                  >
                    Remove total {i + 1}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  setDraft({
                    ...draft,
                    reported_totals: [
                      ...draft.reported_totals,
                      { currency, amount: null },
                    ],
                  })
                }
              >
                Add reported account total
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
                  label="Account notes"
                  value={draft.notes}
                  onChange={(v) => setDraft({ ...draft, notes: v || "" })}
                />
              </div>
            </fieldset>
            <div className="form-footer">
              <p>Saving affects this dated snapshot only.</p>
              <button disabled={saving}>
                {editing ? "Save account correction" : "Save account snapshot"}
              </button>
            </div>
          </form>
        </section>
      )}
      {current && (
        <section className="panel" aria-label="Account snapshot details">
          <div className="section-heading">
            <h2>Account snapshot details</h2>
            <button
              className="quiet"
              disabled={statementEditing || !!draft}
              onClick={() => {
                setEditing({
                  id: current.id,
                  revision: current.revisions[0].revision,
                });
                setDraft(structuredClone(current.revisions[0].fact));
                setBasis("");
                onStatus("");
                onError("");
              }}
            >
              Correct account snapshot
            </button>
            <button className="quiet" onClick={() => setDetail(null)}>
              Close account details
            </button>
          </div>
          {current.revisions.map((r) => (
            <section
              key={r.revision}
              aria-label={`Account revision ${r.revision}`}
            >
              <h3 className="snapshot-revision">
                Revision {r.revision}
                {r.revision === current.revisions[0].revision
                  ? " · Current"
                  : " · Retained original"}
              </h3>
              <Details
                values={[
                  ["As-of date", r.fact.as_of_date],
                  ["Date basis", r.fact.date_basis],
                  ["Record basis", r.basis],
                  ["Recorded at (UTC)", r.recorded_at],
                  ["Notes", r.fact.notes],
                ]}
              />
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Reported component</th>
                      <th>Currency</th>
                      <th>Reported balance</th>
                      <th>Reported HKD equivalent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.fact.components
                      .filter((c) => c.currency === currency)
                      .map((c, i) => (
                        <tr key={i}>
                          <td>{c.category}</td>
                          <td>{c.currency}</td>
                          <td>{shown(c.reported_balance)}</td>
                          <td>{shown(c.reported_hkd_equivalent)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {!r.fact.components.some((c) => c.currency === currency) && (
                <p className="panel-note">
                  No reported components in {currency} in this revision. Other
                  currencies remain in their own views.
                </p>
              )}
              {r.fact.reported_totals
                .filter((a) => a.currency === currency)
                .map((a, i) => (
                  <p key={i} className="panel-note">
                    Reported total · {a.currency}: {shown(a.amount)}
                  </p>
                ))}
            </section>
          ))}
          <p className="panel-note">
            Cash is not extrapolated to other dates. This observation is not
            assumed to be month end and is not an account return denominator.
          </p>
        </section>
      )}
    </>
  );
}
