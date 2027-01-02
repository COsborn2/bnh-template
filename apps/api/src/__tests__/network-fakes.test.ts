import { describe, expect, test } from "bun:test";
import { resolveMx } from "node:dns/promises";
import { isPasswordCompromised } from "better-auth/plugins";
import { takeViolations } from "@app/test-support/network-guard";
import {
  REJECTED_TURNSTILE_TOKEN,
  TURNSTILE_TEST_SECRETS,
  turnstileSiteverifyMock,
} from "./network-fakes.js";

// test-preload.ts installs the fakes before any test file loads.
describe("network fakes", () => {
  test("a request to a host nothing fakes is refused instead of reaching the network", async () => {
    await expect(fetch("https://example.com/")).rejects.toThrow("Tests may only reach this machine");
    // Made on purpose: drained, so the guard doesn't fail this test for it.
    expect(takeViolations()).toEqual([{ api: "fetch", target: "https://example.com/" }]);
  });

  test("the Have I Been Pwned range API reports only the listed breached passwords", async () => {
    expect(await isPasswordCompromised("password123")).toBe(true);
    expect(await isPasswordCompromised("xK9#mQ2!vL7$nR4@wP6^")).toBe(false);
  });

  test("every domain has a mail server, except under .invalid", async () => {
    expect(await resolveMx("example.com")).toEqual([{ exchange: "mx.example.com", priority: 10 }]);
    await expect(resolveMx("nowhere.invalid")).rejects.toMatchObject({ code: "ENOTFOUND" });
  });

  test("Turnstile's siteverify answers like Cloudflare's test secrets, and rejects the rejected token", async () => {
    const verify = async (secret: string, response: string) => {
      const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret, response }),
      });
      return (await res.json()) as { success: boolean; "error-codes": string[] };
    };
    const calls = turnstileSiteverifyMock.mock.calls.length;

    expect((await verify(TURNSTILE_TEST_SECRETS.passes, "any-token")).success).toBe(true);
    expect(await verify(TURNSTILE_TEST_SECRETS.fails, "any-token")).toEqual({
      success: false,
      "error-codes": ["invalid-input-response"],
    });
    expect((await verify(TURNSTILE_TEST_SECRETS.spent, "any-token"))["error-codes"]).toEqual(["timeout-or-duplicate"]);
    expect((await verify(TURNSTILE_TEST_SECRETS.passes, REJECTED_TURNSTILE_TOKEN)).success).toBe(false);
    expect((await verify(TURNSTILE_TEST_SECRETS.passes, ""))["error-codes"]).toEqual(["missing-input-response"]);
    expect(turnstileSiteverifyMock.mock.calls.length).toBe(calls + 5);
  });
});
