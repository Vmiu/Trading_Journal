import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

async function opening(
  page: Page,
  code = "SYN-OPEN",
  quantity = "10",
  price = "10",
) {
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Add opening position" }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill(code);
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic opening");
  await page.getByLabel("Observation date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  await page.getByLabel("Proxy unit price", { exact: true }).fill(price);
  await page
    .getByLabel("Price source date", { exact: true })
    .fill("2026-01-02");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic statement");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Earliest observed statement market price");
  await page
    .getByRole("button", { name: "Save opening position", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position saved",
  );
}
async function execution(
  page: Page,
  side: "buy" | "sell",
  qty: string,
  net: string,
  date: string,
  ref: string,
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: false })
    .click();
  await page
    .getByLabel("Use existing security")
    .selectOption({ label: "SYN-OPEN · Synthetic opening · HK" });
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Quantity", { exact: true }).fill(qty);
  await page.getByLabel("Execution price").fill("12");
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(ref);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    `${side === "buy" ? "Buy" : "Sell"} saved`,
  );
}

test("opening proxy is a separate estimated fact and mixed sale filters as one entire sample", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await opening(page);
  await expect(
    page.getByRole("region", { name: "Opening position facts" }),
  ).toContainText("100.00");
  await execution(page, "buy", "10", "120", "2026-01-03", "SYN-REAL-BUY");
  await execution(page, "sell", "15", "195", "2026-01-04", "SYN-MIXED-SALE");
  const results = page.getByRole("region", { name: "Sale results" });
  const sale = results.getByRole("row").filter({ hasText: "SYN-MIXED-SALE" });
  await expect(sale.getByRole("cell").nth(3)).toHaveText("160.00");
  await expect(sale.getByRole("cell").nth(4)).toHaveText("35.00");
  await expect(sale).toContainText("Estimated");
  await expect(results).toContainText("1 sales");
  await expect(results.getByLabel("Result totals")).toContainText(
    "Matched cost 160.00",
  );
  await expect(results.getByLabel("Result totals")).toContainText(
    "Realized P&L 35.00",
  );
  await sale.getByRole("button", { name: "FIFO matches (2)" }).click();
  const matches = page.getByRole("table", {
    name: "FIFO matches SYN-MIXED-SALE",
  });
  await expect(matches).toContainText("Opening Position");
  await expect(matches).toContainText("Actual acquisition date: Unknown");
  await expect(matches).toContainText("2026-01-03");
  await expect(matches).toContainText("100.00");
  await expect(matches).toContainText("60.00");
  await page.screenshot({
    path: test.info().outputPath("mixed-sale.png"),
    fullPage: true,
  });
  await results.getByLabel("Exclude estimated sales").check();
  await expect(
    results.getByRole("row").filter({ hasText: "SYN-MIXED-SALE" }),
  ).toHaveCount(0);
  await expect(results).toContainText("0 sales");
  await expect(results.getByLabel("Result totals")).toContainText(
    "Realized P&L N/A",
  );
  await expect(results).toContainText("1 estimated sale excluded");
  await results.getByLabel("Exclude estimated sales").uncheck();
  await expect(
    results.getByRole("row").filter({ hasText: "SYN-MIXED-SALE" }),
  ).toHaveCount(1);
  await expect(
    page
      .getByRole("heading", { name: "Executions", exact: true })
      .locator("..")
      .locator(".."),
  ).toContainText("2 records");
  await journal.restart();
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("35.00");
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic opening" });
  await expect(position.getByRole("cell").nth(2)).toHaveText("5");
  await expect(position.getByRole("cell").nth(3)).toHaveText("60.00");
});

