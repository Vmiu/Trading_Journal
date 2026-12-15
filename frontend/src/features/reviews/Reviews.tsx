import { useEffect, useState, type FormEvent } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";
import "./reviews.css";
type Attachment = {
  id: string;
  filename: string;
  media_type: string;
  size: number;
  created_at: string;
};
type Item = {
  id: string;
  side: string;
  trade_date: string;
  quantity: string;
  reference: string;
  deleted_at: string | null;
  code: string;
  name: string;
  reason: string | null;
  notes: string | null;
  strategy: string | null;
  strategy_group: string;
  recorded_at: string | null;
  modified_at: string | null;
  attachments: Attachment[];
};
type Data = {
  items: Item[];
  strategies: { id: string; name: string }[];
  coverage: { sell_count: number; tagged_sell_count: number };
};
export function Reviews({ currency, revision, onChanged }: FeatureProps) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [status, setStatus] = useState("");
  const [edit, setEdit] = useState<Item | null>(null),
    [editKey, setEditKey] = useState(0),
    [strategy, setStrategy] = useState(""),
    [reason, setReason] = useState(""),
    [notes, setNotes] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [visible, setVisible] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setData(null);
    request<Data>(`/reviews?currency=${currency}`)
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [currency, revision]);
  function open(item: Item) {
    setEdit(item);
    setEditKey((key) => key + 1);
    setStrategy(item.strategy || "");
    setReason(item.reason || "");
    setNotes(item.notes || "");
    setFile(null);
    setError("");
    setStatus("");
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!edit) return;
    setBusy(true);
    setError("");
    try {
      let screenshot: { filename: string; data: string } | undefined;
      if (file) {
        if (file.size > 4 * 1024 * 1024)
          throw new Error(
            "Screenshots must be no larger than 4 MiB. Your input is still here.",
          );
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 8192)
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        screenshot = { filename: file.name, data: btoa(binary) };
      }
      await request(`/reviews/${edit.id}`, {
        strategy,
        reason,
        notes,
        expected_modified_at: edit.modified_at,
        screenshot,
      });
      setEdit(null);
      setFile(null);
      setStatus("Review saved locally.");
      onChanged();
    } catch (e) {
      const message = (e as Error).message;
      if (message.startsWith("This review changed elsewhere.")) {
        // Refresh saved cards without replacing the draft. Explicit reopening adopts the latest version.
        try {
          setData(await request<Data>(`/reviews?currency=${currency}`));
        } catch (refreshError) {
          setError(`${message} ${(refreshError as Error).message}`);
          return;
        }
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="page-header">
        <div>
          <p className="eyebrow">AFTER-THE-FACT NOTES · {currency}</p>
          <h1>Execution reviews</h1>
          <p>
            Optional reflections on each Execution. Recording and modification
            times describe when you saved this review, never a pre-trade plan.
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p role="status">{status}</p>
      <section className="panel review-panel" aria-label="Strategy coverage">
        <h2>Strategy coverage</h2>
        <p>
          Tagged SELL executions: {data?.coverage.tagged_sell_count ?? 0} /{" "}
          {data?.coverage.sell_count ?? 0}. Untagged SELL executions:{" "}
          {data
            ? data.coverage.sell_count - data.coverage.tagged_sell_count
            : 0}
          .
        </p>
        <p>
          Each sale uses only its own primary strategy. Blank strategies are
          Untagged. Coverage includes active SELL facts in {currency},
          regardless of whether P&amp;L can be calculated. Deleted facts are
          retained below and excluded from coverage.
        </p>
      </section>
      {edit && (
        <section
          className="panel review-panel"
          aria-label="Edit execution review"
        >
          <h2>Edit execution review</h2>
          <p>
            {edit.side} · {edit.reference || edit.code} · {edit.trade_date} ·
            Stable Execution ID {edit.id}
          </p>
          <form onSubmit={save}>
            <fieldset disabled={busy}>
              <legend>All review fields are optional</legend>
              <div className="form-grid">
                <label>
                  Primary strategy
                  <input
                    list="review-strategies"
                    maxLength={100}
                    value={strategy}
                    onChange={(e) => setStrategy(e.target.value)}
                  />
                </label>
                <datalist id="review-strategies">
                  {data?.strategies.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
                <label>
                  Buy / sell reason
                  <textarea
                    maxLength={4000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <label className="wide">
                  Review notes
                  <textarea
                    rows={4}
                    maxLength={20000}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </label>
                <label className="wide">
                  Screenshot
                  <input
                    key={editKey}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                  <small>
                    PNG, JPEG or WebP · up to 4 MiB per image. Save again to add
                    another screenshot. Existing images remain attached.
                  </small>
                </label>
              </div>
              <div className="form-footer">
                <button
                  type="button"
                  className="quiet"
                  onClick={() => setEdit(null)}
                >
                  Cancel review
                </button>
                <button>Save review</button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      {data?.items.length === 0 && (
        <section className="panel">
          <p>
            No Executions in {currency}. Record facts in Executions &amp;
            positions first; reviews never block that save.
          </p>
        </section>
      )}
      {data?.items.map((item) => (
        <article
          className="panel execution-review"
          aria-label={`Review ${item.reference || item.id}`}
          key={item.id}
        >
          <div className="review-heading">
            <div>
              <h2>
                {item.code} · {item.side} · {item.trade_date}
              </h2>
              <p>
                {item.name} · Quantity {item.quantity} ·{" "}
                {item.reference || "No reference"}{" "}
                {item.deleted_at && (
                  <span className="badge">Deleted fact · review retained</span>
                )}
              </p>
            </div>
            <span className="badge">{item.strategy_group}</span>
          </div>
          <p className="review-id">Stable Execution ID: {item.id}</p>
          <dl className="review-content">
            <dt>Buy / sell reason</dt>
            <dd>{item.reason || "No reason recorded"}</dd>
            <dt>Review notes</dt>
            <dd>{item.notes || "No notes recorded"}</dd>
          </dl>
          <p className="review-time">
            Recorded at {item.recorded_at || "Not recorded"}
            <br />
            Modified at {item.modified_at || "Not recorded"}
            {item.recorded_at && " · UTC · after-the-fact review"}
          </p>
          {item.attachments.map((a) => (
            <div className="review-attachment" key={a.id}>
              <p>
                {a.filename} · {a.size} bytes · Added {a.created_at}
              </p>
              <button
                className="quiet"
                onClick={() =>
                  setVisible((v) =>
                    v.includes(a.id)
                      ? v.filter((id) => id !== a.id)
                      : [...v, a.id],
                  )
                }
              >
                {visible.includes(a.id) ? "Hide" : "View"} {a.filename}
              </button>{" "}
              <a
                href={`/api/reviews/attachments/${a.id}?download=true`}
                download
              >
                Download {a.filename}
              </a>
              {visible.includes(a.id) && (
                <img
                  src={`/api/reviews/attachments/${a.id}`}
                  alt={a.filename}
                  onError={() =>
                    setError(
                      `Could not view ${a.filename}. The local screenshot may be unavailable; try downloading it or restoring a backup.`,
                    )
                  }
                />
              )}
            </div>
          ))}
          <button className="quiet" onClick={() => open(item)}>
            Edit review
          </button>
        </article>
      ))}
    </>
  );
}
