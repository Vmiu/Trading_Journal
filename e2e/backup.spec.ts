import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { readFile, readdir, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

async function execution(
  page: Page,
  side: string,
  quantity: string,
  net: string,
  ref: string,
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: true })
    .click();
  await page.getByLabel("Original symbol", { exact: true }).fill("SYN-BACKUP");
  await page
    .getByLabel("Original name", { exact: true })
    .fill("Synthetic backup");
  await page
    .getByLabel("Trade date", { exact: true })
    .fill(side === "buy" ? "2030-01-01" : "2030-01-02");
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(ref);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
async function backup(page: Page) {
  await page
    .getByRole("button", { name: "Data & backup", exact: true })
    .click();
  const pending = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download complete backup", exact: true })
    .click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^trading-journal-.*\.zip$/);
  return readFile((await download.path())!);
}
async function preview(page: Page, bytes: Buffer) {
  await page
    .getByRole("button", { name: "Data & backup", exact: true })
    .click();
  await page.getByLabel("Complete backup archive").setInputFiles({
    name: "synthetic.zip",
    mimeType: "application/zip",
    buffer: bytes,
  });
  await page
    .getByRole("button", { name: "Preview replacement restore", exact: true })
    .click();
}
async function confirm(page: Page) {
  await page
    .getByLabel("I understand this replaces the entire current journal")
    .check();
  await page
    .getByRole("button", { name: "Replace with reviewed backup", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Restore complete");
}
async function assertResults(page: Page) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  const position = page
    .getByRole("row")
    .filter({ hasText: "Synthetic backup" });
  await expect(position.getByRole("cell").nth(2)).toHaveText("6");
  await expect(position.getByRole("cell").nth(3)).toHaveText("60.00");
  await expect(
    page.getByRole("region", { name: "Sale results" }),
  ).toContainText("15.00");
}
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4z8AAAAASUVORK5CYII=",
  "base64",
);

test("complete browser backup restores into a clean offline journal, recalculates FIFO and retains exact Review image and IDs", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "100", "SYN-B");
  await execution(page, "sell", "4", "55", "SYN-S");
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
  const card = page.getByRole("article", { name: "Review SYN-B", exact: true });
  const id = await card.locator(".review-id").textContent();
  await card.getByRole("button", { name: "Edit review" }).click();
  await page.getByLabel("Primary strategy").fill("Synthetic strategy");
  await page.getByLabel("Review notes").fill("Synthetic durable note");
  await page.getByLabel("Screenshot").setInputFiles({
    name: "synthetic.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(card).toContainText("Synthetic durable note");
  await assertResults(page);
  const bytes = await backup(page);
  await journal.stop();
  // Only this disposable synthetic journal is cleared; the downloaded archive is the sole input.
  for (const name of await readdir(journal.dataDir))
    await rm(join(journal.dataDir, name), { recursive: true, force: true });
  await journal.start();
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === journal.url
      ? route.continue()
      : route.abort(),
  );
  await page.reload();
  await preview(page, bytes);
  const scope = page.getByRole("region", { name: "Replacement preview" });
  await expect(scope).toContainText("All currencies");
  await expect(scope).toContainText("Executions: 2");
  await expect(scope).toContainText("Private files: 1");
  await expect(
    page.getByRole("button", { name: "Replace with reviewed backup" }),
  ).toBeDisabled();
  await page.screenshot({
    path: info.outputPath("backup-preview.png"),
    fullPage: true,
  });
  await confirm(page);
  await expect(page.getByRole("status")).toContainText("Safety copy:");
  await page.screenshot({
    path: info.outputPath("backup-restored.png"),
    fullPage: true,
  });
  await assertResults(page);
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
  await expect(card).toContainText("Synthetic durable note");
  await expect(card).toContainText("Synthetic strategy");
  await expect(card.locator(".review-id")).toHaveText(id!);
  await card.getByRole("button", { name: "View synthetic.png" }).click();
  await expect
    .poll(() =>
      card
        .getByRole("img")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1);
  const pending = page.waitForEvent("download");
  await card.getByRole("link", { name: "Download synthetic.png" }).click();
  expect(await readFile((await (await pending).path())!)).toEqual(png);
});

