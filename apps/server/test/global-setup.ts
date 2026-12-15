import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

const PORT = Number(process.env.CHATBOX_TEST_PORT ?? 8799);
export const MOCK_PORT = PORT + 1;

/**
 * Starts the Worker under `wrangler dev` with a fresh local database, unless
 * CHATBOX_TEST_URL points at one already running.
 */
export default async function setup(project: TestProject) {
  if (process.env.CHATBOX_TEST_URL) {
    project.provide("baseUrl", process.env.CHATBOX_TEST_URL);
    project.provide("mockPort", MOCK_PORT);
    return;
  }
  const state = mkdtempSync(join(tmpdir(), "chatbox-test-"));
  const cwd = new URL("..", import.meta.url).pathname;
  const run = (args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn("npx", ["wrangler", ...args], { cwd, stdio: "pipe" });
      let output = "";
      child.stdout.on("data", (d) => (output += d));
      child.stderr.on("data", (d) => (output += d));
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(output))));
    });
  // wrangler won't start without the site's folder, and the tests read a few pages.
  execFileSync("node", [new URL("../../site/build.mjs", import.meta.url).pathname], { stdio: "pipe" });
  await run(["d1", "migrations", "apply", "chatbox", "--local", "--persist-to", state]);

  const vars = {
    JWT_SECRET: "test-secret-test-secret-test-secret",
    DEV_EXPOSE_OTP: "true",
    OTP_PROVIDER: "console",
    OTP_TEST_NUMBERS: "+15005550006:424242",
    EXPO_PUSH_URL: `http://127.0.0.1:${MOCK_PORT}/push`,
  };
  const server: ChildProcess = spawn(
    "npx",
    [
      "wrangler",
      "dev",
      "--port",
      String(PORT),
      "--ip",
      "127.0.0.1",
      "--persist-to",
      state,
      ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]),
    ],
    { cwd, stdio: "pipe", detached: true },
  );
  let log = "";
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));

  const baseUrl = `http://127.0.0.1:${PORT}`;
  const started = Date.now();
  while (true) {
    try {
      if ((await fetch(`${baseUrl}/v1/health`)).ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() - started > 90_000) throw new Error(`wrangler dev didn't start:\n${log}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  project.provide("baseUrl", baseUrl);
  project.provide("mockPort", MOCK_PORT);

  return () => {
    if (server.pid) process.kill(-server.pid, "SIGTERM");
    rmSync(state, { recursive: true, force: true });
    if (process.env.CHATBOX_TEST_LOG) console.log(log);
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    baseUrl: string;
    mockPort: number;
  }
}
