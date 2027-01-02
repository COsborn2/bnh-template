import { describe, expect, test } from "bun:test";
import { trace } from "@opentelemetry/api";
import { errorSummary, loggableError, redactQueryParams } from "./errors.js";
import { recordSpanError } from "./trace.js";
import { recordSpansForTests } from "./testing.js";

/** Shaped like drizzle's DrizzleQueryError (its class sets no name). */
class FailedQuery extends Error {
  constructor(
    readonly query: string,
    readonly params: unknown[],
    cause?: unknown,
  ) {
    super(`Failed query: ${query}\nparams: ${params}`);
    this.cause = cause;
  }
}

/** Shaped like node-postgres's DatabaseError (named "error"). */
function databaseError(message: string, fields: Record<string, unknown>): Error {
  const err = new Error(message);
  err.name = "error";
  return Object.assign(err, { severity: "ERROR", ...fields });
}

const SECRET = "hunter2-secret-value";

describe("loggableError", () => {
  test("a failed query keeps its SQL and the reason, not its values", () => {
    const cause = databaseError('duplicate key value violates unique constraint "user_email_unique"', {
      code: "23505",
      detail: `Key (email)=(${SECRET}) already exists.`,
      where: `unnamed portal parameter $1 = '${SECRET}'`,
      table: "user",
      constraint: "user_email_unique",
    });
    const value = loggableError(new FailedQuery('insert into "user" ("email") values ($1)', [SECRET], cause));
    expect(JSON.stringify(value)).not.toContain(SECRET);
    expect(value).toMatchObject({
      name: "DrizzleQueryError",
      message: 'Failed query: insert into "user" ("email") values ($1)',
      cause: { code: "23505", table: "user", constraint: "user_email_unique", severity: "ERROR" },
    });
    // The stack keeps its frames, under the safe message.
    expect(value.stack).toStartWith('Error: Failed query: insert into "user" ("email") values ($1)\n');
    expect(value.stack).toContain("    at ");
  });

  test("a data error's quoted value goes; postgres.js's field names are read too", () => {
    const value = loggableError(
      databaseError(`invalid input syntax for type uuid: "${SECRET}"`, {
        code: "22P02",
        table_name: "session",
        column_name: "id",
      }),
    );
    expect(value).toMatchObject({
      message: "invalid input syntax for type uuid: [redacted]",
      code: "22P02",
      table: "session",
      column: "id",
    });
    expect(JSON.stringify(value)).not.toContain(SECRET);
  });

  test("a database error is named by its shape, as a minified build names its class a letter", () => {
    // What bun build --production makes of drizzle's and postgres.js's classes.
    class l extends FailedQuery {}
    class Q extends Error {
      constructor(message: string) {
        super(message);
        this.name = this.constructor.name;
        Object.assign(this, { severity: "ERROR", code: "P0001" });
      }
    }
    const value = loggableError(new l("select $1", [SECRET], new Q("test: refused")));
    expect(value).toMatchObject({ name: "DrizzleQueryError", cause: { name: "PostgresError", code: "P0001" } });
    expect(loggableError(databaseError("refused", { code: "P0001" })).name).toBe("PostgresError");
    expect(loggableError(new TypeError("not a database error")).name).toBe("TypeError");
    const plain = new Error("plain failure");
    expect(loggableError(plain)).toEqual({ name: "Error", message: "plain failure", stack: plain.stack });
  });

  test("a stack that doesn't repeat the message keeps only its frames", () => {
    const err = new FailedQuery("select $1", [SECRET]);
    err.stack = `Error: reformatted ${SECRET}\n    at somewhere (file.ts:1:1)`;
    expect(loggableError(err).stack).toBe("Error: Failed query: select $1\n    at somewhere (file.ts:1:1)");
  });

  test("text that carries a failed query's message, and causes a few deep, bounded", () => {
    expect(redactQueryParams(`wrapped: Failed query: select $1\nparams: ${SECRET}`)).toBe("wrapped: Failed query: select $1");
    expect(loggableError(`Failed query: select $1\nparams: ${SECRET}`)).toEqual({ message: "Failed query: select $1" });

    let deep: Error = new Error("root");
    for (let i = 0; i < 10; i += 1) deep = new Error(`level ${i}`, { cause: deep });
    let depth = 0;
    for (let cause = loggableError(deep).cause; cause; cause = cause.cause) depth += 1;
    expect(depth).toBe(3);

    const long = loggableError(new Error("x".repeat(20_000)));
    expect(long.message.length).toBeLessThan(9_000);
    expect(long.message).toContain("[truncated");
  });

  test("errorSummary adds each cause's reason and code", () => {
    const value = loggableError(
      new FailedQuery("select $1", [SECRET], databaseError("test: refused", { code: "P0001" })),
    );
    expect(errorSummary(value)).toBe("Failed query: select $1; cause: [P0001] test: refused");
  });
});

describe("spans", () => {
  test("recordSpanError and a library's raw recordException both export without the values", async () => {
    const recorder = recordSpansForTests();
    try {
      const err = new FailedQuery("update session set token = $1", [SECRET], databaseError("test: refused", { code: "P0001" }));
      const tracer = trace.getTracer("test");
      const ours = tracer.startSpan("ours");
      recordSpanError(ours, err);
      ours.end();
      // What better-auth's instrumentation does with the same error.
      const theirs = tracer.startSpan("theirs");
      theirs.recordException(err);
      theirs.setStatus({ code: 2, message: err.message });
      theirs.end();

      const spans = recorder.spans();
      expect(spans.map((span) => span.name)).toEqual(["ours", "theirs"]);
      for (const span of spans) {
        const text = JSON.stringify([span.status, span.events]);
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain("params:");
        const [event] = span.events;
        expect(event?.attributes?.["exception.message"]).toStartWith("Failed query: update session set token = $1");
        expect(String(event?.attributes?.["exception.stacktrace"])).toContain("    at ");
      }
      expect(spans[0]!.status.message).toBe("Failed query: update session set token = $1; cause: [P0001] test: refused");
    } finally {
      await recorder.stop();
    }
  });
});
