/**
 * Builds the production bundle with the package's own `build` script and
 * boots it, the way the image does (`bun apps/api/dist/index.js`).
 *
 * Every other suite runs the TypeScript sources unbundled, so a failure that
 * only exists in the bundle goes unseen until the container crash-loops:
 * `bun build` can evaluate modules in a different order than the runtime
 * does, and a dependency that needs a polyfill loaded first (tsyringe and
 * `reflect-metadata`, which passkeys bring in) then throws on startup.
 *
 * Not a `.test.ts`, and run on its own by the package's `test` script: it
 * writes `dist/`, like a normal build.
 *
 * The child gets its own environment with a database and Redis that nothing
 * listens on: the API must come up and answer /api/health without either, and
 * the run can never write to a real database.
 */

import { beforeAll, expect, test } from "bun:test";
import { resolve } from "node:path";

const apiRoot = resolve(import.meta.dir, "..");

async function readUntilStarted(
  stdout: ReadableStream<Uint8Array>,
): Promise<{ port: number | null; output: string }> {
  const decoder = new TextDecoder();
  let output = "";
  for await (const chunk of stdout) {
    output += decoder.decode(chunk, { stream: true });
    for (const line of output.split("\n")) {
      if (!line.includes('"api.server_started"')) continue;
      try {
        return { port: (JSON.parse(line) as { port: number }).port, output };
      } catch {
        // The line is still being written; the next chunk completes it.
      }
    }
  }
  return { port: null, output };
}

beforeAll(() => {
  const build = Bun.spawnSync([process.execPath, "run", "build"], {
    cwd: apiRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(build.exitCode, build.stderr.toString()).toBe(0);
});

const startBundle = (env: Record<string, string> = {}) =>
  Bun.spawn([process.execPath, "dist/index.js"], {
    cwd: apiRoot,
    env: {
      PATH: process.env.PATH ?? "",
      NODE_ENV: "production",
      PORT: "0",
      DATABASE_URL: "postgresql://smoke:smoke@127.0.0.1:1/smoke",
      REDIS_URL: "redis://127.0.0.1:1",
      BETTER_AUTH_SECRET: "bundle-startup-secret-that-is-long-enough",
      BETTER_AUTH_URL: "http://localhost:3000",
      WS_API_SECRET: "bundle-startup-ws-secret",
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });

test("the production bundle boots and serves /api/health", async () => {
  const server = startBundle();

  // A bundle that hangs instead of crashing is killed here, which ends its
  // stdout and fails the test below with whatever it printed.
  const watchdog = setTimeout(() => server.kill(), 30_000);

  try {
    const stderr = new Response(server.stderr).text();
    const { port, output } = await readUntilStarted(server.stdout);
    if (port === null) {
      throw new Error(
        `the bundle stopped (exit code ${await server.exited}) before it started serving\n${output}\n${await stderr}`,
      );
    }

    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok" });
  } finally {
    clearTimeout(watchdog);
    server.kill();
    await server.exited;
  }
}, 60_000);

test("the production bundle refuses a secret copied from .env.example", async () => {
  const server = startBundle({ BETTER_AUTH_SECRET: "dev-secret-change-in-production" });
  const watchdog = setTimeout(() => server.kill(), 30_000);
  const [output, stderr] = await Promise.all([new Response(server.stdout).text(), new Response(server.stderr).text()]);
  clearTimeout(watchdog);
  expect(await server.exited).toBe(1);
  expect(stderr).toContain("BETTER_AUTH_SECRET is an example value");
  expect(output).not.toContain("api.server_started");
}, 60_000);
