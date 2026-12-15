import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

// Disposable independently specified expectations. No values are copied from app responses.
const baseline = () => ({
  format: "independent-controls-v1",
  source: "Synthetic hand worksheet",
  version: "literal-v1",
  method: "Hand worked from invented source facts",
  precision: 2,
  counts: {
    statements: 0,
    events: 0,
    BUY: 0,
    SELL: 0,
    IPO: 0,
    statement_holdings: 0,
    income_charges: 0,
    account_snapshots: 0,
    opening_proxies: 0,
  },
  money: {} as Record<string, unknown>,
  sources: {} as Record<string, unknown>,
  boundary: {} as Record<string, unknown>,
});
async function upload(page: Page, value: unknown) {
  await page.getByLabel("Independent baseline JSON").setInputFiles({
    name: "synthetic-controls.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await page
    .getByRole("button", { name: "Save independent baseline", exact: true })
    .click();
}

test("independent baseline review and freeze is separate from intake and never silently approved", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  await upload(page, {
    ...baseline(),
    human_review: { reviewer: "Untrusted imported approval flag" },
    freeze: { status: "frozen" },
  });
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Synthetic hand worksheet",
  );
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Not reviewed / not frozen",
  );
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Original uploaded bytes SHA-256",
  );
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Canonical document SHA-256",
  );
  await page
    .getByRole("button", { name: "Compare current journal", exact: true })
    .click();
  await expect(page.getByTestId("comparison-detail")).toContainText(
    "Independent baseline requires explicit human review and freeze",
  );
  await expect(
    page.getByRole("button", { name: "Sign off comparison", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Reviewer name").fill("Synthetic fixture reviewer");
  await page
    .getByLabel("Review evidence and basis")
    .fill("Reviewed disposable literal synthetic fixture only.");
  await page
    .getByLabel(
      "I personally reviewed these independent expected values and freeze this baseline",
    )
    .check();
  await page
    .getByRole("button", { name: "Record review and freeze", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Reviewed and frozen",
  );
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Synthetic fixture reviewer",
  );
  await expect(page.getByTestId("comparison-detail")).toContainText("Stale");
});

test("four layers expose literal count and money differences and missing evidence blocks acceptance", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page.getByRole("button", { name: "Record buy", exact: true }).click();
  await page.getByLabel("Original symbol").fill("SYN");
  await page.getByLabel("Trade date", { exact: true }).fill("2031-01-01");
  await page.getByLabel("Original name").fill("Synthetic independent control");
  await page.getByLabel("Quantity", { exact: true }).fill("10");
  await page.getByLabel("Net settlement outflow").fill("100");
  await page.getByRole("button", { name: "Save buy", exact: true }).click();
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  const b = baseline();
  b.counts.events = 2;
  b.counts.BUY = 1;
  b.money = { "HKD.buy_outlay.total": "101" };
  await upload(page, b);
  await page
    .getByRole("button", { name: "Compare current journal", exact: true })
    .click();
  await expect(page.getByTestId("layer-counts")).toContainText("events");
  await expect(page.getByTestId("control-counts-events")).toContainText("2");
  await expect(page.getByTestId("control-counts-events")).toContainText("1");
  await expect(page.getByTestId("control-counts-events")).toContainText(
    "Different",
  );
  await expect(
    page.getByTestId("control-money-HKD.buy_outlay.total"),
  ).toContainText("101");
  await expect(
    page.getByTestId("control-money-HKD.buy_outlay.total"),
  ).toContainText("100");
  await expect(page.getByTestId("layer-sources")).toContainText(
    "Missing independent source review",
  );
  await expect(page.getByTestId("layer-boundary")).toContainText("PREMERGE");
  await expect(
    page.getByRole("button", { name: "Sign off comparison", exact: true }),
  ).toBeDisabled();
});

