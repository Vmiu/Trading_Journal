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

test("FIFO duration uses quantity-weighted natural days and survives offline restart", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "WEIGHT",
    "10",
    "100",
    "2026-01-01",
    "FIVE-DAYS",
  );
  await execution(page, "buy", "WEIGHT", "10", "100", "2026-01-04", "TWO-DAYS");
  await execution(
    page,
    "sell",
    "WEIGHT",
    "20",
    "240",
    "2026-01-06",
    "WEIGHTED-EXIT",
  );
  await open(page);
  const audit = page.getByRole("table", { name: "Selected sale audit" });
  await expect(
    audit.getByRole("row").filter({ hasText: "WEIGHTED-EXIT" }),
  ).toContainText("3.50 days · (0, 7] days");
  await expect(
    page
      .getByRole("table", { name: "By holding duration" })
      .getByRole("row")
      .filter({ hasText: "(0, 7] days" }),
  ).toContainText("HKD 40.00");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(audit).toContainText("3.50 days · (0, 7] days");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page
    .getByRole("region", { name: "By holding duration", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("duration-groups.png") });
});

test("daily activity keeps all currency BUY and SELL facts before security and strategy filters", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(page, "buy", "ACTIVE", "10", "100", "2026-01-01", "INITIAL");
  await execution(page, "sell", "ACTIVE", "1", "15", "2026-02-01", "ONE");
  await execution(page, "buy", "ACTIVE", "1", "", "2026-02-02", "TWO-B");
  await execution(page, "sell", "ACTIVE", "1", "15", "2026-02-02", "TWO");
  await execution(page, "buy", "ACTIVE", "1", "10", "2026-02-03", "THREE-B1");
  await execution(page, "buy", "ACTIVE", "1", "10", "2026-02-03", "THREE-B2");
  await execution(page, "sell", "ACTIVE", "1", "15", "2026-02-03", "THREE");
  await execution(page, "sell", "ACTIVE", "1", "15", "2026-02-05", "FIVE");
  for (let n = 0; n < 4; n++)
    await execution(page, "buy", "OTHER", "1", "", "2026-02-05", `OTHER-${n}`);
  await execution(page, "sell", "ACTIVE", "1", "15", "2026-02-06", "SIX");
  for (let n = 0; n < 5; n++)
    await execution(page, "buy", "OTHER", "1", "10", "2026-02-06", `SIX-${n}`);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await execution(page, "buy", "USD-ONLY", "1", "10", "2026-02-05", "USD-B");
  await execution(page, "sell", "USD-ONLY", "1", "20", "2026-02-05", "USD-S");
  await open(page);
  await expect(
    page.getByRole("table", { name: "Selected sale audit" }),
  ).toContainText("2 executions · 1–2 per day");
  await page.getByRole("button", { name: "HKD", exact: true }).click();
  await page.getByLabel("Start trade date").fill("2026-02-01");
  await page.getByLabel("End trade date").fill("2026-02-06");
  await page
    .getByRole("combobox", { name: "Analysis security", exact: true })
    .selectOption({ label: "ACTIVE · Synthetic ACTIVE" });
  await apply(page);
  const audit = page.getByRole("table", { name: "Selected sale audit" });
  for (const [reference, text] of [
    ["ONE", "1 executions · 1–2 per day"],
    ["TWO", "2 executions · 1–2 per day"],
    ["THREE", "3 executions · 3–5 per day"],
    ["FIVE", "5 executions · 3–5 per day"],
    ["SIX", "6 executions · 6+ per day"],
  ]) {
    await expect(
      audit.getByRole("row").filter({ hasText: reference }),
    ).toContainText(text);
  }
  const groups = page.getByRole("table", { name: "By daily activity" });
  await expect(
    groups.getByRole("row").filter({ hasText: "3–5 per day" }).locator("th,td"),
  ).toHaveText([
    "3–5 per day",
    "8",
    "2 / 2",
    "HKD 10.00",
    "50.000%",
    "100.000%",
    "HKD 5.00",
    "HKD 5.00",
    "N/A",
    "N/A",
  ]);
  await page
    .getByRole("combobox", { name: "SELL primary strategy", exact: true })
    .selectOption("untagged");
  await page.getByLabel("Exclude estimated sales in full").check();
  await apply(page);
  await expect(
    audit.getByRole("row").filter({ hasText: "FIVE" }),
  ).toContainText("5 executions · 3–5 per day");
  await expect(
    groups
      .getByRole("row")
      .filter({ hasText: "3–5 per day" })
      .locator("td")
      .first(),
  ).toHaveText("8");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page
    .getByRole("region", { name: "By daily activity", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("activity-filtered.png") });
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(
    audit.getByRole("row").filter({ hasText: "FIVE" }),
  ).toContainText("5 executions · 3–5 per day");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(audit).toContainText("2 executions · 1–2 per day");
});

