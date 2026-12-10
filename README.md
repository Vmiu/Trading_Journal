# Trading Journal

A planned local securities trading journal for recording executions, tracking FIFO costs, and reviewing realized and unrealized profit and loss.

## Current status

This repository currently contains project documentation and a shared domain glossary. Application code, installation instructions, and runnable tests are not available yet.

## Planned scope

- Record individual buy and sell executions for Hong Kong and US stocks and ETFs.
- Match sales to cost lots using FIFO and retain the cost of remaining holdings.
- Report HKD and USD separately and distinguish known, estimated, and unknown costs.
- Keep optional strategy tags, review notes, and attachments with executions.
- Support local persistence, valuation, and backup workflows.

## Documentation

- [Domain glossary](GLOSSARY.md)
- [Agent instructions](AGENTS.md)
- [Domain documentation guide](docs/agents/domain.md)
- [Local issue workflow](docs/agents/issue-tracker.md)
- [Issue statuses](docs/agents/triage-labels.md)

## Private data

The public repository contains project documentation only. Private planning documents under `.scratch/` are kept locally because they include financial examples drawn from real records.

Account identifiers, statements, transactions, holdings, source files, credentials, and backups must stay outside the public repository. `.gitignore` excludes the existing private planning directory and common local data locations and formats. Review every staged file before committing; ignore rules cannot identify sensitive content in arbitrary source or documentation files.
