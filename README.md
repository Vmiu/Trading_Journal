# Trading Journal

A local securities journal with an English desktop browser interface. The journal records BUY and SELL executions, preserves original security identity and source metadata, and shows FIFO sale results, remaining quantity, net cost and average unit cost separately for HKD and USD. No registration, opening capital or account balance is required.

## Run locally

Install Node.js 22.12+ and [uv](https://docs.astral.sh/uv/), then run:

```sh
uv sync --frozen
npm ci
npm run build
npm start
```

Open [the local journal](http://127.0.0.1:8765). Stop the server with Ctrl+C. To use another port, run `npm start -- --port 8766`.

Initial dependency installation needs internet. After installation and build, viewing and recording executions work without internet while the local server runs. The server binds to loopback only and serves its own UI assets; no CDN or cloud account is used.

On macOS the SQLite journal defaults to `~/Library/Application Support/Trading Journal/journal.sqlite3`, outside the checkout. Reopening the browser, restarting the service or restarting the computer preserves it. To choose another private directory, set `TJ_DATA_DIR` before starting. Keep this directory and its contents private. In **Data & backup**, download a complete private archive or preview and explicitly confirm replacement of the entire journal across both currencies. Restore preserves a private safety copy and verifies file integrity and recalculated results. Use the same application schema that created the archive; see [backup compatibility and recovery limits](docs/development/ticket-18-verification.md).

## Use

Choose HKD or USD, select **Record buy**, then register a new security or choose an existing one. Preserve the original code/name, choose the market and optionally supply a separate quote mapping. Enter trade date, positive quantity, execution price and total net settlement outflow. Optional document details retain their original precision. Distinguish undisclosed fees from a known amount, including zero. Included fees are never added to net cost again.

Select **View** for saved execution facts or **Edit** to maintain security metadata. Save failures are visible and retain entered values for retry. Monetary values accept up to 8 decimal places; displayed amounts round half up to 2 places and unit costs to 4. No cross-currency total is calculated.

Select **Record sell** to enter an independent sale with authoritative net settlement inflow. Each sale shows one realized result with expandable FIFO matches, even while a position remains open. The percentage is relative to matched cost; zero cost displays N/A. Hover a match cost to inspect its full decimal allocation.

For the current feature contracts and limitations, see [application architecture](docs/development/architecture.md).

In **Holdings & valuation**, record manual prices and explicitly select a valuation basis. Optional **Refresh completed closes** uses EODHD only after a private backend `TJ_EODHD_API_KEY` is configured and each exact identity has been verified with public evidence. A key and suitable plan must be obtained separately; see [current provider pricing](https://eodhd.com/pricing). No subscription is purchased by the app. Refresh preserves selected manual prices and original snapshots, retains old prices on failure, and reports freshness from the checked 2025–2026 exchange calendars. Credentials stay outside the journal and backups. See [configuration, calendar boundaries and verification limits](docs/development/ticket-19-verification.md).

## Verify

```sh
npx playwright install chromium
npm test
```

Tests use disposable synthetic journals and the public browser flow. See [buy verification](docs/development/ticket-01-verification.md), [FIFO sale verification](docs/development/ticket-02-verification.md) and [extension contracts](docs/development/architecture.md).

## Documentation and private data

- [Domain glossary](GLOSSARY.md)
- [Agent instructions](AGENTS.md)
- [Domain documentation guide](docs/agents/domain.md)
- [Local issue workflow](docs/agents/issue-tracker.md)
- [Issue statuses](docs/agents/triage-labels.md)

Private planning under `.scratch/` is ignored. Real statements, transactions, holdings, source files, credentials, screenshots and backups must stay outside tracked source. Review staged files before committing; ignore rules cannot detect private content inside arbitrary files.
