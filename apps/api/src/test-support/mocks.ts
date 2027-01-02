/**
 * Process-global module mocks shared by the API test suites.
 *
 * `mock.module` is process-global and last-write-wins across every file in
 * one `bun test` run, and a module that already evaluated against a mock keeps
 * the export-name set it saw — so a stub that omits a name one suite's graph
 * needs is an import-time SyntaxError in whichever suite loads next. Keeping
 * the full export set here (instead of one hand-copied object per suite) is
 * what stops the sets drifting apart. Each suite still registers the mock
 * itself, passing handles for the exports it asserts on:
 *
 *   mock.module("../lib/redis.js", () => redisStub({ publishEvent }));
 *
 * A suite that must load the REAL module despite a sibling's mock imports it
 * as `./module.js?real` (see types/query-specifier-imports.d.ts).
 */
import { mock } from "bun:test";

type RedisLib = typeof import("../lib/redis.js");

/**
 * Every export of lib/redis.js as an inert mock: no client (so rate limits
 * use their in-memory fallback) and publishes that never reach Redis.
 */
export function redisStub(overrides: Partial<RedisLib> = {}): RedisLib {
  return {
    getRedisClient: mock(() => null),
    publishEvent: mock(() => {}),
    publishDisconnectUser: mock(() => {}),
    publishRevalidateTopic: mock(() => {}),
    ...overrides,
  } as RedisLib;
}

type EmailLib = typeof import("@app/email");

/**
 * Every export of @app/email as a mock that sends nothing. Typed against
 * the real module, so a new sender fails the typecheck here until it's
 * added, instead of failing whichever suite loads after a stale stub. Pass
 * handles for the senders a suite asserts on:
 *
 *   mock.module("@app/email", () => emailStub({ sendVerificationEmail }));
 */
export function emailStub(overrides: Partial<EmailLib> = {}): EmailLib {
  const sent = { id: "test", error: null };
  const stub: EmailLib = {
    sendVerificationEmail: mock(async () => sent),
    sendPasswordResetEmail: mock(async () => sent),
    sendPasswordChangedEmail: mock(async () => sent),
    sendEmailChangedEmail: mock(async () => sent),
    sendEmailChangeApprovalEmail: mock(async () => sent),
    sendDeleteAccountVerificationEmail: mock(async () => sent),
  };
  return { ...stub, ...overrides };
}
