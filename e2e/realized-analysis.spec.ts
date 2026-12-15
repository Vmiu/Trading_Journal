import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

async function execution(
  page: Page,
  side: "buy" | "sell",
  code: string,
  qty: string,
  net: string,
  date: string,
  reference: string,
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
  await page.getByLabel("Quantity", { exact: true }).fill(qty);
  await page
    .getByLabel(
      side === "buy" ? "Net settlement outflow" : "Net settlement inflow",
    )
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(reference);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
const metric = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const open = async (page: Page) => {
  await page
    .getByRole("button", { name: "Realized analysis", exact: true })
    .click();
};

test("one sample per SELL includes partial exits, ties and cost-weighted denominators with a matching daily curve", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("N/A");
  await expect(metric(page, "Win rate")).toContainText("N/A");
  await execution(page, "buy", "SAMPLE", "2", "100", "2026-01-01", "LOT-A");
  await execution(page, "buy", "SAMPLE", "2", "200", "2026-01-02", "LOT-B");
  await execution(page, "sell", "SAMPLE", "3", "240", "2026-02-01", "WIN");
  await execution(page, "sell", "SAMPLE", "0.5", "30", "2026-02-01", "LOSS");
  await execution(page, "sell", "SAMPLE", "0.5", "50", "2026-02-02", "TIE");
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD 20.00");
  await expect(metric(page, "Cost-weighted realized return")).toContainText(
    "6.667%",
  );
  await expect(metric(page, "Win rate")).toContainText("33.333%");
  await expect(metric(page, "Average P&L")).toContainText("HKD 6.67");
  await expect(metric(page, "Average profit")).toContainText("HKD 40.00");
  await expect(metric(page, "Average loss")).toContainText("HKD -20.00");
  await expect(metric(page, "Payoff ratio")).toContainText("2.000");
  await expect(
    page.getByRole("region", { name: "Sample completeness" }),
  ).toContainText("3 / 3 calculable sales");
  await expect(
    page.getByRole("region", { name: "Sample completeness" }),
  ).toContainText("1 wins · 1 losses · 1 breakeven");
  const curve = page.getByRole("table", {
    name: "Daily cumulative realized P&L",
  });
  await expect(
    curve.getByRole("row").filter({ hasText: "2026-02-01" }),
  ).toContainText("HKD 20.00");
  await expect(
    curve.getByRole("row").filter({ hasText: "2026-02-02" }),
  ).toContainText("HKD 20.00");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD 20.00");
  await page.screenshot({
    path: info.outputPath("realized-overview.png"),
    fullPage: true,
  });
  await page.screenshot({ path: info.outputPath("realized-desktop-768.png") });
});

test("analysis keeps the selected filter and draft through a visible local failure, then retries after offline restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "RETRY", "1", "100", "2026-01-01", "RETRY-B");
  await execution(page, "sell", "RETRY", "1", "125", "2026-02-01", "RETRY-S");
  await open(page);
  await page
    .getByRole("combobox", { name: "Analysis security", exact: true })
    .selectOption({ label: "RETRY · Synthetic RETRY" });
  await page.getByLabel("Start trade date", { exact: true }).fill("2026-02-01");
  await journal.stop();
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Cannot reach the local journal",
  );
  await expect(
    page.getByRole("combobox", { name: "Analysis security", exact: true }),
  ).toHaveValue(/.+/);
  await expect(
    page
      .getByRole("combobox", { name: "Analysis security", exact: true })
      .locator("option:checked"),
  ).toHaveText("RETRY · Synthetic RETRY");
  await expect(page.getByLabel("Start trade date")).toHaveValue("2026-02-01");
  await expect(metric(page, "Realized P&L")).toHaveCount(0);
  await journal.start();
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.getByRole("button", { name: "Retry analysis" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("HKD 25.00");
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD 25.00");
});

