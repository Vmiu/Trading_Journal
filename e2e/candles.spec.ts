import { test, expect } from "./market-fixtures";
import type { Page } from "@playwright/test";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
async function execution(
  page: Page,
  side: "buy" | "sell",
  code: string,
  date: string,
  qty: string,
  net: string,
  ref: string,
  time = "",
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: true })
    .click();
  await page.getByLabel("Original symbol", { exact: true }).fill(code);
  await page
    .getByLabel("Original name", { exact: true })
    .fill(`Synthetic ${code}`);
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Trade time", { exact: true }).fill(time);
  await page.getByLabel("Quantity", { exact: true }).fill(qty);
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(ref);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
async function symbols(page: Page) {
  await page
    .getByRole("button", { name: "Symbols & search", exact: true })
    .click();
}

async function openSymbol(page: Page) {
  await symbols(page);
  await page
    .getByRole("region", { name: "Securities", exact: true })
    .getByRole("link")
    .first()
    .click();
}
const chart = (page: Page) =>
  page.getByRole("region", { name: "Daily candles", exact: true });
async function verify(page: Page) {
  const c = chart(page);
  await c.getByText("Verify daily mapping", { exact: true }).click();
  await c.getByLabel("Daily provider symbol").fill("SYN.HK");
  await c
    .getByLabel("Daily identity evidence")
    .fill(
      "https://example.com/synthetic-listing — exact code exchange currency and normal listing verified",
    );
  await c.getByLabel("I checked the exact daily security identity").check();
  await c
    .getByRole("button", { name: "Save daily mapping", exact: true })
    .click();
  await expect(c).toContainText("Verified · SYN.HK");
}
const row = (date: string) => ({
  date,
  open: "10",
  high: "14",
  low: "9",
  close: "12.12345678",
  adjusted_close: "6.06172839",
  arbitrary_echo: "synthetic-key",
});
test("daily raw candles retain all same-day date-level executions, sale results and provenance offline after restart", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2025-03-05T10:00:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [row("2025-03-03"), row("2025-03-04"), row("2025-03-05")],
  };
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "TEST-DAILY",
    "2025-03-03",
    "10",
    "100",
    "SYN-BUY",
  );
  await execution(
    page,
    "sell",
    "TEST-DAILY",
    "2025-03-04",
    "2",
    "30",
    "SYN-SELL-A",
  );
  await execution(
    page,
    "sell",
    "TEST-DAILY",
    "2025-03-04",
    "3",
    "45",
    "SYN-SELL-B",
  );
  await openSymbol(page);
  const c = chart(page);
  await expect(c).toContainText("Unmapped");
  await verify(page);
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("3 / 3 expected sessions");
  await expect(
    page.getByRole("region", { name: "Security history", exact: true }),
  ).not.toContainText("Price and daily candles are unavailable");
  await expect(
    c.getByRole("img", { name: "Daily raw OHLC chart" }),
  ).toBeVisible();
  await c
    .getByRole("button", { name: "Chart executions 2025-03-04", exact: true })
    .click();
  const day = c.getByRole("region", {
    name: "Executions on 2025-03-04",
    exact: true,
  });
  await expect(day).toContainText("SYN-SELL-A");
  await expect(day).toContainText("SYN-SELL-B");
  await expect(day).toContainText("Quantity 2");
  await expect(day).toContainText("Quantity 3");
  await expect(day).toContainText("Realized P&L 10.00");
  await expect(day).toContainText("Realized P&L 15.00");
  await expect(day).toContainText("Date only · time not recorded");
  await expect(c).toContainText("unadjusted");
  await c.getByText("Stored candle audit", { exact: true }).click();
  await expect(c).toContainText("12.12345678");
  await expect(c).toContainText("6.06172839");
  expect(market.requests[0].searchParams.get("from")).toBe("2025-03-01");
  expect(market.requests[0].searchParams.get("to")).toBe("2025-03-05");
  expect(market.requests[0].search).not.toMatch(
    /TEST-DAILY|SYN-SELL|quantity|account|holding/,
  );
  await journal.restart();
  await page.reload();
  await expect(c).toContainText("3 / 3 expected sessions");
  market.responses["/api/eod/SYN.HK"] = { status: 0, body: null };
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("network_unavailable");
  await expect(c).toContainText("Retrieved: 2025-03-05T10:00:00+00:00");
  await expect(c).toContainText("3 / 3 expected sessions");
  expect(await c.innerText()).not.toContain("synthetic-key");
  await c
    .getByRole("button", { name: "Chart executions 2025-03-04", exact: true })
    .click();
  await c.getByText("Stored candle audit", { exact: true }).click();
  await page.screenshot({
    path: info.outputPath("daily-retained-offline.png"),
    fullPage: true,
  });
});

