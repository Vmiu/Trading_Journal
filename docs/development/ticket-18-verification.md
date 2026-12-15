# Complete private backup and replacement restore

`Data & backup` downloads a complete private ZIP covering both currencies and every registered fact/evidence table, preserving stable IDs, original decimal strings, revisions, import observations, order settings, Price Observations and explicit selections, provider mappings/provenance/refresh attempts, Reviews and their screenshot bytes. Credentials and service configuration remain outside the archive. CSV exports remain separately readable views.

## Archive and extension contract

The archive contains a SQLite snapshot, a recalculation of the authoritative FIFO projection for HKD and USD, a manifest with every table count, and each referenced private file. Each entry has a byte length and SHA-256 hash. The closed archive format accepts regular, unencrypted files only, limits compressed uploads to 512 MiB and expanded contents to 1 GiB / 10,000 entries, and rejects duplicates, unsupported paths, unsafe file types, incompatible versions, hash/reference mismatches, failed SQLite integrity/foreign-key checks and recalculation mismatches before replacement.

Compatibility is deliberately exact: use the same application schema that produced the archive. The trusted schema and immutable migration-name registry are constructed from application migrations in a clean temporary database, never learned from the incoming archive or damaged current journal. Every feature added to `app.create_app` initialization participates in this contract. All registered SQLite tables are snapshotted and counted dynamically; new market or migration tables must remain included. Future file-owning tables must expose `relative_path`, `sha256` and `size` and use the existing UUID-addressed `files/<UUID>` or `sources/<UUID>/<UUID>` contract. An unregistered file contract fails closed.

This validates consistency and application compatibility; the checksum is not a signature or proof that an archive came from a trusted person. Keep archives private and only restore intended journal files.

## Replacement and recovery

`POST /api/backups/preview` validates the complete archive and shows incoming versus current collection counts and private-file coverage. It returns a server-secret token binding the archive and the fingerprint of all available current database/private bytes. A restarted service, changed archive, fact change or changed private evidence requires a new preview. `POST /api/backups/restore` additionally requires explicit confirmation and atomically serializes against local database operations. It replaces the entire journal rather than merging records.

Before replacement, a private `safety-copies/<operation UUID>` retains the original database and complete old `files`/`sources` directories, including unreferenced available bytes. A healthy current journal also receives a reusable `before.zip`. If the current database is unreadable or current evidence is missing/corrupt, a strict incoming archive can still recover the journal; the retained directory has an explicit `incomplete_recovery_snapshot` manifest rather than claiming a complete backup. The UI shows unavailable current counts and warns that absent or damaged bytes cannot be recreated by that safety snapshot. Failure to preserve existing data prevents replacement.

The write-ahead `restore-operation.json` marker and directory synchronization support rollback. If replacement raises after the marker is written, or the service starts with a pending marker, available originals are moved back before normal initialization. Safety copies remain private and are not deleted automatically. Current source originals outside the journal data directory are never modified.

## Browser verification boundary

`e2e/backup.spec.ts` uses disposable synthetic journals through the full download, file upload, preview, confirmation and restart flow. It covers a clean offline restore with independently expected FIFO cost/P&L and exact Review image/IDs; cancellation, stale preview, failed safety storage and retained-safety recovery; malformed/hash/missing/traversal/symlink/schema rejection; all current fact types/revisions, imported evidence, user order, unknown values, manual valuation selection and oversell/company-action suspension; and recovery of missing screenshots or an unreadable current SQLite file with exact retained originals. Synthetic filesystem damage only targets each fixture's disposable data directory.

`e2e/market.spec.ts` also round-trips a verified mapping, exact provider observation ID/price/date/provenance and both successful and failed refresh attempts through clean restore/restart, without making another provider request. Controlled provider success proves this persistence contract; it does not establish live entitlement or market coverage. Real-data migration and independent baseline/human signoff remain separate acceptance gates.
