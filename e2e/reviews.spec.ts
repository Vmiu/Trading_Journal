import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
// Generated synthetic raster charts: each Execution receives visibly different bytes.
function chart(red: number, green: number, blue: number) {
  function chunk(name: string, data: Buffer) {
    const content = Buffer.concat([Buffer.from(name), data]);
    let crc = 0xffffffff;
    for (const byte of content) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, content, sum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(240, 0);
  header.writeUInt32BE(120, 4);
  header[8] = 8;
  header[9] = 2;
  const raster = Buffer.alloc(120 * (1 + 240 * 3));
  for (let y = 0; y < 120; y++)
    for (let x = 0; x < 240; x++) {
      const i = y * 721 + 1 + x * 3;
      const line = Math.abs(y - (95 - Math.floor(x / 3))) < 3;
      raster[i] = line ? red : 245;
      raster[i + 1] = line ? green : 248;
      raster[i + 2] = line ? blue : 247;
    }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raster)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const png = chart(30, 110, 190);
const associationImages: Record<string, Buffer> = {
  "SYN-LOT-A": chart(190, 45, 60),
  "SYN-LOT-B": chart(30, 135, 65),
  "SYN-EXIT": chart(40, 70, 220),
};

async function add(page: Page, side: string, net: string, ref: string) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Record ${side}`, exact: true })
    .click();
  await page.getByLabel("Original symbol").fill("LIME");
  await page.getByLabel("Original name").fill("Synthetic Lime");
  await page.getByLabel("Trade date", { exact: true }).fill("2026-03-01");
  await page.getByLabel("Quantity", { exact: true }).fill("10");
  await page
    .getByLabel(
      side === "buy" ? "Net settlement outflow" : "Net settlement inflow",
    )
    .fill(net);
  await page.getByLabel("Reference", { exact: true }).fill(ref);
  await page.getByRole("button", { name: `Save ${side}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("saved");
}
async function reviews(page: Page) {
  await page
    .getByRole("button", { name: "Execution reviews", exact: true })
    .click();
}
function card(page: Page, ref: string) {
  return page.getByRole("article", { name: `Review ${ref}` });
}
test("optional execution reviews reuse tags, preserve local image bytes and honest timestamps after restart", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "100", "SYN-LIME-B");
  await add(page, "sell", "150", "SYN-LIME-S");
  await reviews(page);
  const buy = card(page, "SYN-LIME-B"),
    sell = card(page, "SYN-LIME-S");
  await buy.getByRole("button", { name: "Edit review" }).click();
  let editor = page.getByRole("region", { name: "Edit execution review" });
  await editor.getByLabel("Primary strategy").fill("Breakout");
  await editor
    .getByLabel("Buy / sell reason")
    .fill("Synthetic entry rationale");
  await editor.getByLabel("Review notes").fill("Synthetic chart observation");
  await editor.getByLabel("Screenshot").setInputFiles({
    name: "synthetic-chart.png",
    mimeType: "image/png",
    buffer: png,
  });
  await editor.screenshot({
    path: test.info().outputPath("review-editor.png"),
  });
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(buy).toContainText("Synthetic chart observation");
  await expect(buy).toContainText("Breakout");
  await expect(buy).toContainText("Recorded at");
  await expect(buy).toContainText("Modified at");
  await expect(sell).toContainText("Untagged");
  await sell.getByRole("button", { name: "Edit review" }).click();
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(sell).toContainText("Untagged");
  await sell.getByRole("button", { name: "Edit review" }).click();
  await expect(page.locator("datalist option")).toHaveAttribute(
    "value",
    "Breakout",
  );
  await editor.getByLabel("Primary strategy").fill("breakout");
  await editor.getByLabel("Review notes").fill("Synthetic exit observation");
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await journal.restart();
  await page.reload();
  await reviews(page);
  await expect(buy).toContainText("Synthetic chart observation");
  await expect(sell).toContainText("Synthetic exit observation");
  await expect(sell).toContainText("Breakout");
  await expect(
    page.getByRole("region", { name: "Strategy coverage" }),
  ).toContainText("Tagged SELL executions: 1 / 1");
  await buy.getByRole("button", { name: "View synthetic-chart.png" }).click();
  await expect(
    buy.getByRole("img", { name: "synthetic-chart.png" }),
  ).toBeVisible();
  await expect
    .poll(() =>
      buy
        .getByRole("img")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(240);
  const downloadPromise = page.waitForEvent("download");
  await buy.getByRole("link", { name: "Download synthetic-chart.png" }).click();
  const download = await downloadPromise;
  expect(await readFile((await download.path())!)).toEqual(png);
  await page.screenshot({
    path: test.info().outputPath("reviews.png"),
    fullPage: true,
  });
});
async function saveNote(
  page: Page,
  ref: string,
  tag: string,
  note: string,
  image: boolean,
) {
  await card(page, ref).getByRole("button", { name: "Edit review" }).click();
  const editor = page.getByRole("region", { name: "Edit execution review" });
  await editor.getByLabel("Primary strategy").fill(tag);
  await editor.getByLabel("Buy / sell reason").fill(`Reason ${ref}`);
  await editor.getByLabel("Review notes").fill(note);
  if (image)
    await editor.getByLabel("Screenshot").setInputFiles({
      name: `${ref}.png`,
      mimeType: "image/png",
      buffer: associationImages[ref],
    });
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(card(page, ref)).toContainText(note);
}
async function assertAssociations(page: Page) {
  await reviews(page);
  for (const [ref, tag, note] of [
    ["SYN-LOT-A", "Momentum", "Note on first lot"],
    ["SYN-LOT-B", "Value", "Note on second lot"],
    ["SYN-EXIT", "Untagged", "Note on exit"],
  ]) {
    const item = card(page, ref);
    await expect(item).toContainText(tag);
    await expect(item).toContainText(note);
    await expect(item).toContainText(`Reason ${ref}`);
    for (const other of [
      "Note on first lot",
      "Note on second lot",
      "Note on exit",
    ].filter((n) => n !== note))
      await expect(item).not.toContainText(other);
    await item.getByRole("button", { name: `View ${ref}.png` }).click();
    await expect(item.getByRole("img", { name: `${ref}.png` })).toBeVisible();
    await expect
      .poll(() =>
        item
          .getByRole("img")
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(240);
    const downloadPromise = page.waitForEvent("download");
    await item.getByRole("link", { name: `Download ${ref}.png` }).click();
    expect(await readFile((await (await downloadPromise).path())!)).toEqual(
      associationImages[ref],
    );
  }
  await expect(
    page.getByRole("region", { name: "Strategy coverage" }),
  ).toContainText("Tagged SELL executions: 0 / 1");
}
async function saleCost(page: Page, cost: string) {
  await page
    .getByRole("button", { name: "Executions & positions", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Sale results" })
      .getByRole("row")
      .filter({ hasText: "SYN-EXIT" })
      .getByRole("cell")
      .nth(3),
  ).toHaveText(cost);
}
test("review content and images remain on their own Execution through corrected cost, same-day reorder, deletion and recovery", async ({
  page,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "100", "SYN-LOT-A");
  await add(page, "buy", "200", "SYN-LOT-B");
  await add(page, "sell", "300", "SYN-EXIT");
  await reviews(page);
  await saveNote(page, "SYN-LOT-A", "Momentum", "Note on first lot", true);
  await saveNote(page, "SYN-LOT-B", "Value", "Note on second lot", true);
  await saveNote(page, "SYN-EXIT", "", "Note on exit", true);
  await saleCost(page, "100.00");
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  const facts = page.getByRole("region", { name: "Historical facts" }),
    first = facts.getByRole("article").filter({ hasText: "SYN-LOT-A" });
  await first.getByRole("button", { name: "Edit fact", exact: true }).click();
  const edit = page.getByRole("region", { name: "Change fact" }),
    preview = page.getByRole("region", { name: "Impact preview" });
  await edit.getByLabel("Net settlement", { exact: true }).fill("120");
  await edit.getByLabel("Change basis").fill("Synthetic corrected cost");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await saleCost(page, "120.00");
  await assertAssociations(page);
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Adjust order LIME 2026-03-01" })
    .click();
  const order = page.getByRole("region", { name: "Adjust order", exact: true });
  await order.getByRole("button", { name: "Move up SYN-LOT-B" }).click();
  await order.getByLabel("Order basis").fill("Synthetic second lot first");
  await order.getByRole("button", { name: "Preview order impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await saleCost(page, "200.00");
  await assertAssociations(page);
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await first.getByRole("button", { name: "Delete fact", exact: true }).click();
  await edit.getByLabel("Change basis").fill("Synthetic deletion check");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await preview.getByLabel("Confirm deletion").check();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await assertAssociations(page);
  await expect(card(page, "SYN-LOT-A")).toContainText(
    "Deleted fact · review retained",
  );
  await page
    .getByRole("button", { name: "History & order", exact: true })
    .click();
  await first.getByRole("button", { name: "Version history" }).click();
  await page
    .getByRole("region", { name: "Fact versions" })
    .getByRole("button", { name: "Restore version 2", exact: true })
    .click();
  await edit
    .getByLabel("Change basis")
    .fill("Synthetic restore corrected fact");
  await edit.getByRole("button", { name: "Preview impact" }).click();
  await preview.getByRole("button", { name: "Apply reviewed change" }).click();
  await journal.restart();
  await page.reload();
  await assertAssociations(page);
  await expect(card(page, "SYN-LOT-A")).not.toContainText("Deleted fact");
  await page.screenshot({
    path: test.info().outputPath("reviews-after-replay.png"),
    fullPage: true,
  });
});
test("offline review save failure retains draft and screenshot; unsafe uploads reject visibly and non-JSON guard remains", async ({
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
  await add(page, "buy", "100", "SYN-FAIL");
  await reviews(page);
  await card(page, "SYN-FAIL")
    .getByRole("button", { name: "Edit review" })
    .click();
  const editor = page.getByRole("region", { name: "Edit execution review" });
  await editor.getByLabel("Review notes").fill("Retained synthetic draft");
  await editor
    .getByLabel("Screenshot")
    .setInputFiles({ name: "offline.png", mimeType: "image/png", buffer: png });
  await journal.stop();
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Cannot reach the local journal",
  );
  await expect(editor.getByLabel("Review notes")).toHaveValue(
    "Retained synthetic draft",
  );
  await expect(editor.getByLabel("Screenshot")).toHaveValue(/offline.png/);
  await journal.start();
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(card(page, "SYN-FAIL")).toContainText(
    "Retained synthetic draft",
  );
  const recorded = await card(page, "SYN-FAIL")
    .locator(".review-time")
    .textContent();
  await card(page, "SYN-FAIL")
    .getByRole("button", { name: "Edit review" })
    .click();
  await editor.getByLabel("Review notes").fill("Updated synthetic draft");
  await editor.getByLabel("Screenshot").setInputFiles({
    name: "unsafe.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      '<html><script>document.title="executed"</script></html>',
    ),
  });
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Choose a PNG, JPEG or WebP",
  );
  await expect(editor.getByLabel("Review notes")).toHaveValue(
    "Updated synthetic draft",
  );
  await editor.getByLabel("Screenshot").setInputFiles({
    name: "large.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(4 * 1024 * 1024 + 1),
  });
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("4 MiB");
  await editor.getByLabel("Screenshot").setInputFiles([]);
  await editor
    .getByRole("button", { name: "Save review", exact: true })
    .click();
  const item = card(page, "SYN-FAIL");
  await expect(item).toContainText("Updated synthetic draft");
  const updated = await item.locator(".review-time").textContent();
  expect(updated!.split("Modified at")[0]).toBe(
    recorded!.split("Modified at")[0],
  );
  expect(updated).not.toBe(recorded);
  const id = (await item.locator(".review-id").textContent())!.split(": ")[1];
  const statuses = await page.evaluate(
    async (id) => ({
      nonJson: (
        await fetch(`/api/reviews/${id}`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        })
      ).status,
      traversal: (
        await fetch("/api/reviews/attachments/%2e%2e%2fjournal.sqlite3")
      ).status,
    }),
    id,
  );
  expect(statuses.nonJson).toBe(415);
  expect(statuses.traversal).not.toBe(200);
  await journal.restart();
  await page.reload();
  await reviews(page);
  await expect(item).toContainText("Updated synthetic draft");
  await expect(
    item.getByRole("link", { name: "Download offline.png" }),
  ).toBeVisible();
  await expect(item).not.toContainText("unsafe.png");
});

test("stale review saves retain draft and allow reopening the actual newer saved version", async ({
  page,
  context,
  journal,
}) => {
  await page.goto(journal.url);
  await add(page, "buy", "100", "SYN-CONCURRENT");
  await reviews(page);
  const other = await context.newPage();
  await other.goto(journal.url);
  await reviews(other);
  await card(other, "SYN-CONCURRENT")
    .getByRole("button", { name: "Edit review" })
    .click();
  const draft = other.getByRole("region", { name: "Edit execution review" });
  await draft.getByLabel("Review notes").fill("Older unsaved browser draft");
  await draft.getByLabel("Screenshot").setInputFiles({
    name: "stale-image.png",
    mimeType: "image/png",
    buffer: png,
  });
  await saveNote(
    page,
    "SYN-CONCURRENT",
    "Quality",
    "Newer saved review",
    false,
  );
  await draft.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(other.getByRole("alert")).toContainText("changed elsewhere");
  await expect(draft.getByLabel("Review notes")).toHaveValue(
    "Older unsaved browser draft",
  );
  await expect(draft.getByLabel("Screenshot")).toHaveValue(/stale-image.png/);
  await card(other, "SYN-CONCURRENT")
    .getByRole("button", { name: "Edit review" })
    .click();
  await expect(draft.getByLabel("Review notes")).toHaveValue(
    "Newer saved review",
  );
  await expect(draft.getByLabel("Primary strategy")).toHaveValue("Quality");
  await expect(draft.getByLabel("Screenshot")).toHaveValue("");
  await draft
    .getByLabel("Review notes")
    .fill("Reviewed and updated saved version");
  await draft.getByRole("button", { name: "Save review", exact: true }).click();
  await expect(card(other, "SYN-CONCURRENT")).toContainText(
    "Reviewed and updated saved version",
  );
  await expect(card(other, "SYN-CONCURRENT")).not.toContainText(
    "stale-image.png",
  );
  await other.close();
});
