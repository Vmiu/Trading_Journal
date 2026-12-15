import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Invented PREMERGE observations; these are not copies of real financial sources.
function input(root: string, completed = false) {
  const month = completed ? "2032-03" : "2032-02";
  const trade = (reference: string, quantity: number, net: string) => ({
    statement_month: month,
    trade_date: "2032-02-28",
    settlement_date: completed ? "2032-03-02" : null,
    original_settlement_as_printed: completed ? "02 MAR 2032" : "TBC",
    security_id: "00019",
    description_as_printed: "Synthetic Cross Month",
    currency: "HKD",
    side: "SELL",
    quantity,
    unit_price: completed ? "14.00" : "14",
    settlement_amount: net,
    reference,
    source_id: completed ? "later" : "earlier",
  });
  return {
    sources: {
      [completed ? "later" : "earlier"]: join(
        root,
        completed ? "later.txt" : "earlier.txt",
      ),
    },
    statements: [
      { month, start_date: null, end_date: null, hkd_per_usd: null },
    ],
    trades: [
      ...(completed
        ? []
        : [
            {
              ...trade("SYN-SUPPLY", 20, "200"),
              side: "BUY",
              trade_date: "2032-02-01",
              unit_price: "10",
            },
          ]),
      trade("SYN-CROSS-A", 4, "50"),
      trade("SYN-CROSS-B", 3, "42"),
    ],
    positions: [],
    income_and_charges: [],
    account_snapshots: [],
  };
}
async function load(page: Page, root: string, value: unknown) {
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  await page.getByLabel("Structured history JSON").setInputFiles({
    name: "synthetic-premerge.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await page.getByLabel("Authorized source directories").fill(root);
  await page
    .getByRole("button", { name: "Inspect input", exact: true })
    .click();
  await page.getByLabel("Market for 00019 HKD").selectOption("HK");
  await page.getByLabel("Snapshot reporting currency").selectOption("HKD");
  await page
    .getByLabel("Mapping evidence")
    .fill("Invented source explicitly identifies HK market and HKD reporting.");
  await page
    .getByRole("button", { name: "Preview intake", exact: true })
    .click();
}
async function commit(page: Page) {
  await page
    .getByLabel(
      "I reviewed mapping choices, missing fields and source availability",
    )
    .check();
  await page
    .getByRole("button", { name: "Import reviewed history", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("History imported");
}
async function totals(page: Page) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("22.00");
  await expect(
    page.getByRole("row").filter({ hasText: "Synthetic Cross Month" }),
  ).toContainText("130.00");
}

test("PREMERGE cross-month observations enrich two stable sales and repeated input never doubles quantity or P&L", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-repeat-"));
  try {
    await writeFile(join(root, "earlier.txt"), "SYNTHETIC earlier TBC source");
    await writeFile(join(root, "later.txt"), "SYNTHETIC completed source");
    await page.goto(journal.url);
    await load(page, root, input(root));
    await commit(page);
    await totals(page);
    await load(page, root, input(root, true));
    await expect(page.getByTestId("import-preview")).toContainText(
      "Enriched: 2",
    );
    await commit(page);
    await totals(page);
    await load(page, root, input(root, true));
    await expect(page.getByTestId("import-preview")).toContainText(
      "Duplicate: 3",
    );
    await commit(page);
    await totals(page);
    await journal.restart();
    await page.reload();
    await totals(page);
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await page.getByLabel("Saved import batch").selectOption({ index: 1 });
    await expect(page.getByTestId("import-records")).toContainText(
      "SYN-CROSS-A",
    );
    await page
      .getByRole("button", { name: "Fact evidence", exact: true })
      .first()
      .click();
    await expect(page.getByTestId("import-fact-evidence")).toContainText("TBC");
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "02 MAR 2032",
    );
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "2032-02",
    );
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "2032-03",
    );
    await page.screenshot({
      path: info.outputPath("import-cross-month-evidence.png"),
      fullPage: true,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function correct(
  page: Page,
  reference: string,
  fields: Record<string, string>,
  basis: string,
) {
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await page
    .getByRole("article")
    .filter({ hasText: reference })
    .getByRole("button", { name: "Edit fact", exact: true })
    .click();
  const edit = page.getByRole("region", { name: "Change fact" });
  for (const [label, value] of Object.entries(fields))
    await edit.getByLabel(label, { exact: true }).fill(value);
  await edit.getByLabel("Change basis").fill(basis);
  await edit
    .getByRole("button", { name: "Preview impact", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Impact preview" })
    .getByRole("button", { name: "Apply reviewed change", exact: true })
    .click();
}
async function decide(
  page: Page,
  location: string,
  choice: string,
  basis: string,
) {
  await page
    .getByLabel(`Decision for ${location}`, { exact: true })
    .selectOption(choice);
  await page
    .getByLabel(`Decision basis for ${location}`, { exact: true })
    .fill(basis);
}

test("manual nulls and four economic conflicts require an explicit retained choice while reviews and order stay attached", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-conflict-"));
  try {
    await page.goto(journal.url);
    await load(page, root, input(root));
    await commit(page);
    await correct(
      page,
      "SYN-CROSS-A",
      { "Execution price": "", "Net settlement": "" },
      "Structured import is the text the user typed; deliberate null correction",
    );
    await page
      .getByRole("button", { name: "Execution reviews", exact: true })
      .click();
    const review = page.getByRole("article", { name: "Review SYN-CROSS-A" });
    await review
      .getByRole("button", { name: "Edit review", exact: true })
      .click();
    const editor = page.getByRole("region", { name: "Edit execution review" });
    await editor
      .getByLabel("Review notes")
      .fill("Synthetic attachment and stable sale association");
    await editor.getByLabel("Screenshot").setInputFiles({
      name: "synthetic-pixel.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPioAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await editor
      .getByRole("button", { name: "Save review", exact: true })
      .click();
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: "Adjust order 00019 2032-02-28",
        exact: true,
      })
      .click();
    const order = page.getByRole("region", {
      name: "Adjust order",
      exact: true,
    });
    await order
      .getByRole("button", { name: "Move up SYN-CROSS-B", exact: true })
      .click();
    await order
      .getByLabel("Order basis")
      .fill("Synthetic chosen source comparison order");
    await order
      .getByRole("button", { name: "Preview order impact", exact: true })
      .click();
    await page
      .getByRole("region", { name: "Impact preview" })
      .getByRole("button", { name: "Apply reviewed change", exact: true })
      .click();
    const later = input(root, true);
    later.trades[1].side = "BUY";
    later.trades[1].quantity = 5;
    later.trades[1].unit_price = "15";
    later.trades[1].settlement_amount = "76";
    await load(page, root, later);
    const preview = page.getByTestId("import-preview");
    await expect(preview).toContainText("Conflict: 2");
    const decisions = page.getByTestId("import-decision");
    await expect(decisions.first()).toContainText("Manually changed");
    await expect(decisions.nth(1)).toContainText("side");
    await expect(decisions.nth(1)).toContainText("quantity");
    await expect(decisions.nth(1)).toContainText("price");
    await expect(decisions.nth(1)).toContainText("net_settlement");
    await expect(
      page.getByRole("button", {
        name: "Import reviewed history",
        exact: true,
      }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Cancel import review", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await decide(
      page,
      "/trades/0",
      "keep",
      "Synthetic manual nulls remain intentionally unknown",
    );
    await decide(
      page,
      "/trades/1",
      "keep",
      "Synthetic later conflicting execution rejected after source review",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await page.screenshot({
      path: info.outputPath("import-conflict-choices.png"),
      fullPage: true,
    });
    await commit(page);
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Same-day order" }),
    ).toContainText("User specified order");
    await expect(
      page.getByRole("region", { name: "Same-day order" }),
    ).toContainText("SELL · SYN-CROSS-B");
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Execution reviews", exact: true })
      .click();
    await expect(review).toContainText(
      "Synthetic attachment and stable sale association",
    );
    await review
      .getByRole("button", { name: "View synthetic-pixel.png", exact: true })
      .click();
    await expect(
      review.getByRole("img", { name: "synthetic-pixel.png" }),
    ).toBeVisible();
    await expect
      .poll(() =>
        review
          .getByRole("img")
          .evaluate((i: HTMLImageElement) => i.naturalWidth),
      )
      .toBe(1);
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await page
      .getByRole("article")
      .filter({ hasText: "SYN-CROSS-A" })
      .getByRole("button", { name: "Fact evidence", exact: true })
      .click();
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "Synthetic manual nulls remain intentionally unknown",
    );
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      '"net_settlement": null',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("identical no-reference rows require suspicion decisions while distinct references both remain and exact replays are safe", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-suspected-"));
  try {
    const value = input(root);
    value.trades = value.trades.slice(0, 1);
    value.trades[0].reference = "";
    value.trades.push({ ...value.trades[0] });
    await page.goto(journal.url);
    await load(page, root, value);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Suspected duplicate: 1",
    );
    await decide(
      page,
      "/trades/1",
      "add",
      "Synthetic two legal identical same-day acquisitions, separately confirmed",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await load(page, root, value);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Duplicate: 3",
    );
    await commit(page);
    const next = input(root, true);
    next.sources = value.sources;
    next.trades = [
      { ...value.trades[0], statement_month: "2032-03" },
      {
        ...value.trades[0],
        statement_month: "2032-03",
        reference: "SYN-DIFFERENT-A",
      },
      {
        ...value.trades[0],
        statement_month: "2032-03",
        reference: "SYN-DIFFERENT-B",
      },
    ];
    await load(page, root, next);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Suspected duplicate: 1",
    );
    await expect(page.getByTestId("import-preview")).toContainText("Added: 3");
    await decide(
      page,
      "/trades/0",
      "add",
      "Synthetic third legitimate unreferenced acquisition, retain separately",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    const position = page
      .getByRole("row")
      .filter({ hasText: "Synthetic Cross Month" });
    await expect(position.getByRole("cell").nth(2)).toHaveText("100");
    await expect(position).toContainText("1,000.00");
    await expect(
      page.getByRole("row").filter({ hasText: "SYN-DIFFERENT-A" }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("row").filter({ hasText: "SYN-DIFFERENT-B" }),
    ).toHaveCount(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale journal previews and failed repeat storage leave the whole journal unchanged and retry succeeds", async ({
  page,
  journal,
  context,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-atomic-repeat-"));
  try {
    await writeFile(join(root, "earlier.txt"), "SYNTHETIC first evidence");
    await writeFile(join(root, "later.txt"), "SYNTHETIC later evidence");
    await page.goto(journal.url);
    await load(page, root, input(root));
    await commit(page);
    await load(page, root, input(root, true));
    const other = await context.newPage();
    await other.goto(journal.url);
    await correct(
      other,
      "SYN-CROSS-B",
      { "Net settlement": "43" },
      "Synthetic concurrent correction",
    );
    await other.close();
    await page
      .getByLabel(
        "I reviewed mapping choices, missing fields and source availability",
      )
      .check();
    await page
      .getByRole("button", { name: "Import reviewed history", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Preview the current input again",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await decide(
      page,
      "/trades/1",
      "incoming",
      "Synthetic reviewed replacement of concurrent correction",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    // A late durable-copy failure must not leak either the new month or enrichments.
    await journal.stop();
    const { rename } = await import("node:fs/promises");
    await rename(
      join(journal.dataDir, "sources"),
      join(journal.dataDir, "held-sources"),
    );
    await writeFile(
      join(journal.dataDir, "sources"),
      "Synthetic blocked source directory",
    );
    await journal.start();
    await page
      .getByLabel(
        "I reviewed mapping choices, missing fields and source availability",
      )
      .check();
    await page
      .getByRole("button", { name: "Import reviewed history", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "No facts were imported",
    );
    const check = await context.newPage();
    await check.goto(journal.url);
    await check
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await expect(
      check.getByLabel("Saved import batch").locator("option"),
    ).toHaveCount(2);
    await expect(check.getByTestId("import-records")).toContainText(
      '"settlement_date": null',
    );
    await check.close();
    await journal.stop();
    await rm(join(journal.dataDir, "sources"));
    await rename(
      join(journal.dataDir, "held-sources"),
      join(journal.dataDir, "sources"),
    );
    await journal.start();
    await commit(page);
    await totals(page);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("similar unreferenced observations are flagged without merging even when one economic field differs", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-near-duplicate-"));
  try {
    const first = input(root);
    first.trades = first.trades.slice(0, 1);
    first.trades[0].reference = "";
    await page.goto(journal.url);
    await load(page, root, first);
    await commit(page);
    const later = input(root, true);
    later.sources = first.sources;
    later.trades = [
      { ...first.trades[0], statement_month: "2032-03", quantity: 21 },
    ];
    await load(page, root, later);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Suspected duplicate: 1",
    );
    await expect(page.getByTestId("import-decision")).toContainText("quantity");
    await decide(
      page,
      "/trades/0",
      "add",
      "Synthetic similar but separate acquisition from original source",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: "Synthetic Cross Month" })
        .getByRole("cell")
        .nth(2),
    ).toHaveText("41");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an existing manually recorded reference is reviewed on the same fact rather than imported twice", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-manual-reference-"));
  try {
    await page.goto(journal.url);
    await page.getByRole("button", { name: "Record buy", exact: true }).click();
    await page.getByLabel("Original symbol").fill("00019");
    await page.getByLabel("Original name").fill("Synthetic Cross Month");
    await page.getByLabel("Trade date", { exact: true }).fill("2032-02-01");
    await page.getByLabel("Quantity", { exact: true }).fill("20");
    await page.getByLabel("Net settlement outflow").fill("200");
    await page.getByLabel("Reference", { exact: true }).fill("SYN-SUPPLY");
    await page.getByRole("button", { name: "Save buy", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("saved");
    await load(page, root, input(root));
    await expect(page.getByTestId("import-preview")).toContainText(
      "Conflict: 1",
    );
    await decide(
      page,
      "/trades/0",
      "keep",
      "Synthetic existing manual price intentionally remains unknown",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await totals(page);
    await expect(
      page.getByRole("row").filter({ hasText: "SYN-SUPPLY" }),
    ).toHaveCount(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reimporting identical JSON can retain a newly available source without losing earlier unavailable provenance", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-availability-"));
  try {
    const value = input(root);
    await page.goto(journal.url);
    await load(page, root, value);
    await commit(page);
    await expect(
      page.getByRole("link", { name: "Download earlier.txt", exact: true }),
    ).toHaveCount(0);
    await writeFile(
      join(root, "earlier.txt"),
      "SYNTHETIC newly supplied original",
    );
    await load(page, root, value);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Duplicate: 4",
    );
    await commit(page);
    await totals(page);
    await rm(root, { recursive: true, force: true });
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    const downloaded = page.waitForEvent("download");
    await page
      .getByRole("link", { name: "Download earlier.txt", exact: true })
      .click();
    const stream = await (await downloaded).createReadStream();
    const chunks: Buffer[] = [];
    for await (const b of stream!) chunks.push(b);
    expect(Buffer.concat(chunks).toString()).toBe(
      "SYNTHETIC newly supplied original",
    );
    await page
      .getByTestId("import-records")
      .getByRole("article")
      .filter({ hasText: "SYN-CROSS-A" })
      .getByRole("button", { name: "Fact evidence", exact: true })
      .click();
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "unavailable",
    );
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "available",
    );
    await expect(page.getByTestId("import-fact-evidence")).toContainText(
      "Retained path: sources/",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("multiple suspected candidates created in one batch remain selectable across preview and atomic commit", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-pending-candidates-"));
  try {
    const value = input(root);
    value.trades = value.trades.slice(0, 1);
    value.trades[0].reference = "";
    value.trades.push({ ...value.trades[0] }, { ...value.trades[0] });
    await page.goto(journal.url);
    await load(page, root, value);
    await decide(
      page,
      "/trades/1",
      "add",
      "Synthetic second legitimate identical acquisition",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await page
      .getByLabel("Candidate for /trades/2", { exact: true })
      .selectOption({ index: 1 });
    await decide(
      page,
      "/trades/2",
      "keep",
      "Synthetic third observation repeats the first acquisition",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: "Synthetic Cross Month" })
        .getByRole("cell")
        .nth(2),
    ).toHaveText("40");
    await load(page, root, value);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Duplicate: 4",
    );
    await commit(page);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an invalid repeated fact rejects the entire preview even when it could be kept as conflicting evidence", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-invalid-repeat-"));
  try {
    await page.goto(journal.url);
    await load(page, root, input(root));
    await commit(page);
    const invalid = input(root, true);
    invalid.trades[1].quantity = 0;
    await load(page, root, invalid);
    await expect(page.getByRole("alert")).toContainText(
      "Quantity must be greater than zero",
    );
    await expect(page.getByTestId("import-preview")).toHaveCount(0);
    await totals(page);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const kind of ["EXECUTION", "IPO", "INCOME_CHARGE"] as const) {
  test(`reimport preserves a deleted ${kind} stable fact with an explicit reviewed decision`, async ({
    page,
    journal,
  }, info) => {
    const root = await mkdtemp(join(tmpdir(), "synthetic-deleted-repeat-"));
    const reference = `SYN-DELETED-${kind}`;
    const base = input(root);
    const value = {
      ...base,
      trades: [
        {
          ...base.trades[0],
          reference: kind === "INCOME_CHARGE" ? "SYN-SUPPLY" : reference,
          side: kind === "IPO" ? "IPO" : "BUY",
          unit_price: kind === "IPO" ? null : "10",
          settlement_amount: kind === "IPO" ? null : "200",
        },
      ],
      income_and_charges:
        kind === "INCOME_CHARGE"
          ? [
              {
                statement_month: "2032-02",
                date: "2032-02-01",
                category: "Cash dividend",
                currency: "HKD",
                income_amount: "3",
                charge_amount: "0",
                reference,
                description_as_printed: "Synthetic deleted income",
                source_id: "earlier",
              },
            ]
          : [],
    };
    try {
      await page.goto(journal.url);
      await load(page, root, value);
      await commit(page);
      const sourceRow = page
        .getByTestId("import-records")
        .getByRole("article")
        .filter({ hasText: reference });
      const stableId = await sourceRow.locator("code").innerText();
      if (kind === "INCOME_CHARGE") {
        await page
          .getByRole("button", { name: "Income & charges", exact: true })
          .click();
        await page
          .getByRole("button", {
            name: `View record ${reference}`,
            exact: true,
          })
          .click();
        await page
          .getByRole("button", { name: "Delete record", exact: true })
          .click();
        await page
          .getByLabel("Deletion basis", { exact: true })
          .fill("Synthetic user deletion must survive import");
        await page
          .getByRole("button", { name: "Confirm deletion", exact: true })
          .click();
        await expect(page.getByRole("status")).toContainText("Record deleted");
      } else {
        await page
          .getByRole("button", { name: "History & order", exact: true })
          .click();
        const fact = page
          .getByRole("region", { name: "Historical facts" })
          .getByRole("article")
          .filter({ hasText: reference });
        await fact
          .getByRole("button", { name: "Delete fact", exact: true })
          .click();
        const change = page.getByRole("region", { name: "Change fact" });
        await change
          .getByLabel("Change basis")
          .fill("Synthetic user deletion must survive import");
        await change
          .getByRole("button", { name: "Preview impact", exact: true })
          .click();
        const preview = page.getByRole("region", { name: "Impact preview" });
        await preview.getByLabel("Confirm deletion").check();
        await preview
          .getByRole("button", { name: "Apply reviewed change", exact: true })
          .click();
        await expect(fact).toContainText("Deleted");
      }
      await load(page, root, value);
      await expect(page.getByTestId("import-preview")).toContainText(
        "Conflict: 1",
      );
      await expect(page.getByTestId("import-decision")).toContainText(
        "Deleted stable fact",
      );
      await expect(
        page.getByRole("button", {
          name: "Import reviewed history",
          exact: true,
        }),
      ).toBeDisabled();
      await decide(
        page,
        kind === "INCOME_CHARGE" ? "/income_and_charges/0" : "/trades/0",
        "keep",
        "Synthetic deletion retained after examining source",
      );
      await page
        .getByRole("button", { name: "Preview intake", exact: true })
        .click();
      await commit(page);
      await expect(sourceRow.locator("code")).toHaveText(stableId);
      await journal.restart();
      await page.reload();
      if (kind === "INCOME_CHARGE") {
        await page
          .getByRole("button", { name: "Income & charges", exact: true })
          .click();
        await expect(
          page.getByRole("region", { name: "Income and charge totals" }),
        ).toContainText("Income · HKDN/A");
        await expect(
          page.getByRole("row").filter({ hasText: reference }),
        ).toHaveCount(0);
        await page.getByLabel("Show deleted records", { exact: true }).check();
        await expect(
          page.getByRole("row").filter({ hasText: reference }),
        ).toHaveCount(1);
      } else {
        await page
          .getByRole("button", { name: "History & order", exact: true })
          .click();
        const facts = page
          .getByRole("region", { name: "Historical facts" })
          .getByRole("article")
          .filter({ hasText: reference });
        await expect(facts).toHaveCount(1);
        await expect(facts).toContainText("Deleted");
        await page
          .getByRole("button", { name: "Executions & positions", exact: true })
          .click();
        await expect(
          page.getByRole("row").filter({ hasText: "Synthetic Cross Month" }),
        ).toHaveCount(0);
      }
      await load(page, root, value);
      await expect(page.getByTestId("import-preview")).toContainText(
        "Conflict: 1",
      );
      await expect(page.getByTestId("import-decision")).toContainText(stableId);
      await page.screenshot({
        path: info.outputPath(`deleted-${kind}-decision.png`),
        fullPage: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("a deleted manual income reference is retained on import instead of becoming new income", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-manual-income-repeat-"));
  try {
    await page.goto(journal.url);
    await page
      .getByRole("button", { name: "Income & charges", exact: true })
      .click();
    await page.getByRole("button", { name: "Record income or charge" }).click();
    await page
      .getByLabel("Record type", { exact: true })
      .selectOption("dividend");
    await page.getByLabel("Record date", { exact: true }).fill("2032-02-01");
    await page.getByLabel("Income amount", { exact: true }).fill("3");
    await page.getByLabel("Charge amount", { exact: true }).fill("0");
    await page
      .getByLabel("Reference", { exact: true })
      .fill("SYN-MANUAL-DELETED-INCOME");
    await page
      .getByRole("button", { name: "Save record", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText(
      "Record saved locally",
    );
    await page
      .getByRole("button", {
        name: "View record SYN-MANUAL-DELETED-INCOME",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Delete record", exact: true })
      .click();
    await page
      .getByLabel("Deletion basis", { exact: true })
      .fill("Synthetic deliberate manual deletion");
    await page
      .getByRole("button", { name: "Confirm deletion", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("Record deleted");
    const base = input(root);
    const value = {
      ...base,
      trades: [base.trades[0]],
      income_and_charges: [
        {
          statement_month: "2032-02",
          date: "2032-02-01",
          category: "Cash dividend",
          currency: "HKD",
          income_amount: "3",
          charge_amount: "0",
          reference: "SYN-MANUAL-DELETED-INCOME",
          description_as_printed: "Synthetic manual income counterpart",
          source_id: "earlier",
        },
      ],
    };
    await load(page, root, value);
    await expect(page.getByTestId("import-preview")).toContainText(
      "Conflict: 1",
    );
    await expect(page.getByTestId("import-decision")).toContainText(
      "Deleted stable fact",
    );
    await decide(
      page,
      "/income_and_charges/0",
      "keep",
      "Synthetic manual deletion still applies",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Income & charges", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Income and charge totals" }),
    ).toContainText("Income · HKDN/A");
    await expect(
      page.getByRole("row").filter({ hasText: "SYN-MANUAL-DELETED-INCOME" }),
    ).toHaveCount(0);
    await page.getByLabel("Show deleted records", { exact: true }).check();
    await expect(
      page.getByRole("row").filter({ hasText: "SYN-MANUAL-DELETED-INCOME" }),
    ).toHaveCount(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an unreferenced manual income is only a suspected duplicate of a matching source category", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-unreferenced-income-"));
  try {
    await page.goto(journal.url);
    await page
      .getByRole("button", { name: "Income & charges", exact: true })
      .click();
    await page.getByRole("button", { name: "Record income or charge" }).click();
    await page
      .getByLabel("Record type", { exact: true })
      .selectOption("dividend");
    await page.getByLabel("Record date", { exact: true }).fill("2032-02-01");
    await page.getByLabel("Income amount", { exact: true }).fill("3");
    await page.getByLabel("Charge amount", { exact: true }).fill("0");
    await page
      .getByRole("button", { name: "Save record", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText(
      "Record saved locally",
    );
    const base = input(root);
    await load(page, root, {
      ...base,
      trades: [base.trades[0]],
      income_and_charges: [
        {
          statement_month: "2032-02",
          date: "2032-02-01",
          category: "Cash dividend",
          currency: "HKD",
          income_amount: "3",
          charge_amount: "0",
          reference: "",
          description_as_printed: "Synthetic manual dividend counterpart",
          source_id: "earlier",
        },
      ],
    });
    await expect(page.getByTestId("import-preview")).toContainText(
      "Suspected duplicate: 1",
    );
    await expect(
      page.getByRole("button", {
        name: "Import reviewed history",
        exact: true,
      }),
    ).toBeDisabled();
    await decide(
      page,
      "/income_and_charges/0",
      "keep",
      "Synthetic independent source confirms this manual income",
    );
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await commit(page);
    await page
      .getByRole("button", { name: "Income & charges", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Income and charge totals" }),
    ).toContainText("Income · HKD3.00");
    await expect(page.getByRole("button", { name: /View record/ })).toHaveCount(
      1,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
