/**
 * Stand-ins for the third-party services the API calls, installed for every
 * API test file by src/test-preload.ts so the suites never touch the network:
 *
 *  - DNS MX lookups (services/email-validation.ts): every domain has a mail
 *    server except those under the reserved `.invalid` TLD (RFC 2606), which
 *    answer ENOTFOUND like a real domain without one.
 *  - Have I Been Pwned's range API (better-auth's haveIBeenPwned plugin and
 *    routes/account.ts): answers in the real `SUFFIX:COUNT` format, reporting
 *    only BREACHED_PASSWORDS as compromised, so the plugin's hashing and
 *    parsing still run for real.
 *  - Cloudflare Turnstile's siteverify (better-auth's captcha plugin, on
 *    requests through the app): answers like the real one does for
 *    Cloudflare's test secrets (TURNSTILE_TEST_SECRETS), which accept any
 *    token but REJECTED_TURNSTILE_TOKEN. Any other secret is a real one: it
 *    accepts only a solvedTurnstileToken.
 *
 * Anything else that isn't this machine is refused, and fails the test that
 * tried it, by the network guard every workspace preloads
 * (packages/test-support): fake a new integration here.
 */

import { mock } from "bun:test";
import { createHash } from "node:crypto";
import * as realDns from "node:dns/promises";
import { fakeHttpHost } from "@app/test-support/network-guard";

/** Passwords the fake Have I Been Pwned range API reports as breached. */
export const BREACHED_PASSWORDS = ["password", "password123", "123456"];

type MxRecord = { exchange: string; priority: number };

/** The fake resolver's default answer; tests may override `resolveMxMock`. */
export function defaultResolveMx(domain: string): Promise<MxRecord[]> {
  if (domain === "invalid" || domain.endsWith(".invalid")) {
    const error: NodeJS.ErrnoException = new Error(`queryMx ENOTFOUND ${domain}`);
    error.code = "ENOTFOUND";
    return Promise.reject(error);
  }
  return Promise.resolve([{ exchange: `mx.${domain}`, priority: 10 }]);
}

export const resolveMxMock = mock(defaultResolveMx);

function pwnedRange(prefix: string): string {
  return BREACHED_PASSWORDS.map((password) =>
    createHash("sha1").update(password).digest("hex").toUpperCase(),
  )
    .filter((hash) => hash.startsWith(prefix.toUpperCase()))
    .map((hash) => `${hash.slice(5)}:1000`)
    .join("\r\n");
}

/**
 * Cloudflare's Turnstile test secrets: one always passes, one always fails,
 * one answers as if the token was already spent.
 */
export const TURNSTILE_TEST_SECRETS = {
  passes: "1x0000000000000000000000000000000AA",
  fails: "2x0000000000000000000000000000000AA",
  spent: "3x0000000000000000000000000000000AA",
} as const;

/** A token the fake siteverify rejects under any secret, like a forged or expired one. */
export const REJECTED_TURNSTILE_TOKEN = "rejected-turnstile-token";

const SOLVED_PREFIX = "solved:";

/** A token from a real widget: where it was solved, and for which form. */
export function solvedTurnstileToken(claims: { hostname: string; action?: string }): string {
  return SOLVED_PREFIX + JSON.stringify(claims);
}

/** The fake siteverify endpoint; tests may override it (e.g. a 500). */
export const turnstileSiteverifyMock = mock(async (request: Request): Promise<Response> => {
  // better-auth's captcha plugin posts JSON.
  const { secret, response } = (await request.json()) as { secret?: string; response?: string };
  const fail = (code: string) => Response.json({ success: false, "error-codes": [code] });
  if (!secret) return fail("missing-input-secret");
  if (!response) return fail("missing-input-response");
  if (secret === TURNSTILE_TEST_SECRETS.fails) return fail("invalid-input-response");
  if (secret === TURNSTILE_TEST_SECRETS.spent) return fail("timeout-or-duplicate");
  if (response === REJECTED_TURNSTILE_TOKEN) return fail("invalid-input-response");
  const pass = (claims: object) => Response.json({ success: true, "error-codes": [], ...claims });
  // Whatever the page, a test secret names example.com and no action.
  if (secret === TURNSTILE_TEST_SECRETS.passes) return pass({ hostname: "example.com" });
  if (!response.startsWith(SOLVED_PREFIX)) return fail("invalid-input-response");
  return pass(JSON.parse(response.slice(SOLVED_PREFIX.length)) as object);
});

export function installNetworkFakes(): void {
  mock.module("node:dns/promises", () => ({ ...realDns, resolveMx: resolveMxMock }));

  fakeHttpHost("api.pwnedpasswords.com", (request) => {
    const prefix = new URL(request.url).pathname.split("/").pop() ?? "";
    return new Response(pwnedRange(prefix), { headers: { "content-type": "text/plain" } });
  });
  fakeHttpHost("challenges.cloudflare.com", (request) => {
    if (new URL(request.url).pathname !== "/turnstile/v0/siteverify") return new Response("Not Found", { status: 404 });
    return turnstileSiteverifyMock(request);
  });
}
