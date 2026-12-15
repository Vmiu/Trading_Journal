import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

async function execution(
  page: Page,
  side: "buy" | "sell",
  code: string,
  date: string,
  quantity: string,
  net: string,
  reference: string,
  time = "",
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: true })
    .click();
  await page.getByLabel("Original symbol").fill(code);
  await page.getByLabel("Original name").fill(`Synthetic ${code}`);
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Trade time", { exact: true }).fill(time);
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  await page
    .getByLabel(
      side === "buy" ? "Net settlement outflow" : "Net settlement inflow",
    )
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(reference);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
async function actionForm(page: Page, date: string, time = "") {
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "SEED · Synthetic SEED" });
  await page
    .getByLabel("Original event details")
    .fill(
      "Synthetic reverse split notice, ratio 1 for 5; no adjustment authorized",
    );
  await page.getByLabel("Effective date", { exact: true }).fill(date);
  await page.getByLabel("Effective time", { exact: true }).fill(time);
  await page
    .getByLabel("Original effective information")
    .fill(
      date
        ? "Effective date printed; time absent unless supplied"
        : "Effective date not disclosed in synthetic notice",
    );
  await page
    .getByLabel("Source evidence")
    .fill("Synthetic notice A, retained original wording");
}

test("company action facts persist and suspend only affected future calculations without ratio adjustment", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "SEED", "2026-01-01", "10", "100", "SYN-B");
  await execution(page, "sell", "SEED", "2026-01-02", "2", "30", "SYN-PRIOR");
  await execution(page, "sell", "SEED", "2026-01-04", "2", "40", "SYN-AFTER");
  await execution(page, "buy", "LEAF", "2026-01-04", "4", "80", "SYN-OTHER");
  await actionForm(page, "2026-01-03");
  await page
    .getByRole("region", { name: "Record company action" })
    .screenshot({ path: test.info().outputPath("action-entry.png") });
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  const facts = page.getByRole("region", { name: "Company action facts" });
  await expect(facts).toContainText("ratio 1 for 5");
  await expect(facts).toContainText("Synthetic notice A");
  await expect(facts).toContainText("Date only");
  await expect(facts).toContainText("2026-01-03");
  await expect(facts).toContainText("SYN-AFTER");
  await expect(
    facts.getByRole("button", { name: /Delete|Adjust|Resolve/ }),
  ).toHaveCount(0);
  await facts.screenshot({ path: test.info().outputPath("action-facts.png") });
  await execution(
    page,
    "buy",
    "SEED",
    "2026-01-05",
    "100",
    "1",
    "SYN-NO-BYPASS",
  );
  const positions = page.getByRole("region", { name: "Current positions" });
  await expect(
    positions.getByRole("row").filter({ hasText: "SEED" }),
  ).toContainText("Suspended");
  await expect(
    positions.getByRole("row").filter({ hasText: "LEAF" }),
  ).toContainText("80.00");
  const sales = page.getByRole("region", { name: "Sale results" });
  await expect(
    sales.getByRole("row").filter({ hasText: "SYN-PRIOR" }),
  ).toContainText("10.00");
  await expect(
    sales.getByRole("row").filter({ hasText: "SYN-AFTER" }),
  ).toContainText("Suspended");
  await sales
    .getByRole("button", { name: "Suspension details SYN-AFTER" })
    .click();
  await expect(
    sales.getByRole("region", { name: "Suspension evidence SYN-AFTER" }),
  ).toContainText("Company action");
  await page
    .getByRole("button", { name: "View sell SYN-AFTER", exact: true })
    .click();
  const original = page.getByRole("region", { name: "Execution details" });
  await expect(original).toContainText("2026-01-04");
  await expect(original).toContainText("40.00");
  await expect(original).toContainText("SYN-AFTER");
  await positions.screenshot({
    path: test.info().outputPath("action-suspension.png"),
  });
  await journal.restart();
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Current positions" })
      .getByRole("row")
      .filter({ hasText: "SEED" }),
  ).toContainText("Suspended");
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await expect(facts).toContainText("Synthetic notice A");
  await expect(facts).toContainText("SYN-NO-BYPASS");
});

test("dated action boundaries preserve earlier snapshot comparisons and date-only actions cover their whole day", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "SEED", "2026-02-01", "10", "100", "SYN-BASE");
  await execution(
    page,
    "sell",
    "SEED",
    "2026-02-03",
    "2",
    "30",
    "SYN-SAME-DAY",
    "08:00",
  );
  await actionForm(page, "2026-02-03");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  for (const [name, end, expected] of [
    ["SYN-BEFORE", "2026-02-02", "Trade-date quantity: 10"],
    ["SYN-AT", "2026-02-03", "Comparison unavailable"],
  ]) {
    await page
      .getByRole("button", {
        name: "Statement & account snapshots",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Record statement", exact: true })
      .click();
    await page.getByLabel("Original report period").fill(name);
    await page.getByLabel("End date", { exact: true }).fill(end);
    await page.getByLabel("Period basis").fill("Synthetic dated observation");
    await page
      .getByLabel("Link saved security")
      .selectOption({ label: "SEED · Synthetic SEED" });
    await page.getByLabel("Closing quantity").fill("10");
    await page.getByLabel("Record basis").fill("Synthetic snapshot evidence");
    await page
      .getByRole("button", { name: "Save statement", exact: true })
      .click();
    await page.getByRole("button", { name: `View statement ${name}` }).click();
    await expect(
      page.getByRole("region", { name: "Statement snapshot details" }),
    ).toContainText(expected);
  }
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Sale results" })
      .getByRole("row")
      .filter({ hasText: "SYN-SAME-DAY" }),
  ).toContainText("Suspended");
});

