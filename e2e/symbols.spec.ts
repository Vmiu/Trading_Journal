import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
);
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

test("combined search opens stable original execution, actual review screenshot and whole security history without truncating FIFO", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "00042", "2026-01-01", "10", "100", "SYN-ENTRY");
  await execution(
    page,
    "sell",
    "00042",
    "2026-02-03",
    "4",
    "60",
    "SYN-PART",
    "10:15",
  );
  await execution(page, "sell", "OTHER", "2026-02-03", "1", "9", "SYN-OTHER");
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
  await page
    .getByRole("article", { name: "Review SYN-PART" })
    .getByRole("button", { name: "Edit review" })
    .click();
  const editor = page.getByRole("region", { name: "Edit execution review" });
  await editor.getByLabel("Primary strategy").fill("Momentum");
  await editor.getByLabel("Buy / sell reason").fill("Trim synthetic exposure");
  await editor.getByLabel("Review notes").fill("Keep synthetic core position");
  await editor.getByLabel("Screenshot").setInputFiles({
    name: "synthetic-review.png",
    mimeType: "image/png",
    buffer: image,
  });
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Review SYN-PART" }),
  ).toContainText("Keep synthetic core");
  await symbols(page);
  const search = page.getByRole("region", { name: "Search executions" });
  await search.getByLabel("Security search").fill("00042");
  await search.getByLabel("From trade date").fill("2026-02-01");
  await search.getByLabel("Through trade date").fill("2026-02-28");
  await search.getByLabel("Direction").selectOption("SELL");
  await search.getByLabel("Reference search").fill("part");
  await search.getByLabel("Strategy search").fill("momentum");
  await search.getByLabel("Notes search").fill("synthetic core");
  const results = page.getByRole("region", { name: "Search results" });
  await expect(results).toContainText("1 execution");
  await expect(results).not.toContainText("SYN-ENTRY");
  for (const [label, wrong, original] of [
    ["Security search", "OTHER", "00042"],
    ["From trade date", "2026-02-04", "2026-02-01"],
    ["Through trade date", "2026-02-02", "2026-02-28"],
    ["Reference search", "SYN-NOT-PART", "part"],
    ["Strategy search", "Value", "momentum"],
    ["Notes search", "different reflection", "synthetic core"],
  ]) {
    await search.getByLabel(label).fill(wrong);
    await expect(results).toContainText("0 executions");
    await search.getByLabel(label).fill(original);
    await expect(results).toContainText("1 execution");
  }
  await search.getByLabel("Direction").selectOption("BUY");
  await expect(results).toContainText("0 executions");
  await search.getByLabel("Direction").selectOption("SELL");
  await results.getByRole("link", { name: "Open execution SYN-PART" }).click();
  const detail = page.getByRole("region", { name: "Execution detail" });
  await expect(detail).toContainText("Synthetic 00042");
  await expect(detail).toContainText("10:15");
  await expect(detail).toContainText("2026-02-03");
  await expect(detail).toContainText("Trim synthetic exposure");
  await expect(detail).toContainText("Keep synthetic core position");
  await expect(
    detail.getByRole("region", { name: "Sale result" }),
  ).toContainText("Matched cost 40.00");
  await expect(
    detail.getByRole("region", { name: "Sale result" }),
  ).toContainText("Realized P&L 20.00");
  await expect(
    detail.getByRole("table", { name: "FIFO matches" }),
  ).toContainText("SYN-ENTRY");
  await detail
    .getByRole("button", { name: "View synthetic-review.png" })
    .click();
  await expect
    .poll(() =>
      detail
        .getByRole("img")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1);
  const download = page.waitForEvent("download");
  await detail
    .getByRole("link", { name: "Download synthetic-review.png" })
    .click();
  expect(await readFile((await (await download).path())!)).toEqual(image);
  const stableUrl = page.url();
  await detail.getByRole("link", { name: "Security history 00042" }).click();
  const history = page.getByRole("region", { name: "Security history" });
  await expect(history).toContainText("Current quantity 6");
  await expect(history).toContainText("Remaining cost 60.00");
  await expect(history).toContainText("SYN-ENTRY");
  await expect(history).toContainText("SYN-PART");
  await expect(history).not.toContainText("SYN-OTHER");
  await expect(history).toContainText("No retained daily candles");
  await expect(history).toContainText("Keep synthetic core position");
  await history.getByRole("link", { name: "View position cycle 1" }).click();
  const cycle = page.getByRole("region", { name: "Position cycle detail" });
  await expect(cycle).toContainText("Open");
  await expect(cycle).toContainText("SYN-PART");
  await expect(cycle).toContainText("Realized P&L 20.00");
  await expect(cycle).toContainText("1 sale result");
  await expect(cycle).toContainText(
    "Cycles add no extra P&L or win/loss samples",
  );
  await page.screenshot({
    path: test.info().outputPath("symbols-cycle.png"),
    fullPage: true,
  });
  await journal.restart();
  await page.goto(stableUrl);
  await expect(detail).toContainText("Keep synthetic core position");
  await expect(detail).toContainText("10:15");
  await detail.getByRole("link", { name: "Security history 00042" }).click();
  await page.screenshot({
    path: test.info().outputPath("symbols-history.png"),
    fullPage: true,
  });
});

