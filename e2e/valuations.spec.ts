import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

async function buy(page: Page, code: string, qty: string, cost: string) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page.getByRole("button", { name: /Record buy/ }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill(code);
  await page
    .getByLabel("Original name", { exact: true })
    .fill(`Synthetic ${code}`);
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill(qty);
  await page.getByLabel("Net settlement outflow").fill(cost);
  await page.getByRole("button", { name: "Save buy", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Buy saved");
}
async function open(page: Page) {
  await page
    .getByRole("button", { name: "Holdings & valuation", exact: true })
    .click();
}
async function observe(
  page: Page,
  code: string,
  price: string,
  date = "2026-02-01",
) {
  await page
    .getByRole("button", { name: "Record manual price", exact: true })
    .click();
  await page
    .getByLabel("Price security", { exact: true })
    .selectOption({ label: `${code} · Synthetic ${code}` });
  await page.getByLabel("Manual unit price", { exact: true }).fill(price);
  await page.getByLabel("Valuation date", { exact: true }).fill(date);
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic independent note");
  await page
    .getByRole("button", { name: "Save price observation", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Price observation saved",
  );
}
const metric = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const row = (page: Page, code: string) =>
  page
    .getByRole("table", { name: "Valued holdings" })
    .getByRole("row")
    .filter({ hasText: `Synthetic ${code}` });
async function select(page: Page, code: string, index = 1) {
  await row(page, code)
    .getByLabel(`Selected price for ${code}`, { exact: true })
    .selectOption({ index });
  await expect(page.getByRole("status")).toContainText("Valuation basis saved");
}

test("different metric coverage sets yield known partial holdings and internal distribution, never mismatched subtraction", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await buy(page, "TEST-A", "10", "100");
  await buy(page, "TEST-B", "5", "");
  await buy(page, "TEST-C", "2", "50");
  await open(page);
  await observe(page, "TEST-A", "12");
  await select(page, "TEST-A");
  await observe(page, "TEST-B", "20", "2026-02-02");
  await select(page, "TEST-B");
  await expect(metric(page, "Known market value")).toContainText("HKD 220.00");
  await expect(metric(page, "Known market value")).toContainText(
    "2 / 3 securities",
  );
  await expect(metric(page, "Known market value")).toContainText(
    "TEST-C: No selected price",
  );
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "HKD 150.00",
  );
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "TEST-B: Unknown remaining cost",
  );
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 20.00");
  await expect(metric(page, "Unrealized P&L")).toContainText(
    "1 / 3 securities",
  );
  await expect(metric(page, "Relative cost return")).toContainText("20.000%");
  await expect(page.getByText(/Mixed valuation dates/)).toBeVisible();
  const weights = page.getByRole("region", {
    name: "Distribution within valued holdings",
  });
  await expect(weights).toContainText("54.545%");
  await expect(weights).toContainText("45.455%");
  await expect(weights).toContainText("TEST-C: No selected price");
  await expect(row(page, "TEST-A")).toContainText("10.0000");
  await page.screenshot({
    path: info.outputPath("partial-holdings.png"),
    fullPage: true,
  });
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 20.00");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(metric(page, "Known market value")).toContainText("N/A");
  await expect(metric(page, "Relative cost return")).toContainText("N/A");
});

test("partially known acquisition cost keeps its known detail without entering complete cost or P&L coverage", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await buy(page, "TEST-MIX", "3", "30");
  await buy(page, "TEST-MIX", "2", "");
  await open(page);
  await observe(page, "TEST-MIX", "9");
  await select(page, "TEST-MIX");
  await expect(metric(page, "Known market value")).toContainText("HKD 45.00");
  await expect(metric(page, "Complete remaining cost")).toContainText("N/A");
  await expect(metric(page, "Unrealized P&L")).toContainText("N/A");
  await expect(row(page, "TEST-MIX")).toContainText(
    "Known lot cost 30.00 · 2 units with unknown cost",
  );
});