test("missing, duplicate and invalid raw sessions stay gaps while exact execution dates and source anomalies remain unrepaired", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2025-03-07T10:00:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [
      row("2025-03-03"),
      row("2025-03-04"),
      row("2025-03-04"),
      { ...row("2025-03-05"), high: null },
      { ...row("2025-03-06"), open: "20" },
      row("2025-03-08"),
      { date: ["2025-03-07"], open: 1 },
    ],
  };
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "TEST-GAPS",
    "2025-03-04",
    "4",
    "40",
    "SYN-MISSING-DAY",
  );
  await execution(
    page,
    "sell",
    "TEST-GAPS",
    "2025-03-08",
    "1",
    "15",
    "SYN-WEEKEND",
  );
  await openSymbol(page);
  await verify(page);
  const c = chart(page);
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("1 / 5 expected sessions");
  await expect(c).toContainText("1 ambiguous source bar excluded from candles");
  await c
    .getByText("Retrieval gaps and ignored rows · 4", { exact: true })
    .click();
  await expect(c).toContainText("2025-03-04 · Duplicate provider rows");
  await expect(c).toContainText("2025-03-05 · Invalid or null raw OHLC");
  await expect(c).toContainText("2025-03-07 · Missing provider row");
  await expect(c).toContainText("2 out-of-range");
  await c
    .getByRole("button", { name: "Executions on 2025-03-04 · 1", exact: true })
    .click();
  await c
    .getByRole("button", { name: "Executions on 2025-03-08 · 1", exact: true })
    .click();
  await expect(
    c.getByRole("region", { name: "Executions on 2025-03-08", exact: true }),
  ).toContainText("SYN-WEEKEND");
  await expect(
    c.getByText("No candle on original trade date", { exact: true }),
  ).toHaveCount(2);
  await c.getByText("Stored candle audit", { exact: true }).click();
  const anomaly = c.getByRole("row").filter({ hasText: "2025-03-06" });
  await expect(anomaly).toContainText("20");
  await expect(anomaly).toContainText("14");
  await expect(anomaly).toContainText("Ambiguous raw OHLC range");
  await expect(anomaly).toContainText("without repair");
  await page.screenshot({
    path: info.outputPath("daily-gaps-anomaly.png"),
    fullPage: true,
  });
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [{ ...row("2025-03-07"), open: null }],
  };
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("no_usable_daily_history");
  await expect(c).toContainText("1 / 5 expected sessions");
});

test("only primary listing evidence narrows the range and completed HK auction sessions exclude a forming day", async ({
  page,
  journal,
  market,
}) => {
  await market.now("2025-03-05T08:09:59+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [
      { ...row("2025-03-04"), firstTradeDate: "2025-03-04" },
      row("2025-03-05"),
    ],
  };
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "TEST-LISTING",
    "2025-03-04",
    "1",
    "10",
    "SYN-LATE",
  );
  await openSymbol(page);
  await verify(page);
  const c = chart(page);
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("1 / 2 expected sessions");
  await expect(c).toContainText("Listing date unknown");
  expect(market.requests.at(-1)?.searchParams.get("from")).toBe("2025-03-01");
  expect(market.requests.at(-1)?.searchParams.get("to")).toBe("2025-03-04");
  await c.getByText("Record official listing date", { exact: true }).click();
  await c
    .getByLabel("Official listing date", { exact: true })
    .fill("2025-03-04");
  await c
    .getByLabel("Official listing evidence", { exact: true })
    .fill("https://example.com/official-synthetic-listing-2025-03-04");
  await c
    .getByLabel("I checked the official listing date in a primary source")
    .check();
  await c
    .getByRole("button", { name: "Save listing evidence", exact: true })
    .click();
  await expect(c).toContainText("Required range: 2025-03-04 → 2025-03-04");
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("1 / 1 expected sessions");
  await market.now("2025-03-05T08:10:00+00:00");
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("2 / 2 expected sessions");
  expect(market.requests.at(-1)?.searchParams.get("from")).toBe("2025-03-04");
  expect(market.requests.at(-1)?.searchParams.get("to")).toBe("2025-03-05");
  await c.getByText("Stored candle audit", { exact: true }).click();
  await expect(c).toContainText("2025-03-05T08:10:00+00:00");
  await journal.restart();
  await page.reload();
  await expect(c).toContainText("Official listing date: 2025-03-04");
});