// Mutate only the downloaded synthetic archive, independently of the application's writer.
function damaged(bytes: Buffer, mode: string) {
  const code = `import sys,io,zipfile,json,stat\ndata=sys.stdin.buffer.read()\nout=io.BytesIO()\nwith zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(out,'w') as target:\n for info in source.infolist():\n  value=source.read(info.filename)\n  if info.filename=='manifest.json':\n   manifest=json.loads(value)\n   if sys.argv[1]=='structure': value=b'[]'\n   if sys.argv[1]=='version': manifest['version']=999; value=json.dumps(manifest).encode()\n  if sys.argv[1]=='missing' and info.filename=='journal.sqlite3': continue\n  if sys.argv[1]=='hash' and info.filename=='journal.sqlite3': value=b'corrupted synthetic database'\n  target.writestr(info,value)\n if sys.argv[1]=='traversal':\n  info=zipfile.ZipInfo('../escape.txt');info.create_system=3;info.external_attr=(stat.S_IFREG|0o600)<<16;target.writestr(info,b'SYNTHETIC')\n if sys.argv[1]=='symlink':\n  info=zipfile.ZipInfo('files/00000000-0000-4000-8000-000000000001');info.create_system=3;info.external_attr=(stat.S_IFLNK|0o777)<<16;target.writestr(info,b'../../outside')\nsys.stdout.buffer.write(out.getvalue())`;
  const result = spawnSync(".venv/bin/python", ["-c", code, mode], {
    input: bytes,
    maxBuffer: 20 * 1024 * 1024,
  });
  expect(result.status, result.stderr.toString()).toBe(0);
  return result.stdout;
}

test("replacement preview cancels, stale journal rejects, failed safety storage leaves facts, and retained safety archive recovers the replaced journal", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "100", "SYN-B");
  await execution(page, "sell", "4", "55", "SYN-S");
  const bytes = await backup(page);
  await execution(page, "buy", "2", "40", "SYN-LATER");
  await preview(page, bytes);
  await expect(
    page.getByRole("region", { name: "Replacement preview" }),
  ).toContainText("Executions: 2");
  await page
    .getByRole("button", { name: "Cancel restore", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Current journal unchanged",
  );
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic backup" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("100.00");
  await preview(page, bytes);
  const other = await page.context().newPage();
  await other.goto(journal.url);
  await execution(other, "buy", "1", "10", "SYN-CONCURRENT");
  await other.close();
  await page
    .getByLabel("I understand this replaces the entire current journal")
    .check();
  await page
    .getByRole("button", { name: "Replace with reviewed backup", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Preview replacement again",
  );
  await preview(page, bytes);
  await writeFile(
    join(journal.dataDir, "safety-copies"),
    "Synthetic storage obstruction",
  );
  await page
    .getByLabel("I understand this replaces the entire current journal")
    .check();
  await page
    .getByRole("button", { name: "Replace with reviewed backup", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "No journal data was replaced",
  );
  await rm(join(journal.dataDir, "safety-copies"));
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic backup" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("9");
  await preview(page, bytes);
  await confirm(page);
  const message = (await page.getByRole("status").textContent())!;
  const safetyPath = message.match(/Safety copy: (.*?)\. Keep/)![1];
  const safetyBytes = await readFile(safetyPath);
  await assertResults(page);
  await preview(page, safetyBytes);
  await expect(
    page.getByRole("region", { name: "Replacement preview" }),
  ).toContainText("Executions: 4");
  await confirm(page);
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic backup" })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("9");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Synthetic backup" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("110.00");
  expect(await readFile(safetyPath)).toEqual(safetyBytes);
  await page.screenshot({
    path: info.outputPath("safety-recovered.png"),
    fullPage: true,
  });
});

test("malformed, corrupted, missing, traversal, symlink and incompatible backups reject before mutation", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "100", "SYN-B");
  await execution(page, "sell", "4", "55", "SYN-S");
  const bytes = await backup(page);
  for (const mode of [
    "structure",
    "version",
    "missing",
    "hash",
    "traversal",
    "symlink",
    "notzip",
  ]) {
    const pending = page.waitForResponse((response) =>
      response.url().endsWith("/api/backups/preview"),
    );
    await preview(
      page,
      mode === "notzip"
        ? Buffer.from("SYNTHETIC invalid archive")
        : damaged(bytes, mode),
    );
    expect((await pending).status(), mode).toBe(422);
    await expect(page.getByRole("alert")).toContainText(
      "No journal data was replaced",
    );
    await expect(
      page.getByRole("region", { name: "Replacement preview" }),
    ).toHaveCount(0);
    await assertResults(page);
  }
});