test("known zero price remains valued; zero cost and zero distribution denominator show N/A returns and weights", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await buy(page, "TEST-ZERO", "2", "0");
  await open(page);
  await observe(page, "TEST-ZERO", "0");
  await select(page, "TEST-ZERO");
  await expect(metric(page, "Known market value")).toContainText("HKD 0.00");
  await expect(metric(page, "Known market value")).toContainText(
    "1 / 1 securities",
  );
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "HKD 0.00",
  );
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 0.00");
  await expect(metric(page, "Relative cost return")).toContainText("N/A");
  await expect(metric(page, "Relative cost return")).toContainText(
    "Zero denominator",
  );
  await expect(
    page.getByRole("region", { name: "Distribution within valued holdings" }),
  ).toContainText("Weights N/A");
  await row(page, "TEST-ZERO")
    .getByLabel("Selected price for TEST-ZERO", { exact: true })
    .selectOption("");
  await expect(metric(page, "Known market value")).toContainText("N/A");
  await expect(metric(page, "Unrealized P&L")).toContainText("N/A");
});

test("manual price history exposes the original decimal and chosen basis survives later observations, offline restart and failed save retry", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await buy(page, "TEST-AUDIT", "2", "20");
  await open(page);
  await page
    .getByRole("button", { name: "Record manual price", exact: true })
    .click();
  await page
    .getByLabel("Price security", { exact: true })
    .selectOption({ label: "TEST-AUDIT · Synthetic TEST-AUDIT" });
  await page
    .getByLabel("Manual unit price", { exact: true })
    .fill("12.12345678");
  await page.getByLabel("Valuation date", { exact: true }).fill("2026-02-01");
  await page
    .getByLabel("Adjustment basis", { exact: true })
    .selectOption("unadjusted");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic precise note");
  await page.screenshot({
    path: info.outputPath("manual-observation-entry.png"),
    fullPage: true,
  });
  await journal.stop();
  await page
    .getByRole("button", { name: "Save price observation", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Cannot reach the local journal",
  );
  await expect(
    page.getByLabel("Manual unit price", { exact: true }),
  ).toHaveValue("12.12345678");
  await expect(page.getByLabel("Price source", { exact: true })).toHaveValue(
    "Synthetic precise note",
  );
  await journal.start();
  await page
    .getByRole("button", { name: "Save price observation", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Price observation saved",
  );
  await select(page, "TEST-AUDIT");
  const history = page.getByRole("region", {
    name: "Stored price observations",
  });
  await history
    .getByText("TEST-AUDIT · 2026-02-01 · 12.1235 · Manual", { exact: true })
    .click();
  await expect(history).toContainText("Original unit price12.12345678");
  await expect(history).toContainText("Unadjusted");
  await expect(history).toContainText("Synthetic precise note");
  await expect(history).toContainText("N/A · manual input");
  await observe(page, "TEST-AUDIT", "99", "2026-03-01");
  await expect(
    row(page, "TEST-AUDIT")
      .getByLabel("Selected price for TEST-AUDIT", { exact: true })
      .locator("option:checked"),
  ).toContainText("2026-02-01");
  await expect(metric(page, "Known market value")).toContainText("HKD 24.25");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === journal.url
      ? route.continue()
      : route.abort(),
  );
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(metric(page, "Known market value")).toContainText("HKD 24.25");
  await expect(row(page, "TEST-AUDIT")).toContainText("Synthetic precise note");
  await expect(
    row(page, "TEST-AUDIT")
      .getByLabel("Selected price for TEST-AUDIT", { exact: true })
      .locator("option:checked"),
  ).toContainText("Unadjusted");
  await expect(history.locator("details")).toHaveCount(2);
  await history
    .getByText("TEST-AUDIT · 2026-02-01 · 12.1235 · Manual", { exact: true })
    .click();
  await expect(history).toContainText("Original unit price12.12345678");
  await page.screenshot({
    path: info.outputPath("manual-selection-retained.png"),
    fullPage: true,
  });
});

