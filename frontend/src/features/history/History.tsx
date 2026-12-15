import { useEffect, useState, type FormEvent } from "react";
import { request, decimal } from "../../api";
import type { FeatureProps } from "../types";
type FactData = Record<
  string,
  string | null | boolean | Record<string, string>
>;
type Fact = {
  kind: string;
  id: string;
  revision: number;
  record: FactData;
  deleted_at: string | null;
};
type Member = {
  key: string;
  kind: string;
  side: string;
  reference: string;
  quantity: string;
  trade_time: string | null;
};
type Group = {
  symbol_id: string;
  code: string;
  currency: string;
  trade_date: string;
  status: string;
  basis: string;
  stale_override: boolean;
  original: string[];
  members: Member[];
};
type Change = {
  kind: string;
  id: string;
  expected_revision?: number;
  action: string;
  basis: string;
  record:
    | FactData
    | { trade_date: string; currency: string; members: string[] };
};
type Result = {
  id: string;
  code: string;
  quantity: string | null;
  trade_date?: string;
  reference?: string;
  remaining_cost?: string | null;
  matched_cost?: string | null;
  realized_pnl?: string | null;
  suspension?: {
    date: string | null;
    reason: string;
    company_action_id?: string;
    requested?: string;
    available?: string;
    affected_records: { kind: string; id: string }[];
  };
};
type Impact = {
  token: string;
  from_date: string;
  through_date: string;
  changes: {
    currency: string;
    type: string;
    id: string;
    before: Result | null;
    after: Result | null;
  }[];
  affected_records: { kind: string; id: string; record: FactData }[];
};
function result(r: Result | null) {
  return !r
    ? "No effective result"
    : r.suspension
      ? `Suspended from ${r.suspension.date || "unknown effective date"}: ${r.suspension.company_action_id ? "" : `requested ${r.suspension.requested}, available ${r.suspension.available}. `}${r.suspension.reason}`
      : `Quantity ${r.quantity}; cost ${decimal(r.remaining_cost === undefined ? (r.matched_cost ?? null) : r.remaining_cost)}${r.realized_pnl !== undefined ? `; P&L ${decimal(r.realized_pnl)}` : ""}`;
}
export function useHistoryChange(onChanged: () => void) {
  const [pending, setPending] = useState<{
    change: Change;
    impact: Impact;
    resolve: (saved: boolean) => void;
  } | null>(null);
  const [error, setError] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false);
  async function review(change: Change) {
    const impact = await request<Impact>("/history/preview", change);
    setConfirmed(false);
    setError("");
    return new Promise<boolean>((resolve) =>
      setPending({ change, impact, resolve }),
    );
  }
  async function apply() {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      await request("/history/apply", {
        ...pending.change,
        token: pending.impact.token,
        confirmed,
      });
      pending.resolve(true);
      setPending(null);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const panel = pending && (
    <section className="panel" aria-label="Impact preview">
      <h2>Impact preview</h2>
      <p>
        Recalculate from {pending.impact.from_date} through{" "}
        {pending.impact.through_date}. Saved facts remain available with stable
        IDs.
      </p>
      <p>Basis: {pending.change.basis}</p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Security / range</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {pending.impact.changes.map((c) => (
              <tr key={c.type + c.id}>
                <td>
                  {c.currency} · {c.after?.code || c.before?.code} · {c.type}{" "}
                  {c.after?.trade_date || c.before?.trade_date || "Current"}
                  <small className="security-name">
                    {c.after?.reference || c.before?.reference} · {c.id}
                  </small>
                </td>
                <td>{result(c.before)}</td>
                <td>{result(c.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pending.impact.changes.length === 0 && (
        <p>No effective quantity or monetary change.</p>
      )}
      <details>
        <summary>Affected history and stable fact references</summary>
        {pending.impact.affected_records.map((f) => (
          <p key={f.kind + f.id}>
            {f.kind} ·{" "}
            {String(f.record.reference || f.record.observation_date || "")} ·{" "}
            {f.id}
          </p>
        ))}
      </details>
      <p>
        Suspension preserves earlier valid sales and other securities. A later
        acquisition cannot resolve an earlier missing quantity.
      </p>
      {pending.change.action === "deleted" && (
        <label className="checkbox-label">
          <input
            type="checkbox"
            aria-label="Confirm deletion"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          Confirm deletion; original versions and recovery evidence remain
        </label>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="form-footer">
        <button
          className="quiet"
          disabled={busy}
          onClick={() => {
            pending.resolve(false);
            setPending(null);
          }}
        >
          Cancel preview
        </button>
        <button
          disabled={busy || (pending.change.action === "deleted" && !confirmed)}
          onClick={apply}
        >
          Apply reviewed change
        </button>
      </div>
    </section>
  );
  return { review, panel, pending: !!pending };
}
const names: Record<string, string> = {
  quantity: "Quantity",
  price: "Execution price",
  net_settlement: "Net settlement",
  trade_date: "Trade date",
  trade_time: "Trade time",
  timezone: "Time zone",
  settlement_date: "Settlement date",
  reference: "Reference",
  report_period: "Report period",
  fee_status: "Fee disclosure",
  fee_amount: "Disclosed fee amount",
  fees_complete: "Complete total fees",
  side: "Side",
  event_date: "Event date",
  total_cost: "Total cost",
  actual_acquisition_date: "Actual acquisition date",
  source: "Source evidence",
  observation_date: "Observation date",
  proxy_price: "Proxy unit price",
  price_source_date: "Price source date",
  price_source: "Price source",
  estimation_basis: "Estimation basis",
};
export function History({ currency, revision, onChanged }: FeatureProps) {
  const [facts, setFacts] = useState<Fact[]>([]),
    [groups, setGroups] = useState<Group[]>([]),
    [error, setError] = useState(""),
    [status, setStatus] = useState("");
  const [editing, setEditing] = useState<{
    fact: Fact;
    action: string;
    record: FactData;
  } | null>(null);
  const [versions, setVersions] = useState<{
    fact: Fact;
    items: {
      revision: number;
      action: string;
      recorded_at: string;
      basis: string;
      record: FactData;
    }[];
  } | null>(null);
  const [order, setOrder] = useState<{
    group: Group;
    members: Member[];
  } | null>(null);
  const [orderVersions, setOrderVersions] = useState<
    | {
        sequence: number;
        trade_date: string;
        basis: string;
        recorded_at: string;
        reset: number;
      }[]
    | null
  >(null);
  const changes = useHistoryChange(onChanged);
  useEffect(() => {
    let active = true;
    request<{ facts: Fact[]; groups: Group[] }>(`/history?currency=${currency}`)
      .then((data) => {
        if (active) {
          setFacts(data.facts);
          setGroups(data.groups);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(`Could not refresh history. ${e.message}`);
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    try {
      setError("");
      if (
        await changes.review({
          kind: editing.fact.kind,
          id: editing.fact.id,
          expected_revision: editing.fact.revision,
          action: editing.action,
          basis: String(form.get("basis") || ""),
          record: editing.record,
        })
      ) {
        setEditing(null);
        setVersions(null);
        setStatus("History change saved locally.");
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function saveOrder(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!order) return;
    const form = new FormData(e.currentTarget);
    try {
      setError("");
      if (
        await changes.review({
          kind: "ORDER",
          id: order.group.symbol_id,
          action: form.get("reset") === "on" ? "reset" : "ordered",
          basis: String(form.get("basis") || ""),
          record: {
            trade_date: order.group.trade_date,
            currency,
            members: order.members.map((m) => m.key),
          },
        })
      ) {
        setOrder(null);
        setStatus("Order saved with evidence.");
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">RETAINED FACTS · {currency}</p>
          <h1>History & order</h1>
          <p>
            Review the impact before changing facts. Original versions, source
            order and stable links remain available.
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p role="status">{status}</p>
      {editing && (
        <section className="panel" aria-label="Change fact">
          <h2>
            {editing.action === "deleted"
              ? "Delete fact"
              : editing.action === "restored"
                ? "Restore fact"
                : "Edit fact"}
          </h2>
          <p>
            {editing.fact.kind} · Stable ID {editing.fact.id}
          </p>
          <form onSubmit={save}>
            <fieldset disabled={changes.pending}>
              <legend>Proposed fact</legend>
              <div className="form-grid">
                {editing.action !== "deleted" &&
                  Object.entries(editing.record).map(([key, val]) =>
                    key === "symbol" ? (
                      <div className="wide" key={key}>
                        <h3>Security identity</h3>
                        {Object.entries(val as Record<string, string>).map(
                          ([k, v]) => (
                            <label key={k}>
                              {`Security ${k}`}
                              <input
                                value={v}
                                readOnly={
                                  editing.fact.kind === "OPENING_POSITION"
                                }
                                onChange={(e) =>
                                  setEditing({
                                    ...editing,
                                    record: {
                                      ...editing.record,
                                      symbol: {
                                        ...(editing.record.symbol as Record<
                                          string,
                                          string
                                        >),
                                        [k]: e.target.value,
                                      },
                                    },
                                  })
                                }
                              />
                            </label>
                          ),
                        )}
                      </div>
                    ) : (
                      <label key={key}>
                        {names[key] || key}
                        {typeof val === "boolean" || key === "fees_complete" ? (
                          <input
                            type="checkbox"
                            checked={!!val}
                            onChange={(e) =>
                              setEditing({
                                ...editing,
                                record: {
                                  ...editing.record,
                                  [key]: e.target.checked,
                                },
                              })
                            }
                          />
                        ) : (
                          <input
                            value={String(val ?? "")}
                            type={
                              key.endsWith("_date")
                                ? "date"
                                : key === "trade_time"
                                  ? "time"
                                  : "text"
                            }
                            step={key === "trade_time" ? "1" : undefined}
                            onChange={(e) =>
                              setEditing({
                                ...editing,
                                record: {
                                  ...editing.record,
                                  [key]:
                                    e.target.value ||
                                    ([
                                      "price",
                                      "net_settlement",
                                      "trade_time",
                                      "timezone",
                                      "settlement_date",
                                      "fee_amount",
                                      "actual_acquisition_date",
                                      "total_cost",
                                    ].includes(key)
                                      ? null
                                      : ""),
                                },
                              })
                            }
                          />
                        )}
                      </label>
                    ),
                  )}
                <label className="wide">
                  Change basis
                  <input name="basis" required maxLength={4000} />
                </label>
              </div>
            </fieldset>
            <div className="form-footer">
              <button
                type="button"
                className="quiet"
                onClick={() => setEditing(null)}
              >
                Cancel editing
              </button>
              <button disabled={changes.pending}>Preview impact</button>
            </div>
          </form>
        </section>
      )}
      {changes.panel}
      <section className="panel" aria-label="Historical facts">
        <h2>Historical facts</h2>
        {facts.map((f) => (
          <article key={f.kind + f.id} className="opening-fact">
            <h3>
              {String((f.record.symbol as Record<string, string>).code)} ·{" "}
              {f.kind} ·{" "}
              {String(
                f.record.reference ||
                  f.record.observation_date ||
                  "No reference",
              )}
            </h3>
            <p>
              Stable ID: {f.id} ·{" "}
              {f.deleted_at ? "Deleted — retained for recovery" : "Active"} ·
              Quantity {String(f.record.quantity)}
            </p>
            <div className="form-footer">
              {!f.deleted_at && (
                <>
                  <button
                    className="quiet"
                    onClick={() => {
                      setEditing({
                        fact: f,
                        action: "corrected",
                        record: f.record,
                      });
                      setVersions(null);
                    }}
                  >
                    Edit fact
                  </button>
                  <button
                    className="quiet"
                    onClick={() => {
                      setEditing({
                        fact: f,
                        action: "deleted",
                        record: f.record,
                      });
                      setVersions(null);
                    }}
                  >
                    Delete fact
                  </button>
                </>
              )}
              <button
                className="quiet"
                onClick={async () => {
                  try {
                    setVersions({
                      fact: f,
                      items: await request(`/history/${f.kind}/${f.id}`),
                    });
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Version history
              </button>
            </div>
          </article>
        ))}
      </section>
      {versions && (
        <section className="panel" aria-label="Fact versions">
          <h2>Fact versions</h2>
          <p>Stable ID: {versions.fact.id}</p>
          {versions.items.map((v) => (
            <article key={v.revision} className="opening-fact">
              <h3>
                Version {v.revision} · {v.action}
              </h3>
              <p>
                {v.recorded_at} · {v.basis}
              </p>
              <dl className="details">
                {Object.entries(v.record).map(([k, val]) => (
                  <div key={k}>
                    <dt>{names[k] || k}</dt>
                    <dd>
                      {typeof val === "object" && val !== null
                        ? Object.values(val).join(" · ")
                        : String(val ?? "Unknown")}
                    </dd>
                  </div>
                ))}
              </dl>
              <button
                className="quiet"
                onClick={() =>
                  setEditing({
                    fact: versions.fact,
                    action: "restored",
                    record: v.record,
                  })
                }
              >
                Restore version {v.revision}
              </button>
            </article>
          ))}
        </section>
      )}
      <section className="panel" aria-label="Same-day order">
        <h2>Same-day order</h2>
        <p>
          Date-only facts retain their precision. Mixed timed and date-only
          facts keep original order for the entire security/day. No midnight or
          minute is inferred.
        </p>
        {groups.map((g) => (
          <article className="opening-fact" key={g.symbol_id + g.trade_date}>
            <h3>
              {g.code} · {g.trade_date} ·{" "}
              <span className="badge">{g.status}</span>
            </h3>
            <p>
              {g.basis}
              {g.stale_override &&
                " · Previous order no longer matches this group; original order applies."}
            </p>
            <ol>
              {g.members.map((m) => (
                <li key={m.key}>
                  {m.side} · {m.reference || m.kind} · {m.quantity} ·{" "}
                  {m.trade_time || "Date only"}
                </li>
              ))}
            </ol>
            <details>
              <summary>Original source / entry order</summary>
              <p>
                This retained order is independent of the current user order.
                Date-only facts do not establish actual intraday timing.
              </p>
              <ol aria-label="Original source / entry order">
                {g.original.map((key) => {
                  const m = g.members.find((member) => member.key === key)!;
                  return (
                    <li key={key}>
                      {m.side} · {m.reference || m.kind} · {m.quantity} ·{" "}
                      {m.trade_time || "Date only"}
                    </li>
                  );
                })}
              </ol>
            </details>
            <button
              className="quiet"
              onClick={() => setOrder({ group: g, members: g.members })}
            >
              Adjust order {g.code} {g.trade_date}
            </button>
            <button
              className="quiet"
              onClick={async () => {
                try {
                  const all = await request<
                    {
                      sequence: number;
                      trade_date: string;
                      basis: string;
                      recorded_at: string;
                      reset: number;
                    }[]
                  >(`/history/ORDER/${g.symbol_id}`);
                  setOrderVersions(
                    all.filter((v) => v.trade_date === g.trade_date),
                  );
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Order history {g.code} {g.trade_date}
            </button>
          </article>
        ))}
      </section>
      {orderVersions && (
        <section className="panel" aria-label="Order versions">
          <h2>Order versions</h2>
          {orderVersions.map((v) => (
            <p key={v.sequence}>
              {v.recorded_at} ·{" "}
              {v.reset ? "Reset original order" : "User specified order"} ·{" "}
              {v.basis}
            </p>
          ))}
        </section>
      )}
      {order && (
        <section className="panel" aria-label="Adjust order">
          <h2>
            Adjust order · {order.group.code} · {order.group.trade_date}
          </h2>
          <form onSubmit={saveOrder}>
            <ol>
              {order.members.map((m, i) => (
                <li key={m.key}>
                  {m.side} · {m.reference || m.kind}
                  <button
                    type="button"
                    className="quiet"
                    aria-label={`Move up ${m.reference || m.kind}`}
                    disabled={i === 0}
                    onClick={() => {
                      const members = [...order.members];
                      [members[i - 1], members[i]] = [
                        members[i],
                        members[i - 1],
                      ];
                      setOrder({ ...order, members });
                    }}
                  >
                    Move up
                  </button>
                </li>
              ))}
            </ol>
            <label>
              Order basis
              <input name="basis" required maxLength={4000} />
            </label>
            <label className="checkbox-label">
              <input name="reset" type="checkbox" />
              Reset original order (retains this change in history)
            </label>
            <button>Preview order impact</button>
          </form>
        </section>
      )}
    </>
  );
}
