import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

async function record(
  page: Page,
  side: "buy" | "sell",
  quantity: string,
  net: string,
  date: string,
  ref: string,
  fees?: { price: string; amount: string; complete: boolean },
) {
  await page
    .getByRole("button", { name: `Record ${side}`, exact: false })
    .click();
  await page.getByLabel("Original symbol").fill("SYN-U");
  await page.getByLabel("Original name").fill("Synthetic incomplete");
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(ref);
  if (fees) {
    await page.getByLabel("Execution price").fill(fees.price);
    await page.getByLabel("Fee disclosure").selectOption("known");
    await page.getByLabel("Disclosed fee amount").fill(fees.amount);
    if (fees.complete)
      await page
        .getByLabel("Confirm all fees are included in this amount")
        .check();
  }
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    side === "buy" ? "Buy saved" : "Sell saved",
  );
}

const sale = (page: Page, ref: string) =>
  page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: ref });
const position = (page: Page) =>
  page.getByRole("row").filter({ hasText: "Synthetic incomplete" }).first();

test("unknown-cost lots retain FIFO quantities, known details and whole-sale exclusion after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await record(page, "buy", "10", "100", "2026-01-01", "SYN-KNOWN");
  await record(page, "buy", "10", "", "2026-01-02", "SYN-UNKNOWN");
  await record(page, "sell", "15", "210", "2026-01-03", "SYN-MIXED");
  const result = sale(page, "SYN-MIXED");
  await expect(result.getByRole("cell").nth(3)).toHaveText("Unknown");
  await expect(result.getByRole("cell").nth(4)).toHaveText("Unknown");
  await expect(result.getByRole("cell").nth(5)).toHaveText("N/A");
  const totals = page.getByLabel("Result totals");
  await expect(totals).toContainText("Matched cost Unknown (0/1 sales)");
  await expect(totals).toContainText("Realized P&L Unknown (0/1 sales)");
  await expect(totals).toContainText("Net proceeds 210.00 (1/1 sales)");
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("1 excluded: unknown matched cost");
  await result.getByRole("button", { name: /FIFO matches/ }).click();
  const matches = page.getByRole("table", { name: "FIFO matches SYN-MIXED" });
  await expect(matches.getByRole("row").nth(1)).toContainText("100.00");
  await expect(matches.getByRole("row").nth(2)).toContainText("Unknown");
  await expect(position(page).getByRole("cell").nth(2)).toHaveText("5");
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("Unknown");
  await journal.restart();
  await page.reload();
  await expect(position(page).getByRole("cell").nth(2)).toHaveText("5");
  await expect(sale(page, "SYN-MIXED").getByRole("cell").nth(4)).toHaveText(
    "Unknown",
  );
});

test("missing proceeds consume known cost and exhausted unknown lots do not contaminate later known batches", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await record(page, "buy", "100", "", "2026-01-01", "SYN-U100");
  await record(page, "sell", "40", "80", "2026-01-02", "SYN-U40");
  await expect(position(page).getByRole("cell").nth(2)).toHaveText("60");
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("Unknown");
  await record(page, "buy", "10", "120", "2026-01-03", "SYN-LATER");
  await record(page, "sell", "60", "", "2026-01-04", "SYN-EXHAUST");
  await expect(position(page).getByRole("cell").nth(2)).toHaveText("10");
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("120.00");
  await record(page, "sell", "4", "", "2026-01-05", "SYN-NO-PROCEEDS");
  await expect(
    sale(page, "SYN-NO-PROCEEDS").getByRole("cell").nth(2),
  ).toHaveText("Unknown");
  await expect(
    sale(page, "SYN-NO-PROCEEDS").getByRole("cell").nth(3),
  ).toHaveText("48.00");
  await expect(
    sale(page, "SYN-NO-PROCEEDS").getByRole("cell").nth(4),
  ).toHaveText("Unknown");
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("72.00");
  await record(page, "sell", "1", "0", "2026-01-06", "SYN-KNOWN-ZERO");
  await expect(
    sale(page, "SYN-KNOWN-ZERO").getByRole("cell").nth(4),
  ).toHaveText("-12.00");
  await expect(
    sale(page, "SYN-KNOWN-ZERO").getByRole("cell").nth(5),
  ).toHaveText("-100.000%");
  await journal.restart();
  await page.reload();
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("60.00");
});

