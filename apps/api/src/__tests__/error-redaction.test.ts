/**
 * A failed query's error carries the query's parameter values: drizzle's
 * DrizzleQueryError puts "params: <values>" in its message and stack, and
 * node-postgres's error can echo a value in its `detail`, its `where` and (for
 * a value Postgres can't read) its message. None of it may reach a log line,
 * a span or a response. Driven through the PRODUCTION Hono app and auth
 * (lib/auth.ts) against the real database, with a temporary trigger refusing
 * the row (only this run's, since other suites share the tables), the log
 * output captured and the spans recorded through the same processors
 * startTelemetry exports with (@app/otel/testing).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
// Stop with directions when there is no usable database.
import "./require-database.js";
import { sql } from "drizzle-orm";
import { db } from "@app/db";
import { recordSpansForTests } from "@app/otel/testing";

const { app } = await import("../app.js");
const { createAndLoginUser, uniqueUsername } = await import("./setup.js");
const { betterAuthBaseUrl } = await import("../lib/config.js");
const { errorLogValue } = await import("../lib/logger.js");

// Marks this run's rows (other suites share the tables), and a client address
// of its own, since sign-ups are rate limited per address.
const STAMP = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const IP = `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 254) + 1}`;
const PASSWORD = "Str0ng!Pass#2025";
// better-auth's scrypt hash: hex salt, a colon, the hex key.
const PASSWORD_HASH = /[0-9a-f]{32}:[0-9a-f]{64,}/;

let recorder: ReturnType<typeof recordSpansForTests>;

/** Everything the exported spans carry as text: names, statuses, attributes and exception events. */
function spanText(): string {
  return recorder
    .spans()
    .flatMap((span) => [
      span.name,
      span.status.message ?? "",
      ...Object.values(span.attributes).map(String),
      ...span.events.flatMap((event) => [event.name, ...Object.values(event.attributes ?? {}).map(String)]),
    ])
    .join("\n");
}

function exceptionEvents(): number {
  return recorder.spans().flatMap((span) => span.events.filter((event) => event.name === "exception")).length;
}

/** Everything written to stdout, stderr or the console while `fn` runs (winston, better-auth's router and logger). */
async function capturingOutput<T>(fn: () => Promise<T>): Promise<{ result: T; output: string }> {
  const chunks: string[] = [];
  const restore: Array<() => void> = [];
  const streams = new Set<{ write: (...args: never[]) => unknown }>([process.stdout, process.stderr]);
  const consoleStreams = console as unknown as { _stdout?: typeof process.stdout; _stderr?: typeof process.stderr };
  if (consoleStreams._stdout) streams.add(consoleStreams._stdout);
  if (consoleStreams._stderr) streams.add(consoleStreams._stderr);
  for (const stream of streams) {
    const original = stream.write;
    stream.write = ((chunk: unknown) => {
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8"));
      return true;
    }) as typeof stream.write;
    restore.push(() => {
      stream.write = original;
    });
  }
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[method];
    console[method] = (...args: unknown[]) => {
      chunks.push(args.map((arg) => (typeof arg === "string" ? arg : Bun.inspect(arg))).join(" "));
    };
    restore.push(() => {
      console[method] = original;
    });
  }
  try {
    const result = await fn();
    // winston hands lines to its transport asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { result, output: chunks.join("\n") };
  } finally {
    for (const undo of restore.reverse()) undo();
  }
}

/** The JSON log lines of `output` with this event. */
function logLines(output: string, event: string): Array<Record<string, unknown>> {
  return output
    .split("\n")
    // JSON lines (a printed object's first line is a bare "{").
    .filter((line) => line.startsWith('{"'))
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.event === event);
}

type LoggedError = { message: string; stack?: string; code?: string; cause?: LoggedError };