test("correcting an opening preserves stable facts, original versions and real buy cost after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await opening(page);
  const facts = page.getByRole("region", { name: "Opening position facts" });
  const openingId = await facts
    .locator("dl > div")
    .filter({ has: page.getByText("Opening position ID", { exact: true }) })
    .locator("dd")
    .innerText();
  await execution(page, "buy", "10", "120", "2026-01-03", "SYN-REAL-BUY");
  await execution(page, "sell", "15", "195", "2026-01-04", "SYN-MIXED-SALE");
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Correct opening SYN-OPEN" }).click();
  await page.getByLabel("Quantity", { exact: true }).fill("12");
  await page.getByLabel("Proxy unit price", { exact: true }).fill("11");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Corrected synthetic estimate basis");
  await page
    .getByLabel("Correction reason", { exact: true })
    .fill("Rechecked synthetic statement quantity and price");
  await page.screenshot({
    path: test.info().outputPath("opening-form.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await page.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position corrected",
  );
  await expect(facts).toContainText(openingId);
  await expect(facts).toContainText("132.00");
  await page.screenshot({
    path: test.info().outputPath("opening-correction.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Version history SYN-OPEN" }).click();
  const history = page.getByRole("region", {
    name: "Opening revision history",
  });
  await expect(history.getByRole("article")).toHaveCount(2);
  await expect(history).toContainText("Initial opening estimate");
  await expect(history).toContainText(
    "Earliest observed statement market price",
  );
  await expect(history).toContainText("100.00");
  await expect(history).toContainText("132.00");
  await expect(history).toContainText(
    "Rechecked synthetic statement quantity and price",
  );
  await expect(history.getByText(/Recorded at:/)).toHaveCount(2);
  await page.screenshot({
    path: test.info().outputPath("opening-history.png"),
    fullPage: true,
  });
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await expect(facts).toContainText(openingId);
  await expect(facts).toContainText("Corrected synthetic estimate basis");
  await expect(facts).toContainText("Unknown");
  await page.getByRole("button", { name: "Version history SYN-OPEN" }).click();
  await expect(
    page
      .getByRole("region", { name: "Opening revision history" })
      .getByRole("article"),
  ).toHaveCount(2);
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  const sale = page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: "SYN-MIXED-SALE" });
  await expect(sale.getByRole("cell").nth(3)).toHaveText("168.00");
  await expect(sale.getByRole("cell").nth(4)).toHaveText("27.00");
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic opening" });
  await expect(position.getByRole("cell").nth(2)).toHaveText("7");
  await expect(position.getByRole("cell").nth(3)).toHaveText("84.00");
  await page.getByRole("button", { name: "View buy SYN-REAL-BUY" }).click();
  await expect(
    page.getByRole("region", { name: "Execution details" }),
  ).toContainText("120.00");
});

test("remaining opening cost is visibly estimated and a rejected correction retains the saved version", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await opening(page, "SYN-OPEN", "0.5", "7");
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic opening" });
  await expect(position).toContainText("Estimated");
  await expect(position.getByRole("cell").nth(2)).toHaveText("0.5");
  await expect(position.getByRole("cell").nth(3)).toContainText("3.50");
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Correct opening SYN-OPEN" }).click();
  await page.getByLabel("Actual acquisition date").fill("2026-02-01");
  await page.getByLabel("Correction reason").fill("Synthetic chronology check");
  await page
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Actual acquisition date cannot follow the observation date",
  );
  await expect(page.getByLabel("Correction reason")).toHaveValue(
    "Synthetic chronology check",
  );
  await page.getByLabel("Actual acquisition date").fill("2025-12-01");
  await page
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await page.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position corrected",
  );
  await page.getByRole("button", { name: "Version history SYN-OPEN" }).click();
  await expect(
    page
      .getByRole("region", { name: "Opening revision history" })
      .getByRole("article"),
  ).toHaveCount(2);
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Opening position facts" }),
  ).toContainText("2025-12-01");
});

test("USD opening corrections retain input through local-service failure and persist without external network", async ({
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
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await opening(page, "SYN-OPEN", "3", "4.2");
  await page.getByRole("button", { name: "Correct opening SYN-OPEN" }).click();
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic USD source corrected offline");
  await page
    .getByLabel("Correction reason", { exact: true })
    .fill("Retained synthetic correction");
  await journal.stop();
  await page
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Opening position could not be saved",
  );
  await expect(page.getByLabel("Price source", { exact: true })).toHaveValue(
    "Synthetic USD source corrected offline",
  );
  await expect(
    page.getByLabel("Correction reason", { exact: true }),
  ).toHaveValue("Retained synthetic correction");
  await journal.start();
  await page
    .getByRole("button", { name: "Save correction", exact: true })
    .click();
  await page.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position corrected",
  );
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Opening position facts" }),
  ).toContainText("No opening positions in HKD");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Opening position facts" }),
  ).toContainText("12.60");
  await expect(
    page.getByRole("region", { name: "Opening position facts" }),
  ).toContainText("Synthetic USD source corrected offline");
  await page.getByRole("button", { name: "Version history SYN-OPEN" }).click();
  await expect(
    page
      .getByRole("region", { name: "Opening revision history" })
      .getByRole("article"),
  ).toHaveCount(2);
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic opening" });
  await expect(position).toContainText("Estimated cost");
  await expect(position.getByRole("cell").nth(2)).toHaveText("3");
  await expect(position.getByRole("cell").nth(3)).toHaveText("12.60");
});

test("sale totals with no selected samples are unavailable and keep zero coverage counts", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  const totals = page.getByLabel("Result totals");
  for (const label of ["Net proceeds", "Matched cost", "Realized P&L"])
    await expect(totals).toContainText(`${label} N/A (0/0 sales)`);
  await opening(page);
  await execution(page, "sell", "5", "60", "2026-01-02", "SYN-ONLY-ESTIMATE");
  await expect(totals).toContainText("Realized P&L 10.00 (1/1 sales)");
  await page.getByLabel("Exclude estimated sales").check();
  for (const label of ["Net proceeds", "Matched cost", "Realized P&L"])
    await expect(totals).toContainText(`${label} N/A (0/0 sales)`);
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("1 estimated sale excluded");
  await page.getByLabel("Exclude estimated sales").uncheck();
  await expect(totals).toContainText("Realized P&L 10.00 (1/1 sales)");
});
