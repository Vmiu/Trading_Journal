import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { test, expect } from "./fixtures";

// Parse the downloaded RFC 4180 bytes independently from the application writer.
function parseCsv(bytes: Buffer) {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && c === ",") {
      row.push(cell);
      cell = "";
    } else if (!quoted && c === "\n") {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  expect(quoted).toBe(false);
  const headers = rows.shift()!;
  return rows.map((r) => {
    expect(r).toHaveLength(headers.length);
    return Object.fromEntries(headers.map((h, i) => [h, r[i]]));
  });
}
async function download(page: Page, label: string, filename: string) {
  await expect(
    page.getByRole("button", { name: label, exact: true }),
  ).toBeVisible();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: label, exact: true }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(filename);
  return parseCsv(await readFile((await file.path())!));
}
async function execution(
  page: Page,
  side: "buy" | "sell",
  code: string,
  quantity: string,
  net: string,
  date: string,
  reference: string,
  fees = false,
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: false })
    .click();
  await page.getByLabel("Original symbol", { exact: true }).fill(code);
  await page
    .getByLabel("Original name", { exact: true })
    .fill(`Synthetic ${code}`);
  await page.getByLabel("Trade date", { exact: true }).fill(date);
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  await page.getByLabel("Execution price", { exact: true }).fill("10");
  await page
    .getByLabel(`Net settlement ${side === "buy" ? "outflow" : "inflow"}`)
    .fill(net);
  await page.getByLabel("Settlement date", { exact: true }).fill("2026-02-05");
  await page
    .getByLabel("Report period", { exact: false })
    .fill('Synthetic "period", not trade date');
  await page.getByLabel("Reference", { exact: true }).fill(reference);
  if (fees) {
    await page.getByLabel("Fee disclosure").selectOption("known");
    await page.getByLabel("Disclosed fee amount").fill("0");
    await page.getByLabel("Confirm all fees").check();
  }
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    side === "buy" ? "Buy saved" : "Sell saved",
  );
}
async function search(page: Page) {
  await page
    .getByRole("button", { name: "Symbols & search", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Search results", exact: true }),
  ).toBeVisible();
}

test("readable Execution and one-per-SELL downloads preserve exact facts and full-history FIFO under visible search filters", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(page, "buy", "00007", "10", "102", "2026-02-01", "SYN-B1");
  await execution(page, "buy", "00007", "10", "", "2026-02-02", "SYN-B2", true);
  await execution(page, "sell", "00007", "15", "195", "2026-02-03", "SYN-S1");
  await search(page);
  const facts = await download(
    page,
    "Download Execution CSV",
    "executions-HKD.csv",
  );
  expect(facts).toHaveLength(3);
  const derived = facts.find((r) => r.Reference === "SYN-B2")!;
  expect(derived).toMatchObject({
    "Original code": "00007",
    "Saved security name": "Synthetic 00007",
    Currency: "HKD",
    Quantity: "10",
    "Supplied net settlement": "",
    "Effective net settlement": "100.00",
    "Effective net settlement exact": "100",
    "Net settlement basis": "derived_total_fees",
    "Fee amount": "0.00",
    "Fees complete": "true",
    "Trade date": "2026-02-02",
    "Trade time": "",
    "Settlement date": "2026-02-05",
    "Report period": 'Synthetic "period", not trade date',
  });
  expect(derived["Execution ID"]).toMatch(/^[0-9a-f-]{36}$/);
  await page.getByLabel("From trade date", { exact: true }).fill("2026-02-03");
  await expect(
    page.getByRole("region", { name: "Search results", exact: true }),
  ).toContainText("1 execution");
  const filtered = await download(
    page,
    "Download Execution CSV",
    "executions-HKD.csv",
  );
  expect(filtered).toHaveLength(1);
  const sales = await download(
    page,
    "Download Sale Result CSV",
    "sale-results-HKD.csv",
  );
  expect(sales).toHaveLength(1);
  expect(sales[0]).toMatchObject({
    "Execution ID": filtered[0]["Execution ID"],
    Reference: "SYN-S1",
    Quantity: "15",
    "Net proceeds": "195.00",
    "Matched cost": "152.00",
    "Realized P&L": "43.00",
    "Result status": "Known",
    "FIFO match count": "2",
  });
  await page
    .getByRole("link", { name: "Open execution SYN-S1", exact: true })
    .click();
  const result = page.getByRole("region", { name: "Sale result", exact: true });
  await expect(result).toContainText("152.00");
  await expect(result).toContainText("43.00");
  await page.screenshot({
    path: info.outputPath("search-exports.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Search results", exact: true }),
  ).toContainText("0 executions");
  expect(
    await download(page, "Download Execution CSV", "executions-USD.csv"),
  ).toEqual([]);
});

