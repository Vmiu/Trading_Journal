import { useEffect, useState } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";
import "./imports.css";
type Doc = {
  id?: string;
  source_key: string;
  filename: string;
  role: string;
  status: string;
  reason: string;
  sha256: string | null;
  size: number | null;
  media_type: string;
  original_path?: string | null;
  relative_path?: string | null;
};
type Row = {
  id: string;
  section: string;
  ordinal: number;
  fact_kind: string;
  fact_id: string;
  locator?: string;
  raw: Record<string, unknown>;
  gaps: { field: string; state: string }[];
  documents?: Doc[];
  current?: { deleted_at: string | null };
  outcome?: string;
  unresolved?: boolean;
  differences?: {
    field: string;
    current: unknown;
    incoming: unknown;
    protected?: boolean;
  }[];
  candidates?: { id: string; target: string; kind: string; source: unknown }[];
  resolution?: Record<string, string>;
  sources?: {
    document_id: string;
    source_key: string;
    role: string;
    status: string;
    filename: string;
  }[];
};
type Identity = { key: string; code: string; currency: string; name: string };
type Summary = { id: string; counts: Record<string, number> };
type Inspection = {
  identities: Identity[];
  counts: Record<string, number>;
  documents: Doc[];
};
type Preview = Inspection & {
  token: string;
  rows: Row[];
  warning: string;
  report: Record<string, number>;
};
type Batch = Summary & {
  profile: string;
  master_sha256: string;
  imported_at: string;
  rows: Row[];
  documents: Doc[];
  choices: unknown;
  manifest: unknown;
};

async function bytes(file: File) {
  const data = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}
