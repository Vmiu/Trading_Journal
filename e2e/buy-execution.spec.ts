import { test, expect } from "./fixtures";

test("save an original HK symbol and buy using net settlement cost", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("00001");
  await page.getByLabel("Original name").fill("合成證券 Synthetic One");
  await page.getByLabel("Market", { exact: true }).selectOption("HK");
  await page.getByLabel("Quote mapping").fill("SYNTHETIC.HK");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-12");
  await page.getByLabel("Quantity", { exact: true }).fill("10");
  await page.getByLabel("Execution price").fill("100");
  await page.getByLabel("Net settlement outflow").fill("1002");
  await page.getByRole("button", { name: "Save buy" }).click();
  await expect(page.getByRole("status")).toContainText("Buy saved");
  const position = page
    .getByRole("row")
    .filter({ hasText: "合成證券 Synthetic One" });
  await expect(position).toContainText("00001");
  await expect(position).toContainText("1,002.00");
  await expect(position).toContainText("100.2000");
});

test("query a buy with original dates, reference and known-zero fee disclosure", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("00002");
  await page.getByLabel("Original name").fill("Synthetic Two");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-02-27");
  await page.getByLabel("Trade time", { exact: true }).fill("10:35");
  await page.getByLabel("Time zone", { exact: true }).fill("Asia/Hong_Kong");
  await page.getByLabel("Settlement date").fill("2026-03-03");
  await page.getByLabel("Report period").fill("Synthetic nonstandard period");
  await page.getByLabel("Reference").fill("合成-REF-002");
  await page.getByLabel("Quantity", { exact: true }).fill("4");
  await page.getByLabel("Execution price").fill("25");
  await page.getByLabel("Net settlement outflow").fill("100");
  await page.getByLabel("Fee disclosure").selectOption("known");
  await page.getByLabel("Disclosed fee amount").fill("0");
  await page.getByRole("button", { name: "Save buy" }).click();
  await page.getByRole("button", { name: "View buy 合成-REF-002" }).click();
  const detail = page.getByRole("region", { name: "Execution details" });
  await expect(detail).toContainText("2026-02-27");
  await expect(detail).toContainText("10:35");
  await expect(detail).toContainText("Asia/Hong_Kong");
  await expect(detail).toContainText("2026-03-03");
  await expect(detail).toContainText("Synthetic nonstandard period");
  await expect(detail).toContainText("Known zero");
  await expect(detail).toContainText("合成-REF-002");
});

test("maintain original symbol metadata separately from the quote mapping", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("00003");
  await page.getByLabel("Original name").fill("Synthetic Three");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Execution price").fill("50");
  await page.getByLabel("Net settlement outflow").fill("101");
  await page.getByRole("button", { name: "Save buy" }).click();
  await page.getByRole("button", { name: "Edit security 00003" }).click();
  await page.getByLabel("Original name").fill("合成 Three Revised");
  await page.getByLabel("Quote mapping").fill("SYNTHETIC-THREE");
  await page.getByRole("button", { name: "Save security" }).click();
  await page.reload();
  await expect(
    page.getByRole("row").filter({ hasText: "合成 Three Revised" }),
  ).toContainText("00003");
  await page.getByRole("button", { name: "View buy 00003" }).click();
  await expect(
    page.getByRole("region", { name: "Execution details" }),
  ).toContainText("SYNTHETIC-THREE");
  await expect(
    page.getByRole("region", { name: "Execution details" }),
  ).toContainText("Not disclosed");
  await expect(
    page.getByRole("region", { name: "Execution details" }),
  ).toContainText("date only");
});

test("record positive fractional quantities and accumulate net costs exactly", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("FRAC");
  await page.getByLabel("Original name").fill("Synthetic Fraction");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("0.5");
  await page.getByLabel("Execution price").fill("15");
  await page.getByLabel("Net settlement outflow").fill("7.5");
  await page.getByRole("button", { name: "Save buy" }).click();
  await expect(page.getByRole("status")).toContainText("Buy saved");
  await page.getByRole("button", { name: "Record buy" }).click();
  await page
    .getByLabel("Use existing security")
    .selectOption({ label: "FRAC · Synthetic Fraction · HK" });
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-02");
  await page.getByLabel("Quantity", { exact: true }).fill("0.25");
  await page.getByLabel("Execution price").fill("15");
  await page.getByLabel("Net settlement outflow").fill("3.75");
  await page.getByRole("button", { name: "Save buy" }).click();
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic Fraction" });
  await expect(position).toContainText("0.75");
  await expect(position).toContainText("11.25");
  await expect(position).toContainText("15.0000");
});

