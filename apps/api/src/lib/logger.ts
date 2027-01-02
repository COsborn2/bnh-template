import winston from "winston";
import { getTraceIds, loggableError, redactQueryParams } from "@app/otel";
import { getRequestId } from "./request-context-store.js";

type LogMeta = Record<string, unknown>;

const baseLogger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? "info",
  format: winston.format.combine(
    winston.format.errors({ stack: true }),
    winston.format.timestamp(),
    winston.format.json(),
  ),
  transports: [new winston.transports.Console()],
});

export const logger = {
  info(event: string, meta: LogMeta = {}) {
    write("info", event, meta);
  },
  warn(event: string, meta: LogMeta = {}) {
    write("warn", event, meta);
  },
  error(event: string, meta: LogMeta = {}) {
    write("error", event, meta);
  },
};

/**
 * An error as a log value: name, message, stack, a Postgres error's code and
 * what it was about, and its cause, with no query parameter values (a failed
 * query's error carries them: a new account's password hash, a session
 * token, an address) and every string bounded. See @app/otel's errors.ts.
 */
export function errorLogValue(err: unknown): LogMeta {
  return { ...loggableError(err) };
}

const MAX_AUTH_LOG_DEPTH = 3;

/**
 * One of better-auth's log arguments as a log value: errors and text
 * redacted and bounded, and a query's where clauses ({ field, operator,
 * value }) without their values (a user id, an address, a token).
 */
function authLogValue(value: unknown, depth: number): unknown {
  if (value instanceof Error) return errorLogValue(value);
  if (typeof value === "string") return loggableError(value).message;
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_AUTH_LOG_DEPTH) return "[object]";
  if (Array.isArray(value)) return value.map((item) => authLogValue(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      authLogValue(key === "where" && Array.isArray(item) ? item.map(withoutValue) : item, depth + 1),
    ]),
  );
}

function withoutValue(clause: unknown): unknown {
  if (clause === null || typeof clause !== "object" || !("value" in clause)) return clause;
  return { ...clause, value: "[redacted]" };
}

/**
 * better-auth's own log lines (its `logger.log` option, lib/auth.ts), as
 * `auth.log` lines of ours. Left to itself it console.errors the raw error
 * when a query fails in a route, parameter values and all; here its message
 * and arguments are redacted like every other error we log.
 */
export function betterAuthLog(level: "debug" | "info" | "warn" | "error", message: string, ...args: unknown[]): void {
  write(level === "debug" ? "info" : level, "auth.log", {
    text: authLogValue(message, 0),
    ...(args.length > 0 ? { args: args.map((arg) => authLogValue(arg, 0)) } : {}),
  });
}

const CONSOLE_METHODS = ["error", "warn", "log", "info", "debug"] as const;
const REDACTING = Symbol.for("myapp.redactingConsole");

/** A console argument as it may be printed: an error as its loggable value, text without a failed query's values. */
function consoleValue(value: unknown): unknown {
  if (value instanceof Error) return loggableError(value);
  if (typeof value === "string") return redactQueryParams(value);
  return value;
}

/**
 * The backstop for libraries that print a raw error themselves, past their
 * logger option, as better-auth's fallback join (the second query of a
 * session or account lookup) did until 1.7.20: the failed query's error, its
 * values and its cause's whole. Every console method of `target` prints its
 * arguments through consoleValue. Installed on the API process's console
 * when this module loads; returns how to undo it (tests).
 */
export function redactConsole(target: Pick<Console, (typeof CONSOLE_METHODS)[number]> = console): () => void {
  const undo: Array<() => void> = [];
  for (const method of CONSOLE_METHODS) {
    const raw = target[method];
    if ((raw as { [REDACTING]?: true })[REDACTING]) continue;
    const redacting = Object.assign((...args: unknown[]) => raw.apply(target, args.map(consoleValue)), { [REDACTING]: true as const });
    target[method] = redacting;
    undo.push(() => {
      target[method] = raw;
    });
  }
  return () => {
    for (const step of undo.reverse()) step();
  };
}

redactConsole();

function write(level: "info" | "warn" | "error", event: string, meta: LogMeta): void {
  const requestId = getRequestId();
  const { traceId, spanId } = getTraceIds();
  baseLogger.log({
    level,
    message: event,
    event,
    ...(requestId && meta.requestId === undefined ? { requestId } : {}),
    ...(traceId ? { traceId, spanId } : {}),
    ...meta,
  });
}