function Counts({ counts }: { counts: Record<string, number> }) {
  return (
    <dl className="import-counts">
      {Object.entries(counts).map(([label, n]) => (
        <div key={label}>
          <dt>
            {label}: {n}
          </dt>
        </div>
      ))}
    </dl>
  );
}
function Documents({
  documents,
  saved = false,
}: {
  documents: Doc[];
  saved?: boolean;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Source ID / role</th>
            <th>Original file</th>
            <th>Availability</th>
            <th>Integrity</th>
          </tr>
        </thead>
        <tbody>
          {documents.map((d, i) => (
            <tr key={d.id || i}>
              <td>
                {d.source_key}
                <br />
                {d.role}
              </td>
              <td>
                {d.filename}
                <small style={{ display: "block", overflowWrap: "anywhere" }}>
                  {d.original_path}
                </small>
                {saved && (
                  <small style={{ display: "block", overflowWrap: "anywhere" }}>
                    Retained path: {d.relative_path || "Unavailable"}
                  </small>
                )}
                {saved && d.status === "available" && (
                  <div>
                    <a href={`/api/imports/sources/${d.id}?download=true`}>
                      Download {d.filename}
                    </a>
                    {[
                      "image/png",
                      "image/jpeg",
                      "text/plain",
                      "application/pdf",
                    ].includes(d.media_type) && (
                      <>
                        {" "}
                        ·{" "}
                        <a
                          href={`/api/imports/sources/${d.id}?download=false`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          View {d.filename}
                        </a>
                      </>
                    )}
                  </div>
                )}
              </td>
              <td>
                {d.status}
                <br />
                {d.reason}
              </td>
              <td>
                {d.size === null ? "Unknown size" : `${d.size} bytes`}
                <br />
                <small>{d.sha256 || "No source hash"}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Rows({
  rows,
  onEvidence,
}: {
  rows: Row[];
  onEvidence?: (row: Row) => void;
}) {
  const [section, setSection] = useState("all");
  return (
    <div data-testid="import-records">
      <label>
        Record type
        <select value={section} onChange={(e) => setSection(e.target.value)}>
          <option value="all">All classified records</option>
          {[
            "trades",
            "opening_positions",
            "statements",
            "positions",
            "income_and_charges",
            "account_snapshots",
          ].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {rows
        .filter((r) => section === "all" || section === r.section)
        .map((r) => (
          <article className="import-record" key={r.id}>
            <h3>
              {r.fact_kind} ·{" "}
              {String(
                r.raw.reference ||
                  r.raw.description_as_printed ||
                  r.raw.month ||
                  r.raw.as_of_date ||
                  "Source record",
              )}
            </h3>
            <p>
              Stable fact ID: <code>{r.fact_id}</code>
              <br />
              Original source observation ·{" "}
              {r.locator || `/${r.section}/${r.ordinal}`}
            </p>
            {r.outcome && (
              <p>
                Import result: {r.outcome}{" "}
                {r.resolution?.choice &&
                  `· Choice: ${r.resolution.choice} · Basis: ${r.resolution.basis}`}
              </p>
            )}
            {onEvidence && (
              <button onClick={() => onEvidence(r)}>Fact evidence</button>
            )}
            {r.gaps.length > 0 && (
              <p className="import-gap">
                Missing / uncertain:{" "}
                {r.gaps.map((g) => `${g.field}: ${g.state}`).join("; ")}
              </p>
            )}
            <p>
              Source associations:{" "}
              {r.sources?.map((s, i) => (
                <span key={i}>
                  {s.source_key} ({s.role}; {s.status}) ·{" "}
                </span>
              )) || "Available after saving"}
            </p>
            {r.documents && <Documents documents={r.documents} saved />}
            <details open>
              <summary>Original record and representations</summary>
              <pre>{JSON.stringify(r.raw, null, 2)}</pre>
            </details>
          </article>
        ))}
    </div>
  );
}
export function Imports({ revision, onChanged }: FeatureProps) {
  const [raw, setRaw] = useState(""),
    [roots, setRoots] = useState(""),
    [openings, setOpenings] = useState<Record<string, unknown>[]>([]);
  const [inspection, setInspection] = useState<Inspection | null>(null),
    [markets, setMarkets] = useState<Record<string, string>>({});
  const [reporting, setReporting] = useState(""),
    [evidence, setEvidence] = useState(""),
    [preview, setPreview] = useState<Preview | null>(null),
    [reviewed, setReviewed] = useState(false);
  const [resolutions, setResolutions] = useState<
    Record<string, Record<string, string>>
  >({});
  const [decisionsDirty, setDecisionsDirty] = useState(false);
  const [factEvidence, setFactEvidence] = useState<{
    id: string;
    kind: string;
    observations: Row[];
    revisions: unknown;
    current: unknown;
  } | null>(null);
  const [batches, setBatches] = useState<Summary[]>([]),
    [batch, setBatch] = useState<Batch | null>(null),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request<Summary[]>("/imports")
      .then(async (saved) => {
        setBatches(saved);
        if (saved.length)
          setBatch(await request<Batch>(`/imports/${saved[0].id}`));
      })
      .catch((e) => setError(e.message));
  }, [revision]);
  const payload = () => ({
    raw_base64: raw,
    source_roots: roots
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    markets,
    reporting_currency: reporting,
    mapping_evidence: evidence,
    opening_positions: openings,
    resolutions,
  });
  function invalidate() {
    setPreview(null);
    setReviewed(false);
    setStatus("");
  }
  async function act(task: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Unable to complete intake. Your input is retained.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="historical-intake">
      <h1>Historical intake</h1>
      <p>
        Fixed structured-history-v1 profile. Review added, duplicate, enriched
        and conflicting observations before one atomic import. Original
        evidence, unknown amounts and missing pages remain visible. Independent
        migration signoff remains pending.
      </p>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {
        <div className="import-form">
          <label>
            Structured history JSON
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f)
                  void act(async () => {
                    setRaw(await bytes(f));
                    setInspection(null);
                    setBatch(null);
                    setFactEvidence(null);
                    setResolutions({});
                    invalidate();
                  });
              }}
            />
          </label>
          <label>
            Authorized source directories
            <textarea
              value={roots}
              onChange={(e) => {
                setRoots(e.target.value);
                invalidate();
              }}
              placeholder="Absolute local directory, one per line"
            />
          </label>
          <p>
            Only referenced regular files within these directories will be read
            and copied. Blank directories preserve every original as
            unavailable. No workbook is modified.
          </p>
          <label>
            Opening estimates JSON (optional)
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f)
                  void act(async () => {
                    const value: unknown = JSON.parse(await f.text());
                    if (!Array.isArray(value))
                      throw new Error(
                        "Opening estimates must be an array of Opening Position inputs with optional source_id.",
                      );
                    setOpenings(value);
                    setInspection(null);
                    invalidate();
                  });
              }}
            />
          </label>
          <p>
            Opening estimates stay separate from real BUY and securities-event
            counts. Supply only independently supported observation and
            proxy-price facts.
          </p>
          <button
            disabled={!raw || busy}
            onClick={() =>
              void act(async () => {
                setInspection(
                  await request<Inspection>("/imports/inspect", payload()),
                );
                invalidate();
              })
            }
          >
            Inspect input
          </button>
          {inspection && (
            <>
              <h3>Explicit profile choices</h3>
              <p>
                Keep each printed description in its original row. Saved symbol
                identity uses the first description or existing saved metadata.
                This sets no provider quote mapping.
              </p>
              {inspection.identities.map((i) => (
                <label key={i.key}>
                  Market for {i.code} {i.currency}
                  <select
                    value={markets[i.key] || ""}
                    onChange={(e) => {
                      setMarkets({ ...markets, [i.key]: e.target.value });
                      invalidate();
                    }}
                  >
                    <option value="">Choose source-supported market</option>
                    <option value="HK">HK</option>
                    <option value="US">US</option>
                  </select>
                  <span>{i.name}</span>
                </label>
              ))}
              <label>
                Snapshot reporting currency
                <select
                  value={reporting}
                  onChange={(e) => {
                    setReporting(e.target.value);
                    invalidate();
                  }}
                >
                  <option value="">Choose reporting currency</option>
                  <option>HKD</option>
                  <option>USD</option>
                </select>
              </label>
              <label>
                Mapping evidence
                <textarea
                  value={evidence}
                  onChange={(e) => {
                    setEvidence(e.target.value);
                    invalidate();
                  }}
                />
              </label>
              <p>
                Monthly quantity basis is unspecified; report dates and exchange
                rates remain exactly as supplied. Category translation:
                Brokerage fee rebate → rebate; Custody or monthly fee →
                account_charge; Cash dividend, Dividend with option and Paid
                benefits → dividend. Confirm the original income semantics in
                your mapping evidence.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    setPreview(null);
                    setReviewed(false);
                    setPreview(
                      await request<Preview>("/imports/preview", payload()),
                    );
                    setDecisionsDirty(false);
                  })
                }
              >
                Preview intake
              </button>
            </>
          )}
          {preview && (
            <div data-testid="import-preview">
              <h3>Review intake</h3>
              <Counts counts={preview.counts} />
              <h3>Import report</h3>
              <Counts counts={preview.report} />
              {preview.rows
                .filter(
                  (r) =>
                    r.outcome === "Conflict" ||
                    r.outcome === "Suspected duplicate",
                )
                .map((r) => {
                  const locator = `/${r.section}/${r.ordinal}`;
                  const decision = resolutions[locator] || {};
                  const change = (field: string, value: string) => {
                    setResolutions({
                      ...resolutions,
                      [locator]: { ...decision, [field]: value },
                    });
                    setReviewed(false);
                    setDecisionsDirty(true);
                  };
                  return (
                    <article
                      className="import-record"
                      data-testid="import-decision"
                      key={locator}
                    >
                      <h3>
                        {r.outcome} · {String(r.raw.reference || locator)}
                      </h3>
                      <details>
                        <summary>Candidate source observations</summary>
                        <pre>{JSON.stringify(r.candidates, null, 2)}</pre>
                      </details>
                      <p>
                        Stable candidate: {r.fact_id}. Similar records without a
                        reference require your decision; legal identical
                        executions may remain separate.
                      </p>
                      {r.current?.deleted_at && (
                        <p>
                          Deleted stable fact · deleted at{" "}
                          {r.current.deleted_at}. Keep the deletion and retain
                          this source evidence. Use History &amp; order to
                          review recovery of Execution or IPO facts.
                        </p>
                      )}
                      <table>
                        <thead>
                          <tr>
                            <th>Field</th>
                            <th>Current fact</th>
                            <th>Incoming observation</th>
                          </tr>
                        </thead>
                        <tbody>
                          {r.differences?.map((d) => (
                            <tr key={d.field}>
                              <td>
                                {d.field}
                                {d.protected && " · Manually changed"}
                              </td>
                              <td>{JSON.stringify(d.current)}</td>
                              <td>{JSON.stringify(d.incoming)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {(r.candidates?.length || 0) > 1 && (
                        <label>
                          Candidate for {locator}
                          <select
                            aria-label={`Candidate for ${locator}`}
                            value={decision.target || ""}
                            onChange={(e) => change("target", e.target.value)}
                          >
                            <option value="">Choose stable candidate</option>
                            {r.candidates?.map((c) => (
                              <option key={c.id} value={c.target}>
                                {c.kind} {c.id}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label>
                        Decision for {locator}
                        <select
                          aria-label={`Decision for ${locator}`}
                          value={decision.choice || ""}
                          onChange={(e) => change("choice", e.target.value)}
                        >
                          <option value="">Choose after reviewing</option>
                          <option value="keep">
                            Keep current fact; retain incoming evidence
                          </option>
                          {!r.current?.deleted_at && (
                            <option value="incoming">
                              Use incoming differences on the same fact
                            </option>
                          )}
                          {r.outcome === "Suspected duplicate" && (
                            <option value="add">
                              Keep as a separate legitimate fact
                            </option>
                          )}
                        </select>
                      </label>
                      <label>
                        Decision basis for {locator}
                        <textarea
                          aria-label={`Decision basis for ${locator}`}
                          value={decision.basis || ""}
                          onChange={(e) => change("basis", e.target.value)}
                        />
                      </label>
                    </article>
                  );
                })}
              {decisionsDirty && (
                <p role="status">
                  Preview again to review the chosen resolutions and their
                  effect before importing.
                </p>
              )}
              <button
                onClick={() => {
                  setPreview(null);
                  setReviewed(false);
                  setDecisionsDirty(false);
                }}
              >
                Cancel import review
              </button>
              <p className="import-gap">{preview.warning}</p>
              <Documents documents={preview.documents} />
              <Rows rows={preview.rows} />
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={reviewed}
                  onChange={(e) => setReviewed(e.target.checked)}
                />
                I reviewed mapping choices, missing fields and source
                availability
              </label>
              <button
                disabled={
                  !reviewed ||
                  busy ||
                  decisionsDirty ||
                  preview.rows.some((r) => r.unresolved)
                }
                onClick={() =>
                  void act(async () => {
                    const saved = await request<Summary>("/imports/commit", {
                      ...payload(),
                      token: preview.token,
                      reviewed,
                    });
                    setBatch(await request<Batch>(`/imports/${saved.id}`));
                    setBatches([saved, ...batches]);
                    setStatus(
                      "History imported. Original evidence retained; independent migration signoff remains pending.",
                    );
                    setPreview(null);
                    onChanged();
                  })
                }
              >
                Import reviewed history
              </button>
            </div>
          )}
        </div>
      }
      {batches.length > 0 && (
        <label>
          Saved import batch
          <select
            value={batch?.id || ""}
            onChange={(e) =>
              void act(async () => {
                setBatch(await request<Batch>(`/imports/${e.target.value}`));
                setFactEvidence(null);
              })
            }
          >
            <option value="" disabled>
              Choose saved import
            </option>
            {batches.map((b, i) => (
              <option value={b.id} key={b.id}>
                Import {batches.length - i} · {b.id}
              </option>
            ))}
          </select>
        </label>
      )}
      {batch && (
        <>
          <h3>Saved intake</h3>
          <p>
            {batch.profile} · {batch.imported_at}
            <br />
            Stable batch ID: <code>{batch.id}</code>
            <br />
            Original JSON SHA-256: <code>{batch.master_sha256}</code>
          </p>
          <Counts counts={batch.counts} />
          <p>
            Original version evidence remains independent of later corrections.
            Extraction validation flags are preserved context, never independent
            signoff.
          </p>
          <Documents documents={batch.documents} saved />
          <Rows
            rows={batch.rows}
            onEvidence={(r) =>
              void act(async () =>
                setFactEvidence(
                  await request(`/imports/facts/${r.fact_kind}/${r.fact_id}`),
                ),
              )
            }
          />
          {factEvidence && (
            <div data-testid="import-fact-evidence">
              <h3>All observations for stable fact {factEvidence.id}</h3>
              <p>
                Original source versions and later report periods stay separate
                from the current fact and user order.
              </p>
              <Rows rows={factEvidence.observations} />
              <h3>Retained fact revisions and decision bases</h3>
              <pre>{JSON.stringify(factEvidence.revisions, null, 2)}</pre>
              <h3>Current fact</h3>
              <pre>{JSON.stringify(factEvidence.current, null, 2)}</pre>
            </div>
          )}
          <details data-testid="import-manifest" open>
            <summary>
              Original root context, named subtotals and mapping evidence
            </summary>
            <p>
              Named reported deposits and investments are retained as reported
              facts; derived combined assets remain derived source context. No
              account return is inferred.
            </p>
            <pre>{JSON.stringify(batch.choices, null, 2)}</pre>
            <pre>{JSON.stringify(batch.manifest, null, 2)}</pre>
          </details>
        </>
      )}
    </section>
  );
}
