import { useState } from "react";
import { request } from "../../api";
import type { FeatureProps } from "../types";

type Preview = {
  token: string;
  incoming: Record<string, number>;
  current: Record<string, number>;
  private_files: number;
  created_at: string;
  current_complete: boolean;
};
async function encoded(file: File) {
  if (file.size > 512 * 1024 * 1024)
    throw new Error("Choose an archive of at most 512 MiB.");
  const data = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}
export function Backups({ onChanged }: FeatureProps) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const [archive, setArchive] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Data and backup">
      <h2>Data &amp; backup</h2>
      <p>
        Complete local backup covers all currencies: original facts, sources and
        versions, opening estimates, snapshots, order settings, prices and
        selection, reviews, notes and screenshot bytes. Results are recalculated
        from facts. Credentials and local service configuration are excluded.
      </p>
      <p>
        Keep this private archive in a safe location. Readable CSV exports are
        available in Symbols and Holdings; they do not replace a complete
        backup.
      </p>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            let response: Response;
            try {
              response = await fetch("/api/backups/download", {
                signal: AbortSignal.timeout(120000),
              });
            } catch {
              throw new Error(
                "Cannot reach the local journal. Check the server and retry.",
              );
            }
            if (!response.ok) {
              const value = await response.json();
              throw new Error(value.detail || "Complete backup failed.");
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob),
              link = document.createElement("a");
            link.href = url;
            link.download =
              response.headers
                .get("Content-Disposition")
                ?.match(/filename="([^"]+)"/)?.[1] ||
              "trading-journal-backup.zip";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setStatus("Complete backup downloaded. Keep the archive private.");
          })
        }
      >
        Download complete backup
      </button>
      <h3>Replacement restore</h3>
      <p>
        Restore replaces the entire current journal across HKD and USD. A
        private safety copy of the current journal and its files is retained
        before replacement. Preview validates the archive, references, file
        hashes and recalculated results without changing facts. Use the same
        application schema that created the archive.
      </p>
      <label>
        Complete backup archive{" "}
        <input
          type="file"
          accept=".zip,application/zip"
          disabled={busy}
          onChange={(e) => {
            setFile(e.target.files?.[0]);
            setPreview(undefined);
            setConfirmed(false);
            setArchive("");
            setError("");
          }}
        />
      </label>
      <button
        disabled={!file || busy}
        onClick={() =>
          run(async () => {
            setPreview(undefined);
            setConfirmed(false);
            const data = await encoded(file!);
            const result = await request<Preview>(
              "/backups/preview",
              {
                archive: data,
              },
              120000,
            );
            setArchive(data);
            setPreview(result);
          })
        }
      >
        Preview replacement restore
      </button>
      {preview && (
        <section aria-label="Replacement preview">
          <h3>All currencies · entire journal replacement</h3>
          <p>
            Backup created: {preview.created_at}. Private files:{" "}
            {preview.private_files}. File bytes, references and recalculation
            verified.
          </p>
          {!preview.current_complete && (
            <p>
              Current journal is damaged or incomplete. Replacement retains the
              original database and available files in an incomplete recovery
              snapshot. Missing or corrupt data cannot be recreated in that
              snapshot.
            </p>
          )}
          <div className="table-scroll">
            <table>
              <caption>
                Replacement scope · all stored facts and evidence
              </caption>
              <thead>
                <tr>
                  <th>Record collection</th>
                  <th>Current</th>
                  <th>Backup</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(preview.incoming)
                  .filter(([name]) => name !== "schema_migrations")
                  .map(([name, count]) => (
                    <tr key={name}>
                      <th>
                        {name
                          .replaceAll("_", " ")
                          .replace(/^./, (letter) => letter.toUpperCase())}
                        : {count}
                      </th>
                      <td>
                        {preview.current.unreadable_current_database
                          ? "Unavailable"
                          : (preview.current[name] ?? 0)}
                      </td>
                      <td>{count}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <p>
            Current records will be replaced, including records absent from this
            backup. Available sources and screenshots are retained in the
            private safety copy. No external original source path is changed.
          </p>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I understand this replaces the entire current journal
          </label>
          <button
            disabled={!confirmed || busy}
            onClick={() =>
              run(async () => {
                const result = await request<{
                  safety_copy: string;
                  safety_complete: boolean;
                }>(
                  "/backups/restore",
                  { archive, token: preview.token, confirm: true },
                  120000,
                );
                setPreview(undefined);
                setConfirmed(false);
                setArchive("");
                onChanged();
                setStatus(
                  `Restore complete. File integrity and recalculated results match the backup. Safety copy: ${result.safety_copy}. Keep this private copy. ${result.safety_complete ? "Upload before.zip here to recover the previous journal." : "Incomplete recovery snapshot: original database and available files retained; missing or corrupt data cannot be recreated. This is not a complete backup."}`,
                );
              })
            }
          >
            Replace with reviewed backup
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setPreview(undefined);
              setConfirmed(false);
              setArchive("");
              setStatus("Restore cancelled. Current journal unchanged.");
            }}
          >
            Cancel restore
          </button>
        </section>
      )}
      {busy && <p role="status">Processing local archive…</p>}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