async function createIpo(
  page: Page,
  code = "SYN-U",
  name = "Synthetic incomplete",
) {
  await page.getByRole("button", { name: "IPO records", exact: true }).click();
  await page.getByRole("button", { name: "Record IPO", exact: true }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill(code);
  await page.getByLabel("Original name", { exact: true }).fill(name);
  await page.getByLabel("IPO date").fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("20");
  await page.getByLabel("Reference", { exact: true }).fill("SYN-IPO");
  await page
    .getByLabel("Source / evidence")
    .fill(
      "Synthetic allocation notice: quantity disclosed; cost not disclosed.",
    );
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("IPO saved");
}

test("IPO cost completion recalculates the same source without inventing BUY executions and retains unknown history", async ({
  page,
  journal,
}, testInfo) => {
  await page.goto(journal.url);
  await createIpo(page);
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await record(page, "sell", "15", "210", "2026-01-02", "SYN-IPO-SALE");
  await expect(sale(page, "SYN-IPO-SALE").getByRole("cell").nth(4)).toHaveText(
    "Unknown",
  );
  await expect(
    page.getByText("1 records · HKD", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "IPO records", exact: true }).click();
  await page
    .getByRole("button", { name: "Edit IPO SYN-IPO", exact: true })
    .click();
  await page.getByLabel("Total acquisition cost").fill("200");
  await page.screenshot({
    path: testInfo.outputPath("ipo-cost-editor.png"),
    fullPage: true,
  });
  await page
    .getByLabel("Correction basis")
    .fill("Synthetic settlement confirmation supports total cost 200.");
  await page
    .getByLabel("Source / evidence")
    .fill("Synthetic allocation notice plus settlement confirmation.");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await page.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(page.getByRole("status")).toContainText("IPO saved");
  await page
    .getByRole("button", { name: "View IPO SYN-IPO", exact: true })
    .click();
  const history = page.getByRole("region", { name: "IPO history" });
  await expect(history).toContainText("Version 1");
  await expect(history).toContainText("Unknown");
  await expect(history).toContainText(
    "Synthetic settlement confirmation supports total cost 200.",
  );
  await page.screenshot({
    path: testInfo.outputPath("ipo-history.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(sale(page, "SYN-IPO-SALE").getByRole("cell").nth(3)).toHaveText(
    "150.00",
  );
  await expect(sale(page, "SYN-IPO-SALE").getByRole("cell").nth(4)).toHaveText(
    "60.00",
  );
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("50.00");
  await expect(
    page.getByText("1 records · HKD", { exact: true }),
  ).toBeVisible();
  await sale(page, "SYN-IPO-SALE")
    .getByRole("button", { name: /FIFO matches/ })
    .click();
  await expect(
    page.getByRole("table", { name: "FIFO matches SYN-IPO-SALE" }),
  ).toContainText("IPO · SYN-IPO");
  await page.screenshot({
    path: testInfo.outputPath("ipo-recalculated-sale.png"),
    fullPage: true,
  });
  await journal.restart();
  await page.reload();
  await expect(sale(page, "SYN-IPO-SALE").getByRole("cell").nth(4)).toHaveText(
    "60.00",
  );
});

test("IPO edits require evidence, failed saves retain input, deletion is confirmed and recovery survives restart offline", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === journal.url
      ? route.continue()
      : route.abort(),
  );
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await createIpo(page, "SYN-IPO-ZERO", "Synthetic zero IPO");
  await page
    .getByRole("button", { name: "Edit IPO SYN-IPO", exact: true })
    .click();
  await page.getByLabel("Total acquisition cost").fill("0");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByLabel("Correction basis")).toBeVisible();
  await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
    "Unknown",
  );
  await page
    .getByLabel("Correction basis")
    .fill("Synthetic evidence confirms free allocation.");
  await journal.stop();
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("IPO could not be saved");
  await expect(page.getByLabel("Total acquisition cost")).toHaveValue("0");
  await journal.start();
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await page.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(page.getByRole("status")).toContainText("IPO saved");
  await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
    "0.00",
  );
  await page.getByRole("button", { name: "HKD", exact: true }).click();
  await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
    "No IPO allocations recorded in HKD",
  );
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await page
    .getByRole("button", { name: "Delete IPO SYN-IPO", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Cancel deletion", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
    "SYN-IPO-ZERO",
  );
  await page
    .getByRole("button", { name: "Delete IPO SYN-IPO", exact: true })
    .click();
  await page
    .getByLabel("Deletion basis")
    .fill("Synthetic duplicate allocation removed.");
  await page
    .getByRole("button", { name: "Confirm delete IPO", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Confirm IPO deletion" }),
  ).toBeVisible();
  await page.getByLabel("I confirm deletion of this IPO").check();
  await page
    .getByRole("button", { name: "Confirm delete IPO", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Impact preview" })
    .getByLabel("Confirm deletion")
    .check();
  await page.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(page.getByRole("status")).toContainText("IPO deleted");
  await journal.restart();
  await page.reload();
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await page.getByRole("button", { name: "IPO records", exact: true }).click();
  await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
    "No IPO allocations",
  );
  await page
    .getByRole("button", { name: "View deleted IPO SYN-IPO", exact: true })
    .click();
  const history = page.getByRole("region", { name: "IPO history" });
  await expect(history).toContainText("Version 1");
  await expect(history).toContainText("Unknown");
  await expect(history).toContainText("Version 2");
  await expect(history).toContainText("0.00");
  await expect(history).toContainText("Version 3 · deleted");
  await expect(history).toContainText(
    "Synthetic duplicate allocation removed.",
  );
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page.getByText("Synthetic zero IPO", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("No executions in USD yet.", { exact: true }),
  ).toBeVisible();
});

test("estimated opening and unknown IPO costs compose in one FIFO and whole-sale filtering retains only covered totals", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Opening positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Add opening position" }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill("SYN-U");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic incomplete");
  await page.getByLabel("Observation date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("10");
  await page.getByLabel("Proxy unit price", { exact: true }).fill("10");
  await page
    .getByLabel("Price source date", { exact: true })
    .fill("2026-01-01");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic opening statement");
  await page
    .getByLabel("Estimation basis", { exact: true })
    .fill("Synthetic observation proxy");
  await page
    .getByRole("button", { name: "Save opening position", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Opening position saved",
  );
  await createIpo(page);
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await record(page, "buy", "10", "120", "2026-01-02", "SYN-KNOWN-LATER");
  await record(
    page,
    "sell",
    "15",
    "210",
    "2026-01-03",
    "SYN-ESTIMATED-UNKNOWN",
  );
  const mixed = sale(page, "SYN-ESTIMATED-UNKNOWN");
  await expect(mixed).toContainText("Estimated");
  await expect(mixed.getByRole("cell").nth(3)).toHaveText("Unknown");
  await mixed.getByRole("button", { name: "FIFO matches (2)" }).click();
  const matches = page.getByRole("table", {
    name: "FIFO matches SYN-ESTIMATED-UNKNOWN",
  });
  await expect(matches).toContainText("Opening Position");
  await expect(matches).toContainText("100.00");
  await expect(matches).toContainText("IPO · SYN-IPO");
  await expect(matches).toContainText("Unknown");
  await record(page, "sell", "15", "", "2026-01-04", "SYN-UNKNOWN-EXHAUSTED");
  await expect(position(page).getByRole("cell").nth(2)).toHaveText("10");
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("120.00");
  await expect(position(page)).not.toContainText("Estimated cost");
  await record(page, "sell", "4", "60", "2026-01-05", "SYN-COMPLETE");
  await expect(sale(page, "SYN-COMPLETE").getByRole("cell").nth(4)).toHaveText(
    "12.00",
  );
  await expect(page.getByLabel("Result totals")).toContainText(
    "Realized P&L 12.00 (1/3 sales)",
  );
  await page.getByLabel("Exclude estimated sales").check();
  await expect(sale(page, "SYN-ESTIMATED-UNKNOWN")).toHaveCount(0);
  await expect(sale(page, "SYN-UNKNOWN-EXHAUSTED")).toHaveCount(1);
  await expect(page.getByLabel("Result totals")).toContainText(
    "Realized P&L 12.00 (1/2 sales)",
  );
  await expect(
    page.getByText("4 records · HKD", { exact: true }),
  ).toBeVisible();
});

test("explicit complete total fees derive missing net amounts while partial fees remain unknown and authoritative net wins", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await record(page, "buy", "10", "", "2026-03-01", "SYN-DERIVED-B", {
    price: "10",
    amount: "2",
    complete: true,
  });
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("102.00");
  await record(page, "sell", "4", "", "2026-03-02", "SYN-DERIVED-S", {
    price: "12",
    amount: "1",
    complete: true,
  });
  await expect(sale(page, "SYN-DERIVED-S").getByRole("cell").nth(2)).toHaveText(
    "47.00",
  );
  await expect(sale(page, "SYN-DERIVED-S").getByRole("cell").nth(4)).toHaveText(
    "6.20",
  );
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("61.20");
  await page
    .getByRole("button", { name: "View sell SYN-DERIVED-S", exact: true })
    .click();
  const details = page.getByRole("region", { name: "Execution details" });
  await expect(details).toContainText(
    "Derived from price, quantity and confirmed total fees",
  );
  await expect(
    details
      .getByText("Net settlement inflow", { exact: true })
      .locator("..")
      .locator("dd"),
  ).toHaveText("Unknown");
  await expect(details).toContainText("47.00");
  await record(page, "sell", "6", "80", "2026-03-03", "SYN-AUTHORITATIVE", {
    price: "12",
    amount: "100",
    complete: true,
  });
  await expect(
    sale(page, "SYN-AUTHORITATIVE").getByRole("cell").nth(2),
  ).toHaveText("80.00");
  await expect(
    sale(page, "SYN-AUTHORITATIVE").getByRole("cell").nth(4),
  ).toHaveText("18.80");
  await record(page, "buy", "1", "", "2026-03-04", "SYN-ZERO-FEES-B", {
    price: "5",
    amount: "0",
    complete: true,
  });
  await record(page, "sell", "1", "", "2026-03-05", "SYN-ZERO-FEES-S", {
    price: "0",
    amount: "0",
    complete: true,
  });
  await expect(
    sale(page, "SYN-ZERO-FEES-S").getByRole("cell").nth(2),
  ).toHaveText("0.00");
  await expect(
    sale(page, "SYN-ZERO-FEES-S").getByRole("cell").nth(5),
  ).toHaveText("-100.000%");
  await record(page, "buy", "1", "", "2026-03-06", "SYN-PARTIAL-B", {
    price: "10",
    amount: "2",
    complete: false,
  });
  await expect(position(page).getByRole("cell").nth(3)).toHaveText("Unknown");
  await record(page, "sell", "1", "", "2026-03-07", "SYN-PARTIAL-S", {
    price: "12",
    amount: "1",
    complete: false,
  });
  await expect(sale(page, "SYN-PARTIAL-S").getByRole("cell").nth(2)).toHaveText(
    "Unknown",
  );
  await expect(sale(page, "SYN-PARTIAL-S").getByRole("cell").nth(4)).toHaveText(
    "Unknown",
  );
  await journal.restart();
  await page.reload();
  await expect(sale(page, "SYN-DERIVED-S").getByRole("cell").nth(4)).toHaveText(
    "6.20",
  );
  await expect(
    sale(page, "SYN-AUTHORITATIVE").getByRole("cell").nth(4),
  ).toHaveText("18.80");
  await expect(sale(page, "SYN-PARTIAL-S").getByRole("cell").nth(2)).toHaveText(
    "Unknown",
  );
});

