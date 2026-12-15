import { test as base, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Market = {
  url: string;
  clock: string;
  requests: URL[];
  responses: Record<string, { status: number; body: unknown }>;
  now: (s: string) => Promise<void>;
};
export const test = base.extend<{
  market: Market;
  providerKey: string;
  providerLimit: string;
}>({
  providerKey: ["synthetic-key", { option: true }],
  providerLimit: ["20", { option: true }],
  market: async ({}, use) => {
    const dir = await mkdtemp(join(tmpdir(), "market-e2e-"));
    const clock = join(dir, "clock.json");
    const responses: Market["responses"] = {};
    const requests: URL[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url!, "http://stub");
      requests.push(url);
      const r = responses[url.pathname] ?? {
        status: 503,
        body: { error: "synthetic unavailable" },
      };
      if (r.status === 0) {
        req.socket.destroy();
        return;
      }
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.body));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const now = async (s: string) => {
      await writeFile(clock, JSON.stringify({ now: s }));
    };
    await now("2026-12-11T10:00:00+00:00");
    try {
      await use({
        url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
        clock,
        requests,
        responses,
        now,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  },
  journalEnvironment: async ({ market, providerKey, providerLimit }, use) =>
    use({
      TJ_TEST_PROVIDER: market.url,
      TJ_TEST_CLOCK: market.clock,
      TJ_TEST_KEY: providerKey,
      TJ_TEST_LIMIT: providerLimit,
    }),
  journalCommand: ["e2e/serve-market.py"],
});
export { expect };
