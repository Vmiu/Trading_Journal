import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
export async function add(
  page: Page,
  side: string,
  q: string,
  net: string,
  date: string,
  ref: string,
  time = "",
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: true })
    .click();
  await page.getByLabel("Original symbol").fill("ORCH");
  await page.getByLabel("Original name").fill("Synthetic Orchard");
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Quantity", { exact: true }).fill(q);
  await page
    .getByLabel(
      side === "buy" ? "Net settlement outflow" : "Net settlement inflow",
    )
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(ref);
  if (time) await page.getByLabel("Trade time", { exact: true }).fill(time);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
test("historical correction preview cancel, confirmed delete and restoration preserve stable facts", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "10", "100", "2026-02-01", "SYN-ORCH-B");
  await add(page, "sell", "5", "80", "2026-02-02", "SYN-ORCH-S");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const fact = page.getByRole("article").filter({ hasText: "SYN-ORCH-B" });
  await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact" });
  await edit.getByLabel("Quantity", { exact: true }).fill("3");
  await edit.getByLabel("Change basis").fill("Synthetic corrected quantity");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  const impact = page.getByRole("region", { name: "Impact preview" });
  await expect(impact).toContainText("Suspended");
  await expect(impact).toContainText("2026-02-01");
  await impact.screenshot({
    path: test.info().outputPath("history-impact.png"),
  });
  await impact.getByRole("button", { name: "Cancel preview" }).click();
  await edit.getByLabel("Quantity", { exact: true }).fill("20");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await impact.getByRole("button", { name: "Apply reviewed change" }).click();
  await fact.getByRole("button", { name: "Delete fact", exact: true }).click();
  await edit.getByLabel("Change basis").fill("Synthetic duplicate");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await impact.getByLabel("Confirm deletion").check();
  await impact.getByRole("button", { name: "Apply reviewed change" }).click();
  await fact.getByRole("button", { name: "Version history" }).click();
  const history = page.getByRole("region", { name: "Fact versions" });
  await expect(history).toContainText("Synthetic duplicate");
  await history
    .getByRole("button", { name: "Restore version 1", exact: true })
    .click();
  await edit.getByLabel("Change basis").fill("Restore verified original");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await impact.getByRole("button", { name: "Apply reviewed change" }).click();
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await fact.getByRole("button", { name: "Version history" }).click();
  await expect(history).toContainText("Restore verified original");
  await expect(history).toContainText("Version 4");
  await history.screenshot({
    path: test.info().outputPath("history-recovery.png"),
  });
});

