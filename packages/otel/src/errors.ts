/**
 * Errors as plain values that are safe to log or record on a span: a failed
 * query's error carries the query's parameter values, which can be a password
 * hash, a session token or an address.
 *
 * - drizzle's DrizzleQueryError has them in its message and so its stack
 *   ("Failed query: <sql>\nparams: <values>"), and keeps them as `params`.
 * - node-postgres's DatabaseError (its `cause`) can echo a value in `detail`
 *   ("Key (email)=(…) already exists", "Failing row contains (…)") and in
 *   `where` ("unnamed portal parameter $1 = '…'"), and a data error's message
 *   quotes the value Postgres couldn't read.
 *
 * So the SQL text stays (placeholders only) and the values go: a drizzle
 * error's message becomes "Failed query: <sql>", its stack follows, a
 * Postgres error keeps only its code, severity and the names of what it was
 * about (table, column, constraint), and the cause chain is followed the same
 * way. Every string is bounded, so an error echoing a giant payload can't pin
 * large strings in a log transport's queue.
 */

export interface LoggableError {
  name?: string;
  message: string;
  stack?: string;
  /** A Postgres error's SQLSTATE, or a system error's code (ECONNREFUSED). */
  code?: string;
  severity?: string;
  schema?: string;
  table?: string;
  column?: string;
  dataType?: string;
  constraint?: string;
  routine?: string;
  cause?: LoggableError;
}

/** Cap on any single string in a loggable error. */
const MAX_CHARS = 8 * 1024;
/** How many causes deep to follow. */
const MAX_CAUSES = 3;

// A Postgres error's fields that name things rather than carry values
// (node-postgres's names; postgres.js's snake_case ones map onto them).
const POSTGRES_NAME_FIELDS = [
  ["severity", "severity"],
  ["schema", "schema"],
  ["schema_name", "schema"],
  ["table", "table"],
  ["table_name", "table"],
  ["column", "column"],
  ["column_name", "column"],
  ["dataType", "dataType"],
  ["constraint", "constraint"],
  ["constraint_name", "constraint"],
  ["routine", "routine"],
] as const;

type ErrorFields = Error & Record<string, unknown>;

function bounded(value: string): string {
  if (value.length <= MAX_CHARS) return value;
  return `${value.slice(0, MAX_CHARS)}…[truncated ${value.length - MAX_CHARS} chars]`;
}

/**
 * Text that may hold a failed drizzle query's message, without the values:
 * everything from its "params:" line on goes.
 */
export function redactQueryParams(text: string): string {
  return text.replace(/(Failed query: [\s\S]*?)\nparams: [\s\S]*/, (_match, query: string) => query);
}

/** drizzle's DrizzleQueryError, by shape (any drizzle-orm copy, any driver). */
function isFailedQuery(err: ErrorFields): err is ErrorFields & { query: string } {
  return typeof err.query === "string" && Array.isArray(err.params);
}

/** A Postgres server error (node-postgres's DatabaseError, postgres.js's PostgresError). */
function isPostgresError(err: ErrorFields): err is ErrorFields & { code: string } {
  return typeof err.code === "string" && typeof err.severity === "string";
}

function safeMessage(err: ErrorFields): string {
  if (isFailedQuery(err)) return `Failed query: ${err.query}`;
  // Class 22 (data exception) messages quote the value Postgres refused
  // ('invalid input syntax for type uuid: "…"', 'value "…" is out of range').
  if (isPostgresError(err) && err.code.startsWith("22")) {
    return err.message.replace(/"[\s\S]*"/, "[redacted]");
  }
  return redactQueryParams(err.message);
}

/** The stack with its message swapped for the safe one; just the frames when it can't be found. */
function safeStack(err: ErrorFields, name: string, message: string): string | undefined {
  const stack = err.stack;
  if (typeof stack !== "string") return undefined;
  if (message === err.message) return stack;
  const at = stack.indexOf(err.message);
  if (at !== -1) return stack.slice(0, at) + message + stack.slice(at + err.message.length);
  const frames = stack.split("\n").filter((line) => /^\s+at /.test(line));
  return [`${name}: ${message}`, ...frames].join("\n");
}

/**
 * A database error is named by its shape (drizzle's sets no name,
 * node-postgres's is "error", postgres.js's is its class's): the production
 * builds (bun build --production) minify class names to a letter or two.
 */
function errorName(err: ErrorFields): string {
  if (isFailedQuery(err)) return "DrizzleQueryError";
  if (isPostgresError(err)) return "PostgresError";
  return err.name;
}

/**
 * `err` as a plain value to log or record: no query parameter values, every
 * string bounded. Anything that isn't an Error is logged as its text.
 */
export function loggableError(err: unknown, depth = 0): LoggableError {
  if (!(err instanceof Error)) return { message: bounded(redactQueryParams(String(err))) };
  const fields = err as ErrorFields;
  const name = errorName(fields);
  const message = safeMessage(fields);
  const value: LoggableError = { name, message: bounded(message) };
  const stack = safeStack(fields, err.name, message);
  if (stack !== undefined) value.stack = bounded(stack);
  if (typeof fields.code === "string" || typeof fields.code === "number") value.code = String(fields.code);
  if (isPostgresError(fields)) {
    for (const [field, key] of POSTGRES_NAME_FIELDS) {
      const named = fields[field];
      if (typeof named === "string" && named) value[key] = bounded(named);
    }
  }
  if (err.cause !== undefined && depth < MAX_CAUSES) value.cause = loggableError(err.cause, depth + 1);
  return value;
}

/**
 * One line for a span's status and exception: the safe message, then each
 * cause's (with its code), so the reason a query failed is on the span too.
 */
export function errorSummary(value: LoggableError): string {
  let summary = value.message;
  for (let cause = value.cause; cause; cause = cause.cause) {
    summary += `; cause: ${cause.code ? `[${cause.code}] ` : ""}${cause.message}`;
  }
  return summary;
}
