import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

async function execution(
  page: Page,
  side: "buy" | "sell",
  quantity: string,
  net: string,
  date: string,
  reference: string,
  fee?: string,
) {
  await page
    .getByRole("button", { name: `Record ${side}`, exact: false })
    .click();
  await page.getByLabel("Original symbol").fill("FIFO");
  await page.getByLabel("Original name").fill("Synthetic FIFO");
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  await page.getByLabel("Execution price").fill("100");
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(reference);
  if (fee !== undefined) {
    await page.getByLabel("Fee disclosure").selectOption("known");
    await page.getByLabel("Disclosed fee amount").fill(fee);
  }
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    side === "buy" ? "Buy saved" : "Sell saved",
  );
}

test("one partial sale immediately exposes FIFO matches and remaining cost after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "1000", "2026-01-01", "SYN-B1");
  await execution(page, "buy", "10", "1200", "2026-01-02", "SYN-B2");
  await execution(page, "sell", "15", "1950", "2026-01-03", "SYN-S1");
  const result = page.getByRole("region", { name: "Sale results" });
  await expect(result.getByRole("row")).toHaveCount(2);
  await expect(result).toContainText("1,600.00");
  await expect(result).toContainText("350.00");
  await expect(result).toContainText("21.875%");
  await result.getByText("FIFO matches", { exact: false }).click();
  await expect(
    result.getByRole("table", { name: "FIFO matches SYN-S1" }),
  ).toContainText("SYN-B1");
  await expect(
    result.getByRole("table", { name: "FIFO matches SYN-S1" }),
  ).toContainText("1,000.00");
  await expect(
    result.getByRole("table", { name: "FIFO matches SYN-S1" }),
  ).toContainText("600.00");
  await journal.restart();
  await page.reload();
  const position = page.getByRole("row").filter({ hasText: "Synthetic FIFO" });
  await expect(position.getByRole("cell").nth(2)).toHaveText("5");
  await expect(position.getByRole("cell").nth(3)).toHaveText("600.00");
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("350.00");
});

test("net settlement includes fees and the price difference is labelled as adjustments", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "1002", "2026-01-01", "SYN-NET-B", "2");
  await execution(page, "sell", "4", "438", "2026-01-02", "SYN-NET-S", "2");
  const sale = page.getByRole("region", { name: "Sale results" });
  await expect(sale).toContainText("400.80");
  await expect(sale).toContainText("37.20");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic FIFO" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("601.20");
  await page
    .getByRole("button", { name: "View sell SYN-NET-S", exact: true })
    .click();
  const details = page.getByRole("region", { name: "Execution details" });
  await expect(details).toContainText("Fees / adjustments difference");
  await expect(details).toContainText("-38.00");
  await expect(details).toContainText("Known: 2.00 HKD");
});

test("known-zero sale proceeds are a full loss while a zero matched-cost denominator is N/A", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "1", "100", "2026-01-01", "SYN-ZERO-B");
  await execution(page, "sell", "1", "0", "2026-01-02", "SYN-ZERO-S");
  const loss = page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: "SYN-ZERO-S" });
  await expect(loss.getByRole("cell").nth(2)).toHaveText("0.00");
  await expect(loss.getByRole("cell").nth(4)).toHaveText("-100.00");
  await expect(loss.getByRole("cell").nth(5)).toHaveText("-100.000%");
  await execution(page, "buy", "0.5", "0", "2026-01-03", "SYN-FREE-B");
  await execution(page, "sell", "0.5", "25", "2026-01-04", "SYN-FREE-S");
  const free = page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: "SYN-FREE-S" });
  await expect(free.getByRole("cell").nth(3)).toHaveText("0.00");
  await expect(free.getByRole("cell").nth(4)).toHaveText("25.00");
  await expect(free.getByRole("cell").nth(5)).toHaveText("N/A");
  await expect(page.getByText("Synthetic FIFO", { exact: true })).toHaveCount(
    0,
  );
});

test("fractional partial sales retain exact large decimal costs through final lot consumption and currency switches", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await execution(
    page,
    "buy",
    "0.3",
    "9007199254740993.03",
    "2026-01-01",
    "SYN-FRAC-B",
  );
  await execution(
    page,
    "sell",
    "0.1",
    "3002399751580331.02",
    "2026-01-02",
    "SYN-FRAC-S1",
  );
  const first = page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: "SYN-FRAC-S1" });
  await expect(first.getByRole("cell").nth(3)).toHaveText(
    "3,002,399,751,580,331.01",
  );
  await expect(first.getByRole("cell").nth(4)).toHaveText("0.01");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic FIFO" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("0.2");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic FIFO" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("6,004,799,503,160,662.02");
  await execution(
    page,
    "sell",
    "0.1",
    "3002399751580331.02",
    "2026-01-03",
    "SYN-FRAC-S2",
  );
  await execution(
    page,
    "sell",
    "0.1",
    "3002399751580331.02",
    "2026-01-04",
    "SYN-FRAC-S3",
  );
  const final = page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: "SYN-FRAC-S3" });
  await expect(final.getByRole("cell").nth(3)).toHaveText(
    "3,002,399,751,580,331.01",
  );
  await expect(final.getByRole("cell").nth(4)).toHaveText("0.01");
  await expect(page.getByText("Synthetic FIFO", { exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "HKD", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("No sale results in HKD");
  await page.reload();
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Sale results" }).getByRole("row"),
  ).toHaveCount(4);
});