test("unknown effective facts survive visible save failure, retry and offline restart without inventing a date", async ({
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
  await execution(page, "buy", "SEED", "2026-03-01", "5", "50", "SYN-UNKNOWN");
  await actionForm(page, "");
  await journal.stop();
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Cannot reach");
  await expect(page.getByLabel("Source evidence")).toHaveValue(
    "Synthetic notice A, retained original wording",
  );
  await expect(page.getByLabel("Effective date", { exact: true })).toHaveValue(
    "",
  );
  await journal.start();
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await journal.restart();
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Current positions" })
      .getByRole("row")
      .filter({ hasText: "SEED" }),
  ).toContainText("unknown effective date");
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  const facts = page.getByRole("region", { name: "Company action facts" });
  await expect(facts).toContainText("Entire history: effective date unknown");
  await expect(facts).toContainText("Unknown date");
  await expect(facts).toContainText("Effective date not disclosed");
  await expect(facts.getByRole("article")).toHaveCount(1);
});

test("saving an action invalidates an already reviewed history correction in another tab", async ({
  page,
  journal,
  context,
}) => {
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "SEED",
    "2026-04-01",
    "10",
    "100",
    "SYN-PREVIEW",
  );
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await page
    .getByRole("article")
    .filter({ hasText: "SYN-PREVIEW" })
    .getByRole("button", { name: "Edit fact", exact: true })
    .click();
  const editor = page.getByRole("region", { name: "Change fact" });
  await editor.getByLabel("Net settlement", { exact: true }).fill("120");
  await editor.getByLabel("Change basis").fill("Synthetic pending correction");
  await editor.getByRole("button", { name: "Preview impact" }).click();
  const other = await context.newPage();
  await other.goto(journal.url);
  await actionForm(other, "2026-04-02");
  await other
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(other.getByRole("status")).toContainText("saved");
  await page
    .getByRole("button", { name: "Apply reviewed change", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("preview");
  await expect(
    editor.getByLabel("Net settlement", { exact: true }),
  ).toHaveValue("120");
  await page.reload();
  await expect(
    page.getByRole("row").filter({ hasText: "SYN-PREVIEW" }),
  ).toContainText("100.00");
  await expect(
    page
      .getByRole("region", { name: "Current positions" })
      .getByRole("row")
      .filter({ hasText: "SEED" }),
  ).toContainText("Suspended");
});

test("timed company actions preserve demonstrably earlier facts but an offset-mismatched time is uncertain", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(
    page,
    "buy",
    "SEED",
    "2026-05-01",
    "10",
    "100",
    "SYN-TIMED-B",
    "08:00",
  );
  await execution(
    page,
    "sell",
    "SEED",
    "2026-05-02",
    "2",
    "30",
    "SYN-TIMED-PRIOR",
    "09:00",
  );
  await execution(
    page,
    "sell",
    "SEED",
    "2026-05-02",
    "2",
    "40",
    "SYN-TIMED-AFTER",
    "15:00",
  );
  await actionForm(page, "2026-05-02", "12:00");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  const sales = page.getByRole("region", { name: "Sale results" });
  await expect(
    sales.getByRole("row").filter({
      has: page.getByText("SEED · SYN-TIMED-PRIOR", { exact: true }),
    }),
  ).toContainText("10.00");
  await expect(
    sales.getByRole("row").filter({ hasText: "SYN-TIMED-AFTER" }),
  ).toContainText("Suspended");
  await actionForm(page, "2026-05-02", "12:00");
  await page.getByLabel("Effective timezone").fill("America/New_York");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    sales.getByRole("row").filter({
      has: page.getByText("SEED · SYN-TIMED-PRIOR", { exact: true }),
    }),
  ).toContainText("Suspended");
});

test("record a company action for a new security without fabricating a BUY or SELL", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page.getByLabel("Affected security").selectOption("new");
  await page.getByLabel("Original symbol").fill("ROOT");
  await page.getByLabel("Original name").fill("Synthetic Root");
  await page
    .getByLabel("Original event details")
    .fill("Synthetic unsupported conversion event");
  await page
    .getByLabel("Original effective information")
    .fill("Unknown effective date");
  await page
    .getByLabel("Source evidence")
    .fill("Synthetic standalone notice B");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Current positions" })
      .getByRole("row")
      .filter({ hasText: "ROOT" }),
  ).toContainText("Suspended");
  await expect(page.getByText("No executions in HKD yet.")).toBeVisible();
  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Company action facts" })
    .screenshot({ path: test.info().outputPath("standalone-action.png") });
});