async function review(page: Page, reference: string, strategy: string) {
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
  await page
    .getByRole("article", { name: `Review ${reference}`, exact: true })
    .getByRole("button", { name: "Edit review" })
    .click();
  const editor = page.getByRole("region", { name: "Edit execution review" });
  await editor.getByLabel("Primary strategy").fill(strategy);
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Review saved");
}
async function opening(page: Page) {
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Add opening position" }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill("MIX");
  await page.getByLabel("Original name", { exact: true }).fill("Synthetic MIX");
  await page.getByLabel("Observation date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Proxy unit price", { exact: true }).fill("10");
  await page
    .getByLabel("Price source date", { exact: true })
    .fill("2026-01-01");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic evidence");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Synthetic opening cost assumption");
  await page
    .getByRole("button", { name: "Save opening position", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position saved",
  );
}

test("whole mixed-estimate sales, own SELL tags and result-only dates keep totals, coverage and curve coherent", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await opening(page);
  await execution(page, "buy", "MIX", "2", "40", "2026-01-02", "REAL-B");
  await execution(page, "sell", "MIX", "3", "60", "2026-02-01", "MIX-S");
  await execution(page, "sell", "MIX", "1", "15", "2026-02-02", "REAL-S");
  await review(page, "REAL-B", "Entry only");
  await review(page, "MIX-S", "Exit plan");
  await open(page);
  const coverage = page.getByRole("region", { name: "Sample completeness" });
  await expect(metric(page, "Realized P&L")).toContainText("HKD 15.00");
  await expect(coverage).toContainText(
    "Estimated impact: 1 whole sales; 1 calculable · P&L HKD 20.00 · matched cost HKD 40.00 · proceeds HKD 60.00",
  );
  await expect(coverage).toContainText(
    "SELL tag coverage: 1 / 2 selected sales (50.000%)",
  );
  const strategies = page.getByRole("table", { name: "By SELL strategy" });
  await expect(strategies).toContainText("Untagged");
  await expect(strategies).toContainText("Exit plan");
  await expect(strategies).not.toContainText("Entry only");
  const taggedGroup = strategies
    .getByRole("row")
    .filter({ hasText: "Exit plan" });
  await expect(taggedGroup.locator("th,td")).toHaveText([
    "Exit plan",
    "1 / 1",
    "HKD 20.00",
    "50.000%",
    "100.000%",
    "HKD 20.00",
    "HKD 20.00",
    "N/A",
    "N/A",
  ]);
  await expect(
    page
      .getByRole("table", { name: "By security" })
      .getByRole("row")
      .filter({ hasText: "MIX" })
      .locator("th,td"),
  ).toHaveText([
    "MIX · Synthetic MIX · HK",
    "2 / 2",
    "HKD 15.00",
    "25.000%",
    "50.000%",
    "HKD 7.50",
    "HKD 20.00",
    "HKD -5.00",
    "4.000",
  ]);
  await page.getByLabel("Start trade date").fill("2026-02-01");
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("HKD 15.00");
  await page.getByLabel("Exclude estimated sales in full").check();
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("HKD -5.00");
  await expect(metric(page, "Cost-weighted realized return")).toContainText(
    "-25.000%",
  );
  await expect(coverage).toContainText("1 / 2 calculable sales");
  await expect(
    page.getByRole("table", { name: "Daily cumulative realized P&L" }),
  ).not.toContainText("2026-02-01");
  await expect(
    page.getByRole("table", { name: "Daily cumulative realized P&L" }),
  ).toContainText("HKD -5.00");
  await expect(
    page
      .getByRole("table", { name: "Selected sale audit" })
      .getByRole("row")
      .filter({ hasText: "MIX-S" }),
  ).toContainText("Estimated sale excluded in full");
  await page
    .getByRole("combobox", { name: "SELL primary strategy", exact: true })
    .selectOption({ label: "Exit plan" });
  await page.getByLabel("Exclude estimated sales in full").uncheck();
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("HKD 20.00");
  await expect(coverage).toContainText(
    "SELL tag coverage: 1 / 1 selected sales (100.000%)",
  );
  await expect(
    page.getByRole("table", { name: "Daily cumulative realized P&L" }),
  ).toContainText("HKD 20.00");
  await page
    .getByRole("combobox", { name: "SELL primary strategy", exact: true })
    .selectOption("untagged");
  await page.getByLabel("Exclude estimated sales in full").check();
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(coverage).toContainText(
    "SELL tag coverage: 0 / 1 selected sales (0.000%)",
  );
  await expect(metric(page, "Realized P&L")).toContainText("HKD -5.00");
  await page.getByLabel("End trade date").fill("2026-01-01");
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Start date must be on or before end date",
  );
  await page.getByLabel("End trade date").fill("2026-02-01");
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("N/A");
  await expect(
    page.getByRole("region", { name: "Cumulative realized curve" }),
  ).toContainText("Cumulative realized P&L: N/A");
  await page.screenshot({
    path: info.outputPath("filtered-empty-analysis.png"),
    fullPage: true,
  });
});