test("keep unsaved input and show a clear failure when the local server is unavailable", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("FAIL");
  await page.getByLabel("Original name").fill("Synthetic Retry");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("3");
  await page.getByLabel("Execution price").fill("10");
  await page.getByLabel("Net settlement outflow").fill("30");
  await journal.stop();
  await page.getByRole("button", { name: "Save buy" }).click();
  await expect(page.getByRole("alert")).toContainText("Buy could not be saved");
  await expect(page.getByLabel("Original symbol")).toHaveValue("FAIL");
  await expect(
    page.getByText("Buy saved to your local journal.", { exact: true }),
  ).not.toBeVisible();
  await journal.start();
  await page.getByRole("button", { name: "Save buy" }).click();
  await expect(page.getByRole("status")).toContainText("Buy saved");
  await page.reload();
  await expect(page.getByRole("button", { name: "View buy FAIL" })).toHaveCount(
    1,
  );
});

test("retain separate HKD and USD buys across browser closure, server restart and internet loss", async ({
  journal,
}) => {
  const { chromium } = await import("@playwright/test");
  const first = await chromium.launch();
  try {
    const page = await first.newPage();
    await page.goto(journal.url);
    await page.getByRole("button", { name: "Record buy" }).click();
    await page.getByLabel("Original symbol").fill("00004");
    await page.getByLabel("Original name").fill("Synthetic Local HK");
    await page.getByLabel("Trade date", { exact: true }).fill("2026-01-01");
    await page.getByLabel("Quantity", { exact: true }).fill("5");
    await page.getByLabel("Execution price").fill("40");
    await page.getByLabel("Net settlement outflow").fill("201");
    await page.getByRole("button", { name: "Save buy" }).click();
    await expect(page.getByRole("status")).toContainText("Buy saved");
  } finally {
    await first.close();
  }
  await journal.restart();
  const second = await chromium.launch();
  try {
    const context = await second.newContext();
    await context.route("**/*", (route) =>
      new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue()
        : route.abort("internetdisconnected"),
    );
    const page = await context.newPage();
    await page.goto(journal.url);
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Local HK" }),
    ).toContainText("201.00");
    await page.getByRole("button", { name: "USD", exact: true }).click();
    await expect(
      page.getByText("Your journal starts with a buy."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Record buy" }).click();
    await page.getByLabel("Original symbol").fill("SYNTH");
    await page.getByLabel("Original name").fill("Synthetic Local US");
    await page.getByLabel("Trade date", { exact: true }).fill("2026-01-02");
    await page.getByLabel("Quantity", { exact: true }).fill("2");
    await page.getByLabel("Execution price").fill("30");
    await page.getByLabel("Net settlement outflow").fill("60");
    await page.getByRole("button", { name: "Save buy" }).click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Local US" }),
    ).toContainText("60.00");
    await expect(
      page.getByText("Synthetic Local HK", { exact: true }),
    ).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: "USD", exact: true }).click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Local US" }),
    ).toContainText("60.00");
    await page.getByRole("button", { name: "HKD", exact: true }).click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Local HK" }),
    ).toContainText("201.00");
    await expect(
      page.getByText("Synthetic Local US", { exact: true }),
    ).toHaveCount(0);
  } finally {
    await second.close();
  }
});

test("round displayed amounts consistently while retaining fractional net cost", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page.getByRole("button", { name: "Record buy" }).click();
  await page.getByLabel("Original symbol").fill("ROUND");
  await page.getByLabel("Original name").fill("Synthetic Rounding");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Quantity", { exact: true }).fill("1");
  await page.getByLabel("Execution price").fill("10");
  await page.getByLabel("Net settlement outflow").fill("10.005");
  await page.getByLabel("Fee disclosure").selectOption("known");
  await page.getByLabel("Disclosed fee amount").fill("0.005");
  await page.getByRole("button", { name: "Save buy" }).click();
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic Rounding" });
  await expect(position).toContainText("10.01");
  await expect(position).toContainText("10.0050");
});