test("delisted and unmapped securities keep their execution tables and do not send provider requests", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "TEST-DELISTED",
    "2025-03-03",
    "1",
    "10",
    "SYN-UNCHANGED",
  );
  await openSymbol(page);
  const c = chart(page);
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("Unmapped");
  expect(market.requests).toHaveLength(0);
  await verify(page);
  await c.getByLabel("Daily listing status").selectOption("delisted");
  await c
    .getByRole("button", { name: "Save daily mapping", exact: true })
    .click();
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("Listing status delisted");
  expect(market.requests).toHaveLength(0);
  await expect(
    page
      .getByRole("region", { name: "Security history", exact: true })
      .getByRole("table", { name: "Executions", exact: true }),
  ).toContainText("SYN-UNCHANGED");
});

test("US DST and Thanksgiving regular early close keep holidays and forming bars out of raw daily candles", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2026-11-27T17:59:59+00:00");
  market.responses["/api/eod/SYN.US"] = {
    status: 200,
    body: [
      row("2026-03-06"),
      row("2026-03-09"),
      row("2026-11-25"),
      row("2026-11-26"),
      row("2026-11-27"),
    ],
  };
  await page.goto(journal.url);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await execution(
    page,
    "buy",
    "TEST-US-DAILY",
    "2026-03-06",
    "10",
    "100",
    "SYN-US",
  );
  await openSymbol(page);
  const c = chart(page);
  await c.getByText("Verify daily mapping", { exact: true }).click();
  await c.getByLabel("Daily provider symbol").fill("SYN.US");
  await c.getByLabel("Daily exchange calendar").selectOption("ARCX");
  await c
    .getByLabel("Daily identity evidence")
    .fill(
      "https://example.com/synthetic-us-listing normal USD ARCX identity checked",
    );
  await c.getByLabel("I checked the exact daily security identity").check();
  await c
    .getByRole("button", { name: "Save daily mapping", exact: true })
    .click();
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("Required range: 2025-03-01 → 2026-11-25");
  await c.getByText("Stored candle audit", { exact: true }).click();
  const table = c.getByRole("table", { name: "Stored raw daily candles" });
  await expect(table).toContainText("2026-03-06T21:00:00+00:00");
  await expect(table).toContainText("2026-03-09T20:00:00+00:00");
  await expect(table).not.toContainText("2026-11-26");
  await expect(table).not.toContainText("2026-11-27");
  await market.now("2026-11-27T18:00:00+00:00");
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(table).toContainText("2026-11-27T18:00:00+00:00");
  await expect(c).toContainText("Required range: 2025-03-01 → 2026-11-27");
  await page.setViewportSize({ width: 1366, height: 768 });
  await c.screenshot({ path: info.outputPath("daily-us-early-close.png") });
});