async function opening(page: Page) {
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Add opening position" }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill("CORE");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic CORE");
  await page.getByLabel("Observation date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("10");
  await page.getByLabel("Proxy unit price", { exact: true }).fill("10");
  await page
    .getByLabel("Price source date", { exact: true })
    .fill("2026-01-01");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic statement");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Synthetic observation proxy");
  await page
    .getByRole("button", { name: "Save opening position", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
}
test("unknown opening start closes once, reopening creates a separate cycle and unknown money cannot become a valid cycle result", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await opening(page);
  await execution(page, "sell", "CORE", "2026-01-02", "4", "60", "SYN-TRIM");
  await symbols(page);
  await page
    .getByRole("region", { name: "Securities" })
    .getByRole("link", { name: /CORE/ })
    .click();
  let history = page.getByRole("region", { name: "Security history" });
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  const cycle = page.getByRole("region", { name: "Position cycle detail" });
  await expect(cycle).toContainText("Actual start unknown");
  await expect(cycle).toContainText("Open");
  await expect(cycle).toContainText("Realized P&L 20.00");
  await expect(
    cycle.getByRole("table", { name: "Cycle transitions" }),
  ).toContainText("OPENING_POSITION");
  await execution(page, "sell", "CORE", "2026-01-03", "6", "90", "SYN-CLOSE");
  await execution(page, "buy", "CORE", "2026-01-04", "2", "40", "SYN-REOPEN");
  await execution(page, "sell", "CORE", "2026-01-05", "1", "30", "SYN-SECOND");
  const totals = page
    .getByRole("region", { name: "Sale results" })
    .getByLabel("Result totals");
  await expect(totals).toContainText("Realized P&L 60.00");
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("3 sales");
  await symbols(page);
  await page
    .getByRole("region", { name: "Securities" })
    .getByRole("link", { name: /CORE/ })
    .click();
  await expect(
    history.getByRole("link", { name: /View position cycle/ }),
  ).toHaveCount(2);
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  await expect(cycle).toContainText("Closed");
  await expect(cycle).toContainText("Actual start unknown");
  await expect(cycle).toContainText("End 2026-01-03");
  await expect(cycle).toContainText("Realized P&L 50.00");
  await expect(cycle).toContainText("2 sale results");
  await expect(cycle).toContainText("Estimated");
  await expect(cycle).not.toContainText("SYN-REOPEN");
  await history
    .getByRole("link", { name: "View position cycle 2", exact: true })
    .click();
  await expect(cycle).toContainText("Actual start 2026-01-04");
  await expect(cycle).toContainText("Open");
  await expect(cycle).toContainText("Realized P&L 10.00");
  await expect(cycle).not.toContainText("SYN-TRIM");
  await expect(history).toContainText("Current quantity 1");
  await expect(history).toContainText("Remaining cost 20.00");
  await execution(page, "buy", "MIST", "2026-01-01", "2", "", "SYN-UNKNOWN");
  await execution(page, "sell", "MIST", "2026-01-02", "1", "10", "SYN-MIST");
  await symbols(page);
  await page
    .getByRole("region", { name: "Securities" })
    .getByRole("link", { name: /MIST/ })
    .click();
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  await expect(cycle).toContainText(
    "Unavailable cycle result: unknown matched cost",
  );
  await expect(cycle).toContainText("Known P&L 0 / 1");
  await expect(cycle).not.toContainText("Realized P&L 0.00");
  const url = page.url();
  await journal.restart();
  await page.goto(url);
  await expect(cycle).toContainText(
    "Unavailable cycle result: unknown matched cost",
  );
  await page.screenshot({
    path: test.info().outputPath("symbols-unknown-cycle.png"),
    fullPage: true,
  });
});

