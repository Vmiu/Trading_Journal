# Ticket 01 browser verification

All fixtures are synthetic. Tests use a fresh temporary journal and public browser interactions; no test reads a database or internal application collaborator.

| Slice | RED evidence before implementation | GREEN behavior |
| --- | --- | --- |
| Original security and net BUY cost | Record buy button absent | Leading-zero code and bilingual name retained; quantity 10, net cost 1,002.00, average cost 100.2000 |
| Optional source metadata and zero fees | Trade time input absent | Trade/settlement dates, local time and zone, report period and reference survive detail lookup; known zero stays distinct |
| Security metadata maintenance | Edit security action absent | Original name and independent quote mapping survive browser reload; date-only time remains absent and fees undisclosed |
| Positive fractional quantity | Native whole-share restriction prevented save | Two fractional buys accumulate quantity 0.75 and cost 11.25, average 15.0000 |
| Decimal display rounding | Fractional net cost 10.005 displayed as 10.00 | Amount displays 10.01 while unit cost retains 10.0050; a disclosed fee is not added again |
| Visible save failure and retry | Only an unhelpful Failed to fetch message appeared | Stopped server produces an actionable error, preserves input, shows no success; retry after restart creates one saved buy |

Additional verification covers actual browser process closure/relaunch and local server restart; HKD/USD isolation; browsing and saving while external hosts are blocked. These confirm behavior already supplied by the persistence and security foundations.

The attempted foreign-host DNS browser test received an environment HTTP 502 before reaching the application. Chromium also ignored attempted Host/Origin navigation overrides. These harness attempts were removed; they are not proof that hostile hostname navigation was exercised. Host validation remains implemented and reviewed, without claiming browser Host/Origin denial was exercised in this environment.

Run `npm test` after `uv sync --frozen`, `npm ci`, and `npx playwright install chromium`. It type-checks, builds static assets, then runs the browser suite. Generated reports and traces remain ignored.
