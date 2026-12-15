import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

async function openLedger(page: Page) {
  await page
    .getByRole("button", { name: "Income & charges", exact: true })
    .click();
}
async function record(
  page: Page,
  type: string,
  reference: string,
  income: string,
  charge: string,
) {
  await page.getByRole("button", { name: "Record income or charge" }).click();
  await page.getByLabel("Record type", { exact: true }).selectOption(type);
  await page.getByLabel("Record date", { exact: true }).fill("2026-02-03");
  await page.getByLabel("Income amount", { exact: true }).fill(income);
  await page.getByLabel("Charge amount", { exact: true }).fill(charge);
  await page.getByLabel("Reference", { exact: true }).fill(reference);
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved locally");
}

test("maintain dividends, rebates and independent charges with separate currency totals after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await openLedger(page);
  await record(page, "dividend", "SYNTH-DIV", "10.005", "0.50");
  await record(page, "rebate", "SYNTH-REBATE", "2.005", "0");
  await record(page, "account_charge", "SYNTH-CHARGE", "0", "3");
  const totals = page.getByRole("region", { name: "Income and charge totals" });
  await expect(totals).toContainText("Income · HKD12.01");
  await expect(totals).toContainText("Charges · HKD3.50");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(page.getByText("SYNTH-DIV", { exact: true })).toHaveCount(0);
  await record(page, "dividend", "SYNTH-USD", "7", "0");
  await expect(totals).toContainText("Income · USD7.00");
  await journal.restart();
  await page.reload();
  await openLedger(page);
  await expect(
    page.getByRole("row").filter({ hasText: "SYNTH-DIV" }),
  ).toContainText("10.01");
  await expect(totals).toContainText("Income · HKD12.01");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(
    page.getByRole("row").filter({ hasText: "SYNTH-USD" }),
  ).toContainText("7.00");
  await expect(totals).toContainText("Charges · USD0.00");
});

test("preserve unknown facts, original provenance and security links without changing execution costs", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("SYNTH");
  await page.getByLabel("Original name").fill("Synthetic Income Security");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-02-01");
  await page.getByLabel("Quantity", { exact: true }).fill("10");
  await page.getByLabel("Execution price").fill("10");
  await page.getByLabel("Net settlement outflow").fill("102");
  await page.getByLabel("Fee disclosure").selectOption("known");
  await page.getByLabel("Disclosed fee amount").fill("2");
  await page.getByRole("button", { name: "Save buy" }).click();
  await expect(page.getByRole("status")).toContainText("Buy saved");
  await openLedger(page);
  await page.getByRole("button", { name: "Record income or charge" }).click();
  await page
    .getByLabel("Security association", { exact: true })
    .selectOption({ label: "SYNTH · Synthetic Income Security · HK" });
  await page.getByLabel("Reference", { exact: true }).fill("SYNTH-UNKNOWN");
  await page
    .getByLabel("Original description", { exact: true })
    .fill("Synthetic dividend, payment date not printed");
  await page
    .getByLabel("Report period", { exact: true })
    .fill("Synthetic irregular period");
  await page
    .getByLabel("Source availability", { exact: true })
    .selectOption("available");
  await page
    .getByLabel("Source label", { exact: true })
    .fill("Synthetic statement excerpt");
  await page
    .getByLabel("Source evidence", { exact: true })
    .fill("Synthetic original text: dividend amount pending, date not stated.");
  await page
    .getByLabel("Continuation source availability", { exact: true })
    .selectOption("unavailable");
  await page
    .getByLabel("Continuation source label", { exact: true })
    .fill("Synthetic continuation unavailable");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved locally");
  const row = page.getByRole("row").filter({ hasText: "SYNTH-UNKNOWN" });
  await expect(row).toContainText("Unknown date");
  await expect(
    row.getByRole("cell", { name: "Unknown", exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByRole("region", { name: "Income and charge totals" }),
  ).toContainText("1 unknown income amount");
  await expect(
    page.getByRole("region", { name: "Income and charge totals" }),
  ).toContainText("1 unknown charge amount");
  await record(page, "account_charge", "SYNTH-INDEPENDENT", "0", "5");
  await journal.restart();
  await page.reload();
  await openLedger(page);
  await page.getByRole("button", { name: "View record SYNTH-UNKNOWN" }).click();
  const detail = page.getByRole("region", { name: "Income or charge details" });
  await expect(detail).toContainText("SYNTH · Synthetic Income Security · HK");
  await expect(detail).toContainText("Synthetic irregular period");
  await expect(detail).toContainText(
    "Synthetic dividend, payment date not printed",
  );
  await expect(detail).toContainText(
    "Synthetic original text: dividend amount pending, date not stated.",
  );
  await expect(detail).toContainText("Synthetic continuation unavailable");
  await expect(detail).toContainText("Source unavailable");
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page.getByRole("row").filter({ hasText: "Synthetic Income Security" }),
  ).toContainText("102.00");
  await expect(
    page.getByRole("button", { name: "View buy SYNTH", exact: true }),
  ).toHaveCount(1);
});