test("closed historical securities remain fetchable and failures retain the complete history and original sale", async ({
  page,
  journal,
  market,
}) => {
  await market.now("2025-03-05T10:00:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [row("2025-03-03"), row("2025-03-04"), row("2025-03-05")],
  };
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "TEST-CLOSED",
    "2025-03-03",
    "1",
    "10",
    "SYN-CLOSED-B",
  );
  await execution(
    page,
    "sell",
    "TEST-CLOSED",
    "2025-03-04",
    "1",
    "20",
    "SYN-CLOSED-S",
  );
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "TEST-CLOSED · Synthetic TEST-CLOSED" });
  await page
    .getByLabel("Original event details")
    .fill("Synthetic later split announcement; relation to history unresolved");
  await page.getByLabel("Effective date", { exact: true }).fill("2025-03-05");
  await page
    .getByLabel("Original effective information")
    .fill("Synthetic effective day only");
  await page.getByLabel("Source evidence").fill("Synthetic public notice");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await openSymbol(page);
  await verify(page);
  const c = chart(page);
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("3 / 3 expected sessions");
  await expect(c).toContainText("Company action boundary · 2025-03-05");
  await c
    .getByRole("button", { name: "Executions on 2025-03-04 · 1", exact: true })
    .click();
  await expect(c).toContainText("Realized P&L 10.00");
  await market.now("2025-03-06T10:00:00+00:00");
  for (const [status, reason, body] of [
    [403, "entitlement_required", {}],
    [429, "rate_limited", {}],
    [503, "provider_unavailable", {}],
    [200, "invalid_response", { error: "synthetic-key" }],
    [200, "no_usable_daily_history", []],
  ] as const) {
    market.responses["/api/eod/SYN.HK"] = { status, body };
    await c
      .getByRole("button", { name: "Fetch daily candles", exact: true })
      .click();
    await expect(c).toContainText(reason);
    await expect(c).toContainText("3 / 4 expected sessions");
    await expect(c).toContainText("Retrieved: 2025-03-05T10:00:00+00:00");
    await expect(c).toContainText("Realized P&L 10.00");
    expect(await c.innerText()).not.toContain("synthetic-key");
  }
  await journal.restart();
  await page.reload();
  await expect(c).toContainText("no_usable_daily_history");
  await expect(c).toContainText("3 / 4 expected sessions");
});

test.describe("without credentials", () => {
  test.use({ providerKey: "" });
  test("daily history is explicitly unconfigured while executions remain usable", async ({
    page,
    journal,
    market,
  }) => {
    await page.goto(journal.url);
    await execution(
      page,
      "buy",
      "TEST-NO-KEY",
      "2025-03-03",
      "1",
      "10",
      "SYN-NO-KEY",
    );
    await openSymbol(page);
    await verify(page);
    const c = chart(page);
    await expect(c).toContainText("EODHD is not configured");
    await c
      .getByRole("button", { name: "Fetch daily candles", exact: true })
      .click();
    await expect(c).toContainText("provider_not_configured");
    expect(market.requests).toHaveLength(0);
    await expect(
      page
        .getByRole("region", { name: "Security history", exact: true })
        .getByRole("table", { name: "Executions", exact: true }),
    ).toContainText("SYN-NO-KEY");
  });
});

test.describe("shared durable provider budget", () => {
  test.use({ providerLimit: "1" });
  test("a sent daily request consumes the shared close budget through restart without replacing either attempt", async ({
    page,
    journal,
    market,
  }) => {
    await market.now("2025-03-05T10:00:00+00:00");
    market.responses["/api/eod/SYN.HK"] = {
      status: 200,
      body: [row("2025-03-05")],
    };
    await page.goto(journal.url);
    await execution(
      page,
      "buy",
      "TEST-BUDGET",
      "2025-03-03",
      "1",
      "10",
      "SYN-BUDGET",
    );
    await openSymbol(page);
    await verify(page);
    const c = chart(page);
    await c
      .getByRole("button", { name: "Fetch daily candles", exact: true })
      .click();
    await expect(c).toContainText("Last daily fetch: success");
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Holdings & valuation", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Refresh completed closes", exact: true })
      .click();
    const close = page.getByRole("region", {
      name: "Close quote TEST-BUDGET",
      exact: true,
    });
    await expect(close).toContainText("rate_limited");
    await openSymbol(page);
    await expect(c).toContainText("Last daily fetch: success");
    expect(market.requests).toHaveLength(1);
    await c
      .getByRole("button", { name: "Fetch daily candles", exact: true })
      .click();
    await expect(c).toContainText("rate_limited");
    await expect(c).toContainText("1 / 3 expected sessions");
    expect(market.requests).toHaveLength(1);
  });
});

