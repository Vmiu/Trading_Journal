import { test as base, expect } from "@playwright/test";
import { spawn, ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

export const test = base.extend<{
  journalEnvironment: Record<string, string>;
  journalCommand: string[];
  journal: {
    url: string;
    dataDir: string;
    restart: () => Promise<void>;
    stop: () => Promise<void>;
    start: () => Promise<void>;
  };
}>({
  journalEnvironment: [{}, { option: true }],
  journalCommand: [["-m", "trading_journal"], { option: true }],
  journal: async ({ journalEnvironment, journalCommand }, use) => {
    const dir = await mkdtemp(join(tmpdir(), "journal-e2e-"));
    const port = await new Promise<number>((resolve) => {
      const socket = createServer();
      socket.listen(0, "127.0.0.1", () => {
        const p = (socket.address() as { port: number }).port;
        socket.close(() => resolve(p));
      });
    });
    const url = `http://127.0.0.1:${port}`;
    let server: ChildProcess;
    async function start() {
      server = spawn(
        ".venv/bin/python",
        [...journalCommand, "--port", String(port)],
        {
          env: { ...process.env, TJ_DATA_DIR: dir, ...journalEnvironment },
          stdio: "pipe",
        },
      );
      let output = "";
      server.stderr?.on("data", (d) => (output += d.toString()));
      for (let i = 0; i < 100; i++) {
        if (server.exitCode !== null)
          throw new Error(`Journal failed to start: ${output}`);
        try {
          if ((await fetch(url)).ok) return;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`Journal did not start: ${output}`);
    }
    async function stop() {
      if (server.exitCode === null && server.signalCode === null) {
        server.kill("SIGTERM");
        await new Promise((resolve) => server.once("exit", resolve));
      }
    }
    try {
      await start();
      await use({
        url,
        dataDir: dir,
        stop,
        start,
        restart: async () => {
          await stop();
          await start();
        },
      });
    } finally {
      await stop();
      await rm(dir, { recursive: true, force: true });
    }
  },
});
export { expect };