test("IPO acquisition chronology is checked on creation and both correction editors without losing valid same-day facts", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "IPO records", exact: true }).click();
  await page.getByRole("button", { name: "Record IPO", exact: true }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill("SYN-U");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic incomplete");
  await page.getByLabel("IPO date").fill("2026-01-01");
  await page.getByLabel("Actual acquisition date").fill("2026-02-01");
  await page.getByLabel("Quantity", { exact: true }).fill("20");
  await page.getByLabel("Total acquisition cost").fill("200");
  await page.getByLabel("Reference", { exact: true }).fill("SYN-CHRONOLOGY");
  await page
    .getByLabel("Source / evidence")
    .fill("Synthetic allocation chronology evidence");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Actual acquisition date must be on or before the IPO date",
  );
  await expect(page.getByLabel("Actual acquisition date")).toHaveValue(
    "2026-02-01",
  );
  await page.screenshot({
    path: info.outputPath("ipo-chronology-validation.png"),
  });
  await page.getByLabel("Actual acquisition date").fill("2026-01-01");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("IPO saved");
  await page
    .getByRole("button", { name: "Edit IPO SYN-CHRONOLOGY", exact: true })
    .click();
  await page.getByLabel("Actual acquisition date").fill("2026-02-01");
  await page
    .getByLabel("Correction basis")
    .fill("Synthetic invalid correction");
  await page.getByRole("button", { name: "Save IPO", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Actual acquisition date must be on or before the IPO date",
  );
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const fact = page
    .getByRole("region", { name: "Historical facts" })
    .getByRole("article")
    .filter({ hasText: "SYN-CHRONOLOGY" });
  await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact" });
  await edit.getByLabel("Actual acquisition date").fill("2026-02-01");
  await edit
    .getByLabel("Change basis")
    .fill("Synthetic invalid history correction");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Actual acquisition date must be on or before the IPO date",
  );
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await record(page, "sell", "5", "60", "2026-01-01", "SYN-SAME-DAY");
  await page
    .getByRole("button", { name: "Realized analysis", exact: true })
    .click();
  const audit = page.getByRole("table", { name: "Selected sale audit" });
  await expect(
    audit.getByRole("row").filter({ hasText: "SYN-SAME-DAY" }),
  ).toContainText("0.00 days · 0 days");
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Realized analysis", exact: true })
    .click();
  await expect(audit).toContainText("0.00 days · 0 days");
});
