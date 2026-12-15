import { useEffect, useState } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";
import "./migration.css";

type Row = {
  layer: string;
  key: string;
  expected: unknown;
  actual: unknown;
  status: string;
  reason: string;
  requires_correction?: boolean;
  differences?: {
    path: string;
    expected: unknown;
    actual: unknown;
    reason: string;
  }[];
};
type EvidenceEvent = {
  id: string;
  kind: string;
  recorded_at: string;
  stale?: boolean;
  effective_blockers?: string[];
  payload: {
    reviewer?: string;
    basis?: string;
    key?: string;
    reason?: string;
    evidence?: string;
    comparison_id?: string;
    raw_sha256?: string;
    canonical_sha256?: string;
    document?: { reporter: string; basis: string };
    blockers?: string[];
    fingerprint?: string;
    rows?: Row[];
    audit?: unknown;
  };
};
type Baseline = {
  id: string;
  filename: string;
  recorded_at: string;
  raw_sha256: string;
  canonical_sha256: string;
  document: {
    source: string;
    version: string;
    method: string;
    [key: string]: unknown;
  };
  events: EvidenceEvent[];
};
async function fileBytes(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
// The server classifies historical comparisons using the current guard policy.
const exactControl = (r: Row) => r.requires_correction !== false;
const pretty = (v: unknown) =>
  v === null ? "Unknown (null)" : (JSON.stringify(v, null, 2) ?? "Missing");
export function Migration({ revision }: FeatureProps) {
  const [baselines, setBaselines] = useState<Baseline[]>([]),
    [selected, setSelected] = useState(""),
    [raw, setRaw] = useState(""),
    [filename, setFilename] = useState(""),
    [report, setReport] = useState(""),
    [reportName, setReportName] = useState(""),
    [error, setError] = useState(""),
    [reviewer, setReviewer] = useState(""),
    [basis, setBasis] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [finalConfirmed, setFinalConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [resolutionKey, setResolutionKey] = useState(""),
    [reason, setReason] = useState(""),
    [support, setSupport] = useState(""),
    [resolutionConfirmed, setResolutionConfirmed] = useState(false);
  async function refresh() {
    try {
      const result = await request<{ baselines: Baseline[] }>("/migration");
      setBaselines(result.baselines);
      setSelected((s) => s || result.baselines[0]?.id || "");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void refresh();
  }, [revision]);
  const current = baselines.find((b) => b.id === selected),
    review = current?.events.filter((e) => e.kind === "review").at(-1),
    comparison = current?.events.filter((e) => e.kind === "comparison").at(-1),
    evidence = current?.events.filter((e) => e.kind === "evidence").at(-1),
    signoff = current?.events.filter((e) => e.kind === "signoff").at(-1),
    blockers = comparison?.effective_blockers ?? [];
  async function act(path: string, body: unknown = {}) {
    setError("");
    setBusy(true);
    try {
      const result = await request<{ id: string }>(path, body);
      if (path === "/migration/baselines") setSelected(result.id);
      await refresh();
      setFinalConfirmed(false);
      setResolutionConfirmed(false);
    } catch (e) {
      setError((e as Error).message);
      if ((e as Error).message.includes("stale")) {
        setFinalConfirmed(false);
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  }
  const resolutions =
    current?.events.filter(
      (e) =>
        e.kind === "resolution" && e.payload.comparison_id === comparison?.id,
    ) ?? [];
  return (
    <section className="migration">
      <h1>Migration reconciliation</h1>
      <p>
        Expected values must be independently prepared. Upload does not approve,
        freeze or sign off a baseline. Human review can occur before journal
        intake. Actual migration acceptance remains pending until the user
        completes all four layers.
      </p>
      <p>
        All amounts compare at 2 decimal places, half up. Quantities and typed
        counts compare exactly. Unknown is never zero; partial known totals
        retain their coverage. Unknown/known and reliability differences require
        correction and a new comparison; an explanation cannot change those
        facts.
      </p>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>
          Compatible independent format and evidence instructions
        </summary>
        <p>
          Use <code>independent-controls-v1</code>: source, version, method,
          precision: 2, plus counts, money, sources and boundary objects. The
          immutable expected file must come from an independent worksheet or
          calculation. Uploaded review/freeze flags never count as personal
          review.
        </p>
        <p>
          Counts: statements, events, BUY, SELL, IPO, statement_holdings,
          income_charges, account_snapshots, opening_proxies. Money keys use
          currency.metric.field or currency.market.code.field. Missing expected
          keys remain pending. The actual control table lists the supported
          keys; do not copy actual values to create expectations.
        </p>
        <p>
          Source controls include observed associations, raw settlement/report
          versions, completed facts, corrections and conflict decisions.
          Counting documents cannot establish source completeness. Supply
          independent source evidence for each original, with its source_key,
          original SHA-256 and page/row locator.
        </p>
        <p>
          Upload a separate <code>independent-case-results-v1</code> report with
          reporter, basis, source_review (basis and source_evidence array), and
          cases. Each baseline boundary case is an object with category and
          independent expected outcome. Each observed case needs observed,
          evidence, execution_context, input_sha256 array and, for PREMERGE
          cases, premerge: true with original input hashes. Settlement
          enrichment needs two distinct pre-completion and completed inputs;
          identical-input repeats and same-file distinct references may use one
          hash. Required categories: settlement_enrichment, repeat_idempotence,
          conflict_resolution, distinct_references, date_independence,
          unknown_ipo, order_assumption, opening_proxy, account_snapshot. A
          documented outcome must describe what was actually observed;
          availability of an interface is not proof of execution.
        </p>
        <p>
          See the local independent-control format guide for a literal synthetic
          example. A new baseline version requires a new upload and explicit
          review. There is no action that generates expected values from journal
          results.
        </p>
      </details>
      <fieldset disabled={busy}>
        <legend>Independent expected baseline</legend>
        <label>
          Independent baseline JSON
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                setRaw(await fileBytes(f));
                setFilename(f.name);
              }
            }}
          />
        </label>
        <button
          disabled={!raw}
          onClick={() =>
            void act("/migration/baselines", { filename, raw_base64: raw })
          }
        >
          Save independent baseline
        </button>
      </fieldset>
      {baselines.length > 0 && (
        <label>
          Saved independent baseline
          <select
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setConfirmed(false);
              setFinalConfirmed(false);
              setResolutionConfirmed(false);
            }}
          >
            {baselines.map((b) => (
              <option key={b.id} value={b.id}>
                {b.document.source} · {b.document.version} · {b.recorded_at}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && (
        <>
          <div data-testid="baseline-detail">
            <h2>
              {current.document.source} · {current.document.version}
            </h2>
            <p>{current.document.method}</p>
            <p>
              {review ? "Reviewed and frozen" : "Not reviewed / not frozen"}
            </p>
            <p>
              {review?.payload.reviewer} {review?.payload.basis}{" "}
              {review?.recorded_at}
            </p>
            <p>
              Original uploaded bytes SHA-256: <code>{current.raw_sha256}</code>
            </p>
            <p>
              Canonical document SHA-256:{" "}
              <code>{current.canonical_sha256}</code>
            </p>
            <a href={`/api/migration/${current.id}/original`}>
              Download original independent baseline
            </a>
            <details>
              <summary>Read immutable independent expected controls</summary>
              <pre className="audit">{pretty(current.document)}</pre>
            </details>
          </div>
          <fieldset disabled={busy}>
            <legend>Personal baseline review and freeze</legend>
            <label>
              Reviewer name
              <input
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
              />
            </label>
            <label>
              Review evidence and basis
              <textarea
                value={basis}
                onChange={(e) => setBasis(e.target.value)}
              />
            </label>
            <label className="attestation">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I personally reviewed these independent expected values and freeze
              this baseline
            </label>
            <button
              disabled={!confirmed || !reviewer.trim() || !basis.trim()}
              onClick={() =>
                void act(`/migration/${current.id}/review`, {
                  reviewer,
                  basis,
                  confirmed,
                })
              }
            >
              Record review and freeze
            </button>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Independent source and boundary observations</legend>
            <p>
              Supply a separately documented report of source review and
              actually observed case results. Evidence is bound to the current
              journal and retained with its original bytes and hashes.
            </p>
            <label>
              Independent evidence report JSON
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setReport(await fileBytes(f));
                    setReportName(f.name);
                  }
                }}
              />
            </label>
            <button
              disabled={!report}
              onClick={() =>
                void act(`/migration/${current.id}/evidence`, {
                  filename: reportName,
                  raw_base64: report,
                })
              }
            >
              Save independent evidence report
            </button>
            {evidence && (
              <div data-testid="evidence-detail">
                <p>
                  {evidence.payload.document?.reporter} ·{" "}
                  {evidence.payload.document?.basis}
                </p>
                <p>
                  Original report bytes SHA-256:{" "}
                  <code>{evidence.payload.raw_sha256}</code>
                </p>
                <p>
                  Canonical report SHA-256:{" "}
                  <code>{evidence.payload.canonical_sha256}</code>
                </p>
                <a
                  href={`/api/migration/${current.id}/evidence/${evidence.id}/original`}
                >
                  Download original independent evidence report
                </a>
              </div>
            )}
          </fieldset>
          <button
            disabled={busy}
            onClick={() => void act(`/migration/${current.id}/compare`)}
          >
            Compare current journal
          </button>
          {comparison && (
            <div data-testid="comparison-detail">
              <h2>
                {comparison.stale
                  ? "Stale comparison — compare again"
                  : blockers.length
                    ? "Current comparison — pending"
                    : "All four layers verified"}
              </h2>
              <p>
                Recorded {comparison.recorded_at} · Journal fingerprint:{" "}
                <code>{comparison.payload.fingerprint}</code>
              </p>
              {blockers.length > 0 && (
                <details open>
                  <summary>Signoff blockers ({blockers.length})</summary>
                  <ul>
                    {blockers.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </details>
              )}
              {["counts", "money", "sources", "boundary"].map((layer) => (
                <div key={layer} data-testid={"layer-" + layer}>
                  <h3>
                    {layer === "counts"
                      ? "1 · Typed counts"
                      : layer === "money"
                        ? "2 · Money, holdings and reliability"
                        : layer === "sources"
                          ? "3 · Sources and corrections"
                          : "4 · Independent PREMERGE boundary cases"}
                  </h3>
                  {layer === "sources" &&
                    blockers
                      .filter((b) => /source/i.test(b))
                      .map((b) => <p key={b}>{b}</p>)}
                  {layer === "boundary" &&
                    blockers
                      .filter((b) => /boundary|PREMERGE/i.test(b))
                      .map((b) => <p key={b}>{b}</p>)}
                  <div className="control-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Control</th>
                          <th>Independent expected</th>
                          <th>Measured actual</th>
                          <th>Status / reason / evidence</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparison.payload.rows
                          ?.filter((r) => r.layer === layer)
                          .map((r) => {
                            const key = layer + ":" + r.key,
                              resolution = resolutions
                                .filter(
                                  (e) =>
                                    e.payload.key === key && !exactControl(r),
                                )
                                .at(-1);
                            return (
                              <tr
                                key={r.key}
                                data-testid={"control-" + layer + "-" + r.key}
                              >
                                <th>{r.key}</th>
                                <td>
                                  <pre>{pretty(r.expected)}</pre>
                                </td>
                                <td>
                                  <pre>{pretty(r.actual)}</pre>
                                </td>
                                <td>
                                  {resolution
                                    ? "Explained and explicitly confirmed"
                                    : r.status}
                                  <p>
                                    {resolution?.payload.reason ?? r.reason}
                                  </p>
                                  {r.differences?.map((d) => (
                                    <p key={d.path}>
                                      <code>{d.path}</code> · {d.reason} ·
                                      expected {pretty(d.expected)} · actual{" "}
                                      {pretty(d.actual)}
                                    </p>
                                  ))}
                                  {resolution && (
                                    <p>
                                      {resolution.payload.evidence} ·{" "}
                                      {resolution.payload.reviewer}
                                    </p>
                                  )}
                                  {r.status === "Different" &&
                                    !exactControl(r) &&
                                    !comparison.stale && (
                                      <button
                                        onClick={() => {
                                          setResolutionKey(key);
                                          setResolutionConfirmed(false);
                                        }}
                                      >
                                        Explain {key}
                                      </button>
                                    )}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
              <details>
                <summary>
                  Cost conservation, source versions, original evidence and
                  estimated / unknown impact
                </summary>
                <p>
                  Acquisition originals, actual FIFO allocations and remaining
                  lot cost come from the single authoritative replay. Unknown
                  cost remains unknown. Missing originals and suspended scopes
                  remain pending.
                </p>
                <pre className="audit">{pretty(comparison.payload.audit)}</pre>
              </details>
              {resolutionKey && (
                <fieldset disabled={busy}>
                  <legend>Explain {resolutionKey}</legend>
                  <label>
                    Discrepancy reason
                    <textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <label>
                    Supporting discrepancy evidence
                    <textarea
                      value={support}
                      onChange={(e) => setSupport(e.target.value)}
                    />
                  </label>
                  <label className="attestation">
                    <input
                      type="checkbox"
                      checked={resolutionConfirmed}
                      onChange={(e) => setResolutionConfirmed(e.target.checked)}
                    />
                    I explicitly confirm this explained discrepancy
                  </label>
                  <button
                    disabled={
                      !resolutionConfirmed ||
                      !reason.trim() ||
                      !support.trim() ||
                      !reviewer.trim() ||
                      !!comparison.stale
                    }
                    onClick={() =>
                      void act(`/migration/${current.id}/resolve`, {
                        comparison_id: comparison.id,
                        key: resolutionKey,
                        reason,
                        evidence: support,
                        reviewer,
                        confirmed: resolutionConfirmed,
                      })
                    }
                  >
                    Save discrepancy confirmation
                  </button>
                </fieldset>
              )}
              <fieldset disabled={busy}>
                <legend>Final user signoff</legend>
                <label className="attestation">
                  <input
                    type="checkbox"
                    checked={finalConfirmed}
                    onChange={(e) => setFinalConfirmed(e.target.checked)}
                  />
                  I confirm this comparison and all explicitly explained
                  discrepancies
                </label>
                <button
                  disabled={
                    !!comparison.stale ||
                    blockers.length > 0 ||
                    !finalConfirmed ||
                    !reviewer.trim()
                  }
                  onClick={() =>
                    void act(`/migration/${current.id}/signoff`, {
                      comparison_id: comparison.id,
                      reviewer,
                      confirmed: finalConfirmed,
                    })
                  }
                >
                  Sign off comparison
                </button>
              </fieldset>
            </div>
          )}
          {signoff && (
            <div data-testid="signoff-detail">
              <h2>
                {signoff.stale
                  ? "Stale signoff — acceptance invalidated"
                  : "Current signoff"}
              </h2>
              <p>
                {signoff.recorded_at} · {signoff.payload.reviewer} · comparison{" "}
                {signoff.payload.comparison_id}
              </p>
            </div>
          )}
          <details>
            <summary>
              Append-only comparison and signoff history (
              {current.events.length} events)
            </summary>
            {current.events.map((e) => (
              <div key={e.id}>
                <h3>
                  {e.kind} · {e.recorded_at}
                  {e.stale ? " · Stale" : ""}
                </h3>
                <pre className="audit">
                  {pretty({
                    ...e,
                    payload: {
                      ...e.payload,
                      ...(e.kind === "evidence"
                        ? {
                            raw_base64:
                              "Original bytes retained locally; omitted from display",
                          }
                        : {}),
                    },
                  })}
                </pre>
              </div>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
