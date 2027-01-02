/**
 * Hermetic tests: no test may talk to a machine other than this one.
 *
 * Every workspace's `bun test` preloads this (see `./preload.ts` and each
 * workspace's bunfig.toml). It wraps each way a test process can open an
 * outbound connection — `fetch`, `WebSocket`, `Bun.connect`, node:net/tls
 * sockets (which carry node:http/https, pg and ioredis) and node:dns lookups —
 * so that only loopback hosts get through. Anything else is refused with a
 * `NetworkBlockedError` AND recorded, and a global `afterEach` fails the test
 * that made the call even when the code under test swallowed the error (a
 * fail-open DNS check would otherwise hide it).
 *
 * A third-party service a test needs is faked explicitly, per host, with
 * `fakeHttpHost` / `fakeDnsHost` below. Faking at this edge keeps every line
 * of our own code (and the libraries') on the real path, and lets a test pick
 * the answer it wants to validate: a breach hit, a domain without MX records,
 * an outage. Register fakes in `beforeAll` and call the returned uninstall in
 * `afterAll`: they are process-wide, and other files in the same `bun test`
 * run must not inherit them.
 *
 * Not covered: `dns.Resolver` instances (nothing here uses one) and native
 * addons that open their own sockets.
 */
import { afterAll, afterEach, mock } from "bun:test";
import type { LookupAddress, MxRecord } from "node:dns";
import * as realDnsCallbacks from "node:dns";
import * as realDnsPromises from "node:dns/promises";
import net from "node:net";

// ---------------------------------------------------------------------------
// What counts as "this machine"
// ---------------------------------------------------------------------------

/** True for names and addresses that never leave the machine. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "::1" || h === "::" || h === "0.0.0.0") return true;
  if (h.startsWith("::ffff:")) return isLoopbackHost(h.slice("::ffff:".length));
  return net.isIPv4(h) && h.startsWith("127.");
}

// ---------------------------------------------------------------------------
// Violations
// ---------------------------------------------------------------------------

export interface NetworkViolation {
  /** The API that tried to go out, e.g. `fetch`, `dns.resolveMx`, `socket`. */
  api: string;
  /** Where it tried to go: a URL origin + path, a hostname, or host:port. */
  target: string;
}

export class NetworkBlockedError extends Error {
  readonly code = "ERR_TEST_NETWORK_BLOCKED";
  constructor(
    readonly api: string,
    readonly target: string,
  ) {
    super(
      `[network guard] blocked ${api} → ${target}. Tests may only reach this ` +
        `machine; fake the service with fakeHttpHost / fakeDnsHost from ` +
        `@app/test-support/network-guard.`,
    );
    this.name = "NetworkBlockedError";
  }
}

const violations: NetworkViolation[] = [];

function block(api: string, target: string): NetworkBlockedError {
  violations.push({ api, target });
  return new NetworkBlockedError(api, target);
}

/** Drain the recorded violations. For the guard's own tests, which make
 *  blocked calls on purpose and must not then fail in `afterEach`. */
export function takeViolations(): NetworkViolation[] {
  return violations.splice(0);
}

function violationReport(when: string): Error {
  const list = takeViolations()
    .map((v) => `  - ${v.api} → ${v.target}`)
    .join("\n");
  return new Error(
    `[network guard] ${when} tried to reach outside this machine:\n${list}\n` +
      `Fake the service (fakeHttpHost / fakeDnsHost from ` +
      `@app/test-support/network-guard) instead of calling it.`,
  );
}

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

export type FakeHttpHandler = (request: Request) => Response | Promise<Response>;

const httpFakes = new Map<string, FakeHttpHandler>();

/**
 * Answer every `fetch` to `host` (exact hostname, any scheme/port/path) with
 * `handler`, until the returned uninstall function is called. Faking a host
 * that is already faked throws: an earlier file or test leaked its fake.
 */
export function fakeHttpHost(host: string, handler: FakeHttpHandler): () => void {
  const key = host.toLowerCase();
  if (httpFakes.has(key)) {
    throw new Error(`[network guard] ${host} is already faked; uninstall the earlier fake first`);
  }
  httpFakes.set(key, handler);
  return () => {
    if (httpFakes.get(key) === handler) httpFakes.delete(key);
  };
}

export interface FakeDnsAnswers {
  /** `resolveMx` answer. Omitted: ENODATA, as for a domain with no MX records. */
  mx?: MxRecord[];
  /** `lookup` answer. Omitted: ENOTFOUND. */
  addresses?: string[];
  /** Fail every query for the name with this DNS error code instead, e.g.
   *  ENOTFOUND (no such domain), ESERVFAIL or ETIMEOUT (resolver trouble). */
  error?: string;
}

const dnsFakes = new Map<string, FakeDnsAnswers>();

/**
 * Answer DNS queries for `hostname` from `answers`, until the returned
 * uninstall function is called. Record types not listed answer ENODATA, as
 * real DNS does for a name that exists without them.
 */