async function valuation(page: Page) {
  await page
    .getByRole("button", { name: "Holdings & valuation", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Holdings valuation", exact: true }),
  ).toBeVisible();
}
async function price(
  page: Page,
  code: string,
  value: string,
  date: string,
  select = true,
) {
  await page
    .getByRole("button", { name: "Record manual price", exact: true })
    .click();
  await page
    .getByLabel("Price security", { exact: true })
    .selectOption({ label: `${code} · Synthetic ${code}` });
  await page.getByLabel("Manual unit price", { exact: true }).fill(value);
  await page.getByLabel("Valuation date", { exact: true }).fill(date);
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic chosen source");
  await page
    .getByRole("button", { name: "Save price observation", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Price observation saved",
  );
  if (select) {
    await page
      .getByLabel(`Selected price for ${code}`, { exact: true })
      .selectOption({ index: 1 });
    await expect(page.getByRole("status")).toContainText(
      "Valuation basis saved",
    );
  }
}

test("Position download matches partial valuation coverage, exact audit, chosen price, position date and separate currency after offline restart", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await execution(page, "buy", "00007", "10", "100", "2026-02-01", "SYN-VAL-A");
  await execution(page, "buy", "SYN-B", "5", "", "2026-02-01", "SYN-VAL-B");
  await execution(page, "buy", "SYN-C", "2", "50", "2026-02-02", "SYN-VAL-C");
  await valuation(page);
  await price(page, "00007", "12.12345678", "2026-03-01");
  await price(page, "00007", "99", "2026-04-01", false);
  await price(page, "SYN-B", "20", "2026-03-02");
  await expect(
    page.getByRole("region", { name: "Known market value", exact: true }),
  ).toContainText("HKD 221.23");
  await expect(
    page.getByRole("region", { name: "Unrealized P&L", exact: true }),
  ).toContainText("HKD 21.23");
  const rows = await download(
    page,
    "Download Position CSV",
    "positions-HKD.csv",
  );
  expect(rows).toHaveLength(3);
  expect(rows.find((r) => r["Original code"] === "00007")).toMatchObject({
    Currency: "HKD",
    Quantity: "10",
    "Remaining cost": "100.00",
    "Average unit cost": "10.0000",
    "Selected unit price": "12.1235",
    "Selected unit price exact": "12.12345678",
    "Price date": "2026-03-01",
    "Price source": "Synthetic chosen source",
    "Market value": "121.23",
    "Market value exact": "121.23456780",
    "Unrealized P&L": "21.23",
    "Relative cost return percent": "21.235",
    "Position cutoff": "All saved FIFO facts",
    "Known market value coverage": "2/3",
    "Complete remaining cost coverage": "2/3",
    "Unrealized P&L coverage": "1/3",
    "Valued price dates JSON": '["2026-03-01","2026-03-02"]',
  });
  expect(rows.find((r) => r["Original code"] === "SYN-B")).toMatchObject({
    "Cost status": "Unknown",
    "Remaining cost": "",
    "Unknown cost quantity": "5",
    "Market value": "100.00",
    "Unrealized P&L": "",
    "P&L unavailable reason": "Unknown remaining cost",
  });
  expect(rows.find((r) => r["Original code"] === "SYN-C")).toMatchObject({
    "Remaining cost": "50.00",
    "Market value": "",
    "Market value unavailable reason": "No selected price",
    "P&L unavailable reason": "No selected price",
  });
  await page.screenshot({
    path: info.outputPath("position-exports.png"),
    fullPage: true,
  });
  await page.getByLabel("Position as of", { exact: true }).fill("2026-02-01");
  await expect(
    page.getByRole("table", { name: "Valued holdings" }),
  ).not.toContainText("SYN-C");
  const cutoff = await download(
    page,
    "Download Position CSV",
    "positions-HKD.csv",
  );
  expect(cutoff).toHaveLength(2);
  expect(cutoff[0]["Position cutoff"]).toBe("2026-02-01");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === journal.url
      ? route.continue()
      : route.abort(),
  );
  await journal.restart();
  await page.reload();
  await valuation(page);
  const restarted = await download(
    page,
    "Download Position CSV",
    "positions-HKD.csv",
  );
  expect(
    restarted.find((r) => r["Original code"] === "00007")?.["Price date"],
  ).toBe("2026-03-01");
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await execution(page, "buy", "SYN-USD", "2", "30", "2026-02-01", "SYN-USD");
  await valuation(page);
  const usd = await download(
    page,
    "Download Position CSV",
    "positions-USD.csv",
  );
  expect(usd).toHaveLength(1);
  expect(usd[0]).toMatchObject({
    "Original code": "SYN-USD",
    Currency: "USD",
    "Remaining cost": "30.00",
    "Known market value coverage": "0/1",
  });
});