test("duration bands preserve natural-day boundaries and fractional values before display rounding", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  for (const [code, bought, sold, expected] of [
    ["SAME", "2026-04-01", "2026-04-01", "0.00 days · 0 days"],
    ["SEVEN", "2026-04-01", "2026-04-08", "7.00 days · (0, 7] days"],
    ["THIRTY", "2026-04-01", "2026-05-01", "30.00 days · (7, 30] days"],
    ["NINETY", "2026-04-01", "2026-06-30", "90.00 days · (30, 90] days"],
    ["LONG", "2026-04-01", "2026-07-01", "91.00 days · >90 days"],
  ]) {
    await execution(page, "buy", code, "1", "10", bought, `${code}-BUY`);
    await execution(page, "sell", code, "1", "12", sold, `${code}-EXIT`);
    await open(page);
    await expect(
      page
        .getByRole("table", { name: "Selected sale audit" })
        .getByRole("row")
        .filter({ hasText: `${code}-EXIT` }),
    ).toContainText(expected);
  }
  // Tiny extra quantities from one day earlier move the exact result above each boundary,
  // although two-decimal display still reads the boundary itself.
  for (const [code, early, main, expected] of [
    ["FRACTION7", "2026-06-23", "2026-06-24", "7.00 days · (7, 30] days"],
    ["FRACTION30", "2026-05-31", "2026-06-01", "30.00 days · (30, 90] days"],
    ["FRACTION90", "2026-04-01", "2026-04-02", "90.00 days · >90 days"],
  ]) {
    await execution(
      page,
      "buy",
      code,
      "0.00000001",
      "0",
      early,
      `${code}-TINY`,
    );
    await execution(page, "buy", code, "1", "10", main, `${code}-MAIN`);
    await execution(
      page,
      "sell",
      code,
      "1.00000001",
      "12",
      "2026-07-01",
      `${code}-EXIT`,
    );
    await open(page);
    await expect(
      page
        .getByRole("table", { name: "Selected sale audit" })
        .getByRole("row")
        .filter({ hasText: `${code}-EXIT` }),
    ).toContainText(expected);
  }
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
  await page.getByLabel("Observation date", { exact: true }).fill("2026-02-01");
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

test("unknown actual acquisition dates make a whole mixed sale Unknown while estimate exclusion never rewrites activity", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await opening(page);
  await execution(page, "buy", "MIX", "2", "40", "2026-02-01", "ACTUAL");
  await execution(page, "sell", "MIX", "3", "60", "2026-02-01", "MIX-EXIT");
  await review(page, "ACTUAL", "Buy tag only");
  await review(page, "MIX-EXIT", "Exit plan");
  await execution(page, "sell", "MIX", "1", "", "2026-02-01", "UNKNOWN-NET");
  await execution(
    page,
    "sell",
    "MIX",
    "1",
    "20",
    "2026-02-01",
    "SUSPENDED-EXIT",
  );
  await page.getByRole("button", { name: "IPO records", exact: true }).click();
  await page.getByRole("button", { name: "Record IPO", exact: true }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill("EVENTS");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic EVENTS");
  await page.getByLabel("IPO date").fill("2026-02-01");
  await page.getByLabel("Quantity", { exact: true }).fill("1");
  await page
    .getByLabel("Source / evidence")
    .fill("Synthetic unknown-cost allocation");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("IPO saved");
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "EVENTS · Synthetic EVENTS" });
  await page
    .getByLabel("Original event details")
    .fill("Synthetic unsupported split notice");
  await page.getByLabel("Effective date", { exact: true }).fill("2026-02-01");
  await page
    .getByLabel("Original effective information")
    .fill("Synthetic date-only notice");
  await page.getByLabel("Source evidence").fill("Synthetic notice");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page
    .getByRole("button", { name: "Income & charges", exact: true })
    .click();
  await page.getByRole("button", { name: "Record income or charge" }).click();
  await page.getByLabel("Record date", { exact: true }).fill("2026-02-01");
  await page.getByLabel("Income amount", { exact: true }).fill("7");
  await page.getByLabel("Charge amount", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved");
  await open(page);
  const audit = page.getByRole("table", { name: "Selected sale audit" });
  const mixed = audit.getByRole("row").filter({ hasText: "MIX-EXIT" });
  await expect(mixed.locator("td").nth(2)).toHaveText("Unknown");
  await expect(mixed).toContainText("4 executions · 3–5 per day");
  await expect(mixed).toContainText("HKD 20.00");
  const suspended = audit
    .getByRole("row")
    .filter({ hasText: "SUSPENDED-EXIT" });
  await expect(suspended.locator("td").nth(2)).toHaveText("Unknown");
  await expect(suspended).toContainText("Suspended quantity history");
  const unknownNet = audit.getByRole("row").filter({ hasText: "UNKNOWN-NET" });
  await expect(unknownNet).toContainText("0.00 days · 0 days");
  await expect(unknownNet).toContainText("Unknown net proceeds");
  await page.getByLabel("Start trade date").fill("2026-02-01");
  await page
    .getByRole("combobox", { name: "SELL primary strategy", exact: true })
    .selectOption({ label: "Exit plan" });
  await page.getByLabel("Exclude estimated sales in full").check();
  await apply(page);
  await expect(mixed).toContainText("4 executions · 3–5 per day");
  await expect(mixed).toContainText("Estimated sale excluded in full");
  await expect(
    page
      .getByRole("table", { name: "By holding duration" })
      .getByRole("row")
      .filter({ hasText: "Unknown" })
      .locator("td")
      .first(),
  ).toHaveText("0 / 1");
  await expect(
    page
      .getByRole("table", { name: "By daily activity" })
      .getByRole("row")
      .filter({ hasText: "3–5 per day" })
      .locator("td")
      .first(),
  ).toHaveText("4");
  await page.screenshot({
    path: info.outputPath("unknown-duration-estimate.png"),
    fullPage: true,
  });
});

async function apply(page: Page) {
  const response = page.waitForResponse((r) =>
    r.url().includes("/api/realized-analysis?"),
  );
  await page.getByRole("button", { name: "Apply analysis filters" }).click();
  await (await response).finished();
  await expect(
    page.getByText("Loading sale results…", { exact: true }),
  ).toHaveCount(0);
}