test("complete backup restores exact daily audit, listing evidence, failed attempts and execution associations offline", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2025-03-05T10:00:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [row("2025-03-03"), row("2025-03-04"), row("2025-03-05")],
  };
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "TEST-CANDLE-RESTORE",
    "2025-03-03",
    "10",
    "100",
    "SYN-RESTORE-B",
  );
  await execution(
    page,
    "sell",
    "TEST-CANDLE-RESTORE",
    "2025-03-04",
    "2",
    "30",
    "SYN-RESTORE-S",
  );
  await openSymbol(page);
  await verify(page);
  const c = chart(page);
  await c.getByText("Record official listing date", { exact: true }).click();
  await c
    .getByLabel("Official listing date", { exact: true })
    .fill("2025-03-03");
  await c
    .getByLabel("Official listing evidence", { exact: true })
    .fill("https://example.com/synthetic-official-listing");
  await c
    .getByLabel("I checked the official listing date in a primary source")
    .check();
  await c
    .getByRole("button", { name: "Save listing evidence", exact: true })
    .click();
  await expect(c).toContainText("Official listing date: 2025-03-03");
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("3 / 3 expected sessions");
  await c.getByText("Stored candle audit", { exact: true }).click();
  const audit = await c
    .getByText("Stored candle audit", { exact: true })
    .locator("..")
    .innerText();
  const retrieval = await c.getByLabel("History retrieval").inputValue();
  await c
    .getByRole("button", { name: "Executions on 2025-03-04 · 1", exact: true })
    .click();
  const sale = c.getByRole("region", {
    name: "Executions on 2025-03-04",
    exact: true,
  });
  const saleText = await sale.innerText();
  const link = await sale.getByRole("link").getAttribute("href");
  market.responses["/api/eod/SYN.HK"] = { status: 0, body: null };
  await c
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await expect(c).toContainText("network_unavailable");
  await page
    .getByRole("button", { name: "Data & backup", exact: true })
    .click();
  const pending = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download complete backup", exact: true })
    .click();
  const bytes = await readFile((await (await pending).path())!);
  await journal.stop();
  // Only this fixture's disposable synthetic journal is cleared; restore uses the browser-downloaded archive.
  for (const name of await readdir(journal.dataDir))
    await rm(join(journal.dataDir, name), { recursive: true, force: true });
  await journal.start();
  await page.reload();
  await page
    .getByRole("button", { name: "Data & backup", exact: true })
    .click();
  await page.getByLabel("Complete backup archive").setInputFiles({
    name: "synthetic-daily.zip",
    mimeType: "application/zip",
    buffer: bytes,
  });
  await page
    .getByRole("button", { name: "Preview replacement restore", exact: true })
    .click();
  const preview = page.getByRole("region", {
    name: "Replacement preview",
    exact: true,
  });
  for (const count of [
    "Daily candles: 3",
    "Candle fetches: 1",
    "Candle listing evidence: 1",
    "Quote refresh attempts: 2",
  ])
    await expect(preview).toContainText(count);
  await page
    .getByLabel("I understand this replaces the entire current journal")
    .check();
  await page
    .getByRole("button", { name: "Replace with reviewed backup", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Restore complete");
  await journal.restart();
  await page.reload();
  await openSymbol(page);
  await expect(c).toContainText("3 / 3 expected sessions");
  await expect(c).toContainText("Official listing date: 2025-03-03");
  await expect(c).toContainText(
    "https://example.com/synthetic-official-listing",
  );
  await expect(c).toContainText("network_unavailable");
  await expect(c.getByLabel("History retrieval")).toHaveValue(retrieval);
  await c.getByText("Stored candle audit", { exact: true }).click();
  await expect(
    c.getByText("Stored candle audit", { exact: true }).locator(".."),
  ).toHaveText(audit, { useInnerText: true });
  await c
    .getByRole("button", { name: "Executions on 2025-03-04 · 1", exact: true })
    .click();
  await expect(sale).toHaveText(saleText, { useInnerText: true });
  await expect(sale.getByRole("link")).toHaveAttribute("href", link!);
  expect(market.requests).toHaveLength(2);
  expect(await c.innerText()).not.toContain("synthetic-key");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({
    path: info.outputPath("daily-restored-offline.png"),
    fullPage: true,
  });
});
