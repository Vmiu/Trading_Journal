import { test, expect } from "./fixtures";
import { mkdtemp, writeFile, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Entirely invented source records and bytes. Expected quantities/money are hand worked.
const synthetic = (root: string) => ({
  sources: {
    main: join(root, "first.txt"),
    second: join(root, "second.txt"),
    missing: join(root, "absent.png"),
  },
  supplemental_sources: { main: [join(root, "extra.txt")] },
  statements: [
    {
      month: "2031-02",
      start_date: null,
      end_date: null,
      hkd_per_usd: null,
      reported_portfolio_values: { HKD: "0" },
      charges_income_page_supplied: false,
    },
  ],
  trades: [
    {
      statement_month: "2031-02",
      trade_date: "2031-02-01",
      settlement_date: "2031-02-03",
      security_id: "00007",
      description_as_printed: "Synthetic Printed A",
      currency: "HKD",
      side: "BUY",
      quantity: 10,
      unit_price: "10",
      settlement_amount: "102",
      reference: "SYN-B",
      source_id: "main + second",
    },
    {
      statement_month: "2031-02",
      trade_date: "2031-02-02",
      settlement_date: "2031-02-04",
      security_id: "00007",
      description_as_printed: "Synthetic Printed B",
      currency: "HKD",
      side: "SELL",
      quantity: 4,
      unit_price: "12",
      settlement_amount: "47",
      reference: "SYN-S",
      source_id: "main",
      original_settlement_as_printed: "TBC",
    },
    {
      statement_month: "2031-02",
      trade_date: "2031-02-02",
      settlement_date: null,
      security_id: "SYNIPO",
      description_as_printed: "Synthetic Unknown IPO",
      currency: "USD",
      side: "IPO",
      quantity: 2,
      unit_price: null,
      settlement_amount: null,
      reference: "",
      source_id: "missing",
    },
  ],
  positions: [
    {
      statement_month: "2031-02",
      security_id: "00007",
      description_as_printed: "Synthetic Statement Name",
      currency: "HKD",
      opening_quantity: 0,
      closing_quantity: 6,
      market_unit_price: null,
      reported_market_value: null,
      source_id: "main",
    },
  ],
  income_and_charges: [
    {
      statement_month: "2031-02",
      date: "2031-02-02",
      category: "Cash dividend",
      currency: "HKD",
      income_amount: "3",
      charge_amount: "0",
      reference: "SYN-I",
      description_as_printed: "Synthetic Dual",
      income_description_as_printed: "Income original",
      charge_description_as_printed: "Charge original",
      source_id: "main",
      continuation_source_id: "second",
    },
  ],
  account_snapshots: [
    {
      as_of_date: "2031-02-05",
      date_basis: "Synthetic observation",
      source_id: "second",
      components: [
        {
          category: "Synthetic Cash",
          currency: "HKD",
          reported_balance: "-2",
          reported_hkd_equivalent: "-2",
        },
      ],
      reported_deposits_hkd: "-2",
      reported_investments_hkd: "12",
      derived_combined_assets_hkd: "10",
      notes: ["Separate reported subtotals"],
    },
  ],
  notes: ["Synthetic root context"],
  statement_details: {
    "2031-02": {
      notes: ["Missing page is not zero activity"],
      validation: { verified: true },
    },
  },
  excel_status: { verified: true },
  extra_context: { retained: true },
});

async function load(
  page: import("@playwright/test").Page,
  root: string,
  data = synthetic(root),
  openings?: unknown[],
) {
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  await page.getByLabel("Structured history JSON").setInputFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  if (openings)
    await page.getByLabel("Opening estimates JSON (optional)").setInputFiles({
      name: "synthetic-openings.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(openings)),
    });
  await page.getByLabel("Authorized source directories").fill(root);
  await page.getByRole("button", { name: "Inspect input" }).click();
  await page.getByLabel("Market for 00007 HKD").selectOption("HK");
  await page.getByLabel("Market for SYNIPO USD").selectOption("US");
  await page.getByLabel("Snapshot reporting currency").selectOption("HKD");
  await page
    .getByLabel("Mapping evidence")
    .fill(
      "Synthetic supplied profile: HKD security in HK and USD security in US. Reporting HKD.",
    );
}

test("structured intake preserves facts, gaps and durable composite sources after restart", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-import-"));
  try {
    await writeFile(join(root, "first.txt"), "SYNTHETIC original one");
    await writeFile(join(root, "second.txt"), "SYNTHETIC original two");
    await writeFile(join(root, "extra.txt"), "SYNTHETIC supplementary");
    await page.goto(journal.url);
    await load(page, root);
    await page.getByRole("button", { name: "Preview intake" }).click();
    await expect(page.getByTestId("import-preview")).toContainText(
      "Securities events: 3",
    );
    await expect(page.getByTestId("import-preview")).toContainText("BUY: 1");
    await expect(page.getByTestId("import-preview")).toContainText("SELL: 1");
    await expect(page.getByTestId("import-preview")).toContainText("IPO: 1");
    await expect(page.getByTestId("import-preview")).toContainText(
      "Statement positions: 1",
    );
    await expect(page.getByTestId("import-preview")).toContainText(
      "unavailable",
    );
    await page
      .getByLabel(
        "I reviewed mapping choices, missing fields and source availability",
      )
      .check();
    await page
      .getByRole("button", { name: "Import reviewed history", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("History imported");
    await expect(page.getByTestId("import-records")).toContainText(
      "Synthetic Printed B",
    );
    await expect(page.getByTestId("import-records")).toContainText(
      "original_settlement_as_printed",
    );
    await expect(page.getByTestId("import-records")).toContainText("TBC");
    await expect(page.getByTestId("import-records")).toContainText(
      "continuation",
    );
    await expect(page.getByTestId("import-records")).toContainText(
      "charge_amount",
    );
    await expect(page.getByTestId("import-records")).toContainText('"0"');
    await expect(page.getByTestId("import-manifest")).toContainText(
      "derived_combined_assets_hkd",
    );
    await expect(page.getByTestId("import-manifest")).toContainText(
      "Synthetic root context",
    );
    await page.screenshot({
      path: info.outputPath("import-detail.png"),
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Printed A" }),
    ).toContainText("00007");
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Printed A" }),
    ).toContainText("61.20");
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Printed A" }),
    ).toContainText("6");
    await expect(
      page.getByRole("region", { name: "Sale results" }),
    ).toContainText("6.20");
    await rm(root, { recursive: true, force: true });
    await journal.restart();
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === journal.url
        ? route.continue()
        : route.abort(),
    );
    await page.reload();
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download first.txt" }).click();
    const artifact = await download;
    const stream = await artifact.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString()).toBe("SYNTHETIC original one");
    await expect(page.getByTestId("import-records")).toContainText("SYN-B");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("failed durable storage commits no facts and the retained reviewed input can be retried", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-import-failure-"));
  try {
    await writeFile(join(root, "first.txt"), "SYNTHETIC file");
    await page.goto(journal.url);
    await load(page, root);
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await expect(page.getByTestId("import-preview")).toBeVisible();
    await writeFile(
      join(journal.dataDir, "sources"),
      "Synthetic blocking file, not a directory",
    );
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
    await expect(page.getByTestId("import-preview")).toBeVisible();
    // Public query in a second browser tab verifies no partial facts/symbol-dependent results.
    const other = await page.context().newPage();
    await other.goto(journal.url);
    await expect(other.getByText("No executions in HKD yet.")).toBeVisible();
    await other
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await expect(
      other.getByRole("heading", { name: "Saved intake" }),
    ).toHaveCount(0);
    await other.close();
    await unlink(join(journal.dataDir, "sources"));
    await page
      .getByRole("button", { name: "Import reviewed history", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("History imported");
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Printed A" }),
    ).toContainText("61.20");
    // Simulated external loss of only this disposable journal's source volume.
    await rm(join(journal.dataDir, "sources"), {
      recursive: true,
      force: true,
    });
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await expect(
      page
        .getByText(
          "Stored source missing; original import metadata retained.",
          { exact: false },
        )
        .first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Download first.txt" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("import-records")).toContainText("SYN-B");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("two separate opening estimates and IPO preserve cross-type original order and estimated FIFO", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-opening-import-"));
  try {
    const data = synthetic(root);
    data.trades = [
      {
        ...data.trades[0],
        settlement_date: "2031-02-03",
        unit_price: "10",
        side: "IPO",
        quantity: 2,
        settlement_amount: "20",
        reference: "SYN-ORDER-IPO",
      },
      {
        ...data.trades[0],
        settlement_date: "2031-02-03",
        unit_price: "10",
        side: "SELL",
        quantity: 3,
        settlement_amount: "30",
        reference: "SYN-ORDER-SELL",
      },
      {
        ...data.trades[0],
        settlement_date: "2031-02-03",
        unit_price: "10",
        side: "BUY",
        quantity: 1,
        settlement_amount: "12",
        reference: "SYN-ORDER-BUY",
      },
    ];
    const openings = [
      {
        symbol: {
          code: "00007",
          name: "Synthetic Printed A",
          currency: "HKD",
          market: "HK",
        },
        observation_date: "2031-01-01",
        quantity: "2",
        proxy_price: "5",
        price_source_date: "2031-01-01",
        price_source: "Synthetic independent original",
        estimation_basis: "Synthetic missing historical purchase cost",
        actual_acquisition_date: null,
        source_id: "second",
      },
      {
        symbol: {
          code: "SYNIPO",
          name: "Synthetic Unknown IPO",
          currency: "USD",
          market: "US",
        },
        observation_date: "2031-01-01",
        quantity: "1",
        proxy_price: "3",
        price_source_date: "2031-01-01",
        price_source: "Synthetic independent original",
        estimation_basis: "Synthetic missing historical purchase cost",
        actual_acquisition_date: null,
        source_id: "missing",
      },
    ];
    await page.goto(journal.url);
    await load(page, root, data, openings);
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await expect(page.getByTestId("import-preview")).toContainText(
      "Opening estimates (separate): 2",
    );
    await expect(page.getByTestId("import-preview")).toContainText(
      "Securities events: 3",
    );
    await page
      .getByLabel(
        "I reviewed mapping choices, missing fields and source availability",
      )
      .check();
    await page
      .getByRole("button", { name: "Import reviewed history", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("History imported");
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    const pos = page
      .getByRole("row")
      .filter({ hasText: "Synthetic Printed A" });
    await expect(pos.getByRole("cell").nth(2)).toHaveText("2");
    await expect(pos.getByRole("cell").nth(3)).toHaveText("22.00");
    const sales = page.getByRole("region", { name: "Sale results" });
    await expect(sales).toContainText("20.00");
    await expect(sales).toContainText("10.00");
    await expect(sales).toContainText("Estimated");
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    await page
      .getByText("Original source / entry order", { exact: true })
      .last()
      .click();
    const order = page
      .getByRole("list", { name: "Original source / entry order" })
      .filter({ hasText: "SYN-ORDER-IPO" });
    await expect(order.getByRole("listitem").nth(0)).toContainText("IPO");
    await expect(order.getByRole("listitem").nth(1)).toContainText(
      "SYN-ORDER-SELL",
    );
    await expect(order.getByRole("listitem").nth(2)).toContainText(
      "SYN-ORDER-BUY",
    );
    await page
      .getByRole("article")
      .filter({ hasText: "SYN-ORDER-SELL" })
      .getByRole("button", { name: "Version history", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Fact versions" }),
    ).toContainText("Structured intake");
    await page.screenshot({ path: info.outputPath("import-order.png") });
    await page
      .getByRole("group", { name: "Display currency" })
      .getByRole("button", { name: "USD", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Unknown IPO" }),
    ).toContainText("3.00");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("late invalid rows and changed source preview leave no partial intake; unauthorized paths remain unavailable", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-import-review-"));
  const outside = await mkdtemp(join(tmpdir(), "synthetic-outside-"));
  try {
    await writeFile(join(root, "first.txt"), "SYNTHETIC before preview");
    await writeFile(
      join(outside, "outside.txt"),
      "SYNTHETIC outside authorized root",
    );
    const invalid = synthetic(root);
    invalid.account_snapshots[0].components[0].reported_balance = "invalid";
    await page.goto(journal.url);
    await load(page, root, invalid);
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Structured input validation failed",
    );
    const other = await page.context().newPage();
    await other.goto(journal.url);
    await expect(other.getByText("No executions in HKD yet.")).toBeVisible();
    await other.close();
    const valid = synthetic(root);
    valid.sources.missing = join(
      root,
      "..",
      outside.split("/").pop()!,
      "outside.txt",
    );
    await load(page, root, valid);
    await page
      .getByRole("button", { name: "Preview intake", exact: true })
      .click();
    await expect(page.getByTestId("import-preview")).toContainText(
      "Original not in an authorized source directory.",
    );
    await writeFile(join(root, "first.txt"), "SYNTHETIC changed after review");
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
    await page
      .getByLabel(
        "I reviewed mapping choices, missing fields and source availability",
      )
      .check();
    await page
      .getByRole("button", { name: "Import reviewed history", exact: true })
      .click();
    await expect(page.getByRole("status")).toContainText("History imported");
    await expect(
      page.getByRole("link", { name: "Download outside.txt" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("import-records")).toContainText("SYN-S");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("imported oversell stays a saved fact with authoritative suspension and IPO remains unknown in its own currency", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-import-suspension-"));
  try {
    const data = synthetic(root);
    data.trades[1].quantity = 11;
    await page.goto(journal.url);
    await load(page, root, data);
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
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Sale results" }),
    ).toContainText("Suspended");
    await expect(
      page.getByRole("row").filter({ hasText: "SYN-S" }).first(),
    ).toContainText("11");
    await expect(
      page.getByRole("row").filter({ hasText: "Synthetic Printed A" }),
    ).toContainText("Suspended");
    await page
      .getByRole("group", { name: "Display currency" })
      .getByRole("button", { name: "USD", exact: true })
      .click();
    const ipo = page
      .getByRole("row")
      .filter({ hasText: "Synthetic Unknown IPO" });
    await expect(ipo.getByRole("cell").nth(2)).toHaveText("2");
    await expect(ipo.getByRole("cell").nth(3)).toHaveText("Unknown");
    await page.screenshot({ path: info.outputPath("import-unknown-usd.png") });
    await page
      .getByRole("button", { name: "Historical intake", exact: true })
      .click();
    await expect(page.getByTestId("import-records")).toContainText(
      '"settlement_amount": null',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("initial and repeated historical intake reject IPO dates after quantity availability without saving partial facts", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-ipo-chronology-"));
  try {
    await page.goto(journal.url);
    const data = synthetic(root);
    const invalid = {
      ...data,
      trades: data.trades.map((row) =>
        row.side === "IPO"
          ? { ...row, actual_acquisition_date: "2031-03-01" }
          : row,
      ),
    };
    await load(page, root, invalid);
    await page.getByRole("button", { name: "Preview intake" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Actual acquisition date must be on or before the IPO date",
    );
    await page
      .getByRole("button", { name: "IPO records", exact: true })
      .click();
    await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
      "No IPO allocations",
    );
    const valid = {
      ...data,
      trades: data.trades.map((row) =>
        row.side === "IPO"
          ? { ...row, actual_acquisition_date: "2031-02-02" }
          : row,
      ),
    };
    await load(page, root, valid);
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
    await page.reload();
    await load(page, root, invalid);
    await page.getByRole("button", { name: "Preview intake" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Actual acquisition date must be on or before the IPO date",
    );
    await page.getByRole("button", { name: "USD", exact: true }).click();
    await page
      .getByRole("button", { name: "IPO records", exact: true })
      .click();
    await expect(page.getByRole("region", { name: "IPO facts" })).toContainText(
      "2031-02-02",
    );
    await expect(
      page.getByRole("region", { name: "IPO facts" }),
    ).not.toContainText("2031-03-01");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