test("unknown costs and proceeds never become zero; suspended facts retain known proceeds without false samples", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(page, "buy", "GAPS", "1", "", "2026-01-01", "UNKNOWN-LOT");
  await execution(page, "buy", "GAPS", "2", "20", "2026-01-02", "KNOWN-LOT");
  await execution(
    page,
    "sell",
    "GAPS",
    "2",
    "50",
    "2026-02-01",
    "UNKNOWN-COST",
  );
  await execution(
    page,
    "sell",
    "GAPS",
    "1",
    "",
    "2026-02-02",
    "UNKNOWN-PROCEEDS",
  );
  await execution(page, "sell", "GAPS", "1", "75", "2026-02-03", "SUSPENDED-S");
  await execution(page, "buy", "VALID", "1", "10", "2026-01-01", "VALID-B");
  await execution(page, "sell", "VALID", "1", "12", "2026-02-03", "VALID-S");
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD 2.00");
  await expect(
    page.getByRole("region", { name: "Sample completeness" }),
  ).toContainText("1 / 4 calculable sales");
  await expect(
    page.getByRole("region", { name: "Sample completeness" }),
  ).toContainText("Unknown cost: 1 · Unknown proceeds: 1 · Suspended: 1");
  const audit = page.getByRole("table", { name: "Selected sale audit" });
  const cost = audit.getByRole("row").filter({ hasText: "UNKNOWN-COST" });
  await expect(cost).toContainText("Unknown matched cost");
  await expect(cost).toContainText("HKD 50.00");
  await cost
    .getByText("Source amounts & FIFO matches (2)", { exact: true })
    .click();
  await expect(cost).toContainText("KNOWN-LOT · 1.0000 units · cost HKD 10.00");
  const proceeds = audit
    .getByRole("row")
    .filter({ hasText: "UNKNOWN-PROCEEDS" });
  await expect(proceeds).toContainText("Unknown net proceeds");
  await expect(proceeds).toContainText("HKD 10.00");
  const suspended = audit.getByRole("row").filter({ hasText: "SUSPENDED-S" });
  await expect(suspended).toContainText("Suspended quantity history");
  await suspended
    .getByText("Source amounts & FIFO matches (0)", { exact: true })
    .click();
  await expect(suspended).toContainText(
    "Recorded effective proceeds: HKD 75.00 · recorded fact only; calculation suspended",
  );
  await page.screenshot({
    path: info.outputPath("realized-exclusions.png"),
    fullPage: true,
  });
  await page
    .getByRole("combobox", { name: "Analysis security", exact: true })
    .selectOption({ label: "GAPS · Synthetic GAPS" });
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("N/A");
  await expect(metric(page, "Win rate")).toContainText("N/A");
});

