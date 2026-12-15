import { test, expect } from "./fixtures";

test("keep original nonstandard statement facts and unknown period endpoints after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page.getByRole("button", { name: "Record statement" }).click();
  await page
    .getByLabel("Original report period")
    .fill("Synthetic cycle 17 / supplementary page");
  await page.getByLabel("Period basis").fill("Dates not supplied on this page");
  await page.getByLabel("Quantity basis").selectOption("settlement");
  await page.getByLabel("Original symbol", { exact: true }).fill("00991");
  await page
    .getByLabel("Description as printed")
    .fill("合成 Snapshot Security");
  await page.getByLabel("Opening quantity").fill("3.5");
  await page.getByLabel("Closing quantity").fill("2.25");
  await page.getByLabel("Reported market unit price").fill("18.125");
  await page.getByLabel("Reported market value").fill("40.78125");
  await page.getByLabel("Record basis").fill("Synthetic statement page A");
  await page.getByRole("button", { name: "Save statement" }).click();
  await expect(page.getByRole("status")).toContainText("Statement saved");
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page
    .getByRole("button", {
      name: "View statement Synthetic cycle 17 / supplementary page",
    })
    .click();
  const detail = page.getByRole("region", {
    name: "Statement snapshot details",
  });
  await expect(detail).toContainText("Dates not supplied on this page");
  await expect(detail).toContainText("Start dateNot reported");
  await expect(detail).toContainText("End dateNot reported");
  await expect(detail).toContainText("HKD per USDNot reported");
  await expect(detail).toContainText("合成 Snapshot Security");
  await expect(detail).toContainText("3.5");
  await expect(detail).toContainText("2.25");
  await expect(detail).toContainText("18.125");
  await expect(detail).toContainText("40.78125");
  await expect(detail).toContainText("Comparison unavailable");
});

test("compare bank settlement quantities at report end and retain correction evidence without changing executions", async ({
  page,
  journal,
}, testInfo) => {
  await page.goto(journal.url);
  for (const [day, quantity] of [
    ["2026-04-10", "10"],
    ["2026-04-20", "5"],
  ]) {
    await page.getByRole("button", { name: "Record buy" }).click();
    if (day === "2026-04-10") {
      await page.getByLabel("Original symbol").fill("00992");
      await page.getByLabel("Original name").fill("Synthetic Settlement Gap");
    } else {
      await page
        .getByLabel("Use existing security")
        .selectOption({ label: "00992 · Synthetic Settlement Gap · HK" });
    }
    await page.getByLabel("Trade date", { exact: true }).fill(day);
    await page.getByLabel("Quantity", { exact: true }).fill(quantity);
    await page.getByLabel("Execution price").fill("10");
    await page
      .getByLabel("Net settlement outflow")
      .fill(day === "2026-04-10" ? "100" : "50");
    await page.getByRole("button", { name: "Save buy" }).click();
    await expect(page.getByRole("status")).toContainText("Buy saved");
  }
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page.getByRole("button", { name: "Record statement" }).click();
  await page
    .getByLabel("Original report period")
    .fill("Synthetic April interim");
  await page.getByLabel("Start date", { exact: true }).fill("2026-04-01");
  await page.getByLabel("End date", { exact: true }).fill("2026-04-10");
  await page.getByLabel("Quantity basis").selectOption("settlement");
  await page
    .getByLabel("Period basis")
    .fill("Bank settlement quantities through interim date");
  await page.getByLabel("HKD per USD").fill("7.76543210");
  await page
    .getByLabel("Link saved security")
    .selectOption({ label: "00992 · Synthetic Settlement Gap" });
  await page
    .getByLabel("Description as printed")
    .fill("Printed historical synthetic alias");
  await page.getByLabel("Opening quantity").fill("0");
  await page.getByLabel("Closing quantity").fill("8");
  await page.getByLabel("Reported market unit price").fill("11.25");
  await page.getByLabel("Reported market value").fill("90");
  await page
    .getByRole("button", { name: "Add reported portfolio value" })
    .click();
  await page.getByLabel("Reported portfolio amount").fill("90");
  await page.getByLabel("Record basis").fill("Synthetic bank page B");
  await page.getByRole("button", { name: "Save statement" }).click();
  await page
    .getByRole("button", { name: "View statement Synthetic April interim" })
    .click();
  const detail = page.getByRole("region", {
    name: "Statement snapshot details",
  });
  await expect(detail).toContainText("Trade-date quantity: 10");
  await expect(detail).toContainText("Difference (reported − trade-date): -2");
  await expect(detail).toContainText(
    "Bank settlement basis can differ from trade-date quantities",
  );
  await expect(detail).toContainText("7.76543210");
  await expect(detail).toContainText("Reported portfolio value · HKD: 90");
  await detail.getByRole("button", { name: "Correct statement" }).click();
  await page.getByLabel("Link saved security").selectOption("");
  await page
    .getByLabel("Link saved security")
    .selectOption({ label: "00992 · Synthetic Settlement Gap" });
  await expect(page.getByLabel("Description as printed")).toHaveValue(
    "Printed historical synthetic alias",
  );
  await page.getByLabel("Closing quantity").fill("9");
  await page
    .getByLabel("Record basis")
    .fill("Synthetic verified transcription correction");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByRole("status")).toContainText("Correction saved");
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page
    .getByRole("button", { name: "View statement Synthetic April interim" })
    .click();
  const corrected = page.getByRole("region", {
    name: "Statement snapshot details",
  });
  await expect(
    corrected.getByRole("region", { name: "Revision 2" }),
  ).toContainText("Difference (reported − trade-date): -1");
  await expect(
    corrected.getByRole("region", { name: "Revision 2" }),
  ).toContainText("Synthetic verified transcription correction");
  await expect(
    corrected.getByRole("region", { name: "Revision 1" }),
  ).toContainText("Difference (reported − trade-date): -2");
  await expect(
    corrected.getByRole("region", { name: "Revision 1" }),
  ).toContainText("Synthetic bank page B");
  await expect(corrected.getByText("Recorded at (UTC)")).toHaveCount(2);
  await page.screenshot({
    path: testInfo.outputPath("statement-revisions.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Executions & positions" }).click();
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic Settlement Gap" });
  await expect(position).toContainText("15");
  await expect(position).toContainText("150.00");
  await expect(
    page.getByRole("button", { name: "View buy 00992" }),
  ).toHaveCount(2);
});