/** Runs `fn` with a trigger that raises `message` on `timing` of `table` rows matching `when`, dropped afterwards. */
async function withRefusingTrigger<T>(
  table: string,
  timing: "insert" | "update",
  when: string,
  message: string,
  fn: () => Promise<T>,
): Promise<T> {
  const name = `test_refuse_${timing}_${STAMP}`;
  await db.execute(sql.raw(`
    create function ${name}() returns trigger language plpgsql as $$
    begin
      if ${when} then
        raise exception '${message}';
      end if;
      return new;
    end $$`));
  await db.execute(sql.raw(`create trigger ${name} before ${timing} on ${table} for each row execute function ${name}()`));
  try {
    return await fn();
  } finally {
    await db.execute(sql.raw(`drop trigger if exists ${name} on ${table}`));
    await db.execute(sql.raw(`drop function if exists ${name}()`));
  }
}

async function signUp(email: string, username: string): Promise<Response> {
  return await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: betterAuthBaseUrl,
      "x-captcha-response": "any-token",
      "x-real-ip": IP,
    },
    body: JSON.stringify({ name: "Redact Me", email, username, password: PASSWORD }),
  });
}

async function postAuth(path: string, cookie: string, body: unknown): Promise<Response> {
  return await app.request(`/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: betterAuthBaseUrl, cookie, "x-real-ip": IP },
    body: JSON.stringify(body),
  });
}

beforeAll(() => {
  recorder = recordSpansForTests();
});

afterAll(async () => {
  await recorder.stop();
});

describe("a database error's values stay out of logs, spans and responses", () => {
  test("a sign-up whose account row is refused: the 500 logs the failed SQL and the reason, never the hash or the address", async () => {
    const address = `redact-account-${STAMP}@example.com`;
    recorder.reset();

    const { result: res, output } = await withRefusingTrigger(
      "account",
      "insert",
      `(select email from "user" where id = new.user_id) = '${address}'`,
      "test: refused the account row",
      () => capturingOutput(() => signUp(address, uniqueUsername("redact"))),
    );

    expect(res.status).toBe(500);
    const body = await res.text();
    const spans = spanText();
    expect(exceptionEvents()).toBeGreaterThan(0);
    for (const text of [output, spans, body]) {
      expect(text).not.toMatch(PASSWORD_HASH);
      expect(text).not.toContain(address);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain("params:");
    }
    expect(JSON.parse(body)).toEqual({ error: "Internal server error" });

    // The log line still says what failed and why.
    const [line] = logLines(output, "api.unhandled_error");
    expect(line).toBeDefined();
    const error = line!.error as LoggedError;
    expect(error.message).toStartWith('Failed query: insert into "account"');
    expect(error.stack).toContain('Failed query: insert into "account"');
    expect(error.stack).toContain("    at ");
    expect(error.cause).toMatchObject({ message: "test: refused the account row", code: "P0001" });
    // The spans say so too.
    expect(spans).toContain('Failed query: insert into "account"');
    expect(spans).toContain("test: refused the account row");
  });

  test("a sign-up whose user row is refused: better-auth's own log of it has the SQL, not the values", async () => {
    const address = `redact-user-${STAMP}@example.com`;
    const username = uniqueUsername("redact");
    recorder.reset();

    const { result: res, output } = await withRefusingTrigger(
      `"user"`,
      "insert",
      `new.email = '${address}'`,
      "test: refused the user row",
      () => capturingOutput(() => signUp(address, username)),
    );

    expect(res.status).toBe(422);
    const body = await res.text();
    const spans = spanText();
    for (const text of [output, spans, body]) {
      expect(text).not.toContain(address);
      expect(text).not.toContain(username.toLowerCase());
      expect(text).not.toContain("params:");
    }

    // better-auth logs "Failed to create user" with the error, through ours.
    const lines = logLines(output, "auth.log");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]).toMatchObject({ level: "error", text: "Failed to create user" });
    const [logged] = lines[0]!.args as LoggedError[];
    expect(logged!.message).toStartWith('Failed query: insert into "user"');
    expect(logged!.cause).toMatchObject({ message: "test: refused the user row", code: "P0001" });
    expect(spans).toContain('Failed query: insert into "user"');
  });

  test("a better-auth route whose query fails: answered and logged by app.onError, without the values", async () => {
    const { user, cookieHeader } = await createAndLoginUser({ email: `redact-update-${STAMP}@example.com` });
    // Two names: better-auth's router used to log the error itself, or (when
    // its message mentions a table or column) just the message.
    const names = [`Secret Person ${STAMP}`, `Kitchen table ${STAMP}`];
    recorder.reset();

    const { result: responses, output } = await withRefusingTrigger(
      `"user"`,
      "update",
      `old.id = '${user.id}'`,
      "test: refused the user update",
      () =>
        capturingOutput(async () => {
          const out: Response[] = [];
          for (const name of names) out.push(await postAuth("/update-user", cookieHeader, { name }));
          return out;
        }),
    );

    const bodies: string[] = [];
    for (const res of responses) {
      expect(res.status).toBe(500);
      bodies.push(await res.text());
    }
    for (const text of [output, spanText(), ...bodies]) {
      for (const name of names) expect(text).not.toContain(name);
      expect(text).not.toContain(user.email);
      expect(text).not.toContain(user.id);
      expect(text).not.toContain("params:");
    }
    for (const body of bodies) expect(JSON.parse(body)).toEqual({ error: "Internal server error" });

    const lines = logLines(output, "api.unhandled_error");
    expect(lines).toHaveLength(names.length);
    for (const line of lines) {
      const error = line.error as LoggedError;
      expect(error.message).toStartWith('Failed query: update "user" set "name" = $1');
      expect(error.cause).toMatchObject({ message: "test: refused the user update", code: "P0001" });
    }
    expect(spanText()).toContain('Failed query: update "user" set');
  });

  test("a session refresh that fails: the 500 APIError and better-auth's log of its cause keep the session token out", async () => {
    const { user, cookieHeader } = await createAndLoginUser({ email: `redact-session-${STAMP}@example.com` });
    // Two days into the seven, so the next POST /get-session rolls it.
    await db.execute(sql`update session set expires_at = now() + interval '5 days' where user_id = ${user.id}`);
    const { rows } = await db.execute<{ token: string }>(sql`select token from session where user_id = ${user.id}`);
    const token = rows[0]!.token;
    recorder.reset();

    const { result: res, output } = await withRefusingTrigger(
      "session",
      "update",
      `old.user_id = '${user.id}'`,
      "test: refused the session update",
      () => capturingOutput(() => postAuth("/get-session", cookieHeader, {})),
    );

    expect(res.status).toBe(500);
    const body = await res.text();
    for (const text of [output, spanText(), body]) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(user.id);
      expect(text).not.toContain("params:");
    }

    // better-auth logs the failed query, then answers an APIError with it as
    // the cause, which hooks.after logs.
    const [authLog] = logLines(output, "auth.log");
    expect(authLog).toMatchObject({ level: "error", text: "INTERNAL_SERVER_ERROR" });
    expect((authLog!.args as LoggedError[])[0]!.message).toStartWith('Failed query: update "session"');
    const [serverError] = logLines(output, "auth.server_error");
    expect(serverError).toMatchObject({ path: "/get-session" });
    const error = serverError!.error as LoggedError;
    expect(error.cause?.message).toStartWith('Failed query: update "session"');
    expect(error.cause?.cause).toMatchObject({ message: "test: refused the session update", code: "P0001" });
  });

  test("a session lookup whose user query fails: better-auth's logs of the join's where clause and of the error keep the user id out", async () => {
    const { user, cookieHeader } = await createAndLoginUser({ email: `redact-join-${STAMP}@example.com` });
    const { rows } = await db.execute<{ token: string }>(sql`select token from session where user_id = ${user.id}`);
    const token = rows[0]!.token;
    // Only the session token, no cookie cache: get-session reads the session,
    // then (better-auth's fallback join, a second query) its user.
    const tokenCookie = cookieHeader
      .split(/;\s*/)
      .filter((cookie) => cookie.includes("session_token"))
      .join("; ");
    const pool = db.$client as unknown as { query: (...args: unknown[]) => unknown };
    const query = pool.query;
    // That second query times out.
    pool.query = function (this: unknown, ...args: unknown[]) {
      const [config, values] = args as [{ text?: string } | undefined, unknown[] | undefined];
      if (/from "user"/.test(config?.text ?? "") && values?.includes(user.id)) {
        return Promise.reject(
          Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014", severity: "ERROR" }),
        );
      }
      return Reflect.apply(query, this, args);
    };
    recorder.reset();

    let captured: { result: Response; output: string };
    try {
      // Without the console backstop: better-auth's join printed the raw
      // error itself until 1.7.20, so a raw print of it would show here.
      captured = await capturingOutput(async () => await app.request("/api/auth/get-session", { headers: { cookie: tokenCookie } }));
    } finally {
      pool.query = query;
    }
    const { result: res, output } = captured;

    expect(res.status).toBe(500);
    const body = await res.text();
    for (const text of [output, spanText(), body]) {
      expect(text).not.toContain(user.id);
      expect(text).not.toContain(token);
      expect(text).not.toContain("params:");
    }

    // better-auth's log line: which join, the where clause's field without its value.
    const authLogs = logLines(output, "auth.log");
    const join = authLogs.find((line) => line.text === "Failed to query fallback join for model user:");
    expect(join).toBeDefined();
    expect((join!.args as Array<{ where: unknown[] }>)[0]!.where).toEqual([
      expect.objectContaining({ field: "id", value: "[redacted]" }),
    ]);
    // The error: better-auth logs it, then answers an APIError with it as the
    // cause, which hooks.after logs.
    const failed = authLogs.find((line) => line.text === "INTERNAL_SERVER_ERROR");
    expect(failed).toMatchObject({ level: "error" });
    const [logged] = failed!.args as LoggedError[];
    expect(logged!.message).toStartWith('Failed query: select "id"');
    expect(logged!.cause).toMatchObject({ message: "canceling statement due to statement timeout", code: "57014" });
    const [serverError] = logLines(output, "auth.server_error");
    expect(serverError).toMatchObject({ path: "/get-session" });
    const error = serverError!.error as LoggedError;
    expect(error.cause?.message).toStartWith('Failed query: select "id"');
    expect(error.cause?.cause).toMatchObject({ code: "57014" });
  });
});

describe("the console backstop (lib/logger.ts), for libraries that print a raw error themselves", () => {
  test("is on the API process's console: an error and text print without a failed query's values", async () => {
    const secret = `console-${STAMP}`;
    const message = `Failed query: select $1\nparams: ${secret}`;
    const script = [
      `await import(${JSON.stringify(Bun.fileURLToPath(new URL("../lib/logger.ts", import.meta.url)))});`,
      `const err = Object.assign(new Error(${JSON.stringify(message)}), { query: "select $1", params: [${JSON.stringify(secret)}] });`,
      `console.error(err);`,
      `console.warn("wrapped:", err);`,
      `console.log(${JSON.stringify(`text: ${message}`)});`,
    ].join("\n");
    const proc = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe", env: process.env });
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    expect(await proc.exited).toBe(0);
    const output = stdout + stderr;
    expect(output).not.toContain(secret);
    expect(output).not.toContain("params:");
    expect(output).toContain('"DrizzleQueryError"');
    expect(output).toContain("wrapped:");
    expect(output).toContain("text: Failed query: select $1");
  });
});

describe("errorLogValue (the cases without a database are @app/otel's loggableError tests)", () => {
  test("a real failed query keeps the SQL and the reason, without the parameters", async () => {
    let err: unknown;
    try {
      await db.execute(sql`select ${`shh-${STAMP}`}::text || ${`x-${STAMP}`}::int`);
    } catch (caught) {
      err = caught;
    }
    const value = errorLogValue(err);
    const text = JSON.stringify(value);
    expect(text).not.toContain(STAMP);
    expect(text).not.toContain("params:");
    expect(value).toMatchObject({ name: "DrizzleQueryError", message: "Failed query: select $1::text || $2::int" });
    // Postgres quotes the value it couldn't read; that goes.
    expect(value.cause).toMatchObject({ code: "22P02", message: "invalid input syntax for type integer: [redacted]" });
  });
});
