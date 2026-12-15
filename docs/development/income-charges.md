# Independent income and charges

The **Income & charges** workspace maintains dividends, commission rebates and independent account charges. Each fact retains separate income and charge decimal strings, including null for unknown and explicit zero for known zero. Both amounts can coexist on a single fact. Dates remain null when missing; report-period descriptions do not manufacture a date.

Known income and charges have independent sums for the selected HKD or USD view, with unknown-amount counts. Deleted records are excluded. These sums never change execution cost, FIFO or sale results, and do not represent an account return. Fees already included in execution net settlement must not be entered again as independent charges.

## Public workflow

Record or correct the date, category, currency, two amounts, optional saved-security association, reference, original description, report period, notes and sources. Security choices use the record currency. Changing currency clears an incompatible association. Amounts retain up to eight fractional digits; display rounding follows the shared decimal formatter.

Sources can be preserved text excerpts or labeled unavailable originals. Additional and continuation sources belong to the same monetary fact. Available text is stored in the journal, rather than relying on a temporary file path. Original source file upload and private historical migration are outside this increment and belong to the source/import workflow.

Corrections require a basis. Deletion requires a separate confirmation and deletion basis, with an explicit option to keep the record. **Show deleted records** exposes retained facts and history after restart. Every revision preserves the full original monetary precision, source text, security metadata at that revision, action, timestamp and basis. This provides recovery evidence; one-click restoration and complete backup/restore are outside this increment.

Failed requests retain input and offer actionable errors. Revision checks reject a stale correction or deletion from another view. Close the form and reopen the record to review its latest version before retrying.

## Extension surface

`income_charges.initialize(db)` and `income_charges.router` use the shared feature composition contract. The feature's migrations are `006-income-charges` and `006-income-charges-history`; original records are retained during the history upgrade. Current records reference stable symbol IDs. Immutable revisions preserve snapshots separately from current facts.

- `GET /api/income-charges?currency=HKD`: active records, deleted records and known sums with unknown counts. Each record exposes a stable ID and revision.
- `GET /api/income-charges/{id}`: the current or deleted fact with chronological history.
- `POST /api/income-charges`: create a manual fact and initial revision.
- `POST /api/income-charges/{id}`: correct with `{expected_revision, basis, record}`.
- `POST /api/income-charges/{id}/delete`: soft delete with `{expected_revision, basis, confirmed: true}`.

Each record accepts `category` (`dividend`, `rebate`, `account_charge`), nullable `event_date`, `currency`, nullable decimal-string `income_amount` and `charge_amount`, nullable `symbol_id`, `reference`, `description`, `report_period`, `notes`, and `sources`. Each source has `label`, `status` (`available` or `unavailable`) and nullable `text`; available sources require preserved text, unavailable sources retain null. Current facts and their corresponding revision are saved atomically.

The importer should preserve simultaneous income and charge fields, missing versus zero, original report-period text and continuation provenance. It should add explicit original metadata or source-file capabilities if needed rather than discarding unsupported fields or treating continuation pages as new money. No real-data import is claimed here.

## Verification

`e2e/income-charges.spec.ts` exercises the complete browser workflow and restart seam using synthetic records: separate exact sums and currencies; unknown amounts/date; preserved sources and associations; independence from execution cost; corrections and confirmed deletion; durable recovery versions; network-loss/local-service failure retry; currency/source corrections; and simultaneous-view conflict protection. No test reads internal tables or private financial inputs.