export function fakeDnsHost(hostname: string, answers: FakeDnsAnswers): () => void {
  const key = hostname.toLowerCase().replace(/\.$/, "");
  if (dnsFakes.has(key)) {
    throw new Error(`[network guard] ${hostname} is already faked; uninstall the earlier fake first`);
  }
  dnsFakes.set(key, answers);
  return () => {
    if (dnsFakes.get(key) === answers) dnsFakes.delete(key);
  };
}

function dnsError(code: string, syscall: string, hostname: string): Error {
  return Object.assign(new Error(`${syscall} ${code} ${hostname}`), {
    code,
    errno: undefined,
    syscall,
    hostname,
  });
}

// ---------------------------------------------------------------------------
// fetch
// ---------------------------------------------------------------------------

function requestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function guardFetch(): void {
  const realFetch = globalThis.fetch;

  async function guardedFetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    let url: URL;
    try {
      url = new URL(requestUrl(input));
    } catch {
      // Relative or malformed: let the real fetch raise its own error.
      return realFetch(input, init);
    }
    const viaUnixSocket = !!(init as { unix?: string } | undefined)?.unix;
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      viaUnixSocket ||
      isLoopbackHost(url.hostname)
    ) {
      return realFetch(input, init);
    }
    const fake = httpFakes.get(url.hostname.toLowerCase());
    if (fake) return fake(new Request(input, init));
    throw block("fetch", `${url.origin}${url.pathname}`);
  }

  const preconnect: typeof fetch.preconnect = (url, options) => {
    const target = new URL(String(url));
    if (!isLoopbackHost(target.hostname)) throw block("fetch.preconnect", target.origin);
    return realFetch.preconnect(url, options);
  };

  globalThis.fetch = Object.assign(guardedFetch, { preconnect }) as typeof fetch;
}

// ---------------------------------------------------------------------------
// WebSocket and Bun.connect
// ---------------------------------------------------------------------------

function guardWebSocket(): void {
  const RealWebSocket = globalThis.WebSocket;
  class GuardedWebSocket extends RealWebSocket {
    constructor(...args: ConstructorParameters<typeof RealWebSocket>) {
      const url = new URL(String(args[0]));
      if (!isLoopbackHost(url.hostname)) throw block("WebSocket", `${url.origin}${url.pathname}`);
      super(...args);
    }
  }
  globalThis.WebSocket = GuardedWebSocket as typeof WebSocket;
}

function guardBunConnect(): void {
  const realConnect = Bun.connect;
  const guarded = (options: { hostname?: string; port?: number; unix?: string }) => {
    if (!options.unix && !isLoopbackHost(options.hostname ?? "localhost")) {
      throw block("Bun.connect", `${options.hostname}:${options.port}`);
    }
    return (realConnect as (o: unknown) => unknown)(options);
  };
  Bun.connect = guarded as typeof Bun.connect;
}

// ---------------------------------------------------------------------------
// node:net / node:tls sockets (node:http/https, pg, ioredis, postgres.js)
// ---------------------------------------------------------------------------

/** The host a `Socket#connect(...)` call is aimed at, or null for a unix
 *  socket path. Accepts every public argument shape plus Node's internal
 *  normalized-array form. */
function socketHost(args: unknown[]): string | null {
  const [first, second] = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
  if (first && typeof first === "object") {
    const options = first as { path?: string; host?: string };
    if (options.path) return null;
    return options.host ?? "localhost";
  }
  if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
    return typeof second === "string" ? second : "localhost";
  }
  return null; // a string path: unix socket
}

function guardSockets(): void {
  const proto = net.Socket.prototype as unknown as {
    connect: (...args: unknown[]) => unknown;
  };
  const realConnect = proto.connect;
  proto.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
    const host = socketHost(args);
    if (host !== null && !isLoopbackHost(host)) throw block("socket", host);
    return realConnect.apply(this, args);
  };
}

// ---------------------------------------------------------------------------
// node:dns and node:dns/promises
// ---------------------------------------------------------------------------

type AnyFn = (...args: never[]) => unknown;

const RECORD_FUNCTIONS: Record<string, string> = {
  resolve: "A",
  resolve4: "A",
  resolve6: "AAAA",
  resolveAny: "ANY",
  resolveCaa: "CAA",
  resolveCname: "CNAME",
  resolveMx: "MX",
  resolveNaptr: "NAPTR",
  resolveNs: "NS",
  resolvePtr: "PTR",
  resolveSoa: "SOA",
  resolveSrv: "SRV",
  resolveTxt: "TXT",
};

/** Node's syscall label for a record query: MX → queryMx, AAAA → queryAaaa. */
function querySyscall(recordType: string): string {
  return `query${recordType[0]}${recordType.slice(1).toLowerCase()}`;
}

