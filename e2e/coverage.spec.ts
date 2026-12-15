import { test, expect } from "./market-fixtures";
import type { Page } from "@playwright/test";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
async function execution(
  page: Page,
  code: string,
  side: "buy" | "sell" = "buy",
  net = "0",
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
  await page.getByLabel("Trade date", { exact: true }).fill("2025-03-03");
  await page.getByLabel("Quantity", { exact: true }).fill("1");
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
const coverage = (page: Page) =>
  page.getByRole("region", { name: "Market coverage report", exact: true });
async function openCoverage(page: Page) {
  await page
    .getByRole("button", { name: "Market coverage", exact: true })
    .click();
}
test("empty local coverage is not evaluated and saving dated evidence sends no provider request", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await openCoverage(page);
  await expect(coverage(page)).toContainText("No local securities to verify");
  await expect(coverage(page)).toContainText("Not evaluated");
  await expect(coverage(page)).not.toContainText("100%");
  await page
    .getByRole("button", { name: "Save dated report", exact: true })
    .click();
  await expect(page.getByLabel("Saved report")).not.toHaveValue("");
  await journal.restart();
  await page.reload();
  await openCoverage(page);
  await expect(page.getByLabel("Saved report").locator("option")).toHaveCount(
    2,
  );
  expect(market.requests).toHaveLength(0);
});
test("both currency universe includes zero and unknown cost holdings and closed historical executions once", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await execution(page, "SYN-ZERO");
  await execution(page, "SYN-CLOSED");
  await execution(page, "SYN-CLOSED", "sell");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await execution(page, "SYN-UNKNOWN", "buy", "");
  await openCoverage(page);
  const c = coverage(page);
  await expect(c).toContainText("3 securities · HKD and USD");
  await expect(c.getByRole("article")).toHaveCount(3);
  await expect(
    c.getByRole("article", { name: "Coverage SYN-CLOSED" }),
  ).toContainText("Historical executions");
  await expect(
    c.getByRole("article", { name: "Coverage SYN-CLOSED" }),
  ).not.toContainText("Current position");
  await expect(
    c.getByRole("article", { name: "Coverage SYN-UNKNOWN" }),
  ).toContainText("Current position");
  await expect(c).toContainText("Actual provider acceptance pending");
  await page.getByLabel("Coverage search").fill("SYN-ZERO");
  await expect(c.getByRole("article")).toHaveCount(1);
  await expect(c).toContainText("3 securities · HKD and USD");
  expect(market.requests).toHaveLength(0);
});
async function prepareHistory(page: Page) {
  await page
    .getByRole("button", { name: "Symbols & search", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Securities", exact: true })
    .getByRole("link")
    .first()
    .click();
  const chart = page.getByRole("region", {
    name: "Daily candles",
    exact: true,
  });
  await chart.getByText("Verify daily mapping", { exact: true }).click();
  await chart.getByLabel("Daily provider symbol").fill("SYN.HK");
  await chart
    .getByLabel("Daily identity evidence")
    .fill(
      "https://example.com/synthetic-identity primary normal listing checked",
    );
  await chart.getByLabel("I checked the exact daily security identity").check();
  await chart
    .getByRole("button", { name: "Save daily mapping", exact: true })
    .click();
  await expect(chart).toContainText("Verified · SYN.HK");
  await chart
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  return chart;
}
const bar = (date: string) => ({
  date,
  open: "10",
  high: "14",
  low: "9",
  close: "12",
  adjusted_close: "6",
});
test("raw coverage reports exact sessions and ambiguous dates, with source and category evidence and scoped gap decisions", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2025-03-05T10:00:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [
      bar("2025-03-03"),
      { ...bar("2025-03-04"), open: "20" },
      bar("2025-03-05"),
    ],
  };
  await page.goto(journal.url);
  await execution(page, "SYN-COVERAGE");
  await prepareHistory(page);
  await openCoverage(page);
  const c = coverage(page),
    item = c.getByRole("article", { name: "Coverage SYN-COVERAGE" });
  await expect(item).toContainText("2 / 3 usable required sessions");
  await expect(item).toContainText("2025-03-04 · Ambiguous raw OHLC");
  await expect(item).toContainText(
    "Required start 2025-03-01 · first session 2025-03-03",
  );
  await expect(item).toContainText("Actual usable 2025-03-03 → 2025-03-05");
  await expect(item).toContainText("Category unknown");
  await item
    .getByText("Record category and source evidence", { exact: true })
    .click();
  await item.getByLabel("Instrument category").selectOption("leveraged_etf");
  await item
    .getByLabel("Category primary source URL")
    .fill("https://example.com/synthetic-fund");
  await item
    .getByLabel("Source terms and entitlement URL")
    .fill("https://example.com/synthetic-source-terms");
  await item
    .getByLabel("Source access and raw basis evidence")
    .fill(
      "Synthetic controlled licensed daily raw OHLC access and unadjusted close contract checked.",
    );
  await item
    .getByLabel("Raw as-traded OHLC and regular close basis verified")
    .check();
  await item
    .getByRole("button", { name: "Save coverage evidence", exact: true })
    .click();
  await expect(item).toContainText("Leveraged ETF");
  await page
    .getByRole("button", { name: "Save dated report", exact: true })
    .click();
  await expect(page.getByLabel("Saved report")).not.toHaveValue("");
  const id = await page.getByLabel("Saved report").inputValue();
  const gap = item.getByRole("region", { name: "Gap history:2025-03-04" });
  await gap.getByLabel("Gap decision").selectOption("accepted_exception");
  await gap
    .getByLabel("Decision explanation")
    .fill(
      "Synthetic specific source field limitation acknowledged for this date only.",
    );
  await gap
    .getByRole("button", { name: "Record gap decision", exact: true })
    .click();
  await expect(gap).toContainText("Accepted exception");
  await expect(c).toContainText("Pending gaps");
  await journal.restart();
  await page.reload();
  await openCoverage(page);
  await page.getByLabel("Saved report").selectOption(id);
  await expect(
    coverage(page).getByRole("region", { name: "Gap history:2025-03-04" }),
  ).toContainText("Synthetic specific source field limitation");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({
    path: info.outputPath("coverage-partial-dated.png"),
    fullPage: true,
  });
});
async function recordSource(page: Page, category = "ordinary_etf") {
  const item = coverage(page).getByRole("article").first();
  await item
    .getByText("Record category and source evidence", { exact: true })
    .click();
  await item.getByLabel("Instrument category").selectOption(category);
  await item
    .getByLabel("Category primary source URL")
    .fill("https://example.com/synthetic-instrument");
  await item
    .getByLabel("Source terms and entitlement URL")
    .fill("https://example.com/synthetic-terms");
  await item
    .getByLabel("Source access and raw basis evidence")
    .fill(
      "Synthetic controlled primary instrument and entitled raw OHLC regular close contract checked.",
    );
  await item
    .getByLabel("Raw as-traded OHLC and regular close basis verified")
    .check();
  await item
    .getByRole("button", { name: "Save coverage evidence", exact: true })
    .click();
  await expect(item).toContainText(
    category === "inverse_etf" ? "Inverse ETF" : "Ordinary ETF",
  );
}
async function saveDated(page: Page) {
  const previous = await page.getByLabel("Saved report").inputValue();
  await page
    .getByRole("button", { name: "Save dated report", exact: true })
    .click();
  await expect(page.getByLabel("Saved report")).not.toHaveValue(previous);
  return page.getByLabel("Saved report").inputValue();
}
test("complete cached evidence stays dated while clock, failed online attempts and mapping revisions stale snapshots without carrying decisions", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2025-03-05T08:30:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [bar("2025-03-03"), bar("2025-03-04"), bar("2025-03-05")],
  };
  await page.goto(journal.url);
  await execution(page, "SYN-DATED");
  await prepareHistory(page);
  await page
    .getByRole("button", { name: "Holdings & valuation", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Refresh completed closes", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Close quote SYN-DATED", exact: true }),
  ).toContainText("Current");
  await openCoverage(page);
  await recordSource(page);
  await expect(
    coverage(page)
      .getByRole("heading", { name: "Retained evidence complete", exact: true })
      .first(),
  ).toBeVisible();
  const complete = await saveDated(page);
  await expect(coverage(page)).toContainText("3 / 3 usable required sessions");
  await market.now("2025-03-06T08:30:00+00:00");
  await page
    .getByRole("button", { name: "Recheck retained evidence", exact: true })
    .click();
  await expect(coverage(page)).toContainText(
    "Saved report is stale: required market sessions or calendar",
  );
  await expect(coverage(page)).toContainText("3 / 3 usable required sessions");
  await page.getByLabel("Saved report").selectOption("");
  await expect(coverage(page)).toContainText("3 / 4 usable required sessions");
  await expect(coverage(page)).toContainText(
    "required after 60-minute grace 2025-03-05",
  );
  await market.now("2025-03-06T09:10:00+00:00");
  await page
    .getByRole("button", { name: "Recheck retained evidence", exact: true })
    .click();
  await expect(coverage(page)).toContainText(
    "required after 60-minute grace 2025-03-06",
  );
  await expect(coverage(page)).toContainText("Stale");
  market.responses["/api/eod/SYN.HK"] = {
    status: 403,
    body: { error: "synthetic-key" },
  };
  await coverage(page)
    .getByRole("link", {
      name: "View security history and source audit",
      exact: true,
    })
    .click();
  await page
    .getByRole("region", { name: "Daily candles", exact: true })
    .getByRole("button", { name: "Fetch daily candles", exact: true })
    .click();
  await openCoverage(page);
  await expect(coverage(page)).toContainText("Latest candles attempt: failed");
  await expect(coverage(page)).toContainText("entitlement_required");
  await expect(coverage(page)).toContainText(
    "Retrieved 2025-03-05T08:30:00+00:00",
  );
  const partial = await saveDated(page);
  const gap = coverage(page).getByRole("region", {
    name: "Gap history:2025-03-06",
    exact: true,
  });
  await gap.getByLabel("Gap decision").selectOption("accepted_exception");
  await gap
    .getByLabel("Decision explanation")
    .fill("Synthetic one-day limitation only; no coverage waiver.");
  await gap
    .getByRole("button", { name: "Record gap decision", exact: true })
    .click();
  await expect(gap).toContainText("Synthetic one-day limitation");
  await coverage(page)
    .getByRole("link", {
      name: "View security history and source audit",
      exact: true,
    })
    .click();
  const chart = page.getByRole("region", {
    name: "Daily candles",
    exact: true,
  });
  await chart.getByText("Verify daily mapping", { exact: true }).click();
  await chart.getByLabel("Daily provider symbol").fill("ALT.HK");
  await chart
    .getByLabel("Daily identity evidence")
    .fill(
      "https://example.com/synthetic-revised-identity exact mapping checked",
    );
  await chart.getByLabel("I checked the exact daily security identity").check();
  await chart
    .getByRole("button", { name: "Save daily mapping", exact: true })
    .click();
  await expect(chart).toContainText("Verified · ALT.HK");
  await openCoverage(page);
  await expect(coverage(page)).toContainText("Category unknown");
  await expect(coverage(page)).not.toContainText(
    "Synthetic one-day limitation",
  );
  await page.getByLabel("Saved report").selectOption(partial);
  await expect(coverage(page)).toContainText(
    "mapping, listing or source evidence",
  );
  await expect(coverage(page)).toContainText("Synthetic one-day limitation");
  await page.getByLabel("Saved report").selectOption(complete);
  await expect(coverage(page)).toContainText("3 / 3 usable required sessions");
  await expect(coverage(page)).not.toContainText("synthetic-key");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({
    path: info.outputPath("coverage-stale-complete.png"),
    fullPage: true,
  });
});
test("current-only opening and unknown IPO plus quantity-unresolved and closed executions form the full universe; deleted-only symbols leave and restore", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add opening position", exact: true })
    .click();
  await page
    .getByLabel("Original symbol", { exact: true })
    .fill("SYN-OPEN-ONLY");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic opening only");
  await page.getByLabel("Observation date", { exact: true }).fill("2025-03-03");
  await page.getByLabel("Quantity", { exact: true }).fill("1");
  await page.getByLabel("Proxy unit price", { exact: true }).fill("0");
  await page
    .getByLabel("Price source date", { exact: true })
    .fill("2025-03-03");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic statement");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Synthetic independent proxy evidence");
  await page
    .getByRole("button", { name: "Save opening position", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await page.getByRole("button", { name: "IPO records", exact: true }).click();
  await page.getByRole("button", { name: "Record IPO", exact: true }).click();
  await page
    .getByLabel("Original symbol", { exact: true })
    .fill("SYN-IPO-ONLY");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic IPO only");
  await page.getByLabel("IPO date").fill("2025-03-03");
  await page.getByLabel("Quantity", { exact: true }).fill("1");
  await page
    .getByLabel("Source / evidence")
    .fill("Synthetic allocation quantity; unknown cost");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("IPO saved");
  await execution(page, "SYN-UNRESOLVED", "sell");
  await page.getByRole("button", { name: "HKD", exact: true }).click();
  await execution(page, "SYN-DELETED");
  await openCoverage(page);
  await expect(coverage(page)).toContainText("4 securities · HKD and USD");
  await expect(
    coverage(page).getByRole("article", {
      name: "Coverage SYN-OPEN-ONLY",
      exact: true,
    }),
  ).toContainText("Current acquisition only");
  await expect(
    coverage(page).getByRole("article", {
      name: "Coverage SYN-IPO-ONLY",
      exact: true,
    }),
  ).toContainText("Current acquisition only");
  await expect(
    coverage(page).getByRole("article", {
      name: "Coverage SYN-UNRESOLVED",
      exact: true,
    }),
  ).toContainText("Quantity unresolved");
  const dated = await saveDated(page);
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const fact = page
    .getByRole("region", { name: "Historical facts", exact: true })
    .getByRole("article")
    .filter({ hasText: "SYN-DELETED" });
  await fact.getByRole("button", { name: "Delete fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact", exact: true }),
    preview = page.getByRole("region", { name: "Impact preview", exact: true });
  await edit.getByLabel("Change basis").fill("Synthetic deleted only source");
  await edit
    .getByRole("button", { name: "Preview impact", exact: true })
    .click();
  await preview.getByLabel("Confirm deletion").check();
  await preview
    .getByRole("button", { name: "Apply reviewed change", exact: true })
    .click();
  await expect(fact).toContainText("Deleted");
  await openCoverage(page);
  await expect(coverage(page)).toContainText("3 securities · HKD and USD");
  await expect(coverage(page)).not.toContainText("SYN-DELETED");
  await page.getByLabel("Saved report").selectOption(dated);
  await expect(coverage(page)).toContainText("journal facts or universe");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await fact
    .getByRole("button", { name: "Version history", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Fact versions", exact: true })
    .getByRole("button", { name: "Restore version 1", exact: true })
    .click();
  await edit
    .getByLabel("Change basis")
    .fill("Synthetic recover original source");
  await edit
    .getByRole("button", { name: "Preview impact", exact: true })
    .click();
  await preview
    .getByRole("button", { name: "Apply reviewed change", exact: true })
    .click();
  await openCoverage(page);
  await expect(coverage(page)).toContainText("4 securities · HKD and USD");
  expect(market.requests).toHaveLength(0);
});
for (const damaged of [false, true])
  test(`complete backup restores exact dated coverage and decision evidence offline into ${damaged ? "damaged" : "clean"} current journal`, async ({
    page,
    journal,
    market,
  }, info) => {
    await market.now("2025-03-05T10:00:00+00:00");
    market.responses["/api/eod/SYN.HK"] = {
      status: 200,
      body: [bar("2025-03-03"), bar("2025-03-05")],
    };
    await page.goto(journal.url);
    await execution(page, "SYN-RESTORE-COVERAGE");
    await prepareHistory(page);
    await openCoverage(page);
    await recordSource(page, "inverse_etf");
    const id = await saveDated(page);
    const gap = coverage(page).getByRole("region", {
      name: "Gap history:2025-03-04",
      exact: true,
    });
    await gap.getByLabel("Gap decision").selectOption("confirmed_limitation");
    await gap
      .getByLabel("Decision explanation")
      .fill(
        "Synthetic missing session confirmed for this exact source evidence only.",
      );
    await gap
      .getByRole("button", { name: "Record gap decision", exact: true })
      .click();
    await expect(gap).toContainText("Confirmed limitation");
    const before = await coverage(page).innerText();
    await page
      .getByRole("button", { name: "Data & backup", exact: true })
      .click();
    const pending = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download complete backup", exact: true })
      .click();
    const bytes = await readFile((await (await pending).path())!);
    await journal.stop();
    for (const name of await readdir(journal.dataDir))
      await rm(join(journal.dataDir, name), { recursive: true, force: true });
    if (damaged)
      await writeFile(
        join(journal.dataDir, "journal.sqlite3"),
        "SYNTHETIC damaged current journal\n",
      );
    market.responses["/api/eod/SYN.HK"] = { status: 0, body: null };
    await journal.start();
    await page.reload();
    await page
      .getByRole("button", { name: "Data & backup", exact: true })
      .click();
    await page.getByLabel("Complete backup archive").setInputFiles({
      name: "synthetic-coverage.zip",
      mimeType: "application/zip",
      buffer: bytes,
    });
    await page
      .getByRole("button", { name: "Preview replacement restore", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Replacement preview", exact: true }),
    ).toContainText("Coverage reports: 1");
    await page
      .getByLabel("I understand this replaces the entire current journal")
      .check();
    await page
      .getByRole("button", {
        name: "Replace with reviewed backup",
        exact: true,
      })
      .click();
    await expect(page.getByRole("status")).toContainText("Restore complete");
    await journal.restart();
    await page.reload();
    await openCoverage(page);
    await page.getByLabel("Saved report").selectOption(id);
    await expect(coverage(page)).toHaveText(before, { useInnerText: true });
    expect(market.requests).toHaveLength(1);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.screenshot({
      path: info.outputPath("coverage-restored-offline.png"),
      fullPage: true,
    });
  });
test("only independently verified listing narrows coverage and unknown calendars never become zero-requirement success", async ({
  page,
  journal,
  market,
}) => {
  await market.now("2025-03-05T10:00:00+00:00");
  market.responses["/api/eod/SYN.HK"] = {
    status: 200,
    body: [
      { ...bar("2025-03-04"), firstTradeDate: "2025-03-04" },
      bar("2025-03-05"),
    ],
  };
  await page.goto(journal.url);
  await execution(page, "SYN-LISTED");
  await prepareHistory(page);
  await openCoverage(page);
  await expect(coverage(page)).toContainText("2 / 3 usable required sessions");
  await expect(coverage(page)).toContainText("Required start 2025-03-01");
  const old = await saveDated(page);
  await coverage(page)
    .getByRole("link", {
      name: "View security history and source audit",
      exact: true,
    })
    .click();
  const chart = page.getByRole("region", {
    name: "Daily candles",
    exact: true,
  });
  await chart
    .getByText("Record official listing date", { exact: true })
    .click();
  await chart
    .getByLabel("Official listing date", { exact: true })
    .fill("2025-03-04");
  await chart
    .getByLabel("Official listing evidence", { exact: true })
    .fill("https://example.com/synthetic-primary-listing");
  await chart
    .getByLabel("I checked the official listing date in a primary source")
    .check();
  await chart
    .getByRole("button", { name: "Save listing evidence", exact: true })
    .click();
  await expect(chart).toContainText("Official listing date: 2025-03-04");
  await openCoverage(page);
  await expect(coverage(page)).toContainText("2 / 2 usable required sessions");
  await expect(coverage(page)).toContainText("Required start 2025-03-04");
  await page.getByLabel("Saved report").selectOption(old);
  await expect(coverage(page)).toContainText(
    "mapping, listing or source evidence",
  );
  await expect(coverage(page)).toContainText("2 / 3 usable required sessions");
  await coverage(page)
    .getByRole("link", {
      name: "View security history and source audit",
      exact: true,
    })
    .click();
  await chart.getByText("Verify daily mapping", { exact: true }).click();
  await chart.getByLabel("Daily provider symbol").fill("SYN.HK");
  await chart.getByLabel("Daily exchange calendar").selectOption("unknown");
  await chart
    .getByLabel("Daily identity evidence")
    .fill("Synthetic primary identity checked; exchange calendar unavailable");
  await chart.getByLabel("I checked the exact daily security identity").check();
  await chart
    .getByRole("button", { name: "Save daily mapping", exact: true })
    .click();
  await expect(chart).toContainText("Verified · SYN.HK · unknown");
  await openCoverage(page);
  await expect(coverage(page)).toContainText("calendar_unknown");
  await expect(coverage(page)).toContainText("Pending gaps");
  expect(market.requests).toHaveLength(1);
});
test.describe("coverage without credentials", () => {
  test.use({ providerKey: "" });
  test("unconfigured source and unknown evidence remain pending and credential-bearing URLs are rejected without reflection", async ({
    page,
    journal,
    market,
  }) => {
    await market.now("2025-03-05T10:00:00+00:00");
    await page.goto(journal.url);
    await execution(page, "SYN-NO-COVERAGE");
    await prepareHistory(page);
    await openCoverage(page);
    await expect(coverage(page)).toContainText("Provider unconfigured");
    const item = coverage(page).getByRole("article").first();
    await item
      .getByText("Record category and source evidence", { exact: true })
      .click();
    await item
      .getByLabel("Category primary source URL")
      .fill("https://example.com/synthetic-fund?api_token=synthetic-secret");
    await item
      .getByLabel("Source terms and entitlement URL")
      .fill("https://example.com/synthetic-terms");
    await item
      .getByLabel("Source access and raw basis evidence")
      .fill("Synthetic source evidence pending validation");
    await item
      .getByLabel("Raw as-traded OHLC and regular close basis verified")
      .check();
    await item
      .getByRole("button", { name: "Save coverage evidence", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("Remove credentials");
    await expect(page.getByRole("alert")).not.toContainText("synthetic-secret");
    await expect(item).toContainText("Category unknown");
    await item
      .getByLabel("Category primary source URL")
      .fill("https://example.com/synthetic-fund");
    await item
      .getByRole("button", { name: "Save coverage evidence", exact: true })
      .click();
    await expect(item).toContainText("Ordinary equity");
    await saveDated(page);
    await expect(coverage(page)).toContainText("Pending gaps");
    await journal.restart();
    await page.reload();
    await openCoverage(page);
    await expect(coverage(page)).toContainText("Provider unconfigured");
    expect(market.requests).toHaveLength(0);
  });
});