test("correct and confirm deletion while retaining original versions and recovery evidence after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await openLedger(page);
  await record(page, "dividend", "SYNTH-CORRECT", "12.345", "0");
  await page.getByRole("button", { name: "View record SYNTH-CORRECT" }).click();
  await page.getByRole("button", { name: "Edit record", exact: true }).click();
  await page.getByLabel("Record type", { exact: true }).selectOption("rebate");
  await page.getByLabel("Record date", { exact: true }).fill("2026-02-04");
  await page.getByLabel("Income amount", { exact: true }).fill("15");
  await page.getByLabel("Charge amount", { exact: true }).fill("1");
  await page.getByLabel("Reference", { exact: true }).fill("SYNTH-CORRECTED");
  await page
    .getByLabel("Change basis", { exact: true })
    .fill("Synthetic statement correction");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved locally");
  await expect(
    page.getByRole("region", { name: "Income and charge totals" }),
  ).toContainText("Income · HKD15.00");
  await page
    .getByRole("button", { name: "View record SYNTH-CORRECTED" })
    .click();
  await page
    .getByRole("button", { name: "Delete record", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Confirm record deletion" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep record", exact: true }).click();
  await expect(
    page.getByRole("row").filter({ hasText: "SYNTH-CORRECTED" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Delete record", exact: true })
    .click();
  await page
    .getByLabel("Deletion basis", { exact: true })
    .fill("Synthetic duplicate recorded in error");
  await page
    .getByRole("button", { name: "Confirm deletion", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Record deleted");
  await expect(
    page.getByRole("row").filter({ hasText: "SYNTH-CORRECTED" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Income and charge totals" }),
  ).toContainText("Income · HKDN/A");
  await expect(
    page.getByRole("region", { name: "Income and charge totals" }),
  ).toContainText("Charges · HKDN/A");
  await journal.restart();
  await page.reload();
  await openLedger(page);
  await page.getByLabel("Show deleted records", { exact: true }).check();
  await page
    .getByRole("button", { name: "View record SYNTH-CORRECTED" })
    .click();
  const history = page.getByRole("region", { name: "Record revision history" });
  const original = history.getByRole("article", { name: "Revision 1" });
  await expect(original).toContainText("SYNTH-CORRECT");
  await expect(original).toContainText("12.345");
  await expect(original).toContainText("2026-02-03");
  await expect(
    history.getByRole("article", { name: "Revision 2" }),
  ).toContainText("Synthetic statement correction");
  await expect(
    history.getByRole("article", { name: "Revision 3" }),
  ).toContainText("Synthetic duplicate recorded in error");
  await expect(
    history.getByRole("article", { name: "Revision 3" }),
  ).toContainText("Deleted");
  await expect(
    history.getByRole("article", { name: "Revision 3" }).getByRole("time"),
  ).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
});

test("retain unsaved correction and deletion basis through local service failures", async ({
  page,
  context,
  journal,
}) => {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort("internetdisconnected"),
  );
  await page.goto(journal.url);
  await openLedger(page);
  await record(page, "account_charge", "SYNTH-RETRY", "0", "4");
  await page.getByRole("button", { name: "View record SYNTH-RETRY" }).click();
  await page.getByRole("button", { name: "Edit record", exact: true }).click();
  await page.getByLabel("Charge amount", { exact: true }).fill("6");
  await page
    .getByLabel("Change basis", { exact: true })
    .fill("Synthetic corrected account charge");
  await journal.stop();
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Record could not be saved",
  );
  await expect(page.getByLabel("Charge amount", { exact: true })).toHaveValue(
    "6",
  );
  await expect(page.getByLabel("Change basis", { exact: true })).toHaveValue(
    "Synthetic corrected account charge",
  );
  await journal.start();
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved locally");
  await page.getByRole("button", { name: "View record SYNTH-RETRY" }).click();
  await expect(page.getByRole("article", { name: "Revision 2" })).toContainText(
    "Synthetic corrected account charge",
  );
  await page
    .getByRole("button", { name: "Delete record", exact: true })
    .click();
  await page
    .getByLabel("Deletion basis", { exact: true })
    .fill("Synthetic removal reason retained");
  await journal.stop();
  await page
    .getByRole("button", { name: "Confirm deletion", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Record could not be deleted",
  );
  await expect(page.getByLabel("Deletion basis", { exact: true })).toHaveValue(
    "Synthetic removal reason retained",
  );
  await expect(
    page.getByRole("row").filter({ hasText: "SYNTH-RETRY" }),
  ).toBeVisible();
  await journal.start();
  await page
    .getByRole("button", { name: "Confirm deletion", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Record deleted");
  await page.getByLabel("Show deleted records", { exact: true }).check();
  await page.getByRole("button", { name: "View record SYNTH-RETRY" }).click();
  await expect(page.getByRole("article", { name: "Revision 3" })).toContainText(
    "Synthetic removal reason retained",
  );
});

test("correct currency and source evidence without erasing the original unknown values", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await openLedger(page);
  await page.getByRole("button", { name: "Record income or charge" }).click();
  await page.getByLabel("Reference", { exact: true }).fill("SYNTH-PROVENANCE");
  await page
    .getByLabel("Source availability", { exact: true })
    .selectOption("available");
  await page
    .getByLabel("Source label", { exact: true })
    .fill("Synthetic source one");
  await page
    .getByLabel("Source evidence", { exact: true })
    .fill("Synthetic amount pending");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Record saved locally");
  await page
    .getByRole("button", { name: "View record SYNTH-PROVENANCE" })
    .click();
  await page.getByRole("button", { name: "Edit record", exact: true }).click();
  await expect(page.getByLabel("Source evidence", { exact: true })).toHaveValue(
    "Synthetic amount pending",
  );
  await expect(page.getByLabel("Record date", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Income amount", { exact: true })).toHaveValue(
    "",
  );
  await page.getByLabel("Record currency", { exact: true }).selectOption("USD");
  await page.getByLabel("Record date", { exact: true }).fill("2026-02-06");
  await page.getByLabel("Income amount", { exact: true }).fill("9");
  await page.getByLabel("Charge amount", { exact: true }).fill("0");
  await page
    .getByLabel("Source evidence", { exact: true })
    .fill("Synthetic completed amount in USD");
  await page
    .getByLabel("Change basis", { exact: true })
    .fill("Synthetic source now confirms currency, date and amount");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("View USD to find it");
  await expect(
    page.getByRole("row").filter({ hasText: "SYNTH-PROVENANCE" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Income and charge totals" }),
  ).toContainText("Income · USD9.00");
  await page
    .getByRole("button", { name: "View record SYNTH-PROVENANCE" })
    .click();
  const original = page.getByRole("article", { name: "Revision 1" });
  await expect(original).toContainText("Unknown date");
  await expect(original).toContainText("HKD");
  await expect(original).toContainText("Synthetic amount pending");
  await expect(page.getByRole("article", { name: "Revision 2" })).toContainText(
    "Synthetic completed amount in USD",
  );
});

test("reject a stale browser correction while keeping the newer version and unsaved input", async ({
  page,
  context,
  journal,
}) => {
  await page.goto(journal.url);
  await openLedger(page);
  await record(page, "rebate", "SYNTH-CONCURRENT", "5", "0");
  const second = await context.newPage();
  await second.goto(journal.url);
  await openLedger(second);
  for (const view of [page, second]) {
    await view
      .getByRole("button", { name: "View record SYNTH-CONCURRENT" })
      .click();
    await view
      .getByRole("button", { name: "Edit record", exact: true })
      .click();
  }
  await second.getByLabel("Income amount", { exact: true }).fill("7");
  await second
    .getByLabel("Change basis", { exact: true })
    .fill("Synthetic first correction");
  await second
    .getByRole("button", { name: "Save record", exact: true })
    .click();
  await expect(second.getByRole("status")).toContainText(
    "Record saved locally",
  );
  await page.getByLabel("Income amount", { exact: true }).fill("6");
  await page
    .getByLabel("Change basis", { exact: true })
    .fill("Synthetic stale correction");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "changed in another view",
  );
  await expect(page.getByLabel("Income amount", { exact: true })).toHaveValue(
    "6",
  );
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "View record SYNTH-CONCURRENT" })
    .click();
  await expect(
    page.getByRole("region", { name: "Income or charge details" }),
  ).toContainText("7.00");
  await expect(page.getByRole("article", { name: "Revision 2" })).toContainText(
    "Synthetic first correction",
  );
  await expect(page.getByRole("article", { name: "Revision 3" })).toHaveCount(
    0,
  );
});

test("unobserved income and charge totals stay unavailable while known zero and per-field currency coverage remain distinct", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await openLedger(page);
  const totals = page.getByRole("region", { name: "Income and charge totals" });
  await expect(totals).toContainText("Income · HKDN/A");
  await expect(totals).toContainText("Charges · HKDN/A");
  await record(page, "dividend", "SYN-ALL-UNKNOWN", "", "");
  await expect(totals).toContainText("Income · HKDN/A");
  await expect(totals).toContainText("Charges · HKDN/A");
  await expect(totals).toContainText(
    "1 unknown income amount(s) · 1 unknown charge amount(s)",
  );
  await record(page, "rebate", "SYN-ZERO-INCOME", "0", "");
  await expect(totals).toContainText("Income · HKD0.00");
  await expect(totals).toContainText("Charges · HKDN/A");
  await record(page, "account_charge", "SYN-KNOWN-CHARGE", "", "3.25");
  await expect(totals).toContainText("Charges · HKD3.25");
  await expect(totals).toContainText(
    "2 unknown income amount(s) · 2 unknown charge amount(s)",
  );
  await page.screenshot({ path: info.outputPath("income-known-coverage.png") });
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(totals).toContainText("Income · USDN/A");
  await record(page, "dividend", "SYN-USD-ZERO", "", "0");
  await expect(totals).toContainText("Income · USDN/A");
  await expect(totals).toContainText("Charges · USD0.00");
  await journal.restart();
  await page.reload();
  await openLedger(page);
  await expect(totals).toContainText("Income · HKD0.00");
  await expect(totals).toContainText("Charges · HKD3.25");
});
