import { beforeEach, describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { username } from "better-auth/plugins";
import { TURNSTILE_ACTIONS } from "@app/shared";
import {
  REJECTED_TURNSTILE_TOKEN,
  TURNSTILE_TEST_SECRETS,
  solvedTurnstileToken,
  turnstileSiteverifyMock,
} from "../__tests__/network-fakes.js";
import { betterAuthBaseUrl } from "./config.js";
import { isTurnstileTestSecret, turnstileHostnames, turnstilePlugins } from "./turnstile.js";

const ORIGIN = "https://app.example.com";
const HOSTNAME = "app.example.com";

const siteverifyCalls = () => turnstileSiteverifyMock.mock.calls.length;
let callsBefore = 0;
beforeEach(() => {
  callsBefore = siteverifyCalls();
});

/** A real Better Auth instance (in-memory database) behind our plugins. */
function post(
  path: string,
  token: string | null,
  options: Parameters<typeof turnstilePlugins>[0] = {},
): Promise<Response> {
  const auth = betterAuth({
    baseURL: ORIGIN,
    basePath: "/api/auth",
    secret: "test-secret-that-is-long-enough-for-validation",
    emailAndPassword: { enabled: true, sendResetPassword: async () => {} },
    emailVerification: { sendVerificationEmail: async () => {} },
    logger: { disabled: true },
    plugins: [
      ...turnstilePlugins({
        secretKey: "0x4AAAAAAA-not-a-real-secret",
        hostnames: [HOSTNAME],
        isProduction: true,
        ...options,
      }),
      username(),
    ],
  });
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        ...(token ? { "x-captcha-response": token } : {}),
      },
      body: JSON.stringify({
        name: "Captcha Test",
        email: "someone@example.com",
        username: "someone",
        password: "Str0ng!Pass#2025",
      }),
    }),
  );
}

const ENDPOINTS = [
  ["/sign-up/email", TURNSTILE_ACTIONS.signUp],
  ["/sign-in/email", TURNSTILE_ACTIONS.login],
  ["/sign-in/username", TURNSTILE_ACTIONS.login],
  ["/request-password-reset", TURNSTILE_ACTIONS.passwordReset],
  ["/send-verification-email", TURNSTILE_ACTIONS.verifyEmail],
] as const;

describe("turnstilePlugins", () => {
  test.each(ENDPOINTS)("%s lets a %s token from our hostname through", async (path, action) => {
    const res = await post(path, solvedTurnstileToken({ hostname: HOSTNAME, action }));

    // Signing in still answers 401: there is no such account.
    expect(res.status).toBe(path.startsWith("/sign-in/") ? 401 : 200);
    expect(siteverifyCalls()).toBe(callsBefore + 1);
  });

  test.each(ENDPOINTS)("%s refuses a request without a token", async (path) => {
    const res = await post(path, null);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "MISSING_RESPONSE" });
    expect(siteverifyCalls()).toBe(callsBefore);
  });

  test.each(ENDPOINTS)("%s refuses a token solved for another form", async (path) => {
    const res = await post(path, solvedTurnstileToken({ hostname: HOSTNAME, action: "some-other-form" }));

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "VERIFICATION_FAILED" });
  });

  test("refuses a token solved on another hostname", async () => {
    const token = solvedTurnstileToken({ hostname: "localhost", action: TURNSTILE_ACTIONS.login });
    expect((await post("/sign-in/email", token)).status).toBe(403);
  });

  test("a test secret is only checked for success outside production", async () => {
    const options = { secretKey: TURNSTILE_TEST_SECRETS.passes, isProduction: false };
    expect((await post("/sign-up/email", "any-token", options)).status).toBe(200);
    expect((await post("/sign-up/email", REJECTED_TURNSTILE_TOKEN, options)).status).toBe(403);
  });

  test("production refuses everyone under a test secret, which accepts any token", async () => {
    const options = { secretKey: TURNSTILE_TEST_SECRETS.passes, isProduction: true };
    expect((await post("/sign-up/email", "any-token", options)).status).toBe(403);
  });
});

test("isTurnstileTestSecret knows Cloudflare's test secrets from a real one", () => {
  for (const secret of Object.values(TURNSTILE_TEST_SECRETS)) expect(isTurnstileTestSecret(secret)).toBe(true);
  expect(isTurnstileTestSecret("0x4AAAAAAA-not-a-real-secret")).toBe(false);
  expect(isTurnstileTestSecret("")).toBe(false);
});

describe("turnstileHostnames", () => {
  test("falls back to the app's own hostname", () => {
    const own = new URL(betterAuthBaseUrl).hostname;
    expect(turnstileHostnames("")).toEqual([own]);
    expect(turnstileHostnames(" , ")).toEqual([own]);
  });

  test("reads a comma-separated list", () => {
    expect(turnstileHostnames("app.example.com, WWW.example.com")).toEqual(["app.example.com", "www.example.com"]);
  });
});