test("company-action suspension removes every current metric while inclusive earlier positions and selected prices remain usable", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await buy(page, "TEST-SUSPEND", "10", "100");
  await buy(page, "TEST-VALID", "2", "30");
  await open(page);
  await observe(page, "TEST-SUSPEND", "12");
  await select(page, "TEST-SUSPEND");
  await observe(page, "TEST-VALID", "20");
  await select(page, "TEST-VALID");
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "TEST-SUSPEND · Synthetic TEST-SUSPEND" });
  await page
    .getByLabel("Original event details")
    .fill("Synthetic split; no ratio calculation authorized");
  await page.getByLabel("Effective date", { exact: true }).fill("2026-01-10");
  await page
    .getByLabel("Original effective information")
    .fill("Synthetic notice date only");
  await page.getByLabel("Source evidence").fill("Synthetic notice");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await open(page);
  await expect(metric(page, "Known market value")).toContainText("HKD 40.00");
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "HKD 30.00",
  );
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 10.00");
  await expect(metric(page, "Relative cost return")).toContainText("33.333%");
  for (const name of [
    "Known market value",
    "Complete remaining cost",
    "Unrealized P&L",
    "Relative cost return",
  ]) {
    await expect(metric(page, name)).toContainText("1 / 2 securities");
    await expect(metric(page, name)).toContainText(
      "TEST-SUSPEND: Quantity suspended",
    );
  }
  await expect(row(page, "TEST-SUSPEND")).toContainText("Quantity suspended");
  await expect(row(page, "TEST-SUSPEND").getByRole("cell").nth(1)).toHaveText(
    "N/A",
  );
  await expect(row(page, "TEST-SUSPEND")).not.toContainText("Known lot cost");
  await expect(row(page, "TEST-SUSPEND").getByRole("cell").nth(5)).toHaveText(
    "N/A",
  );
  await page.screenshot({
    path: info.outputPath("suspended-current-valuation.png"),
    fullPage: true,
  });
  await page.getByLabel("Position as of").fill("2026-01-09");
  await expect(metric(page, "Known market value")).toContainText("HKD 160.00");
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "HKD 130.00",
  );
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 30.00");
  await expect(metric(page, "Relative cost return")).toContainText("23.077%");
  await expect(row(page, "TEST-SUSPEND").getByRole("cell").nth(1)).toHaveText(
    "10",
  );
  await page.getByLabel("Position as of").fill("2026-01-10");
  await expect(metric(page, "Known market value")).toContainText("HKD 40.00");
  await journal.restart();
  await page.reload();
  await open(page);
  await expect(metric(page, "Known market value")).toContainText("HKD 40.00");
  await expect(
    row(page, "TEST-SUSPEND")
      .getByLabel("Selected price for TEST-SUSPEND", { exact: true })
      .locator("option:checked"),
  ).toContainText("12");
});