test("complete archive retains imported root metadata, all fact types and revisions, original and user order, selected prices, unknown and both suspension states", async ({
  page,
  journal,
}, info) => {
  const sourceRoot = join(journal.dataDir, "synthetic-external");
  await mkdir(sourceRoot);
  const sourceBytes = Buffer.from("SYNTHETIC durable source original\n");
  await writeFile(join(sourceRoot, "original.txt"), sourceBytes);
  const trade = (
    code: string,
    side: string,
    quantity: number,
    amount: string | null,
    reference: string,
    currency = "HKD",
  ) => ({
    statement_month: "2031-02",
    trade_date: "2031-02-01",
    settlement_date: null,
    security_id: code,
    description_as_printed: `Synthetic ${code}`,
    currency,
    side,
    quantity,
    unit_price: null,
    settlement_amount: amount,
    reference,
    source_id: "original",
    original_settlement_as_printed: "Synthetic TBC",
  });
  const data = {
    sources: { original: join(sourceRoot, "original.txt") },
    supplemental_sources: {},
    statements: [
      {
        month: "2031-02",
        start_date: null,
        end_date: null,
        hkd_per_usd: null,
        reported_portfolio_values: { HKD: "70" },
      },
    ],
    trades: [
      trade("EST", "BUY", 10, "120", "SYN-EST-B"),
      trade("EST", "SELL", 15, "195", "SYN-EST-S"),
      trade("OVR", "BUY", 1, "10", "SYN-OVR-B"),
      trade("OVR", "SELL", 2, "20", "SYN-OVR-S"),
      trade("ACT", "BUY", 3, "30", "SYN-ACT-B"),
      trade("IPO", "IPO", 2, null, "SYN-IPO", "USD"),
    ],
    positions: [
      {
        statement_month: "2031-02",
        security_id: "EST",
        description_as_printed: "Synthetic EST",
        currency: "HKD",
        opening_quantity: 10,
        closing_quantity: 5,
        market_unit_price: "14",
        reported_market_value: "70",
        source_id: "original",
      },
    ],
    income_and_charges: [
      {
        statement_month: "2031-02",
        date: "2031-02-01",
        category: "Cash dividend",
        currency: "HKD",
        income_amount: "3",
        charge_amount: "1",
        reference: "SYN-INCOME",
        description_as_printed: "Synthetic simultaneous",
        source_id: "original",
      },
    ],
    account_snapshots: [
      {
        as_of_date: "2031-02-01",
        date_basis: "Synthetic dated observation",
        source_id: "original",
        components: [
          {
            category: "Synthetic cash",
            currency: "HKD",
            reported_balance: "9",
            reported_hkd_equivalent: "9",
          },
        ],
        reported_deposits_hkd: "9",
        reported_investments_hkd: "70",
        derived_combined_assets_hkd: "79",
        notes: ["Synthetic account retained"],
      },
    ],
    notes: ["Synthetic root context retained"],
    statement_details: { "2031-02": { unknown_period: true } },
    excel_status: { verified: false },
    extra_context: { preserved: "Synthetic metadata" },
  };
  const opening = [
    {
      symbol: {
        code: "EST",
        name: "Synthetic EST",
        currency: "HKD",
        market: "HK",
      },
      observation_date: "2031-01-01",
      quantity: "10",
      proxy_price: "10",
      price_source_date: "2031-01-01",
      price_source: "Synthetic opening source",
      estimation_basis: "Synthetic unknown historic price",
      actual_acquisition_date: null,
      source_id: "original",
    },
  ];
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  await page.getByLabel("Structured history JSON").setInputFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await page.getByLabel("Opening estimates JSON (optional)").setInputFiles({
    name: "synthetic-openings.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(opening)),
  });
  await page.getByLabel("Authorized source directories").fill(sourceRoot);
  await page
    .getByRole("button", { name: "Inspect input", exact: true })
    .click();
  for (const code of ["EST", "OVR", "ACT"])
    await page.getByLabel(`Market for ${code} HKD`).selectOption("HK");
  await page.getByLabel("Market for IPO USD").selectOption("US");
  await page.getByLabel("Snapshot reporting currency").selectOption("HKD");
  await page
    .getByLabel("Mapping evidence")
    .fill("Synthetic explicit market mapping");
  await page
    .getByRole("button", { name: "Preview intake", exact: true })
    .click();
  await page
    .getByLabel(
      "I reviewed mapping choices, missing fields and source availability",
    )
    .check();
  await page
    .getByRole("button", { name: "Import reviewed history", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("History imported");
  await rm(sourceRoot, { recursive: true });
  const sourceLink = page.getByRole("link", {
    name: "Download original.txt",
    exact: true,
  });
  const sourceId = await sourceLink.first().getAttribute("href");

  // Keep an economic correction and explicit user order distinct from original imported rows.
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const fact = page
    .getByRole("region", { name: "Historical facts" })
    .getByRole("article")
    .filter({ hasText: "SYN-EST-B" });
  await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact", exact: true });
  await edit.getByLabel("Net settlement", { exact: true }).fill("122");
  await edit.getByLabel("Change basis").fill("Synthetic correction retained");
  await edit
    .getByRole("button", { name: "Preview impact", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Impact preview" })
    .getByRole("button", { name: "Apply reviewed change", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Adjust order EST 2031-02-01", exact: true })
    .click();
  const order = page.getByRole("region", { name: "Adjust order", exact: true });
  // Explicitly retaining the imported order is still a user setting with its own basis.
  await order.getByLabel("Order basis").fill("Synthetic reviewed source order");
  await order
    .getByRole("button", { name: "Preview order impact", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Impact preview" })
    .getByRole("button", { name: "Apply reviewed change", exact: true })
    .click();

  await page
    .getByRole("button", { name: "Company actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record company action", exact: true })
    .click();
  await page
    .getByLabel("Affected security")
    .selectOption({ label: "ACT · Synthetic ACT" });
  await page
    .getByLabel("Original event details")
    .fill("Synthetic unsupported split");
  await page.getByLabel("Effective date", { exact: true }).fill("2031-02-02");
  await page
    .getByLabel("Original effective information")
    .fill("Synthetic date only");
  await page.getByLabel("Source evidence").fill("Synthetic company notice");
  await page
    .getByRole("button", { name: "Save company action", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("saved");

  await page
    .getByRole("button", { name: "Holdings & valuation", exact: true })
    .click();
  for (const [price, date] of [
    ["14", "2031-02-03"],
    ["99", "2031-02-04"],
  ]) {
    await page
      .getByRole("button", { name: "Record manual price", exact: true })
      .click();
    await page
      .getByLabel("Price security", { exact: true })
      .selectOption({ label: "EST · Synthetic EST" });
    await page.getByLabel("Manual unit price", { exact: true }).fill(price);
    await page.getByLabel("Valuation date", { exact: true }).fill(date);
    await page
      .getByLabel("Price source", { exact: true })
      .fill(`Synthetic price source ${price}`);
    await page
      .getByRole("button", { name: "Save price observation", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText(
      "Price observation saved",
    );
    if (price === "14") {
      await page
        .getByLabel("Selected price for EST", { exact: true })
        .selectOption({ index: 1 });
      await expect(page.getByRole("status")).toContainText(
        "Valuation basis saved",
      );
    }
  }
  const selectedId = await page
    .getByLabel("Selected price for EST", { exact: true })
    .inputValue();
  async function verify() {
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    const positions = page.getByRole("region", { name: "Current positions" });
    const est = positions.getByRole("row").filter({ hasText: "Synthetic EST" });
    await expect(est.getByRole("cell").nth(2)).toHaveText("5");
    await expect(est.getByRole("cell").nth(3)).toHaveText("61.00");
    for (const code of ["OVR", "ACT"])
      await expect(
        positions.getByRole("row").filter({ hasText: `Synthetic ${code}` }),
      ).toContainText("Suspended");
    const sale = page
      .getByRole("region", { name: "Sale results" })
      .getByRole("row")
      .filter({ hasText: "SYN-EST-S" });
    await expect(sale.getByRole("cell").nth(3)).toHaveText("161.00");
    await expect(sale.getByRole("cell").nth(4)).toHaveText("34.00");
    await expect(sale).toContainText("Estimated");
    await page.getByRole("button", { name: "USD", exact: true }).click();
    const ipo = positions.getByRole("row").filter({ hasText: "Synthetic IPO" });
    await expect(ipo.getByRole("cell").nth(2)).toHaveText("2");
    await expect(ipo.getByRole("cell").nth(3)).toHaveText("Unknown");
    await page.getByRole("button", { name: "HKD", exact: true }).click();
    await page
      .getByRole("button", { name: "Holdings & valuation", exact: true })
      .click();
    await expect(
      page.getByLabel("Selected price for EST", { exact: true }),
    ).toHaveValue(selectedId);
    const valued = page
      .getByRole("table", { name: "Valued holdings" })
      .getByRole("row")
      .filter({ hasText: "Synthetic EST" });
    await expect(valued).toContainText("70.00");
    await expect(valued).toContainText("9.00");
    await expect(valued).toContainText("2031-02-03");
    await expect(valued).toContainText("Synthetic price source 14");
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await expect(page.getByTestId("import-manifest")).toContainText(
      "Synthetic root context retained",
    );
    await expect(page.getByTestId("import-manifest")).toContainText(
      "Synthetic metadata",
    );
    await expect(page.getByTestId("import-records")).toContainText(
      "Synthetic TBC",
    );
    await expect(sourceLink.first()).toHaveAttribute("href", sourceId!);
    const pending = page.waitForEvent("download");
    await sourceLink.first().click();
    expect(await readFile((await (await pending).path())!)).toEqual(
      sourceBytes,
    );
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await fact
      .getByRole("button", { name: "Version history", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Fact versions" }),
    ).toContainText("Synthetic correction retained");
    await expect(
      page.getByRole("region", { name: "Fact versions" }),
    ).toContainText("120");
    await page
      .getByRole("button", { name: "Adjust order EST 2031-02-01", exact: true })
      .click();
    await expect(order).toContainText("SYN-EST-B");
    await expect(order).toContainText("SYN-EST-S");
    await page
      .getByRole("button", {
        name: "Order history EST 2031-02-01",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("region", { name: "Order versions" }),
    ).toContainText("Synthetic reviewed source order");
    await page
      .getByRole("button", { name: "Company actions", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Company action facts" }),
    ).toContainText("Synthetic company notice");
    await page
      .getByRole("button", { name: "Income & charges", exact: true })
      .click();
    await page
      .getByRole("button", { name: "View record SYN-INCOME", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Income or charge details" }),
    ).toContainText("Synthetic simultaneous");
    await page
      .getByRole("button", {
        name: "Statement & account snapshots",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "View statement 2031-02", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Statement snapshot details" }),
    ).toContainText("70");
    await page
      .getByRole("button", {
        name: "View account snapshot 2031-02-01",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("region", { name: "Account snapshot details" }),
    ).toContainText("Synthetic account retained");
  }
  await verify();
  const bytes = await backup(page);
  await journal.stop();
  for (const name of await readdir(journal.dataDir))
    await rm(join(journal.dataDir, name), { recursive: true, force: true });
  await journal.start();
  await page.reload();
  await preview(page, bytes);
  await expect(
    page.getByRole("region", { name: "Replacement preview" }),
  ).toContainText("Company actions: 1");
  await expect(
    page.getByRole("region", { name: "Replacement preview" }),
  ).toContainText("Price observations: 2");
  await confirm(page);
  await journal.restart();
  await page.reload();
  await verify();
  await page.screenshot({
    path: info.outputPath("all-facts-restored.png"),
    fullPage: true,
  });
});

test("a valid archive recovers a journal with missing current screenshots and labels the retained snapshot incomplete", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "100", "SYN-B");
  await execution(page, "sell", "4", "55", "SYN-S");
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
  const card = page.getByRole("article", { name: "Review SYN-B", exact: true });
  await card.getByRole("button", { name: "Edit review" }).click();
  await page.getByLabel("Review notes").fill("Synthetic recovered note");
  await page
    .getByLabel("Screenshot")
    .setInputFiles({ name: "recover.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(card).toContainText("Synthetic recovered note");
  const bytes = await backup(page);
  for (const name of await readdir(join(journal.dataDir, "files")))
    await rm(join(journal.dataDir, "files", name));
  const orphan = Buffer.from("SYNTHETIC unreferenced private bytes");
  await writeFile(join(journal.dataDir, "files", "synthetic-orphan"), orphan);
  await preview(page, bytes);
  await expect(
    page.getByRole("region", { name: "Replacement preview" }),
  ).toContainText("Current journal is damaged or incomplete");
  await confirm(page);
  await expect(page.getByRole("status")).toContainText(
    "Incomplete recovery snapshot",
  );
  const message = (await page.getByRole("status").textContent())!;
  const safety = message.match(/Safety copy: (.*?)\. Keep/)![1];
  const manifest = JSON.parse(
    await readFile(join(safety, "recovery-manifest.json"), "utf8"),
  );
  expect(manifest.kind).toBe("incomplete_recovery_snapshot");
  expect(await readFile(join(safety, "files", "synthetic-orphan"))).toEqual(
    orphan,
  );
  expect(Object.values(manifest.state.references)).toContainEqual(
    expect.objectContaining({ state: "missing" }),
  );
  await assertResults(page);
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
  await expect(card).toContainText("Synthetic recovered note");
  const pending = page.waitForEvent("download");
  await card.getByRole("link", { name: "Download recover.png" }).click();
  expect(await readFile((await (await pending).path())!)).toEqual(png);
});

test("a valid archive recovers an unreadable current database after startup and retains its exact corrupt bytes", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await execution(page, "buy", "10", "100", "SYN-B");
  await execution(page, "sell", "4", "55", "SYN-S");
  const bytes = await backup(page);
  await journal.stop();
  const corrupt = Buffer.from("SYNTHETIC broken SQLite original bytes\n");
  await writeFile(join(journal.dataDir, "journal.sqlite3"), corrupt);
  await journal.start();
  await page.reload();
  await preview(page, bytes);
  await expect(
    page.getByRole("region", { name: "Replacement preview" }),
  ).toContainText("Current journal is damaged or incomplete");
  await confirm(page);
  await expect(page.getByRole("status")).toContainText(
    "Incomplete recovery snapshot",
  );
  const message = (await page.getByRole("status").textContent())!;
  const safety = message.match(/Safety copy: (.*?)\. Keep/)![1];
  expect(await readFile(join(safety, "journal.sqlite3"))).toEqual(corrupt);
  await assertResults(page);
  await journal.restart();
  await page.reload();
  await assertResults(page);
});