/** Answer a query from a fake. `undefined` means the name isn't faked. */
async function answerFromFake(
  fn: string,
  hostname: string,
  options: unknown,
): Promise<unknown> {
  const fake = dnsFakes.get(hostname.toLowerCase().replace(/\.$/, ""));
  if (!fake) return undefined;
  if (fn === "lookup") {
    if (fake.error) throw dnsError(fake.error, "getaddrinfo", hostname);
    const all = !!(options && typeof options === "object" && (options as { all?: boolean }).all);
    const found: LookupAddress[] = (fake.addresses ?? []).map((address) => ({
      address,
      family: net.isIPv6(address) ? 6 : 4,
    }));
    if (found.length === 0) throw dnsError("ENOTFOUND", "getaddrinfo", hostname);
    return all ? found : found[0];
  }
  const syscall = querySyscall(RECORD_FUNCTIONS[fn] ?? "A");
  if (fake.error) throw dnsError(fake.error, syscall, hostname);
  if (fn === "resolveMx" && fake.mx) return fake.mx;
  if ((fn === "resolve" || fn === "resolve4" || fn === "resolve6") && fake.addresses) {
    const wantV6 = fn === "resolve6";
    const matching = fake.addresses.filter((a) => net.isIPv6(a) === wantV6);
    if (matching.length > 0) return matching;
  }
  throw dnsError("ENODATA", syscall, hostname);
}

/** Wrap a node:dns/promises function: loopback and IP literals (which a
 *  lookup answers without a query) pass through, fakes answer, the rest is
 *  blocked. `reverse`/`lookupService` take an address, never a fake. */
function guardDnsPromise(fn: string, real: AnyFn): AnyFn {
  return (async (target: string, ...rest: unknown[]) => {
    const passThrough =
      isLoopbackHost(target) || (fn === "lookup" && net.isIP(target) !== 0);
    if (passThrough) return (real as (...a: unknown[]) => unknown)(target, ...rest);
    if (fn !== "reverse" && fn !== "lookupService") {
      const answer = await answerFromFake(fn, target, rest[0]);
      if (answer !== undefined) return answer;
    }
    throw block(`dns.${fn}`, target);
  }) as AnyFn;
}

/** The same for the callback API: route through the promise wrapper, except
 *  for pass-through calls, which keep the real callback semantics. */
function guardDnsCallback(fn: string, real: AnyFn, guardedPromise: AnyFn): AnyFn {
  return ((target: string, ...rest: unknown[]) => {
    const passThrough =
      isLoopbackHost(target) || (fn === "lookup" && net.isIP(target) !== 0);
    if (passThrough) return (real as (...a: unknown[]) => unknown)(target, ...rest);
    const callback = rest.pop() as (err: Error | null, ...results: unknown[]) => void;
    (guardedPromise as (...a: unknown[]) => Promise<unknown>)(target, ...rest).then(
      (result) => {
        if (fn === "lookup" && !Array.isArray(result)) {
          const { address, family } = result as LookupAddress;
          callback(null, address, family);
        } else {
          callback(null, result);
        }
      },
      (err: Error) => callback(err),
    );
  }) as AnyFn;
}

function isGuardedDnsFunction(name: string): boolean {
  return name === "lookup" || name === "lookupService" || name === "reverse" || name in RECORD_FUNCTIONS;
}

function guardDns(): void {
  // Copy the real functions BEFORE mocking: mock.module patches the module
  // namespace objects in place.
  const promiseApi: Record<string, unknown> = { ...realDnsPromises };
  const callbackApi: Record<string, unknown> = { ...realDnsCallbacks };
  delete promiseApi.default;
  delete callbackApi.default;

  const guardedPromises: Record<string, unknown> = { ...promiseApi };
  for (const [name, value] of Object.entries(promiseApi)) {
    if (typeof value === "function" && isGuardedDnsFunction(name)) {
      guardedPromises[name] = guardDnsPromise(name, value as AnyFn);
    }
  }

  const guardedCallbacks: Record<string, unknown> = { ...callbackApi, promises: guardedPromises };
  for (const [name, value] of Object.entries(callbackApi)) {
    const promiseVersion = guardedPromises[name];
    if (typeof value === "function" && isGuardedDnsFunction(name) && typeof promiseVersion === "function") {
      guardedCallbacks[name] = guardDnsCallback(name, value as AnyFn, promiseVersion as AnyFn);
    }
  }

  mock.module("node:dns/promises", () => ({ ...guardedPromises, default: guardedPromises }));
  mock.module("node:dns", () => ({ ...guardedCallbacks, default: guardedCallbacks }));
}

// ---------------------------------------------------------------------------
// Install
// ---------------------------------------------------------------------------

const INSTALLED = Symbol.for("myapp.test-support.network-guard");

/** Install the guard and its failing `afterEach`/`afterAll` checks. Idempotent. */
export function installNetworkGuard(): void {
  const g = globalThis as { [INSTALLED]?: true };
  if (g[INSTALLED]) return;
  g[INSTALLED] = true;

  guardFetch();
  guardWebSocket();
  guardBunConnect();
  guardSockets();
  guardDns();

  afterEach(() => {
    if (violations.length > 0) throw violationReport("This test");
  });
  // Calls made outside any test: at a test file's top level, or by work a
  // test left running after it finished.
  afterAll(() => {
    if (violations.length > 0) throw violationReport("Code outside a test");
  });
}