test("company action and oversell intervals stay suspended while prior closed cycles remain valid and corrections replay the same cycle", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "SEED", "2026-01-01", "1", "10", "SYN-FIRST");
  await execution(
    page,
    "sell",
    "SEED",
    "2026-01-02",
    "1",
    "15",
    "SYN-FIRST-CLOSE",
  );
  await execution(
    page,
    "buy",
    "SEED",
    "2026-01-03",
    "10",
    "100",
    "SYN-SECOND-ENTRY",
  );
  await execution(
    page,
    "sell",
    "SEED",
    "2026-01-04",
    "2",
    "30",
    "SYN-VALID-TRIM",
  );
  await execution(
    page,
    "sell",
    "SEED",
    "2026-01-06",
    "8",
    "120",
    "SYN-AFFECTED",
  );
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "SEED · Synthetic SEED" });
  await page
    .getByLabel("Original event details")
    .fill("Synthetic split notice; no quantity processing");
  await page.getByLabel("Effective date", { exact: true }).fill("2026-01-05");
  await page
    .getByLabel("Original effective information")
    .fill("Date only in synthetic notice");
  await page.getByLabel("Source evidence").fill("Synthetic action evidence");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await execution(
    page,
    "buy",
    "SEED",
    "2026-01-07",
    "100",
    "1",
    "SYN-LATER-SUPPLY",
  );
  await symbols(page);
  await page
    .getByRole("region", { name: "Securities" })
    .getByRole("link", { name: /SEED/ })
    .click();
  const history = page.getByRole("region", { name: "Security history" }),
    cycle = page.getByRole("region", { name: "Position cycle detail" });
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  await expect(cycle).toContainText("Closed");
  await expect(cycle).toContainText("Realized P&L 5.00");
  await history
    .getByRole("link", { name: "View position cycle 2", exact: true })
    .click();
  await expect(cycle).toContainText("Suspended");
  await expect(cycle).toContainText("Unavailable cycle result");
  await expect(cycle).toContainText("Company action is unsupported");
  await expect(cycle).toContainText("SYN-VALID-TRIM");
  await expect(cycle).toContainText("SYN-LATER-SUPPLY");
  await expect(cycle).not.toContainText("Realized P&L 50.00");
  await history
    .getByRole("link", { name: "Open execution SYN-VALID-TRIM", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Execution detail" })
      .getByRole("region", { name: "Sale result" }),
  ).toContainText("Realized P&L 10.00");
  await page
    .getByRole("region", { name: "Execution detail" })
    .getByRole("link", { name: "Security history SEED" })
    .click();
  await history
    .getByRole("link", { name: "Open execution SYN-AFFECTED", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Execution detail" })
      .getByRole("region", { name: "Sale result" }),
  ).toContainText("Suspended");
  await execution(page, "buy", "SPROUT", "2026-01-01", "2", "20", "SYN-SUPPLY");
  await execution(
    page,
    "sell",
    "SPROUT",
    "2026-01-02",
    "3",
    "50",
    "SYN-OVERSELL",
  );
  await execution(page, "buy", "SPROUT", "2026-01-03", "10", "100", "SYN-LATE");
  await symbols(page);
  await page
    .getByRole("region", { name: "Securities" })
    .getByRole("link", { name: /SPROUT/ })
    .click();
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  await expect(cycle).toContainText("Suspended");
  await expect(cycle).toContainText("Sale exceeds available quantity");
  const cycleUrl = page.url();
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Historical facts" })
    .getByRole("article")
    .filter({ hasText: "SYN-SUPPLY" })
    .getByRole("button", { name: "Edit fact", exact: true })
    .click();
  const edit = page.getByRole("region", { name: "Change fact" });
  await edit.getByLabel("Quantity", { exact: true }).fill("5");
  await edit.getByLabel("Net settlement", { exact: true }).fill("50");
  await edit
    .getByLabel("Change basis")
    .fill("Synthetic missing supply correction");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await page
    .getByRole("region", { name: "Impact preview" })
    .getByRole("button", { name: "Apply reviewed change" })
    .click();
  await journal.restart();
  await page.goto(cycleUrl);
  await expect(cycle).toContainText("Open");
  await expect(cycle).toContainText("Realized P&L 20.00");
  await expect(cycle).not.toContainText("Suspended");
  await expect(history).toContainText("Current quantity 12");
  await page.screenshot({
    path: test.info().outputPath("symbols-corrected-cycle.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "SPROUT · Synthetic SPROUT" });
  await page
    .getByLabel("Original event details")
    .fill("Synthetic action with unknown effective date");
  await page
    .getByLabel("Original effective information")
    .fill("Effective date absent in synthetic notice");
  await page.getByLabel("Source evidence").fill("Synthetic undated notice");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page.goto(cycleUrl);
  await expect(history).toContainText(
    "This cycle is no longer present after historical changes",
  );
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  await expect(cycle).toContainText("Suspended");
  await expect(cycle).toContainText("Actual start unknown");
  await expect(cycle).toContainText("Unknown date");
  await expect(cycle).toContainText("Unavailable cycle result");
  await expect(cycle).not.toContainText("Realized P&L 20.00");
  await page.screenshot({
    path: test.info().outputPath("symbols-undated-suspension.png"),
    fullPage: true,
  });
});

test("offline history load has a visible retry, retains search input and direct links isolate currency", async ({
  page,
  journal,
  context,
}) => {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto(journal.url);
  await execution(page, "buy", "LOCAL", "2026-01-01", "1", "10", "SYN-HKD");
  await page
    .getByRole("group", { name: "Display currency" })
    .getByRole("button", { name: "USD" })
    .click();
  await execution(page, "buy", "LOCAL", "2026-01-01", "2", "30", "SYN-USD");
  await symbols(page);
  await page
    .getByRole("region", { name: "Search results" })
    .getByRole("link", { name: "Open execution SYN-USD" })
    .click();
  const usdUrl = page.url();
  await journal.restart();
  await page.goto(usdUrl);
  await expect(
    page.getByRole("region", { name: "Execution detail" }),
  ).toContainText("SYN-USD");
  await expect(
    page.getByRole("region", { name: "Search results" }),
  ).not.toContainText("SYN-HKD");
  await page.goto(usdUrl.replace("currency=USD", "currency=HKD"));
  await expect(page.getByRole("alert")).toContainText(
    "Execution is unavailable in HKD",
  );
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await journal.stop();
  await symbols(page);
  await expect(page.getByRole("alert")).toContainText(
    "Cannot reach the local journal",
  );
  await page
    .getByRole("region", { name: "Search executions" })
    .getByLabel("Reference search")
    .fill("SYN-HKD");
  await journal.start();
  await page.getByRole("button", { name: "Retry loading history" }).click();
  await expect(
    page
      .getByRole("region", { name: "Search executions" })
      .getByLabel("Reference search"),
  ).toHaveValue("SYN-HKD");
  await expect(
    page.getByRole("region", { name: "Search results" }),
  ).toContainText("SYN-HKD");
  await expect(
    page.getByRole("region", { name: "Search results" }),
  ).not.toContainText("SYN-USD");
});

test("imported printed names remain searchable per Execution with original date precision and source order", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  const master = {
    sources: {},
    supplemental_sources: {},
    statements: [
      {
        month: "2032-03",
        start_date: null,
        end_date: null,
        hkd_per_usd: null,
        reported_portfolio_values: { HKD: "0" },
      },
    ],
    trades: [
      {
        statement_month: "2032-03",
        trade_date: "2032-03-01",
        settlement_date: "2032-03-03",
        security_id: "00011",
        description_as_printed: "Synthetic printed entry name",
        currency: "HKD",
        side: "BUY",
        quantity: 10,
        unit_price: "10",
        settlement_amount: "100",
        reference: "SYN-PRINT-B",
        source_id: "",
      },
      {
        statement_month: "2032-03",
        trade_date: "2032-03-01",
        settlement_date: "2032-03-03",
        security_id: "00011",
        description_as_printed: "Synthetic printed exit name",
        currency: "HKD",
        side: "SELL",
        quantity: 4,
        unit_price: "15",
        settlement_amount: "60",
        reference: "SYN-PRINT-S",
        source_id: "",
      },
    ],
    positions: [],
    income_and_charges: [],
    account_snapshots: [],
  };
  await page.getByLabel("Structured history JSON").setInputFiles({
    name: "synthetic-names.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(master)),
  });
  await page.getByRole("button", { name: "Inspect input" }).click();
  await page.getByLabel("Market for 00011 HKD").selectOption("HK");
  await page.getByLabel("Snapshot reporting currency").selectOption("HKD");
  await page
    .getByLabel("Mapping evidence")
    .fill(
      "Synthetic security identity and reporting currency supplied explicitly",
    );
  await page.getByRole("button", { name: "Preview intake" }).click();
  await page
    .getByLabel(
      "I reviewed mapping choices, missing fields and source availability",
    )
    .check();
  await page
    .getByRole("button", { name: "Import reviewed history", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("History imported");
  await symbols(page);
  await page
    .getByRole("region", { name: "Search executions" })
    .getByLabel("Security search")
    .fill("printed exit name");
  const results = page.getByRole("region", { name: "Search results" });
  await expect(results).toContainText("1 execution");
  await expect(results).toContainText("Synthetic printed exit name");
  await results
    .getByRole("link", { name: "Open execution SYN-PRINT-S" })
    .click();
  const detail = page.getByRole("region", { name: "Execution detail" });
  await expect(detail).toContainText("Original printed names");
  await expect(detail).toContainText("Synthetic printed exit name");
  await expect(detail).toContainText("/trades/1");
  await expect(detail).toContainText("Not recorded (date only)");
  await expect(
    detail.getByRole("region", { name: "Sale result" }),
  ).toContainText("Matched cost 40.00");
  await expect(
    detail.getByRole("region", { name: "Sale result" }),
  ).toContainText("Order assumed");
  const url = page.url();
  await journal.restart();
  await page.goto(url);
  await expect(detail).toContainText("Synthetic printed exit name");
  await detail.getByRole("link", { name: "Security history 00011" }).click();
  const history = page.getByRole("region", { name: "Security history" });
  await expect(history).toContainText("Synthetic printed entry name");
  await expect(history).toContainText("Synthetic printed exit name");
  await history
    .getByRole("link", { name: "View position cycle 1", exact: true })
    .click();
  const events = page
    .getByRole("table", { name: "Cycle transitions" })
    .getByRole("row");
  await expect(events.nth(1)).toContainText("SYN-PRINT-B");
  await expect(events.nth(2)).toContainText("SYN-PRINT-S");
  await page.screenshot({
    path: test.info().outputPath("symbols-imported-names.png"),
    fullPage: true,
  });
});