test("retain a dated account snapshot with original cash, investment and reported equivalents across correction and offline restart", async ({
  page,
  journal,
}, testInfo) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page.getByRole("button", { name: "Record account snapshot" }).click();
  await page.getByLabel("As-of date", { exact: true }).fill("2026-05-13");
  await page
    .getByLabel("Date basis")
    .fill("Synthetic online balance observation, not month end");
  await page.getByLabel("Component category").fill("Cash deposit");
  await page.getByLabel("Reported balance").fill("123.45");
  await page.getByLabel("Reported HKD equivalent").fill("0");
  await page.getByRole("button", { name: "Add component" }).click();
  await page.getByLabel("Component category").nth(1).fill("Investment holding");
  await page.getByLabel("Component currency").nth(1).selectOption("USD");
  await page.getByLabel("Reported balance").nth(1).fill("2.5");
  await page.getByLabel("Reported HKD equivalent").nth(1).fill("19.5");
  await page.getByRole("button", { name: "Add component" }).click();
  await page
    .getByLabel("Component category")
    .nth(2)
    .fill("Synthetic overdraft");
  await page.getByLabel("Reported balance").nth(2).fill("-7.00000001");
  await page
    .getByRole("button", { name: "Add reported account total" })
    .click();
  await page.getByLabel("Reported account total amount").fill("150");
  await page
    .getByLabel("Account notes")
    .fill("Totals copied as reported; no derived account return");
  await page.getByLabel("Record basis").fill("Synthetic observation C");
  await page.screenshot({
    path: testInfo.outputPath("account-entry.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save account snapshot" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Account snapshot saved",
  );
  await page
    .getByRole("button", { name: "View account snapshot 2026-05-13" })
    .click();
  const detail = page.getByRole("region", { name: "Account snapshot details" });
  await expect(detail).toContainText("2026-05-13");
  await expect(detail).toContainText("not month end");
  await expect(detail).toContainText("Cash deposit");
  await expect(detail).toContainText("123.45");
  await expect(detail).toContainText("Reported total · HKD: 150");
  await expect(detail).toContainText("Cash is not extrapolated");
  await expect(
    detail
      .getByRole("row")
      .filter({ hasText: "Cash deposit" })
      .getByRole("cell", { name: "0", exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByRole("row").filter({ hasText: "Synthetic overdraft" }),
  ).toContainText("-7.00000001");
  await expect(
    detail.getByRole("row").filter({ hasText: "Synthetic overdraft" }),
  ).toContainText("Not reported");
  await detail
    .getByRole("button", { name: "Correct account snapshot" })
    .click();
  await page.getByLabel("Reported balance").first().fill("124.45");
  await page.getByLabel("Component currency").nth(1).selectOption("HKD");
  await page.getByLabel("Record basis").fill("Synthetic correction D");
  await page.getByRole("button", { name: "Save account correction" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Account correction saved",
  );
  await journal.restart();
  await page
    .context()
    .route("**/*", (route) =>
      new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue()
        : route.abort("internetdisconnected"),
    );
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page
    .getByRole("button", { name: "View account snapshot 2026-05-13" })
    .click();
  const saved = page.getByRole("region", { name: "Account snapshot details" });
  await expect(
    saved.getByRole("region", { name: "Account revision 2" }),
  ).toContainText("124.45");
  await expect(
    saved.getByRole("region", { name: "Account revision 1" }),
  ).toContainText("123.45");
  await expect(
    saved.getByRole("region", { name: "Account revision 1" }),
  ).toContainText("Synthetic observation C");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await page
    .getByRole("button", { name: "View account snapshot 2026-05-13" })
    .click();
  const usd = page.getByRole("region", { name: "Account snapshot details" });
  await expect(usd).toContainText("Investment holding");
  await expect(
    usd.getByRole("region", { name: "Account revision 2" }),
  ).toContainText("No reported components in USD in this revision");
  await expect(usd).toContainText("2.5");
  await expect(usd).toContainText("19.5");
  await expect(usd).toContainText("Reported HKD equivalent");
  await expect(usd).not.toContainText("Cash deposit");
  await page.screenshot({
    path: testInfo.outputPath("account-revisions-usd.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Executions & positions" }).click();
  await expect(page.getByText("Your journal starts with a buy.")).toBeVisible();
});

test("retain a missing report period on failed-save retry and reject a stale correction without losing input", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page.getByRole("button", { name: "Record statement" }).click();
  await page.getByRole("button", { name: "Remove holding 1" }).click();
  await page
    .getByLabel("Record basis")
    .fill("Synthetic page with no report-period header");
  await journal.stop();
  await page.getByRole("button", { name: "Save statement" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Snapshot could not be saved",
  );
  await expect(page.getByLabel("Record basis")).toHaveValue(
    "Synthetic page with no report-period header",
  );
  await journal.start();
  await page.getByRole("button", { name: "Save statement" }).click();
  await expect(page.getByRole("status")).toContainText("Statement saved");
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await expect(
    page.getByRole("button", { name: "View statement period not reported" }),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: "View statement period not reported" })
    .click();
  await expect(
    page.getByRole("region", { name: "Statement snapshot details" }),
  ).toContainText("Original report periodNot reported");
  const other = await page.context().newPage();
  await other.goto(journal.url);
  await other
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await other
    .getByRole("button", { name: "View statement period not reported" })
    .click();
  await other
    .getByRole("button", { name: "Correct statement", exact: true })
    .click();
  await other
    .getByLabel("Record basis")
    .fill("Synthetic stale page correction");
  await page
    .getByRole("button", { name: "Correct statement", exact: true })
    .click();
  await page.getByLabel("Record basis").fill("Synthetic latest verified page");
  await page.getByLabel("Period basis").fill("Header remains unavailable");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByRole("status")).toContainText("Correction saved");
  await other.getByRole("button", { name: "Save correction" }).click();
  await expect(other.getByRole("alert")).toContainText("newer revision");
  await expect(other.getByLabel("Record basis")).toHaveValue(
    "Synthetic stale page correction",
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots" })
    .click();
  await page
    .getByRole("button", { name: "View statement period not reported" })
    .click();
  const detail = page.getByRole("region", {
    name: "Statement snapshot details",
  });
  await expect(
    detail.getByRole("region", { name: "Revision 2" }),
  ).toContainText("Synthetic latest verified page");
  await expect(
    detail.getByRole("region", { name: "Revision 1" }),
  ).toContainText("Synthetic page with no report-period header");
  await expect(detail.getByRole("region", { name: "Revision 3" })).toHaveCount(
    0,
  );
  await other.close();
});
