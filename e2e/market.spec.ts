import { test, expect } from "./market-fixtures";
import type { Page } from "@playwright/test";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
async function buy(page: Page, code: string) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page.getByRole("button", { name: /Record buy/ }).click();
  await page.getByLabel("Original symbol", { exact: true }).fill(code);
  await page
    .getByLabel("Original name", { exact: true })
    .fill(`Synthetic ${code}`);
  await page.getByLabel("Trade date", { exact: true }).fill("2026-01-02");
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Net settlement outflow").fill("20");
  await page.getByRole("button", { name: "Save buy", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Buy saved");
}
async function holdings(page: Page) {
  await page
    .getByRole("button", { name: "Holdings & valuation", exact: true })
    .click();
}
const quote = (page: Page, code: string) =>
  page.getByRole("region", { name: `Close quote ${code}`, exact: true });
async function mapping(
  page: Page,
  code: string,
  symbol: string,
  calendar = "XHKG",
) {
  const q = quote(page, code);
  await q
    .getByRole("button", { name: "Verify quote mapping", exact: true })
    .click();
  await q.getByLabel("Provider symbol", { exact: true }).fill(symbol);
  await q
    .getByLabel("Exchange calendar", { exact: true })
    .selectOption(calendar);
  await q.getByLabel("Listing status", { exact: true }).selectOption("normal");
  await q
    .getByLabel("Verification evidence", { exact: true })
    .fill(
      "https://example.com/synthetic-listing-proof — exact code, exchange, currency and normal listing checked",
    );
  await q
    .getByLabel("I verified this exact security and its current listing status")
    .check();
  await q
    .getByRole("button", { name: "Save verified mapping", exact: true })
    .click();
  await expect(q).toContainText("Verified");
}
async function refresh(page: Page) {
  await page
    .getByRole("button", { name: "Refresh completed closes", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Refresh completed closes", exact: true }),
  ).toBeEnabled();
}
const bars = (price = "12.12345678", day = "2026-12-11") => [
  { date: day, close: price },
];

test("verified mapping refresh preserves manual selection and original observations through restart", async ({
  page,
  journal,
  market,
}, info) => {
  market.responses["/api/eod/SYN.HK"] = { status: 200, body: bars() };
  await page.goto(journal.url);
  await buy(page, "TEST-CLOSE");
  await holdings(page);
  await page
    .getByRole("button", { name: "Record manual price", exact: true })
    .click();
  await page
    .getByLabel("Price security", { exact: true })
    .selectOption({ label: "TEST-CLOSE · Synthetic TEST-CLOSE" });
  await page.getByLabel("Manual unit price", { exact: true }).fill("10");
  await page.getByLabel("Valuation date", { exact: true }).fill("2026-01-03");
  await page
    .getByLabel("Price source", { exact: true })
    .fill("Synthetic original manual evidence");
  await page
    .getByRole("button", { name: "Save price observation", exact: true })
    .click();
  await page
    .getByLabel("Selected price for TEST-CLOSE", { exact: true })
    .selectOption({ index: 1 });
  await mapping(page, "TEST-CLOSE", "SYN.HK");
  await refresh(page);
  const q = quote(page, "TEST-CLOSE");
  await expect(q).toContainText("12.12345678");
  await expect(q).toContainText("2026-12-11");
  await expect(q).toContainText("Current");
  await expect(
    page.getByRole("region", { name: "Known market value", exact: true }),
  ).toContainText("HKD 20.00");
  await expect(
    page
      .getByLabel("Selected price for TEST-CLOSE", { exact: true })
      .locator("option:checked"),
  ).toContainText("Manual · 2026-01-03");
  expect(market.requests).toHaveLength(1);
  expect(market.requests[0].pathname).toBe("/api/eod/SYN.HK");
  expect([...market.requests[0].searchParams.keys()].sort()).toEqual([
    "api_token",
    "fmt",
    "from",
    "period",
    "to",
  ]);
  expect(market.requests[0].search).not.toMatch(
    /TEST-CLOSE|quantity|account|holdings/,
  );
  expect(await page.locator("body").innerText()).not.toContain("synthetic-key");
  await quote(page, "TEST-CLOSE")
    .getByText("Close provenance", { exact: true })
    .click();
  expect(await page.locator("body").innerText()).not.toContain("api_token");
  await journal.restart();
  await page.reload();
  await holdings(page);
  await expect(q).toContainText("12.12345678");
  await expect(q).toContainText("Retrieved: 2026-12-11T10:00:00+00:00");
  await expect(
    page
      .getByLabel("Selected price for TEST-CLOSE", { exact: true })
      .locator("option:checked"),
  ).toContainText("2026-01-03");
  await page.screenshot({
    path: info.outputPath("completed-close-manual-retained.png"),
    fullPage: true,
  });
});

test("partial failures, unmapped identities and invalid latest closes retain old prices and fetch times", async ({
  page,
  journal,
  market,
}, info) => {
  await page.goto(journal.url);
  await buy(page, "TEST-GOOD");
  await buy(page, "TEST-FAIL");
  await buy(page, "TEST-UNMAPPED");
  await holdings(page);
  await mapping(page, "TEST-GOOD", "GOOD.HK");
  await mapping(page, "TEST-FAIL", "FAIL.HK");
  market.responses["/api/eod/GOOD.HK"] = { status: 200, body: bars("12") };
  market.responses["/api/eod/FAIL.HK"] = { status: 200, body: bars("13") };
  await refresh(page);
  await page
    .getByLabel("Selected price for TEST-FAIL", { exact: true })
    .selectOption({ index: 1 });
  await market.now("2026-12-12T10:00:00+00:00");
  market.responses["/api/eod/GOOD.HK"] = { status: 200, body: bars("14") };
  market.responses["/api/eod/FAIL.HK"] = {
    status: 503,
    body: { error: "synthetic unavailable" },
  };
  await refresh(page);
  await expect(quote(page, "TEST-GOOD")).toContainText(
    "Stored provider close: 14",
  );
  await expect(quote(page, "TEST-GOOD")).toContainText(
    "Retrieved: 2026-12-12T10:00:00+00:00",
  );
  const failed = quote(page, "TEST-FAIL");
  await expect(failed).toContainText("Stored provider close: 13");
  await expect(failed).toContainText("Retrieved: 2026-12-11T10:00:00+00:00");
  await expect(failed).toContainText("provider_unavailable");
  await expect(quote(page, "TEST-UNMAPPED")).toContainText("unmapped");
  await expect(quote(page, "TEST-UNMAPPED")).toContainText(
    "No stored provider close",
  );
  await expect(
    page.getByRole("region", { name: "Known market value", exact: true }),
  ).toContainText("HKD 26.00");
  expect(market.requests).toHaveLength(4);
  market.responses["/api/eod/FAIL.HK"] = {
    status: 200,
    body: [
      { date: "2026-12-11", close: null },
      { date: "2026-12-10", close: "5" },
    ],
  };
  await refresh(page);
  await expect(failed).toContainText("Stored provider close: 13");
  await expect(failed).toContainText("no_usable_completed_close");
  await expect(failed).toContainText("Retrieved: 2026-12-11T10:00:00+00:00");
  await page.screenshot({
    path: info.outputPath("partial-close-failure.png"),
    fullPage: true,
  });
});

test("mapping evidence refuses credentials and conflicts without storing a verified identity", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await buy(page, "TEST-EVIDENCE");
  await holdings(page);
  const q = quote(page, "TEST-EVIDENCE");
  await q
    .getByRole("button", { name: "Verify quote mapping", exact: true })
    .click();
  await q.getByLabel("Provider symbol", { exact: true }).fill("SYN.HK");
  await q
    .getByLabel("Verification evidence", { exact: true })
    .fill("https://example.com/listing?api_token=synthetic-key");
  await q
    .getByLabel("I verified this exact security and its current listing status")
    .check();
  await q
    .getByRole("button", { name: "Save verified mapping", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("credentials");
  await q.getByRole("button", { name: "Cancel mapping", exact: true }).click();
  await expect(q).toContainText("Unmapped");
  expect(await page.locator("body").innerText()).not.toContain("synthetic-key");
  await q
    .getByRole("button", { name: "Verify quote mapping", exact: true })
    .click();
  await q.getByLabel("Provider symbol", { exact: true }).fill("SYN.US");
  await q.getByLabel("Exchange calendar", { exact: true }).selectOption("XNYS");
  await q
    .getByLabel("Verification evidence", { exact: true })
    .fill(
      "https://example.com/synthetic-identity — mismatched original currency/market",
    );
  await q
    .getByLabel("I verified this exact security and its current listing status")
    .check();
  await q
    .getByRole("button", { name: "Save verified mapping", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("conflict");
  await q.getByRole("button", { name: "Cancel mapping", exact: true }).click();
  await refresh(page);
  await expect(q).toContainText("unmapped");
  expect(market.requests).toHaveLength(0);
});

test("close audit keeps validated price fields without provider-echoed credentials", async ({
  page,
  journal,
  market,
}) => {
  market.responses["/api/eod/AUDIT.HK"] = {
    status: 200,
    body: [
      {
        date: "2026-12-11",
        close: "15.25",
        request_url: "https://example.com/?api_token=synthetic-key",
        extra: "synthetic untrusted field",
      },
    ],
  };
  await page.goto(journal.url);
  await buy(page, "TEST-AUDIT");
  await holdings(page);
  await mapping(page, "TEST-AUDIT", "AUDIT.HK");
  await refresh(page);
  const q = quote(page, "TEST-AUDIT");
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText(
    'Retained source fields: {"date": "2026-12-11", "close": "15.25"}',
  );
  await journal.restart();
  await page.reload();
  await holdings(page);
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText('"close": "15.25"');
  expect(await page.locator("body").innerText()).not.toMatch(
    /synthetic-key|api_token|untrusted field/,
  );
});

async function reloadHoldings(page: Page) {
  const usd = await page
    .getByRole("button", { name: "USD", exact: true })
    .getAttribute("aria-pressed");
  await page.reload();
  if (usd === "true")
    await page.getByRole("button", { name: "USD", exact: true }).click();
  await holdings(page);
}
test("Hong Kong completed auction, 60-minute boundary, weekend and Christmas half-day stay distinct", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2026-12-11T08:09:59+00:00");
  market.responses["/api/eod/CALENDAR.HK"] = {
    status: 200,
    body: [...bars("11", "2026-12-10"), ...bars("999", "2026-12-11")],
  };
  await page.goto(journal.url);
  await buy(page, "TEST-CALENDAR");
  await holdings(page);
  await mapping(page, "TEST-CALENDAR", "CALENDAR.HK");
  await refresh(page);
  const q = quote(page, "TEST-CALENDAR");
  await expect(q).toContainText("Stored provider close: 11 · 2026-12-10");
  await expect(q).not.toContainText("999");
  await market.now("2026-12-11T09:09:59+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Current");
  await expect(q).toContainText("Expected session: 2026-12-10");
  await market.now("2026-12-11T09:10:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Stale");
  await expect(q).toContainText("Expected session: 2026-12-11");
  await expect(q).toContainText("Retrieved: 2026-12-11T08:09:59+00:00");
  market.responses["/api/eod/CALENDAR.HK"] = { status: 200, body: bars("12") };
  await refresh(page);
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText("Regular close: 2026-12-11T08:10:00+00:00");
  await market.now("2026-12-13T20:00:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Current");
  await expect(q).toContainText("Expected session: 2026-12-11");
  await market.now("2026-12-24T04:09:59+00:00");
  market.responses["/api/eod/CALENDAR.HK"] = {
    status: 200,
    body: [...bars("23", "2026-12-23"), ...bars("999", "2026-12-24")],
  };
  await refresh(page);
  await expect(q).toContainText("Stored provider close: 23 · 2026-12-23");
  await market.now("2026-12-24T05:09:59+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Current");
  await market.now("2026-12-24T05:10:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Stale");
  await expect(q).toContainText("Expected session: 2026-12-24");
  market.responses["/api/eod/CALENDAR.HK"] = {
    status: 200,
    body: bars("24", "2026-12-24"),
  };
  await refresh(page);
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText("Regular close: 2026-12-24T04:10:00+00:00");
  await market.now("2026-12-27T20:00:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Current");
  await expect(q).toContainText("Expected session: 2026-12-24");
  await page.screenshot({
    path: info.outputPath("hk-half-day-holiday.png"),
    fullPage: true,
  });
});

test("US IANA daylight saving and Thanksgiving early close ignore forming and extended-session prices", async ({
  page,
  journal,
  market,
}, info) => {
  await market.now("2026-03-06T21:59:59+00:00");
  market.responses["/api/eod/SESSION.US"] = {
    status: 200,
    body: bars("5", "2026-03-05"),
  };
  await page.goto(journal.url);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await buy(page, "TEST-US-SESSION");
  await holdings(page);
  await mapping(page, "TEST-US-SESSION", "SESSION.US", "XNAS");
  await refresh(page);
  const q = quote(page, "TEST-US-SESSION");
  await expect(q).toContainText("Current");
  await market.now("2026-03-06T22:00:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Stale");
  await expect(q).toContainText("Expected session: 2026-03-06");
  market.responses["/api/eod/SESSION.US"] = {
    status: 200,
    body: bars("6", "2026-03-06"),
  };
  await refresh(page);
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText("Regular close: 2026-03-06T21:00:00+00:00");
  await market.now("2026-03-09T19:59:59+00:00");
  market.responses["/api/eod/SESSION.US"] = {
    status: 200,
    body: [...bars("6", "2026-03-06"), ...bars("999", "2026-03-09")],
  };
  await refresh(page);
  await expect(q).toContainText("Stored provider close: 6 · 2026-03-06");
  await market.now("2026-03-09T20:59:59+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Current");
  await market.now("2026-03-09T21:00:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Stale");
  market.responses["/api/eod/SESSION.US"] = {
    status: 200,
    body: [
      {
        date: "2026-03-09",
        close: "9",
        last_trade: "999",
        extended_close: "888",
        adjusted_close: "7",
      },
    ],
  };
  await refresh(page);
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText("Stored provider close: 9 · 2026-03-09");
  await expect(q).toContainText("Regular close: 2026-03-09T20:00:00+00:00");
  await market.now("2026-11-26T23:00:00+00:00");
  market.responses["/api/eod/SESSION.US"] = {
    status: 200,
    body: bars("25", "2026-11-25"),
  };
  await refresh(page);
  await expect(q).toContainText("Current");
  await expect(q).toContainText("Expected session: 2026-11-25");
  await market.now("2026-11-27T18:59:59+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Current");
  await market.now("2026-11-27T19:00:00+00:00");
  await reloadHoldings(page);
  await expect(q).toContainText("Stale");
  await expect(q).toContainText("Expected session: 2026-11-27");
  market.responses["/api/eod/SESSION.US"] = {
    status: 200,
    body: bars("27", "2026-11-27"),
  };
  await refresh(page);
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q).toContainText("Regular close: 2026-11-27T18:00:00+00:00");
  await page.screenshot({
    path: info.outputPath("us-half-day-close.png"),
    fullPage: true,
  });
});

test("offline, entitlement, rate and malformed failures retain the same stored close through restart", async ({
  page,
  journal,
  market,
}, info) => {
  market.responses["/api/eod/RESILIENT.HK"] = { status: 200, body: bars("17") };
  await page.goto(journal.url);
  await buy(page, "TEST-RESILIENT");
  await holdings(page);
  await mapping(page, "TEST-RESILIENT", "RESILIENT.HK");
  await refresh(page);
  const q = quote(page, "TEST-RESILIENT");
  await market.now("2026-12-12T10:00:00+00:00");
  for (const [status, reason, body] of [
    [0, "network_unavailable", {}],
    [403, "entitlement_required", {}],
    [429, "rate_limited", {}],
    [200, "invalid_response", { error: "synthetic-key" }],
    [200, "no_usable_completed_close", []],
    [200, "invalid_response", [...bars("1"), ...bars("2")]],
  ] as const) {
    market.responses["/api/eod/RESILIENT.HK"] = { status, body };
    await refresh(page);
    await expect(q).toContainText(reason);
    await expect(q).toContainText("Stored provider close: 17");
    await expect(q).toContainText("Retrieved: 2026-12-11T10:00:00+00:00");
    expect(await page.locator("body").innerText()).not.toContain(
      "synthetic-key",
    );
  }
  await journal.restart();
  await page.reload();
  await holdings(page);
  await expect(q).toContainText("Stored provider close: 17");
  await expect(q).toContainText("Retrieved: 2026-12-11T10:00:00+00:00");
  await buy(page, "TEST-LOCAL-OFFLINE");
  await holdings(page);
  await expect(quote(page, "TEST-LOCAL-OFFLINE")).toContainText("Unmapped");
  await page.setViewportSize({ width: 1366, height: 768 });
  await q.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("offline-retained-close.png"),
  });
});

test("editing and reverting original identity still requires new mapping evidence", async ({
  page,
  journal,
  market,
}) => {
  market.responses["/api/eod/IDENTITY.HK"] = { status: 200, body: bars("19") };
  await page.goto(journal.url);
  await buy(page, "TEST-IDENTITY");
  await holdings(page);
  await mapping(page, "TEST-IDENTITY", "IDENTITY.HK");
  await refresh(page);
  for (const name of [
    "Synthetic changed identity",
    "Synthetic TEST-IDENTITY",
  ]) {
    await page
      .getByRole("button", { name: "Executions & positions", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Edit security TEST-IDENTITY", exact: true })
      .click();
    await page.getByLabel("Original name", { exact: true }).fill(name);
    await page
      .getByRole("button", { name: "Save security", exact: true })
      .click();
    await holdings(page);
    await expect(quote(page, "TEST-IDENTITY")).toContainText(
      "Needs reverification",
    );
  }
  await journal.restart();
  await reloadHoldings(page);
  await refresh(page);
  const q = quote(page, "TEST-IDENTITY");
  await expect(q).toContainText("identity_changed");
  await expect(q).toContainText("Stored provider close: 19");
  expect(market.requests).toHaveLength(1);
  await mapping(page, "TEST-IDENTITY", "IDENTITY.HK");
  await expect(q).toContainText("earlier mapping");
  await refresh(page);
  await expect(q).toContainText("Current");
  expect(market.requests).toHaveLength(2);
});

test("unknown calendar, nonnormal listing and an unchecked future year send no price request", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await buy(page, "TEST-UNKNOWN");
  await holdings(page);
  await mapping(page, "TEST-UNKNOWN", "UNKNOWN.HK", "unknown");
  await refresh(page);
  const q = quote(page, "TEST-UNKNOWN");
  await expect(q).toContainText("Freshness unknown");
  await expect(q).toContainText("calendar_unknown");
  expect(market.requests).toHaveLength(0);
  await mapping(page, "TEST-UNKNOWN", "UNKNOWN.HK");
  await q
    .getByRole("button", { name: "Verify quote mapping", exact: true })
    .click();
  await q
    .getByLabel("Listing status", { exact: true })
    .selectOption("suspended");
  await q
    .getByLabel("I verified this exact security and its current listing status")
    .check();
  await q
    .getByRole("button", { name: "Save verified mapping", exact: true })
    .click();
  await refresh(page);
  await expect(q).toContainText("listing_not_normal");
  expect(market.requests).toHaveLength(0);
  await mapping(page, "TEST-UNKNOWN", "UNKNOWN.HK");
  await market.now("2027-01-04T12:00:00+00:00");
  await refresh(page);
  await expect(q).toContainText("outside the checked calendar horizon");
  await expect(q).toContainText("Freshness unknown");
  expect(market.requests).toHaveLength(0);
});

test.describe("local request budget", () => {
  test.use({ providerLimit: "1" });
  test("spent quota survives restart and resets on the next UTC day", async ({
    page,
    journal,
    market,
  }) => {
    market.responses["/api/eod/BUDGET.HK"] = { status: 200, body: bars("10") };
    await page.goto(journal.url);
    await buy(page, "TEST-BUDGET");
    await holdings(page);
    await mapping(page, "TEST-BUDGET", "BUDGET.HK");
    await refresh(page);
    await journal.restart();
    await reloadHoldings(page);
    await refresh(page);
    await expect(quote(page, "TEST-BUDGET")).toContainText(
      "configured local API budget exhausted",
    );
    expect(market.requests).toHaveLength(1);
    await market.now("2026-12-12T10:00:00+00:00");
    await refresh(page);
    await expect(quote(page, "TEST-BUDGET")).toContainText(
      "Last refresh: success",
    );
    expect(market.requests).toHaveLength(2);
  });
});
test.describe("unconfigured provider", () => {
  test.use({ providerKey: "" });
  test("no key shows a visible reason and leaves manual valuation available", async ({
    page,
    journal,
    market,
  }) => {
    await page.goto(journal.url);
    await buy(page, "TEST-NO-KEY");
    await holdings(page);
    await mapping(page, "TEST-NO-KEY", "NO-KEY.HK");
    await refresh(page);
    await expect(quote(page, "TEST-NO-KEY")).toContainText(
      "provider_not_configured",
    );
    expect(market.requests).toHaveLength(0);
    await expect(
      page.getByRole("button", { name: "Record manual price", exact: true }),
    ).toBeEnabled();
  });
});

test("provider refresh leaves independent statement and account snapshot facts unchanged", async ({
  page,
  journal,
  market,
}, info) => {
  await page.goto(journal.url);
  await buy(page, "TEST-SNAPSHOT-CLOSE");
  await page
    .getByRole("button", { name: "Statement & account snapshots", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record statement", exact: true })
    .click();
  await page
    .getByLabel("Original report period")
    .fill("Synthetic quote-independent snapshot");
  await page.getByLabel("Link saved security").selectOption({
    label: "TEST-SNAPSHOT-CLOSE · Synthetic TEST-SNAPSHOT-CLOSE",
  });
  await page
    .getByLabel("Description as printed")
    .fill("Synthetic original alias");
  await page.getByLabel("Closing quantity").fill("2");
  await page.getByLabel("Reported market unit price").fill("11.12345678");
  await page.getByLabel("Reported market value").fill("22.24691356");
  await page.getByLabel("HKD per USD").fill("7.8");
  await page.getByLabel("Record basis").fill("Synthetic statement evidence");
  await page
    .getByRole("button", { name: "Save statement", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Statement saved");
  await page
    .getByRole("button", { name: "Record account snapshot", exact: true })
    .click();
  await page.getByLabel("As-of date", { exact: true }).fill("2026-01-31");
  await page.getByLabel("Date basis").fill("Synthetic original account date");
  await page.getByLabel("Component category").fill("Cash deposit");
  await page.getByLabel("Reported balance").fill("123.45");
  await page.getByLabel("Record basis").fill("Synthetic account evidence");
  await page
    .getByRole("button", { name: "Save account snapshot", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Account snapshot saved",
  );
  await holdings(page);
  await mapping(page, "TEST-SNAPSHOT-CLOSE", "SNAPSHOT.HK");
  market.responses["/api/eod/SNAPSHOT.HK"] = { status: 200, body: bars("99") };
  await refresh(page);
  await expect(quote(page, "TEST-SNAPSHOT-CLOSE")).toContainText(
    "Stored provider close: 99",
  );
  await journal.restart();
  await page.reload();
  await page
    .getByRole("button", { name: "Statement & account snapshots", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "View statement Synthetic quote-independent snapshot",
      exact: true,
    })
    .click();
  const statement = page.getByRole("region", {
    name: "Statement snapshot details",
    exact: true,
  });
  for (const fact of [
    "11.12345678",
    "22.24691356",
    "7.8",
    "Synthetic statement evidence",
  ])
    await expect(statement).toContainText(fact);
  await page.screenshot({
    path: info.outputPath("provider-independent-statement.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Close details", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "View account snapshot 2026-01-31",
      exact: true,
    })
    .click();
  const account = page.getByRole("region", {
    name: "Account snapshot details",
    exact: true,
  });
  await expect(account).toContainText("123.45");
  await expect(account).toContainText("Synthetic account evidence");
});

test("invalid mapping response never echoes a credential pasted into a symbol field", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await buy(page, "TEST-BAD-INPUT");
  await holdings(page);
  const q = quote(page, "TEST-BAD-INPUT");
  await q
    .getByRole("button", { name: "Verify quote mapping", exact: true })
    .click();
  await q
    .getByLabel("Provider symbol", { exact: true })
    .fill("?api_token=synthetic-key");
  await q
    .getByLabel("Verification evidence", { exact: true })
    .fill("https://example.com/synthetic-public-listing");
  await q
    .getByLabel("I verified this exact security and its current listing status")
    .check();
  const response = page.waitForResponse(
    (r) =>
      r.url().includes("/api/market/mappings/") &&
      r.request().method() === "POST",
  );
  await q
    .getByRole("button", { name: "Save verified mapping", exact: true })
    .click();
  expect(await (await response).text()).not.toContain("synthetic-key");
  await expect(page.getByRole("alert")).toContainText("mapping");
});

test("complete backup restores provider mappings, provenance, attempts and exact observation IDs offline", async ({
  page,
  journal,
  market,
}) => {
  await page.goto(journal.url);
  await buy(page, "SYN-RESTORE");
  await holdings(page);
  await mapping(page, "SYN-RESTORE", "RESTORE.HK");
  market.responses["/api/eod/RESTORE.HK"] = { status: 200, body: bars() };
  await refresh(page);
  const q = quote(page, "SYN-RESTORE");
  await q.getByText("Close provenance", { exact: true }).click();
  const observation = await q.getByText(/^Observation: /).textContent();
  market.responses["/api/eod/RESTORE.HK"] = { status: 0, body: null };
  await refresh(page);
  await expect(q).toContainText("network_unavailable");
  await page
    .getByRole("button", { name: "Data & backup", exact: true })
    .click();
  const pending = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download complete backup", exact: true })
    .click();
  const bytes = await readFile((await (await pending).path())!);
  await journal.stop();
  for (const name of await readdir(journal.dataDir))
    await rm(join(journal.dataDir, name), { recursive: true, force: true });
  await journal.start();
  await page.reload();
  await page
    .getByRole("button", { name: "Data & backup", exact: true })
    .click();
  await page.getByLabel("Complete backup archive").setInputFiles({
    name: "synthetic-quotes.zip",
    mimeType: "application/zip",
    buffer: bytes,
  });
  await page
    .getByRole("button", { name: "Preview replacement restore", exact: true })
    .click();
  const scope = page.getByRole("region", { name: "Replacement preview" });
  await expect(scope).toContainText("Quote verifications: 1");
  await expect(scope).toContainText("Quote provenance: 1");
  await expect(scope).toContainText("Quote refresh attempts: 2");
  await page
    .getByLabel("I understand this replaces the entire current journal")
    .check();
  await page
    .getByRole("button", { name: "Replace with reviewed backup", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Restore complete");
  await journal.restart();
  await page.reload();
  await holdings(page);
  await expect(q).toContainText("Verified · EODHD RESTORE.HK · XHKG · normal");
  await expect(q).toContainText("Stored provider close: 12.12345678");
  await expect(q).toContainText("Retrieved: 2026-12-11T10:00:00+00:00");
  await expect(q).toContainText("network_unavailable");
  await q.getByText("Close provenance", { exact: true }).click();
  await expect(q.getByText(/^Observation: /)).toHaveText(observation!);
  await expect(q).toContainText('"close": "12.12345678"');
  await expect(q).toContainText("Calendar: XHKG");
  await expect(q).toContainText("Regular close:");
  expect(market.requests).toHaveLength(2);
  expect(await page.locator("body").innerText()).not.toContain("synthetic-key");
});