test("the last FIFO allocation absorbs the unrounded lot-cost remainder", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "3", "1", "2026-01-01", "SYN-THIRDS-B");
  await execution(page, "sell", "1", "0.5", "2026-01-02", "SYN-THIRDS-S1");
  await execution(page, "sell", "1", "0.5", "2026-01-03", "SYN-THIRDS-S2");
  await execution(page, "sell", "1", "0.5", "2026-01-04", "SYN-THIRDS-S3");
  const results = page.getByRole("region", { name: "Sale results" });
  const first = results.getByRole("row").filter({ hasText: "SYN-THIRDS-S1" });
  await first.getByText("FIFO matches", { exact: false }).click();
  await expect(
    page
      .getByRole("table", { name: "FIFO matches SYN-THIRDS-S1" })
      .getByRole("row")
      .nth(1)
      .getByRole("cell")
      .nth(2),
  ).toHaveAttribute(
    "title",
    "0.333333333333333333333333333333333333333333333333333333333333",
  );
  const last = results.getByRole("row").filter({ hasText: "SYN-THIRDS-S3" });
  await last.getByText("FIFO matches", { exact: false }).click();
  await expect(
    page
      .getByRole("table", { name: "FIFO matches SYN-THIRDS-S3" })
      .getByRole("row")
      .nth(1)
      .getByRole("cell")
      .nth(2),
  ).toHaveAttribute(
    "title",
    "0.333333333333333333333333333333333333333333333333333333333334",
  );
  await expect(page.getByText("Synthetic FIFO", { exact: true })).toHaveCount(
    0,
  );
});

test("a failed sell preserves input and can be saved once after the service returns", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "1", "100", "2026-01-01", "SYN-RETRY-B");
  await page.getByRole("button", { name: "Record sell", exact: true }).click();
  await page
    .getByLabel("Use existing security")
    .selectOption({ label: "FIFO · Synthetic FIFO · HK" });
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-02");
  await page.getByLabel("Quantity", { exact: true }).fill("0");
  await page.getByLabel("Execution price").fill("100");
  await page.getByLabel("Net settlement inflow").fill("25");
  await page.getByLabel("Reference", { exact: true }).fill("SYN-RETRY-S");
  await page.getByRole("button", { name: "Save sell", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Quantity must be greater than zero",
  );
  await page.getByLabel("Quantity", { exact: true }).fill("0.25");
  await journal.stop();
  await page.getByRole("button", { name: "Save sell", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Sell could not be saved",
  );
  await expect(page.getByLabel("Quantity", { exact: true })).toHaveValue(
    "0.25",
  );
  await journal.start();
  await page.getByRole("button", { name: "Save sell", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Sell saved");
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Sale results" }).getByRole("row"),
  ).toHaveCount(2);
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic FIFO" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("0.75");
});

test("saved oversell suspends later results and restores after a missing earlier buy", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "70", "700", "2026-01-01", "SYN-SUPPLY");
  await execution(page, "sell", "10", "120", "2026-01-02", "SYN-EARLY");
  await execution(page, "sell", "100", "1500", "2026-01-03", "SYN-OVER");
  const position = page.getByRole("row").filter({ hasText: "Synthetic FIFO" });
  await expect(position).toContainText("Suspended");
  const results = page.getByRole("region", { name: "Sale results" });
  await expect(
    results.getByRole("row").filter({ hasText: "SYN-EARLY" }),
  ).toContainText("20.00");
  const suspended = results.getByRole("row").filter({ hasText: "SYN-OVER" });
  await expect(suspended).toContainText("Suspended");
  await expect(suspended.getByRole("cell").nth(4)).toHaveText("Unknown");
  await execution(page, "buy", "40", "400", "2026-01-04", "SYN-LATER");
  await expect(position).toContainText("Suspended");
  await journal.restart();
  await page.reload();
  await expect(position).toContainText("Suspended");
  await execution(page, "buy", "40", "400", "2026-01-02", "SYN-MISSING");
  await expect(position.getByRole("cell").nth(2)).toHaveText("40");
  await expect(suspended.getByRole("cell").nth(4)).toHaveText("500.00");
});