test("known zero sale values, zero-cost denominator and missing win or loss groups remain explicit", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "ZERO", "1", "0", "2026-01-01", "FREE-B");
  await execution(page, "sell", "ZERO", "1", "0", "2026-02-01", "ZERO-S");
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD 0.00");
  await expect(metric(page, "Win rate")).toContainText("0.000%");
  await expect(metric(page, "Cost-weighted realized return")).toContainText(
    "N/A",
  );
  await expect(metric(page, "Average profit")).toContainText("N/A");
  await expect(metric(page, "Average loss")).toContainText("N/A");
  await expect(metric(page, "Payoff ratio")).toContainText("N/A");
  await expect(
    page.getByRole("region", { name: "Sample completeness" }),
  ).toContainText("0 wins · 0 losses · 1 breakeven");
  await execution(page, "buy", "LOSS", "1", "10", "2026-01-01", "LOSS-B");
  await execution(
    page,
    "sell",
    "LOSS",
    "1",
    "0",
    "2026-02-01",
    "ZERO-PROCEEDS",
  );
  await open(page);
  await expect(metric(page, "Cost-weighted realized return")).toContainText(
    "-100.000%",
  );
  await expect(metric(page, "Average loss")).toContainText("HKD -10.00");
  await expect(metric(page, "Payoff ratio")).toContainText("N/A");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(metric(page, "Realized P&L")).toContainText("N/A");
  await execution(page, "buy", "USD-SYN", "1", "30", "2026-01-01", "USD-B");
  await execution(page, "sell", "USD-SYN", "1", "39", "2026-02-01", "USD-S");
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("USD 9.00");
  await expect(metric(page, "Average loss")).toContainText("N/A");
  await expect(metric(page, "Payoff ratio")).toContainText("N/A");
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD -10.00");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(metric(page, "Realized P&L")).toContainText("USD 9.00");
});

test("independent income and charges stay separate and date filters do not truncate earlier FIFO costs", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "DATED", "2", "80", "2026-01-01", "OLD-COST");
  await execution(page, "sell", "DATED", "1", "60", "2026-02-01", "EARLY-EXIT");
  await execution(page, "sell", "DATED", "1", "50", "2026-03-01", "LATE-EXIT");
  await page
    .getByRole("button", { name: "Income & charges", exact: true })
    .click();
  await page.getByRole("button", { name: "Record income or charge" }).click();
  await page.getByLabel("Record date", { exact: true }).fill("2026-03-01");
  await page.getByLabel("Income amount", { exact: true }).fill("7");
  await page.getByLabel("Charge amount", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved");
  await page.getByRole("button", { name: "Record income or charge" }).click();
  await page.getByLabel("Reference", { exact: true }).fill("UNDATED-INCOME");
  await page.getByLabel("Income amount", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved");
  await open(page);
  await expect(metric(page, "Realized P&L")).toContainText("HKD 30.00");
  const independent = page.getByRole("region", {
    name: "Independent income and charges",
  });
  await expect(independent).toContainText(
    "Income: HKD 107.00 (2 / 2 known). Charges: HKD 2.00 (1 / 2 known)",
  );
  await page.getByLabel("Start trade date").fill("2026-03-01");
  await page.getByLabel("End trade date").fill("2026-03-01");
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(metric(page, "Realized P&L")).toContainText("HKD 10.00");
  await expect(metric(page, "Cost-weighted realized return")).toContainText(
    "25.000%",
  );
  await expect(
    page.getByRole("table", { name: "Daily cumulative realized P&L" }),
  ).toContainText("HKD 10.00");
  await expect(independent).toContainText(
    "Income: HKD 7.00 (1 / 1 known). Charges: HKD 2.00 (1 / 1 known)",
  );
  await expect(independent).toContainText(
    "Undated records excluded by a date filter: 1",
  );
  await page
    .getByRole("combobox", { name: "Analysis security", exact: true })
    .selectOption({ label: "DATED · Synthetic DATED" });
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await expect(independent).toContainText("Income: HKD 7.00");
  await expect(metric(page, "Realized P&L")).toContainText("HKD 10.00");
});
