/**
 * Sending (index.ts), with Resend's API stubbed through `fetch`. The links
 * these emails carry are credentials (a reset link sets a new password), so a send that fails logs what went wrong and never
 * the link or the recipient. Only dev mode (no RESEND_API_KEY, outside
 * production) prints the email, link and all, for whoever runs the app.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { sendPasswordResetEmail, sendVerificationEmail } from "./index.js";

const APP_NAME = process.env.APP_NAME || "MyApp";
const TO = "theo@example.com";
const VERIFY_URL = "https://app.example/api/auth/verify-email?token=VERIFY_TOKEN";
const RESET_URL = "https://app.example/api/auth/reset-password/RESET_TOKEN?callbackURL=%2Fauth%2Freset";

const ORIGINAL = { key: process.env.RESEND_API_KEY, nodeEnv: process.env.NODE_ENV, fetch: globalThis.fetch };

function restoreEnv(name: "RESEND_API_KEY" | "NODE_ENV", value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

type FakeRequest = { url: string; headers: Headers; body: unknown };

/** Everything printed to the console, a line per call. */
let printed: string[] = [];
/** What Resend's API was sent, and how it answers. */
let requests: FakeRequest[] = [];
let answer: (request: FakeRequest) => Response = () => Response.json({ id: "em_1" });
let spies: Mock<(...args: never[]) => unknown>[] = [];

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")) as unknown };
  requests.push(request);
  return answer(request);
}

beforeEach(() => {
  printed = [];
  requests = [];
  answer = () => Response.json({ id: "em_1" });
  spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map((arg) => (typeof arg === "string" ? arg : Bun.inspect(arg))).join(" "));
    }),
  );
  globalThis.fetch = Object.assign(fakeFetch, { preconnect: ORIGINAL.fetch.preconnect });
});

afterEach(() => {
  for (const spy of spies) spy.mockRestore();
  globalThis.fetch = ORIGINAL.fetch;
  restoreEnv("RESEND_API_KEY", ORIGINAL.key);
  restoreEnv("NODE_ENV", ORIGINAL.nodeEnv);
});

/** How Resend refuses a whole request. */
const failures: Record<string, () => Response> = {
  "a rate limit": () =>
    Response.json(
      { name: "rate_limit_exceeded", statusCode: 429, message: "Too many requests. You can only make 2 requests per second." },
      { status: 429 },
    ),
  "an unverified sender": () =>
    Response.json(
      {
        name: "validation_error",
        statusCode: 403,
        message: "You can only send testing emails to your own email address (owner@example.org).",
      },
      { status: 403 },
    ),
  "an outage": () => {
    throw new TypeError("fetch failed");
  },
};

describe("a send Resend refuses", () => {
  for (const [what, respond] of Object.entries(failures)) {
    test(`(${what}) logs what went wrong, never the link or the recipient`, async () => {
      process.env.RESEND_API_KEY = "re_test";
      answer = respond;

      const verification = await sendVerificationEmail(TO, VERIFY_URL);
      const reset = await sendPasswordResetEmail(TO, RESET_URL);

      expect(verification.id).toBeNull();
      expect(verification.error).not.toBeNull();
      expect(reset.error?.name).toBe(verification.error!.name);
      // Each was tried once.
      expect(requests).toHaveLength(2);
      const output = printed.join("\n");
      expect(output).toContain(`[email] The verification email wasn't sent: ${verification.error!.name}`);
      expect(output).toContain(`[email] The password reset email wasn't sent: ${reset.error!.name}`);
      for (const secret of ["VERIFY_TOKEN", "RESET_TOKEN", "token=", "app.example", TO, "owner@example.org"]) {
        expect(output).not.toContain(secret);
      }
    });
  }

  test("the provider's message is kept, with any address in it masked", async () => {
    process.env.RESEND_API_KEY = "re_test";
    answer = failures["an unverified sender"]!;
    await sendVerificationEmail(TO, VERIFY_URL);
    expect(printed).toEqual([
      "[email] The verification email wasn't sent: validation_error 403: You can only send testing emails to your own email address ([address]).",
    ]);
  });
});

describe("without RESEND_API_KEY", () => {
  test("dev mode prints the email, link and all, and sends nothing", async () => {
    delete process.env.RESEND_API_KEY;
    process.env.NODE_ENV = "development";
    const result = await sendVerificationEmail(TO, VERIFY_URL);
    expect(result).toEqual({ id: "dev-mode", error: null });
    expect(requests).toEqual([]);
    expect(printed).toEqual([
      "[email] (dev mode) No RESEND_API_KEY set",
      `[email] To: ${TO}`,
      `[email] Subject: Verify your email — ${APP_NAME}`,
      `[email] Action URL: ${VERIFY_URL}`,
    ]);
  });

  test("production prints nothing of the email, and says it wasn't sent", async () => {
    delete process.env.RESEND_API_KEY;
    process.env.NODE_ENV = "production";
    const result = await sendVerificationEmail(TO, VERIFY_URL);
    expect(result).toEqual({ id: null, error: { name: "missing_api_key", statusCode: null, message: "RESEND_API_KEY isn't set" } });
    expect(requests).toEqual([]);
    expect(printed).toEqual(["[email] The verification email wasn't sent: RESEND_API_KEY isn't set"]);
  });
});

test("a send that goes out returns Resend's id and prints nothing", async () => {
  process.env.RESEND_API_KEY = "re_test";
  expect(await sendPasswordResetEmail(TO, RESET_URL)).toEqual({ id: "em_1", error: null });
  expect(printed).toEqual([]);
  expect(requests[0]!.url).toEndWith("/emails");
  expect(requests[0]!.body).toMatchObject({ to: TO, subject: `Reset your password — ${APP_NAME}` });
});