test("estimated opening cost and real surviving lots use the one FIFO projection for current and inclusive historical valuation", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add opening position", exact: true })
    .click();
  await page.getByLabel("Original symbol", { exact: true }).fill("TEST-EST");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic TEST-EST");
  await page.getByLabel("Observation date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("4");
  await page.getByLabel("Proxy unit price", { exact: true }).fill("5");
  await page
    .getByLabel("Price source date", { exact: true })
    .fill("2026-01-01");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic proxy");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Synthetic earliest statement proxy");
  await page
    .getByRole("button", { name: "Save opening position", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position saved",
  );
  await buy(page, "TEST-EST", "2", "18");
  await page.getByRole("button", { name: "Record sell", exact: true }).click();
  await page
    .getByLabel("Use existing security")
    .selectOption({ label: "TEST-EST · Synthetic TEST-EST · HK" });
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-02");
  await page.getByLabel("Quantity", { exact: true }).fill("3");
  await page.getByLabel("Net settlement inflow").fill("30");
  await page.getByRole("button", { name: "Save sell", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Sell saved");
  await open(page);
  await observe(page, "TEST-EST", "10");
  await select(page, "TEST-EST");
  await expect(row(page, "TEST-EST").getByRole("cell").nth(1)).toHaveText("3");
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "HKD 23.00",
  );
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 7.00");
  await expect(metric(page, "Relative cost return")).toContainText("30.435%");
  await expect(metric(page, "Unrealized P&L")).toContainText(
    "1 with estimated cost",
  );
  await expect(row(page, "TEST-EST")).toContainText(
    "Estimated acquisition cost included",
  );
  await page.getByLabel("Position as of").fill("2026-01-01");
  await expect(row(page, "TEST-EST").getByRole("cell").nth(1)).toHaveText("6");
  await expect(metric(page, "Complete remaining cost")).toContainText(
    "HKD 38.00",
  );
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 22.00");
  await expect(metric(page, "Relative cost return")).toContainText("57.895%");
});

test("manual observations and selection leave original statement and account snapshot facts unchanged after restart", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await buy(page, "TEST-SNAPSHOT", "2", "20");
  await page
    .getByRole("button", { name: "Statement & account snapshots", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record statement", exact: true })
    .click();
  await page
    .getByLabel("Original report period")
    .fill("Synthetic historical snapshot");
  await page.getByLabel("Start date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("End date", { exact: true }).fill("2026-01-31");
  await page
    .getByLabel("Link saved security")
    .selectOption({ label: "TEST-SNAPSHOT · Synthetic TEST-SNAPSHOT" });
  await page
    .getByLabel("Description as printed")
    .fill("Synthetic historical alias");
  await page.getByLabel("Closing quantity").fill("2");
  await page.getByLabel("Reported market unit price").fill("11.12345678");
  await page.getByLabel("Reported market value").fill("22.24691356");
  await page.getByLabel("HKD per USD").fill("7.8");
  await page.getByLabel("Record basis").fill("Synthetic original statement");
  await page
    .getByRole("button", { name: "Save statement", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Statement saved");
  await page
    .getByRole("button", { name: "Record account snapshot", exact: true })
    .click();
  await page.getByLabel("As-of date", { exact: true }).fill("2026-01-31");
  await page.getByLabel("Date basis").fill("Synthetic historical observation");
  await page.getByLabel("Component category").fill("Cash deposit");
  await page.getByLabel("Reported balance").fill("123.45");
  await page.getByLabel("Record basis").fill("Synthetic cash source");
  await page
    .getByRole("button", { name: "Save account snapshot", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Account snapshot saved",
  );
  await open(page);
  await observe(page, "TEST-SNAPSHOT", "25", "2026-03-01");
  await select(page, "TEST-SNAPSHOT");
  await observe(page, "TEST-SNAPSHOT", "40", "2026-04-01");
  await expect(metric(page, "Known market value")).toContainText("HKD 50.00");
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "View statement Synthetic historical snapshot",
      exact: true,
    })
    .click();
  const statement = page.getByRole("region", {
    name: "Statement snapshot details",
  });
  await expect(statement).toContainText("11.12345678");
  await expect(statement).toContainText("22.24691356");
  await expect(statement).toContainText("7.8");
  await expect(statement).toContainText("Trade-date quantity: 2");
  await expect(statement).toContainText("Synthetic original statement");
  await page.screenshot({
    path: info.outputPath("independent-statement-snapshot.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Close details", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "View account snapshot 2026-01-31",
      exact: true,
    })
    .click();
  const account = page.getByRole("region", {
    name: "Account snapshot details",
  });
  await expect(account).toContainText("123.45");
  await expect(account).toContainText("Synthetic cash source");
  await open(page);
  await expect(metric(page, "Known market value")).toContainText("HKD 50.00");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await buy(page, "TEST-USD", "3", "60");
  await open(page);
  await observe(page, "TEST-USD", "25");
  await select(page, "TEST-USD");
  await expect(metric(page, "Known market value")).toContainText("USD 75.00");
  await expect(metric(page, "Unrealized P&L")).toContainText("USD 15.00");
  await page.getByRole("button", { name: "HKD", exact: true }).click();
  await expect(metric(page, "Known market value")).toContainText("HKD 50.00");
  await expect(metric(page, "Unrealized P&L")).toContainText("HKD 30.00");
});