test("readable downloads distinguish zero, unknown, estimated and suspended results while retaining safe reversible original text and per-row printed names", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  const printed = '=SYNTHETIC("name"),\nsecond line';
  const exitPrinted = '@Synthetic "exit",\nsecond line';
  const trade = (
    security_id: string,
    description_as_printed: string,
    side: string,
    quantity: number,
    settlement_amount: string | null,
    reference: string,
    day: string,
  ) => ({
    statement_month: "2030-02",
    trade_date: `2030-01-${day}`,
    settlement_date: "2030-02-03",
    security_id,
    description_as_printed,
    currency: "HKD",
    side,
    quantity,
    unit_price: null,
    settlement_amount,
    reference,
    source_id: "",
  });
  const master = {
    sources: {},
    supplemental_sources: {},
    statements: [
      {
        month: "2030-02",
        start_date: null,
        end_date: null,
        hkd_per_usd: null,
        reported_portfolio_values: { HKD: "0" },
      },
    ],
    trades: [
      trade("00011", printed, "BUY", 2, "0", "=2+3", "01"),
      trade("00011", exitPrinted, "SELL", 1, "0", "'SYN-ZERO", "02"),
      trade(
        "SYN-UNKNOWN",
        "Synthetic SYN-UNKNOWN",
        "BUY",
        2,
        null,
        "SYN-UNKNOWN-B",
        "01",
      ),
      trade(
        "SYN-UNKNOWN",
        "Synthetic SYN-UNKNOWN",
        "SELL",
        1,
        "5",
        "SYN-UNKNOWN-S",
        "02",
      ),
      trade(
        "SYN-PAUSE",
        "Synthetic SYN-PAUSE",
        "BUY",
        2,
        "20",
        "SYN-PAUSE-B",
        "01",
      ),
      trade(
        "SYN-PAUSE",
        "Synthetic SYN-PAUSE",
        "SELL",
        3,
        "30",
        "SYN-PAUSE-S",
        "02",
      ),
      trade("SYN-EST", "Synthetic SYN-EST", "SELL", 1, "8", "SYN-EST-S", "02"),
    ],
    positions: [],
    income_and_charges: [],
    account_snapshots: [],
  };
  const openings = [
    {
      symbol: {
        code: "SYN-EST",
        name: "Synthetic SYN-EST",
        currency: "HKD",
        market: "HK",
      },
      observation_date: "2030-01-01",
      quantity: "2",
      proxy_price: "5",
      price_source_date: "2030-01-01",
      price_source: "Synthetic proxy",
      estimation_basis: "Synthetic unavailable purchase cost",
      actual_acquisition_date: null,
    },
  ];
  await page.getByLabel("Structured history JSON").setInputFiles({
    name: "synthetic-export.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(master)),
  });
  await page.getByLabel("Opening estimates JSON (optional)").setInputFiles({
    name: "synthetic-opening-export.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(openings)),
  });
  await page.getByRole("button", { name: "Inspect input" }).click();
  for (const code of ["00011", "SYN-UNKNOWN", "SYN-PAUSE", "SYN-EST"])
    await page.getByLabel(`Market for ${code} HKD`).selectOption("HK");
  await page.getByLabel("Snapshot reporting currency").selectOption("HKD");
  await page
    .getByLabel("Mapping evidence")
    .fill("Synthetic explicit identities, known-zero and unknown source facts");
  await page.getByRole("button", { name: "Preview intake" }).click();
  await page
    .getByLabel(
      "I reviewed mapping choices, missing fields and source availability",
    )
    .check();
  await page
    .getByRole("button", { name: "Import reviewed history", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("History imported");
  await search(page);
  const facts = await download(
    page,
    "Download Execution CSV",
    "executions-HKD.csv",
  );
  expect(facts).toHaveLength(7);
  const original = facts.find((r) => r.Reference === "'=2+3")!;
  expect(original).toMatchObject({
    "Original code": "00011",
    "Saved security name": "'" + printed,
    "Trade date": "2030-01-01",
    "Settlement date": "2030-02-03",
    "Report period": "2030-02",
    "Supplied net settlement": "0.00",
    "Execution price": "",
  });
  expect(JSON.parse(original["Escaped text columns"])).toEqual([
    "Saved security name",
    "Reference",
  ]);
  expect(JSON.parse(original["Original printed names JSON"])[0]).toMatchObject({
    name: printed,
    locator: "/trades/0",
  });
  expect(JSON.parse(original["Origin JSON"])).toMatchObject({
    source_order: 0,
    metadata: { section: "trades", ordinal: 0 },
  });
  const exit = facts.find((r) => r.Reference === "''SYN-ZERO")!;
  expect(JSON.parse(exit["Original printed names JSON"])[0]).toMatchObject({
    name: exitPrinted,
    locator: "/trades/1",
  });
  await page
    .getByRole("link", { name: "Open execution 'SYN-ZERO", exact: true })
    .click();
  const detail = page.getByRole("region", {
    name: "Execution detail",
    exact: true,
  });
  await expect(detail).toContainText('@Synthetic "exit",');
  await expect(
    detail.getByRole("region", { name: "Sale result", exact: true }),
  ).toContainText("Realized P&L 0.00");
  const sales = await download(
    page,
    "Download Sale Result CSV",
    "sale-results-HKD.csv",
  );
  expect(sales).toHaveLength(4);
  expect(sales.find((r) => r.Reference === "''SYN-ZERO")).toMatchObject({
    "Result status": "Known",
    "Matched cost": "0.00",
    "Realized P&L": "0.00",
    "Relative cost return percent": "",
    "Return unavailable reason": "Zero cost denominator",
  });
  expect(sales.find((r) => r.Reference === "SYN-UNKNOWN-S")).toMatchObject({
    "Result status": "Unknown",
    "Net proceeds": "5.00",
    "Matched cost": "",
    "Realized P&L": "",
    "Exclusion reason": "unknown matched cost",
  });
  expect(sales.find((r) => r.Reference === "SYN-EST-S")).toMatchObject({
    "Result status": "Estimated",
    Estimated: "true",
    "Matched cost": "5.00",
    "Realized P&L": "3.00",
  });
  expect(sales.find((r) => r.Reference === "SYN-PAUSE-S")).toMatchObject({
    "Result status": "Suspended",
    "Supplied net settlement": "30.00",
    "Net proceeds": "",
    "Matched cost": "",
    "Realized P&L": "",
    "FIFO match count": "0",
  });
  await page
    .getByLabel("Exclude whole estimated Sale Results from download")
    .check();
  expect(
    await download(page, "Download Sale Result CSV", "sale-results-HKD.csv"),
  ).toHaveLength(3);
  await page
    .getByRole("link", { name: "Open execution SYN-PAUSE-S", exact: true })
    .click();
  await expect(
    detail.getByRole("region", { name: "Sale result", exact: true }),
  ).toContainText("Suspended");
  await page.screenshot({
    path: info.outputPath("sale-reliability-exports.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "Open execution SYN-UNKNOWN-S", exact: true })
    .click();
  await expect(
    detail.getByRole("region", { name: "Sale result", exact: true }),
  ).toContainText("unknown matched cost");
  await page
    .getByRole("link", { name: "Open execution SYN-EST-S", exact: true })
    .click();
  await expect(
    detail.getByRole("region", { name: "Sale result", exact: true }),
  ).toContainText("Estimated");
  await expect(
    detail.getByRole("region", { name: "Sale result", exact: true }),
  ).toContainText("Matched cost 5.00");
  await valuation(page);
  await page
    .getByRole("button", { name: "Record manual price", exact: true })
    .click();
  await page
    .getByLabel("Price security", { exact: true })
    .selectOption({ index: 1 });
  await page.getByLabel("Manual unit price", { exact: true }).fill("0");
  await page.getByLabel("Valuation date", { exact: true }).fill("2030-03-01");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic zero observation");
  await page
    .getByRole("button", { name: "Save price observation", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Price observation saved",
  );
  await page
    .getByLabel("Selected price for 00011", { exact: true })
    .selectOption({ index: 1 });
  await expect(page.getByRole("status")).toContainText("Valuation basis saved");
  await expect(
    page.getByRole("region", { name: "Known market value", exact: true }),
  ).toContainText("HKD 0.00");
  const positions = await download(
    page,
    "Download Position CSV",
    "positions-HKD.csv",
  );
  expect(positions).toHaveLength(4);
  expect(positions.find((r) => r["Original code"] === "00011")).toMatchObject({
    "Cost status": "Known",
    "Remaining cost": "0.00",
    Quantity: "1",
    "Selected unit price": "0.0000",
    "Market value": "0.00",
    "Unrealized P&L": "0.00",
    "Relative cost return percent": "",
    "Return unavailable reason": "Zero cost denominator",
    "Weight unavailable reason": "Zero valued-portion denominator",
  });
  expect(
    positions.find((r) => r["Original code"] === "SYN-UNKNOWN"),
  ).toMatchObject({
    "Cost status": "Unknown",
    "Remaining cost": "",
    Quantity: "1",
  });
  expect(positions.find((r) => r["Original code"] === "SYN-EST")).toMatchObject(
    {
      "Cost status": "Estimated",
      "Remaining cost": "5.00",
      Quantity: "1",
      Estimated: "true",
    },
  );
  expect(
    positions.find((r) => r["Original code"] === "SYN-PAUSE"),
  ).toMatchObject({
    "Cost status": "Suspended",
    "Remaining cost": "",
    Quantity: "",
    "Market value": "",
  });
  expect(
    positions.find((r) => r["Original code"] === "SYN-PAUSE")?.[
      "Market value unavailable reason"
    ],
  ).toContain("Quantity suspended:");
  await expect(
    page.getByRole("table", { name: "Valued holdings" }),
  ).toContainText("Quantity suspended");
  await page.getByLabel("Position as of", { exact: true }).fill("2030-01-01");
  await expect(
    page.getByRole("table", { name: "Valued holdings" }),
  ).not.toContainText("Quantity suspended");
  const earlier = await download(
    page,
    "Download Position CSV",
    "positions-HKD.csv",
  );
  expect(earlier.find((r) => r["Original code"] === "SYN-PAUSE")).toMatchObject(
    {
      "Cost status": "Known",
      Quantity: "2",
      "Remaining cost": "20.00",
      "Position cutoff": "2030-01-01",
    },
  );
});
