/**
 * POST /api/auth/sign-up/email through the PRODUCTION Hono app and a real
 * database. Every check that leans on a third party runs for real against its
 * fake (network-fakes.ts), in this order: Turnstile (better-auth's captcha
 * plugin, on the raw request), the email's domain (hooks.before), then Have I
 * Been Pwned, when the endpoint hashes the password.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
// Stop with directions when there is no usable database.
import "./require-database.js";
import { eq } from "drizzle-orm";
import { db } from "@app/db";
import { user as userTable } from "@app/db/schema";
import { MAX_NAME_LENGTH } from "@app/shared";
import { REJECTED_TURNSTILE_TOKEN, resolveMxMock, turnstileSiteverifyMock } from "./network-fakes.js";

const { app } = await import("../app.js");
const { createAndLoginUser, uniqueEmail, uniqueUsername } = await import("./setup.js");
const { betterAuthBaseUrl } = await import("../lib/config.js");

const PASSWORD = "Str0ng!Pass#2025";

// Sign-ups are rate limited per client address (kept in Redis across runs),
// so every request comes from its own.
function freshClientIp(): string {
  const octet = () => Math.floor(Math.random() * 254) + 1;
  return `198.18.${octet()}.${octet()}`;
}

async function signUp(
  body: { email: string; name?: string; password?: string },
  captcha: string | null = "any-token",
): Promise<Response> {
  return await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: betterAuthBaseUrl,
      "x-real-ip": freshClientIp(),
      ...(captcha ? { "x-captcha-response": captcha } : {}),
    },
    body: JSON.stringify({ name: "Sign Up Test", username: uniqueUsername("signup"), password: PASSWORD, ...body }),
  });
}

async function userByEmail(email: string) {
  const [row] = await db.select().from(userTable).where(eq(userTable.email, email)).limit(1);
  return row;
}

const turnstileCalls = () => turnstileSiteverifyMock.mock.calls.length;
const mxCalls = () => resolveMxMock.mock.calls.length;
let callsBefore = { turnstile: 0, mx: 0 };
beforeEach(() => {
  callsBefore = { turnstile: turnstileCalls(), mx: mxCalls() };
});

describe("sign-up through the production app", () => {
  test("a clean sign-up creates an unverified account and signs nobody in", async () => {
    const email = uniqueEmail("signup");
    const res = await signUp({ email });

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie") ?? "").not.toContain("session_token");
    expect(await userByEmail(email)).toMatchObject({ name: "Sign Up Test", emailVerified: false });
    expect(turnstileCalls()).toBe(callsBefore.turnstile + 1);
    expect(mxCalls()).toBe(callsBefore.mx + 1);
  });

  // The login form sends EMAIL_NOT_VERIFIED, and no other 403, to the
  // verification page (apps/web/src/components/auth/login-form.tsx).
  test("signing in before verifying says so by code, by email or username", async () => {
    const email = uniqueEmail("signup");
    expect((await signUp({ email })).status).toBe(200);
    const username = (await userByEmail(email))?.username;
    const attempts = [
      ["/api/auth/sign-in/email", { email }],
      ["/api/auth/sign-in/username", { username }],
    ] as const;
    for (const [path, identifier] of attempts) {
      const res = await app.request(path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: betterAuthBaseUrl,
          "x-real-ip": freshClientIp(),
          "x-captcha-response": "any-token",
        },
        body: JSON.stringify({ ...identifier, password: PASSWORD }),
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
    }
  });

  test("without a captcha token, or with one Turnstile rejects, nothing else is asked", async () => {
    const email = uniqueEmail("signup");
    const missing = await signUp({ email }, null);
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ code: "MISSING_RESPONSE" });
    const rejected = await signUp({ email }, REJECTED_TURNSTILE_TOKEN);
    expect(rejected.status).toBe(403);
    expect(await rejected.json()).toMatchObject({ code: "VERIFICATION_FAILED" });

    expect(mxCalls()).toBe(callsBefore.mx);
    expect(await userByEmail(email)).toBeUndefined();
  });

  test("a domain without a mail server is refused; a disposable one without a DNS query", async () => {
    const noMail = await signUp({ email: "someone@no-mail.invalid" });
    expect(noMail.status).toBe(400);
    expect(mxCalls()).toBe(callsBefore.mx + 1);

    const disposable = await signUp({ email: "throwaway@mailinator.com" });
    expect(disposable.status).toBe(400);
    expect(mxCalls()).toBe(callsBefore.mx + 1);
  });

  test("a breached password is refused", async () => {
    const email = uniqueEmail("signup");
    const res = await signUp({ email, password: "password123" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "PASSWORD_COMPROMISED" });
    expect(await userByEmail(email)).toBeUndefined();
  });
});

describe("names", () => {
  const longest = "n".repeat(MAX_NAME_LENGTH);

  test("sign-up takes the longest name allowed and refuses a longer one", async () => {
    const tooLong = uniqueEmail("signup");
    const refused = await signUp({ email: tooLong, name: `${longest}n` });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ message: "That name is too long" });
    expect(await userByEmail(tooLong)).toBeUndefined();

    const fits = uniqueEmail("signup");
    expect((await signUp({ email: fits, name: longest })).status).toBe(200);
  });

  test("so does changing it", async () => {
    const { user, cookieHeader } = await createAndLoginUser();
    const rename = (name: string) =>
      app.request("/api/auth/update-user", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: betterAuthBaseUrl,
          cookie: cookieHeader,
          "x-real-ip": freshClientIp(),
        },
        body: JSON.stringify({ name }),
      });
    const nameNow = async () =>
      (await db.select({ name: userTable.name }).from(userTable).where(eq(userTable.id, user.id)))[0]?.name;

    expect((await rename(`${longest}n`)).status).toBe(400);
    expect(await nameNow()).not.toContain(longest);
    expect((await rename(longest)).status).toBe(200);
    expect(await nameNow()).toBe(longest);
  });
});

describe("GET /api/sign-in-options", () => {
  const saved = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  beforeAll(() => {
    set("GOOGLE_CLIENT_ID", undefined);
    set("GOOGLE_CLIENT_SECRET", undefined);
  });
  afterAll(() => {
    set("GOOGLE_CLIENT_ID", saved.id);
    set("GOOGLE_CLIENT_SECRET", saved.secret);
  });

  test("says whether Google is configured, to anyone", async () => {
    const google = async () => await (await app.request("/api/sign-in-options")).json();
    expect(await google()).toEqual({ google: false });
    set("GOOGLE_CLIENT_ID", "id");
    set("GOOGLE_CLIENT_SECRET", "secret");
    expect(await google()).toEqual({ google: true });
  });
});