import {
  mkdtemp,
  writeFile,
  rm,
  readdir,
  readFile,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
const emptyCash = { total: null, known: null, unknown_count: 0, count: 0 };
function independentCash() {
  const m: Record<string, unknown> = {};
  for (const currency of ["HKD", "USD"])
    for (const field of [
      "buy_outlay",
      "sell_proceeds",
      "income_amount",
      "charge_amount",
    ])
      for (const [key, value] of Object.entries(emptyCash))
        m[`${currency}.${field}.${key}`] = value;
  return m;
}
// Literal expected outcomes from independently specified disposable boundary scenarios.
// These report-upload fixtures verify reconciliation gates; the reconciler does not rerun probes.
const independentBoundaryExpectations: Record<string, unknown> = {
  settlement_enrichment: {
    events: 1,
    quantity: "10",
    remaining_cost: "100",
    trade_date: "2031-01-30",
    settlement_date: "2031-02-03",
    report_periods: ["2031-01", "2031-02"],
  },
  repeat_idempotence: {
    events_before: 1,
    events_after: 1,
    quantity_before: "10",
    quantity_after: "10",
    realized_before: null,
    realized_after: null,
  },
  conflict_resolution: {
    events: 1,
    net_settlement: "101",
    decision: "keep-current",
    source_observations: 2,
  },
  distinct_references: {
    events: 2,
    references: ["SYN-D1", "SYN-D2"],
    quantity: "8",
  },
  date_independence: {
    trade_date: "2031-01-30",
    settlement_date: "2031-02-03",
    report_period: "2031-02",
  },
  unknown_ipo: { quantity: "2", cost: null, realized_pnl: null },
  order_assumption: {
    original: "Order assumed",
    reviewed: "User specified order",
    matched_cost: "100",
  },
  opening_proxy: {
    proxy_count: 2,
    true_event_count: 3,
    known_buy_preserved: true,
    estimated_sales: 1,
  },
  account_snapshot: {
    as_of: "2031-01-15",
    currency: "HKD",
    cash: "0",
    historical_cash: null,
  },
};
async function syntheticIntake(
  page: Page,
  journal: { url: string },
  root: string,
  netSettlement = "100",
) {
  await writeFile(
    join(root, "source.txt"),
    "SYNTHETIC independent source bytes",
  );
  const input = {
    sources: { main: join(root, "source.txt") },
    statements: [{ month: "2031-01" }],
    trades: [
      {
        statement_month: "2031-01",
        trade_date: "2031-01-01",
        settlement_date: null,
        security_id: "SYN",
        description_as_printed: "Synthetic Controls",
        currency: "HKD",
        side: "BUY",
        quantity: 10,
        unit_price: "10",
        settlement_amount: netSettlement,
        reference: "SYN-B",
        source_id: "main",
      },
    ],
    positions: [],
    income_and_charges: [],
    account_snapshots: [],
  };
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Historical intake", exact: true })
    .click();
  await page.getByLabel("Structured history JSON").setInputFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(input)),
  });
  await page.getByLabel("Authorized source directories").fill(root);
  await page
    .getByRole("button", { name: "Inspect input", exact: true })
    .click();
  await page.getByLabel("Market for SYN HKD").selectOption("HK");
  await page.getByLabel("Snapshot reporting currency").selectOption("HKD");
  await page
    .getByLabel("Mapping evidence")
    .fill("Independent synthetic profile");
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
}
function matchedBaseline() {
  const b = baseline();
  b.counts.events = 1;
  b.counts.BUY = 1;
  b.counts.statements = 1;
  const m = independentCash();
  for (const [k, v] of Object.entries({
    total: "100",
    known: "100",
    unknown_count: 0,
    count: 1,
  }))
    m["HKD.buy_outlay." + k] = v;
  for (const [k, v] of Object.entries({
    quantity: "10",
    remaining_cost: "100",
    known_remaining_cost: "100",
    unknown_cost_quantity: "0",
    realized_pnl: null,
    known_realized_pnl: null,
    sale_count: 0,
    estimated_sale_count: 0,
    unknown_sale_count: 0,
    unknown_acquisition_count: 0,
    estimated_acquisition_count: 0,
    estimated_remaining: false,
    suspended: false,
  }))
    m["HKD.HK.SYN." + k] = v;
  b.money = m;
  b.sources = {
    observations: 2,
    raw_versions: 2,
    completed_versions: 2,
    manual_correction_count: 0,
    order_assumptions: [],
    associations: 4,
    documents: 2,
    available_documents: 2,
    fact_associations: [
      {
        section: "trades",
        ordinal: 0,
        reference: "SYN-B",
        source_keys: ["master-context:@master", "primary:main"],
        raw_settlement_date: null,
        raw_original_settlement: null,
        report_period: "2031-01",
      },
      {
        section: "statements",
        ordinal: 0,
        reference: null,
        source_keys: ["master-context:@master", "related-month-row:main"],
        raw_settlement_date: null,
        raw_original_settlement: null,
        report_period: "2031-01",
      },
    ],
    corrections: [],
    conflict_decisions: [],
    completed_facts: [
      {
        kind: "EXECUTION",
        reference: "SYN-B",
        revision_count: 1,
        trade_date: "2031-01-01",
        settlement_date: null,
        report_period: "2031-01",
      },
      {
        kind: "STATEMENT",
        reference: null,
        revision_count: 1,
        trade_date: null,
        settlement_date: null,
        report_period: "2031-01",
      },
    ],
  };
  b.boundary = Object.fromEntries(
    Object.entries(independentBoundaryExpectations).map(
      ([category, expected]) => [category, { category, expected }],
    ),
  );
  return b;
}
async function freeze(page: Page) {
  await page.getByLabel("Reviewer name").fill("Synthetic human");
  await page
    .getByLabel("Review evidence and basis")
    .fill("Review of disposable literal independent controls");
  await page
    .getByLabel(
      "I personally reviewed these independent expected values and freeze this baseline",
    )
    .check();
  await page
    .getByRole("button", { name: "Record review and freeze", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Reviewed and frozen",
  );
}
async function evidence(
  page: Page,
  adjust?: (report: {
    source_review: {
      basis: string;
      source_evidence: {
        source_key: string;
        sha256: string;
        locator: string;
      }[];
    };
    cases: Record<
      string,
      {
        observed: unknown;
        premerge: boolean;
        input_sha256: string[];
        evidence: string;
        execution_context: string;
      }
    >;
  }) => void,
) {
  // Separately supplied literal observations; never populated from the expected document or app calculations.
  const observed: Record<string, unknown> = {
    settlement_enrichment: {
      events: 1,
      quantity: "10",
      remaining_cost: "100",
      trade_date: "2031-01-30",
      settlement_date: "2031-02-03",
      report_periods: ["2031-01", "2031-02"],
    },
    repeat_idempotence: {
      events_before: 1,
      events_after: 1,
      quantity_before: "10",
      quantity_after: "10",
      realized_before: null,
      realized_after: null,
    },
    conflict_resolution: {
      events: 1,
      net_settlement: "101",
      decision: "keep-current",
      source_observations: 2,
    },
    distinct_references: {
      events: 2,
      references: ["SYN-D1", "SYN-D2"],
      quantity: "8",
    },
    date_independence: {
      trade_date: "2031-01-30",
      settlement_date: "2031-02-03",
      report_period: "2031-02",
    },
    unknown_ipo: { quantity: "2", cost: null, realized_pnl: null },
    order_assumption: {
      original: "Order assumed",
      reviewed: "User specified order",
      matched_cost: "100",
    },
    opening_proxy: {
      proxy_count: 2,
      true_event_count: 3,
      known_buy_preserved: true,
      estimated_sales: 1,
    },
    account_snapshot: {
      as_of: "2031-01-15",
      currency: "HKD",
      cash: "0",
      historical_cash: null,
    },
  };
  const report = {
    format: "independent-case-results-v1",
    reporter: "Synthetic separate observer",
    basis:
      "Disposable independent evidence fixture; no real migration assertion",
    source_review: {
      basis: "Independent synthetic source and association check",
      source_evidence: [
        {
          source_key: "main",
          sha256: createHash("sha256")
            .update("SYNTHETIC independent source bytes")
            .digest("hex"),
          locator: "Invented source page 1",
        },
      ],
    },
    cases: Object.fromEntries(
      Object.entries(observed).map(([category, outcome]) => [
        category,
        {
          observed: outcome,
          premerge: true,
          input_sha256: ["a".repeat(64), "b".repeat(64)],
          evidence:
            "Independent synthetic PREMERGE notebook, literal observed outcome",
          execution_context:
            "Disposable report-gate fixture with separately documented synthetic case observations",
        },
      ]),
    ),
  };
  if (adjust) adjust(report);
  await page.getByLabel("Independent evidence report JSON").setInputFiles({
    name: "synthetic-case-report.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(report)),
  });
  await page
    .getByRole("button", {
      name: "Save independent evidence report",
      exact: true,
    })
    .click();
  await expect(page.getByTestId("evidence-detail")).toContainText(
    "Synthetic separate observer",
  );
}

test("matching independent controls and explicit signoff survive clean offline restore; later changes invalidate it", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-controls-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await upload(page, matchedBaseline());
    await freeze(page);
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
    await evidence(page);
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "All four layers verified",
    );
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "Cost conservation",
    );
    await page
      .getByLabel(
        "I confirm this comparison and all explicitly explained discrepancies",
      )
      .check();
    await page
      .getByRole("button", { name: "Sign off comparison", exact: true })
      .click();
    await expect(page.getByTestId("signoff-detail")).toContainText(
      "Current signoff",
    );
    await page.screenshot({
      path: info.outputPath("reconciliation.png"),
      fullPage: true,
    });
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await expect(page.getByTestId("signoff-detail")).toContainText(
      "Current signoff",
    );
    const accepted = await page.getByTestId("signoff-detail").textContent();
    async function original(name: string) {
      const pending = page.waitForEvent("download");
      await page.getByRole("link", { name, exact: true }).click();
      return readFile((await (await pending).path())!);
    }
    const originalBaseline = await original(
      "Download original independent baseline",
    );
    const originalEvidence = await original(
      "Download original independent evidence report",
    );
    await page
      .getByRole("button", { name: "Data & backup", exact: true })
      .click();
    const pendingArchive = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download complete backup", exact: true })
      .click();
    const archive = await readFile((await (await pendingArchive).path())!);
    await journal.stop();
    // Clear only this disposable synthetic journal; restore must carry all review evidence.
    for (const name of await readdir(journal.dataDir))
      await rm(join(journal.dataDir, name), { recursive: true, force: true });
    await journal.start();
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === journal.url
        ? route.continue()
        : route.abort(),
    );
    await page.reload();
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await expect(page.getByTestId("baseline-detail")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Data & backup", exact: true })
      .click();
    await page.getByLabel("Complete backup archive").setInputFiles({
      name: "synthetic-reconciliation.zip",
      mimeType: "application/zip",
      buffer: archive,
    });
    await page
      .getByRole("button", { name: "Preview replacement restore", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Replacement preview" }),
    ).toContainText("Migration baselines: 1");
    await page
      .getByLabel("I understand this replaces the entire current journal")
      .check();
    await page
      .getByRole("button", {
        name: "Replace with reviewed backup",
        exact: true,
      })
      .click();
    await expect(page.getByRole("status")).toContainText("Restore complete");
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await expect(page.getByTestId("baseline-detail")).toContainText(
      "Reviewed and frozen",
    );
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "All four layers verified",
    );
    await expect(page.getByTestId("signoff-detail")).toHaveText(accepted!);
    expect(await original("Download original independent baseline")).toEqual(
      originalBaseline,
    );
    expect(
      await original("Download original independent evidence report"),
    ).toEqual(originalEvidence);
    await page.screenshot({
      path: info.outputPath("reconciliation-restored.png"),
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await page.getByRole("button", { name: "Record buy", exact: true }).click();
    await page.getByLabel("Original symbol").fill("LATER");
    await page.getByLabel("Original name").fill("Synthetic later fact");
    await page.getByLabel("Trade date", { exact: true }).fill("2031-01-02");
    await page.getByLabel("Quantity", { exact: true }).fill("1");
    await page.getByRole("button", { name: "Save buy", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Buy saved");
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await expect(page.getByTestId("signoff-detail")).toContainText("Stale");
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("original uploaded bytes are immutable and malformed monetary controls fail visibly without replacing the reviewed baseline", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  const raw = Buffer.from(
    "\ufeff" + JSON.stringify(baseline(), null, 2) + "\n",
  );
  await page.getByLabel("Independent baseline JSON").setInputFiles({
    name: "synthetic-original.json",
    mimeType: "application/json",
    buffer: raw,
  });
  await page
    .getByRole("button", { name: "Save independent baseline", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    createHash("sha256").update(raw).digest("hex"),
  );
  const pending = page.waitForEvent("download");
  await page
    .getByRole("link", {
      name: "Download original independent baseline",
      exact: true,
    })
    .click();
  const download = await pending;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks)).toEqual(raw);
  const invalid = baseline();
  invalid.money = { "HKD.buy_outlay.total": "Infinity" };
  await upload(page, invalid);
  await expect(page.getByRole("alert")).toContainText(
    "Monetary controls require decimal strings",
  );
  await expect(
    page.getByLabel("Saved independent baseline").locator("option"),
  ).toHaveCount(1);
});

async function recordExecution(
  page: Page,
  side: "buy" | "sell",
  quantity: string,
  net: string,
  date: string,
  reference: string,
) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: true })
    .click();
  await page.getByLabel("Original symbol").fill("SYN");
  await page.getByLabel("Original name").fill("Synthetic Controls");
  await page.getByLabel("Trade date", { exact: true }).fill(date);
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

test("unknown, known zero, partial totals and actual allocated costs stay distinct in reconciliation", async ({
  page,
  journal,
}, info) => {
  await page.goto(journal.url);
  await recordExecution(
    page,
    "buy",
    "3",
    "1",
    "2031-01-01",
    "SYN-FRACTIONAL-COST",
  );
  await recordExecution(page, "buy", "2", "", "2031-01-02", "SYN-UNKNOWN");
  await recordExecution(page, "sell", "1", "0", "2031-01-03", "SYN-ZERO");
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  const b = baseline();
  b.counts.BUY = 2;
  b.counts.SELL = 1;
  b.counts.events = 3;
  b.money = {
    "HKD.buy_outlay.total": null,
    "HKD.buy_outlay.known": "1",
    "HKD.buy_outlay.unknown_count": 1,
    "HKD.sell_proceeds.total": "0",
    "HKD.sell_proceeds.known": "0",
    "HKD.HK.SYN.quantity": "4",
    "HKD.HK.SYN.remaining_cost": null,
    "HKD.HK.SYN.known_remaining_cost": "0.67",
    "HKD.HK.SYN.unknown_cost_quantity": "2",
    "HKD.HK.SYN.realized_pnl": "-0.33",
    "HKD.HK.SYN.unknown_acquisition_count": 1,
  };
  await upload(page, b);
  await page
    .getByRole("button", { name: "Compare current journal", exact: true })
    .click();
  for (const key of Object.keys(b.money))
    await expect(page.getByTestId("control-money-" + key)).toContainText(
      "Matched",
    );
  await expect(
    page.getByTestId("control-money-HKD.buy_outlay.total"),
  ).toContainText("Unknown (null)");
  await expect(
    page.getByTestId("control-money-HKD.sell_proceeds.total"),
  ).toContainText('"0"');
  await page
    .getByText(
      "Cost conservation, source versions, original evidence and estimated / unknown impact",
      { exact: true },
    )
    .click();
  await expect(page.getByTestId("comparison-detail")).toContainText(
    '"allocated_cost": "0.333333',
  );
  await expect(page.getByTestId("comparison-detail")).toContainText(
    '"cost_conserved": true',
  );
  await expect(page.getByTestId("comparison-detail")).toContainText(
    '"cost_conserved": null',
  );
  await page.screenshot({
    path: info.outputPath("known-unknown-conservation.png"),
    fullPage: true,
  });
});

for (const amount of ["100", "0.0000001"]) {
  test(`an unexplained monetary discrepancy ${amount} blocks signoff until an explicit reason and supporting evidence is confirmed`, async ({
    page,
    journal,
  }, info) => {
    const root = await mkdtemp(join(tmpdir(), "synthetic-discrepancy-"));
    try {
      await syntheticIntake(page, journal, root, amount);
      await page
        .getByRole("button", { name: "Migration reconciliation", exact: true })
        .click();
      const b = matchedBaseline();
      b.money["HKD.buy_outlay.total"] = amount === "100" ? "101" : "0.01";
      b.money["HKD.buy_outlay.known"] = amount;
      b.money["HKD.HK.SYN.remaining_cost"] = amount;
      b.money["HKD.HK.SYN.known_remaining_cost"] = amount;
      await upload(page, b);
      await freeze(page);
      await evidence(page);
      await page
        .getByRole("button", { name: "Compare current journal", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Sign off comparison", exact: true }),
      ).toBeDisabled();
      await page
        .getByRole("button", {
          name: "Explain money:HKD.buy_outlay.total",
          exact: true,
        })
        .click();
      await page
        .getByLabel("Discrepancy reason")
        .fill(
          `Synthetic independent worksheet included a separately disclosed fee. Actual authoritative net remains ${amount}.`,
        );
      await page
        .getByLabel("Supporting discrepancy evidence")
        .fill("Synthetic source page 1 and independent worksheet note A.");
      await expect(
        page.getByRole("button", {
          name: "Save discrepancy confirmation",
          exact: true,
        }),
      ).toBeDisabled();
      await page
        .getByLabel("I explicitly confirm this explained discrepancy")
        .check();
      await page
        .getByRole("button", {
          name: "Save discrepancy confirmation",
          exact: true,
        })
        .click();
      await expect(
        page.getByTestId("control-money-HKD.buy_outlay.total"),
      ).toContainText("Explained and explicitly confirmed");
      await page
        .getByLabel(
          "I confirm this comparison and all explicitly explained discrepancies",
        )
        .check();
      await page
        .getByRole("button", { name: "Sign off comparison", exact: true })
        .click();
      await expect(page.getByTestId("signoff-detail")).toContainText(
        "Current signoff",
      );
      await page.screenshot({
        path: info.outputPath("explained-discrepancy.png"),
        fullPage: true,
      });
      await journal.restart();
      await page.reload();
      await page
        .getByRole("button", { name: "Migration reconciliation", exact: true })
        .click();
      await expect(
        page.getByTestId("control-money-HKD.buy_outlay.total"),
      ).toContainText("Synthetic source page 1");
      await expect(page.getByTestId("signoff-detail")).toContainText(
        "Current signoff",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("source reconciliation preserves raw dates while exposing current completion and structurally attributed manual corrections", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-source-audit-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "History & order", exact: true })
      .click();
    const fact = page.getByRole("article").filter({ hasText: "SYN-B" });
    await fact.getByRole("button", { name: "Edit fact", exact: true }).click();
    const edit = page.getByRole("region", { name: "Change fact" });
    await edit
      .getByLabel("Settlement date", { exact: true })
      .fill("2031-02-03");
    await edit
      .getByLabel("Change basis")
      .fill("Independent synthetic source page 2 completes bank settlement");
    await edit
      .getByRole("button", { name: "Preview impact", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Apply reviewed change", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await upload(page, matchedBaseline());
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(
      page.getByTestId("control-sources-completed_facts"),
    ).toContainText("2031-02-03");
    await expect(
      page.getByTestId("control-sources-completed_facts"),
    ).toContainText('"trade_date": "2031-01-01"');
    await expect(
      page.getByTestId("control-sources-fact_associations"),
    ).toContainText('"raw_settlement_date": null');
    await expect(page.getByTestId("control-sources-corrections")).toContainText(
      "Independent synthetic source page 2",
    );
    await expect(page.getByTestId("control-sources-corrections")).toContainText(
      '"origin": "manual"',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a journal changed in another browser tab cannot be signed off from a stale review", async ({
  page,
  context,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-stale-signoff-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await upload(page, matchedBaseline());
    await freeze(page);
    await evidence(page);
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "All four layers verified",
    );
    await page
      .getByLabel(
        "I confirm this comparison and all explicitly explained discrepancies",
      )
      .check();
    const other = await context.newPage();
    await other.goto(journal.url);
    await recordExecution(other, "buy", "1", "10", "2031-01-02", "SYN-LATER");
    await page
      .getByRole("button", { name: "Sign off comparison", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("Comparison is stale");
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "Stale comparison",
    );
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
    await expect(page.getByTestId("signoff-detail")).toHaveCount(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("matching source counts cannot hide a per-observation source association mismatch", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-association-mismatch-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    const b = matchedBaseline();
    (
      b.sources.fact_associations as { source_keys: string[] }[]
    )[0].source_keys = [
      "master-context:@master",
      "primary:independently-expected-other-page",
    ];
    await upload(page, b);
    await freeze(page);
    await evidence(page);
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("control-sources-documents")).toContainText(
      "Matched",
    );
    await expect(
      page.getByTestId("control-sources-associations"),
    ).toContainText("Matched");
    await expect(
      page.getByTestId("control-sources-fact_associations"),
    ).toContainText("Different");
    await expect(
      page.getByTestId("control-sources-fact_associations"),
    ).toContainText("/fact_associations/0/source_keys/1");
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
    await page.screenshot({
      path: info.outputPath("source-mismatch.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1366, height: 768 });
    await page
      .getByTestId("control-sources-fact_associations")
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath("source-mismatch-desktop.png"),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("incomplete independent PREMERGE results and wrong original hashes remain pending even when controls match", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-pending-evidence-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await upload(page, matchedBaseline());
    await freeze(page);
    await evidence(page, (report) => {
      report.cases.settlement_enrichment.premerge = false;
      report.cases.repeat_idempotence.observed =
        "Independent documented repeat doubled quantity";
      report.source_review.source_evidence[0].sha256 = "f".repeat(64);
    });
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("layer-boundary")).toContainText(
      "Independent PREMERGE boundary evidence pending: settlement_enrichment",
    );
    await expect(
      page.getByTestId("control-boundary-repeat_idempotence"),
    ).toContainText("Different");
    await expect(page.getByTestId("layer-sources")).toContainText(
      "Missing independent original-source evidence: main",
    );
    await page
      .getByLabel(
        "I confirm this comparison and all explicitly explained discrepancies",
      )
      .check();
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("local save failure keeps independent inputs and retry works after restart without external internet", async ({
  page,
  journal,
}) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.goto(journal.url);
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  await page.getByLabel("Independent baseline JSON").setInputFiles({
    name: "synthetic-retry.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(baseline())),
  });
  await journal.stop();
  await page
    .getByRole("button", { name: "Save independent baseline", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Cannot reach the local journal",
  );
  await expect(page.getByLabel("Independent baseline JSON")).toHaveValue(
    /synthetic-retry.json$/,
  );
  await journal.start();
  await page
    .getByRole("button", { name: "Save independent baseline", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Not reviewed / not frozen",
  );
  await page.getByLabel("Reviewer name").fill("Synthetic retry human");
  await page
    .getByLabel("Review evidence and basis")
    .fill("Disposable independent input retained after visible failure");
  await page
    .getByLabel(
      "I personally reviewed these independent expected values and freeze this baseline",
    )
    .check();
  await journal.stop();
  await page
    .getByRole("button", { name: "Record review and freeze", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Cannot reach the local journal",
  );
  await expect(page.getByLabel("Review evidence and basis")).toHaveValue(
    "Disposable independent input retained after visible failure",
  );
  await journal.start();
  await page
    .getByRole("button", { name: "Record review and freeze", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Reviewed and frozen",
  );
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Migration reconciliation", exact: true })
    .click();
  await expect(page.getByTestId("baseline-detail")).toContainText(
    "Synthetic retry human",
  );
});

test("missing durable original invalidates a prior signoff and source evidence cannot be waived", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-original-integrity-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await upload(page, matchedBaseline());
    await freeze(page);
    await evidence(page);
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "All four layers verified",
    );
    await page
      .getByLabel(
        "I confirm this comparison and all explicitly explained discrepancies",
      )
      .check();
    await page
      .getByRole("button", { name: "Sign off comparison", exact: true })
      .click();
    await expect(page.getByTestId("signoff-detail")).toContainText(
      "Current signoff",
    );
    // Controlled file-loss fault in the disposable journal, without reading database internals.
    const stored = join(journal.dataDir, "sources");
    let removed = false;
    for (const entry of await readdir(stored, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (entry.isFile()) {
        const path = join(entry.parentPath, entry.name);
        if (
          (await readFile(path, "utf8")) ===
          "SYNTHETIC independent source bytes"
        ) {
          await unlink(path);
          removed = true;
          break;
        }
      }
    }
    expect(removed).toBe(true);
    await page.reload();
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await expect(page.getByTestId("signoff-detail")).toContainText(
      "Stale signoff",
    );
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("layer-sources")).toContainText(
      "Source evidence unavailable or integrity failed: main",
    );
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("exact sample-count differences and failed independent boundary outcomes cannot be waived as explained money", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-exact-controls-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    const b = matchedBaseline();
    b.money["HKD.buy_outlay.count"] = 2;
    await upload(page, b);
    await freeze(page);
    await evidence(page, (report) => {
      report.cases.repeat_idempotence.observed =
        "Independent observed duplicate count increased";
    });
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(
      page.getByTestId("control-money-HKD.buy_outlay.count"),
    ).toContainText("Different");
    await expect(
      page.getByRole("button", {
        name: "Explain money:HKD.buy_outlay.count",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Explain boundary:repeat_idempotence",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an independently documented identical-input repeat does not require invented distinct file hashes", async ({
  page,
  journal,
}) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-identical-repeat-"));
  try {
    await syntheticIntake(page, journal, root);
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await upload(page, matchedBaseline());
    await freeze(page);
    await evidence(page, (report) => {
      report.cases.repeat_idempotence.input_sha256 = ["a".repeat(64)];
      report.cases.distinct_references.input_sha256 = ["b".repeat(64)];
    });
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "All four layers verified",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("unknown versus known zero and reliability differences require correction even when a browser submits an explanation", async ({
  page,
  journal,
}, info) => {
  const root = await mkdtemp(join(tmpdir(), "synthetic-semantic-controls-"));
  try {
    await syntheticIntake(page, journal, root, "0");
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    const b = matchedBaseline();
    b.money["HKD.buy_outlay.total"] = "0";
    b.money["HKD.buy_outlay.known"] = "0";
    b.money["HKD.HK.SYN.remaining_cost"] = null;
    b.money["HKD.HK.SYN.known_remaining_cost"] = "0";
    b.money["HKD.HK.SYN.realized_pnl"] = "0";
    b.money["HKD.HK.SYN.suspended"] = true;
    b.money["HKD.HK.SYN.estimated_remaining"] = true;
    await upload(page, b);
    await freeze(page);
    await evidence(page);
    const compared = page.waitForResponse(
      (response) =>
        response.url().endsWith("/compare") &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Compare current journal", exact: true })
      .click();
    const response = await compared;
    const { id: comparison_id } = await response.json();
    const base = response.url().replace(/\/compare$/, "");
    for (const key of [
      "remaining_cost",
      "realized_pnl",
      "suspended",
      "estimated_remaining",
    ]) {
      const control = "HKD.HK.SYN." + key;
      const row = page.getByTestId("control-money-" + control);
      await expect(row).toContainText("Different");
      // Exercise the public mutation from this browser as an outdated or modified client would.
      const rejection = await page.evaluate(
        async ({ base, comparison_id, key }) => {
          const result = await fetch(base + "/resolve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              comparison_id,
              key,
              reason: "Synthetic proposed waiver",
              evidence: "Synthetic independent worksheet",
              reviewer: "Synthetic human",
              confirmed: true,
            }),
          });
          return { status: result.status, body: await result.text() };
        },
        { base, comparison_id, key: "money:" + control },
      );
      expect(rejection.status).toBe(422);
      expect(rejection.body).toContain("require correction");
      await expect(
        row.getByRole("button", {
          name: "Explain money:" + control,
          exact: true,
        }),
      ).toHaveCount(0);
    }
    await expect(
      page.getByTestId("control-money-HKD.HK.SYN.remaining_cost"),
    ).toContainText("Unknown (null)");
    await expect(
      page.getByTestId("control-money-HKD.HK.SYN.realized_pnl"),
    ).toContainText("Unknown (null)");
    await page
      .getByLabel(
        "I confirm this comparison and all explicitly explained discrepancies",
      )
      .check();
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
    const signoff = await page.evaluate(
      async ({ base, comparison_id }) => {
        const result = await fetch(base + "/signoff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            comparison_id,
            reviewer: "Synthetic human",
            confirmed: true,
          }),
        });
        return result.status;
      },
      { base, comparison_id },
    );
    expect(signoff).toBe(409);
    await page.screenshot({
      path: info.outputPath("semantic-differences-require-correction.png"),
      fullPage: true,
    });
    await journal.restart();
    await page.reload();
    await page
      .getByRole("button", { name: "Migration reconciliation", exact: true })
      .click();
    await expect(page.getByTestId("comparison-detail")).toContainText(
      "Current comparison — pending",
    );
    await expect(page.getByTestId("comparison-detail")).not.toContainText(
      "Explained and explicitly confirmed",
    );
    await expect(
      page.getByRole("button", { name: "Sign off comparison", exact: true }),
    ).toBeDisabled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