test("mixed precision uses whole security-day source order and retains manual order evidence and reset", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "10", "100", "2026-03-01", "SYN-FIRST", "15:00");
  await add(page, "buy", "10", "200", "2026-03-01", "SYN-SECOND");
  await add(page, "sell", "10", "300", "2026-03-01", "SYN-SALE", "09:00");
  let sales = page.getByRole("region", { name: "Sale results" });
  await expect(
    sales
      .getByRole("row")
      .filter({ hasText: "SYN-SALE" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("100.00");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const group = page.getByRole("region", { name: "Same-day order" });
  await expect(group).toContainText("Order assumed");
  await expect(group).toContainText("Date only");
  const originalIds = await page
    .getByRole("region", { name: "Historical facts" })
    .textContent();
  await page
    .getByRole("button", { name: "Adjust order ORCH 2026-03-01" })
    .click();
  let order = page.getByRole("region", { name: "Adjust order", exact: true });
  await order.getByRole("button", { name: "Move up SYN-SECOND" }).click();
  await order
    .getByLabel("Order basis")
    .fill("Synthetic second lot first for reconciliation");
  await order.getByRole("button", { name: "Preview order impact" }).click();
  const preview = page.getByRole("region", { name: "Impact preview" });
  await expect(preview).toContainText("200.00");
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  sales = page.getByRole("region", { name: "Sale results" });
  await expect(
    sales
      .getByRole("row")
      .filter({ hasText: "SYN-SALE" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("200.00");
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await expect(group).toContainText("User specified order");
  await group
    .getByText("Original source / entry order", { exact: true })
    .click();
  const original = group.getByRole("list", {
    name: "Original source / entry order",
  });
  await expect(original.getByRole("listitem")).toHaveText([
    "BUY · SYN-FIRST · 10 · 15:00",
    "BUY · SYN-SECOND · 10 · Date only",
    "SELL · SYN-SALE · 10 · 09:00",
  ]);
  await group.screenshot({ path: test.info().outputPath("history-order.png") });
  await expect(
    page.getByRole("region", { name: "Historical facts" }),
  ).toHaveText(originalIds!);
  await page
    .getByRole("button", { name: "Adjust order ORCH 2026-03-01" })
    .click();
  await order
    .getByLabel("Order basis")
    .fill("Restore original statement order");
  await order.getByLabel("Reset original order").check();
  await order.getByRole("button", { name: "Preview order impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(group).toContainText("Order assumed");
  await group
    .getByRole("button", { name: "Order history ORCH 2026-03-01" })
    .click();
  await expect(
    page.getByRole("region", { name: "Order versions" }),
  ).toContainText("Synthetic second lot first for reconciliation");
  await expect(
    page.getByRole("region", { name: "Order versions" }),
  ).toContainText("Restore original statement order");
});

test("preview and apply failures retain input; stale fact and affected-history previews reject without extra versions", async ({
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
  await add(page, "buy", "10", "100", "2026-04-01", "SYN-CONCURRENT");
  await add(page, "sell", "5", "80", "2026-04-02", "SYN-CONCURRENT-S");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const fact = page
    .getByRole("region", { name: "Historical facts" })
    .getByRole("article")
    .filter({ hasText: "SYN-CONCURRENT" })
    .first();
  await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact" });
  await edit.getByLabel("Net settlement", { exact: true }).fill("120");
  await edit.getByLabel("Change basis").fill("Retained correction offline");
  await journal.stop();
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByRole("alert")).toContainText("Cannot reach");
  await expect(edit.getByLabel("Net settlement", { exact: true })).toHaveValue(
    "120",
  );
  await journal.start();
  await edit.getByRole("button", { name: "Preview impact" }).click();
  const preview = page.getByRole("region", { name: "Impact preview" });
  await expect(preview).toBeVisible();
  await journal.stop();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(preview.getByRole("alert")).toContainText("Cannot reach");
  await journal.start();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(preview).toHaveCount(0);
  const other = await context.newPage();
  await other.goto(journal.url);
  await other
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const otherFact = other
    .getByRole("region", { name: "Historical facts" })
    .getByRole("article")
    .filter({ hasText: "SYN-CONCURRENT" })
    .first();
  await otherFact
    .getByRole("button", { name: "Edit fact", exact: true })
    .click();
  await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
  await edit.getByLabel("Quantity", { exact: true }).fill("11");
  await edit.getByLabel("Change basis").fill("First reviewer");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await add(other, "buy", "1", "10", "2026-04-01", "SYN-GROUP-ADDITION");
  await other
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await expect(otherFact).toBeVisible();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await expect(preview.getByRole("alert")).toContainText(
    "History changed since this preview",
  );
  await preview.getByRole("button", { name: "Cancel preview" }).click();
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await otherFact
    .getByRole("button", { name: "Edit fact", exact: true })
    .click();
  const staleEdit = other.getByRole("region", { name: "Change fact" });
  await staleEdit.getByLabel("Change basis").fill("Late stale edit");
  await staleEdit.getByRole("button", { name: "Preview impact" }).click();
  await expect(other.getByRole("alert")).toContainText("This fact changed");
  await expect(staleEdit.getByLabel("Change basis")).toHaveValue(
    "Late stale edit",
  );
  await fact.getByRole("button", { name: "Version history" }).click();
  const history = page.getByRole("region", { name: "Fact versions" });
  await expect(history.getByRole("article")).toHaveCount(3);
  await other.close();
});

for (const kind of ["IPO", "OPENING_POSITION"])
  test(`${kind} corrections and deletion save suspension; restoring versions keeps acquisition links`, async ({
    page,
    journal,
  }) => {
    await page.goto(journal.url);
    if (kind === "IPO") {
      await page
        .getByRole("button", { name: "IPO records", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Record IPO", exact: true })
        .click();
      await page.getByLabel("Original symbol", { exact: true }).fill("ORCH");
      await page
        .getByLabel("Original name", { exact: true })
        .fill("Synthetic Orchard");
      await page.getByLabel("IPO date").fill("2026-01-01");
      await page.getByLabel("Quantity", { exact: true }).fill("10");
      await page.getByLabel("Total acquisition cost").fill("100");
      await page
        .getByLabel("Reference", { exact: true })
        .fill("SYN-ACQUISITION");
      await page
        .getByLabel("Source / evidence")
        .fill("Synthetic allocation notice");
      await page.getByRole("button", { name: "Save IPO", exact: true }).click();
      await expect(page.getByRole("status")).toContainText("IPO saved");
    } else {
      await page
        .getByRole("button", { name: "Opening positions", exact: true })
        .click();
      await page.getByRole("button", { name: "Add opening position" }).click();
      await page.getByLabel("Original symbol", { exact: true }).fill("ORCH");
      await page
        .getByLabel("Original name", { exact: true })
        .fill("Synthetic Orchard");
      await page
        .getByLabel("Observation date", { exact: true })
        .fill("2026-01-01");
      await page.getByLabel("Quantity", { exact: true }).fill("10");
      await page.getByLabel("Proxy unit price", { exact: true }).fill("10");
      await page
        .getByLabel("Price source date", { exact: true })
        .fill("2026-01-01");
      await page
        .getByLabel("Price source", { exact: true })
        .fill("Synthetic observation notice");
      await page
        .getByLabel("Estimation basis", { exact: true })
        .fill("Synthetic price proxy");
      await page
        .getByRole("button", { name: "Save opening position", exact: true })
        .click();
      await expect(page.getByRole("status")).toContainText(
        "Opening position saved",
      );
    }
    await add(page, "sell", "5", "80", "2026-01-02", "SYN-ACQUISITION-S");
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    const fact = page
      .getByRole("region", { name: "Historical facts" })
      .getByRole("article")
      .filter({ hasText: kind });
    const identity = await fact.locator("p").first().textContent();
    await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
    const edit = page.getByRole("region", { name: "Change fact" });
    await edit.getByLabel("Quantity", { exact: true }).fill("3");
    await edit
      .getByLabel("Change basis")
      .fill("Synthetic acquisition quantity correction");
    await edit.getByRole("button", { name: "Preview impact" }).click();
    const preview = page.getByRole("region", { name: "Impact preview" });
    await expect(preview).toContainText("Suspended");
    await preview
      .getByRole("button", { name: "Apply reviewed change" })
      .click();
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Orchard" }),
    ).toContainText("Suspended");
    async function restore() {
      await page
        .getByRole("button", { name: "History & order", exact: true })
        .click();
      await fact.getByRole("button", { name: "Version history" }).click();
      await page
        .getByRole("region", { name: "Fact versions" })
        .getByRole("button", { name: "Restore version 1", exact: true })
        .click();
      await edit
        .getByLabel("Change basis")
        .fill("Synthetic original acquisition verified");
      await edit.getByRole("button", { name: "Preview impact" }).click();
      await preview
        .getByRole("button", { name: "Apply reviewed change" })
        .click();
      await page
        .getByRole("button", { name: "Executions & positions", exact: true })
        .click();
      await expect(
        page
          .getByRole("row")
          .filter({ hasText: "Synthetic Orchard" })
          .getByRole("cell")
          .nth(2),
      ).toHaveText("5");
      await page
        .getByRole("region", { name: "Sale results" })
        .getByRole("button", { name: "FIFO matches (1)" })
        .click();
      await expect(
        page.getByRole("table", { name: "FIFO matches SYN-ACQUISITION-S" }),
      ).toContainText(kind === "IPO" ? "IPO" : "Opening Position");
    }
    await restore();
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
    await edit
      .getByLabel(kind === "IPO" ? "Event date" : "Observation date", {
        exact: true,
      })
      .fill("2026-01-03");
    await edit
      .getByLabel("Change basis")
      .fill("Synthetic acquisition date correction");
    await edit.getByRole("button", { name: "Preview impact" }).click();
    await expect(preview).toContainText("from 2026-01-01 through 2026-01-03");
    await expect(preview).toContainText("Suspended");
    await preview
      .getByRole("button", { name: "Apply reviewed change" })
      .click();
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Orchard" }),
    ).toContainText("Suspended");
    await restore();
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await fact.getByRole("button", { name: "Delete fact" }).click();
    await edit.getByLabel("Change basis").fill("Synthetic deletion evidence");
    await edit.getByRole("button", { name: "Preview impact" }).click();
    await expect(preview).toContainText("Suspended");
    await preview.getByLabel("Confirm deletion").check();
    await preview
      .getByRole("button", { name: "Apply reviewed change" })
      .click();
    await expect(fact).toContainText("Deleted");
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Orchard" }),
    ).toContainText("Suspended");
    const deletedSupplySale = page
      .getByRole("region", { name: "Sale results" })
      .getByRole("row")
      .filter({ hasText: "SYN-ACQUISITION-S" });
    await expect(deletedSupplySale.getByRole("cell").nth(4)).toHaveText(
      "Unknown",
    );
    await expect(
      deletedSupplySale.getByRole("button", { name: "FIFO matches (0)" }),
    ).toBeVisible();
    await restore();
    if (kind === "IPO") {
      await page
        .getByRole("button", { name: "History & order", exact: true })
        .click();
      await fact.getByRole("button", { name: "Edit fact" }).click();
      await edit.getByLabel("Security currency").fill("USD");
      await edit.getByLabel("Security market").fill("US");
      await edit
        .getByLabel("Change basis")
        .fill("Synthetic currency correction");
      await edit.getByRole("button", { name: "Preview impact" }).click();
      await expect(preview).toContainText("HKD");
      await expect(preview).toContainText("USD");
      await expect(preview).toContainText("Suspended");
      await preview
        .getByRole("button", { name: "Apply reviewed change" })
        .click();
      await page.getByRole("button", { name: "USD", exact: true }).click();
      await fact.getByRole("button", { name: "Version history" }).click();
      await page
        .getByRole("region", { name: "Fact versions" })
        .getByRole("button", { name: "Restore version 1", exact: true })
        .click();
      await edit
        .getByLabel("Change basis")
        .fill("Restore synthetic original currency");
      await edit.getByRole("button", { name: "Preview impact" }).click();
      await preview
        .getByRole("button", { name: "Apply reviewed change" })
        .click();
      await page.getByRole("button", { name: "HKD", exact: true }).click();
    }
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await expect(fact.locator("p").first()).toHaveText(identity!);
    await fact.getByRole("button", { name: "Version history" }).click();
    await expect(
      page.getByRole("region", { name: "Fact versions" }),
    ).toContainText("Synthetic deletion evidence");
  });

test("suspension evidence lists its first error and affected facts while earlier snapshots and another security stay valid", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "10", "100", "2026-05-01", "SYN-START");
  await add(page, "sell", "5", "70", "2026-05-02", "SYN-VALID");
  await add(page, "sell", "20", "300", "2026-05-03", "SYN-ERROR");
  await add(page, "buy", "50", "500", "2026-05-04", "SYN-AFTER");
  const results = page.getByRole("region", { name: "Sale results" });
  const errorSale = results.getByRole("row").filter({ hasText: "SYN-ERROR" });
  await expect(errorSale.getByRole("cell").nth(4)).toHaveText("Unknown");
  await errorSale
    .getByRole("button", { name: "Suspension details SYN-ERROR" })
    .click();
  const evidence = page.getByRole("region", {
    name: "Suspension evidence SYN-ERROR",
  });
  await expect(evidence).toContainText("SYN-ERROR");
  await expect(evidence).toContainText("SYN-AFTER");
  await expect(evidence).toContainText("available 5");
  await expect(evidence).toContainText("requested 20");
  await results.screenshot({
    path: test.info().outputPath("suspension-evidence.png"),
  });
  await page.getByRole("button", { name: "Record buy", exact: true }).click();
  await page.getByLabel("Original symbol").fill("ELM");
  await page.getByLabel("Original name").fill("Synthetic independent elm");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-05-01");
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Net settlement outflow").fill("50");
  await page.getByRole("button", { name: "Save buy", exact: true }).click();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic independent elm" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("2");
  async function snapshot(day: string, period: string) {
    await page
      .getByRole("button", {
        name: "Statement & account snapshots",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Record statement", exact: true })
      .click();
    await page.getByLabel("Original report period").fill(period);
    await page.getByLabel("End date", { exact: true }).fill(day);
    await page
      .getByLabel("Link saved security")
      .selectOption({ label: "ORCH · Synthetic Orchard" });
    await page
      .getByLabel("Description as printed")
      .fill("Synthetic observation");
    await page.getByLabel("Closing quantity").fill("5");
    await page.getByLabel("Record basis").fill("Synthetic statement evidence");
    await page
      .getByRole("button", { name: "Save statement", exact: true })
      .click();
    await page
      .getByRole("button", { name: `View statement ${period}`, exact: true })
      .click();
  }
  await snapshot("2026-05-02", "SYN-BEFORE-ERROR");
  await expect(
    page.getByRole("region", { name: "Statement snapshot details" }),
  ).toContainText("Trade-date quantity: 5");
  await snapshot("2026-05-03", "SYN-AT-ERROR");
  await expect(
    page.getByRole("region", { name: "Statement snapshot details" }),
  ).toContainText(
    "Comparison unavailable: trade-derived quantity is suspended or unknown",
  );
  await journal.restart();
  await page.reload();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic independent elm" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("2");
  await expect(
    page.getByRole("row").filter({ hasText: "Synthetic Orchard" }),
  ).toContainText("Suspended");
});

test("unrelated date-only facts do not change recorded-time FIFO; a user order can suspend and reset recovers", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "10", "200", "2026-06-01", "SYN-NOON", "12:00");
  await add(page, "buy", "10", "100", "2026-06-01", "SYN-MORNING", "09:00");
  await add(page, "sell", "10", "150", "2026-06-01", "SYN-TIMED-SALE", "10:00");
  const sale = page
    .getByRole("region", { name: "Sale results" })
    .getByRole("row")
    .filter({ hasText: "SYN-TIMED-SALE" });
  await expect(sale.getByRole("cell").nth(3)).toHaveText("100.00");
  await page.getByRole("button", { name: "Record buy", exact: true }).click();
  await page.getByLabel("Original symbol").fill("BIRCH");
  await page.getByLabel("Original name").fill("Synthetic Birch");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-06-01");
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Net settlement outflow").fill("8");
  await page.getByRole("button", { name: "Save buy", exact: true }).click();
  await expect(sale.getByRole("cell").nth(3)).toHaveText("100.00");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const groups = page.getByRole("region", { name: "Same-day order" });
  const group = groups.getByRole("article").filter({ hasText: "ORCH" });
  await expect(group).toContainText("Recorded times");
  await group
    .getByRole("button", { name: "Adjust order ORCH 2026-06-01" })
    .click();
  const order = page.getByRole("region", { name: "Adjust order", exact: true });
  await order.getByRole("button", { name: "Move up SYN-TIMED-SALE" }).click();
  await order
    .getByLabel("Order basis")
    .fill("Synthetic anomalous order evidence");
  await order.getByRole("button", { name: "Preview order impact" }).click();
  const preview = page.getByRole("region", { name: "Impact preview" });
  await expect(preview).toContainText("Suspended");
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(sale.getByRole("cell").nth(4)).toHaveText("Unknown");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic Birch" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("2");
  await journal.restart();
  await page.reload();
  await expect(sale.getByRole("cell").nth(4)).toHaveText("Unknown");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await group
    .getByRole("button", { name: "Adjust order ORCH 2026-06-01" })
    .click();
  await order
    .getByLabel("Order basis")
    .fill("Synthetic original recorded time recovery");
  await order.getByLabel("Reset original order").check();
  await order.getByRole("button", { name: "Preview order impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(sale.getByRole("cell").nth(4)).toHaveText("50.00");
});

test("moving a historical SELL before supply saves suspension, deleting it recovers, and restoring its original version retains its ID", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "20", "200", "2026-07-01", "SYN-EDIT-SUPPLY");
  await add(page, "sell", "5", "75", "2026-07-02", "SYN-EDIT-EARLY");
  await add(page, "sell", "10", "160", "2026-07-03", "SYN-EDIT-SALE");
  const sales = page.getByRole("region", { name: "Sale results" });
  const early = sales.getByRole("row").filter({ hasText: "SYN-EDIT-EARLY" });
  const sale = sales.getByRole("row").filter({ hasText: "SYN-EDIT-SALE" });
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic Orchard" });
  await expect(sale.getByRole("cell").nth(4)).toHaveText("60.00");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const facts = page.getByRole("region", { name: "Historical facts" });
  const fact = facts.getByRole("article").filter({ hasText: "SYN-EDIT-SALE" });
  const stableId = (await fact.locator("p").first().textContent())!.match(
    /Stable ID: ([^ ]+)/,
  )![1];
  await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact" });
  await edit.getByLabel("Trade date", { exact: true }).fill("2026-06-30");
  await edit
    .getByLabel("Change basis")
    .fill("Synthetic historical date correction");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  const preview = page.getByRole("region", { name: "Impact preview" });
  await expect(preview).toContainText("from 2026-06-30 through 2026-07-03");
  await expect(preview).toContainText("available 0");
  await expect(preview).toContainText("Suspended");
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(position.getByRole("cell").nth(2)).toContainText("Suspended");
  await expect(sale.getByRole("cell").nth(4)).toHaveText("Unknown");
  await expect(early.getByRole("cell").nth(4)).toHaveText("Unknown");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await fact.getByRole("button", { name: "Delete fact", exact: true }).click();
  await edit.getByLabel("Change basis").fill("Synthetic first anomaly removal");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await expect(
    preview.getByRole("button", { name: "Apply reviewed change" }),
  ).toBeDisabled();
  await preview.getByLabel("Confirm deletion").check();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(position.getByRole("cell").nth(2)).toHaveText("15");
  await expect(early.getByRole("cell").nth(4)).toHaveText("25.00");
  await expect(sale).toHaveCount(0);
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await fact.getByRole("button", { name: "Version history" }).click();
  const versions = page.getByRole("region", { name: "Fact versions" });
  await expect(versions).toContainText(stableId);
  await expect(versions).toContainText("2026-06-30");
  await expect(versions).toContainText("2026-07-03");
  await versions
    .getByRole("button", { name: "Restore version 1", exact: true })
    .click();
  await edit
    .getByLabel("Change basis")
    .fill("Restore synthetic original sale date");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await journal.restart();
  await page.reload();
  await expect(position.getByRole("cell").nth(2)).toHaveText("5");
  await expect(sale.getByRole("cell").nth(4)).toHaveText("60.00");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await expect(fact).toContainText(stableId);
  await fact.getByRole("button", { name: "Version history" }).click();
  await expect(versions.getByRole("article")).toHaveCount(4);
  await expect(versions).toContainText("Synthetic first anomaly removal");
  await expect(versions).toContainText("Restore synthetic original sale date");
});
