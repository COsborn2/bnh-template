import { describe, test, expect } from "bun:test";
import { createEmailVerificationToken } from "better-auth/api";
import { VERIFIED_SIGN_IN_PATH, buildVerificationUrl } from "../lib/auth.js";

const SECRET = "a-secret-only-for-these-tokens";
const VERIFY = "https://example.com/api/auth/verify-email";

describe("buildVerificationUrl", () => {
  test("a new address's link lands on sign-in, which says it's verified (verifying signs nobody in)", async () => {
    expect(VERIFIED_SIGN_IN_PATH).toBe("/auth/login?verified=1");
    // As better-auth signs one for a sign-up or a resend.
    const token = await createEmailVerificationToken(SECRET, "new@example.com", undefined, 3600, { userId: "u1" });
    const url = new URL(buildVerificationUrl(`${VERIFY}?token=${token}&callbackURL=%2F`));

    expect(url.searchParams.get("callbackURL")).toBe(VERIFIED_SIGN_IN_PATH);
    expect(url.searchParams.get("token")).toBe(token);
  });

  test("a changed address's link lands on the dashboard, in the session that asked for the change", async () => {
    const token = await createEmailVerificationToken(SECRET, "old@example.com", "new@example.com", 3600, {
      requestType: "change-email-verification",
      userId: "u1",
    });
    const url = new URL(buildVerificationUrl(`${VERIFY}?token=${token}&callbackURL=%2Faccount`));

    expect(url.searchParams.getAll("callbackURL")).toEqual(["/dashboard"]);
    expect(url.searchParams.get("token")).toBe(token);
  });

  test("adds callbackURL when not present", () => {
    const url = new URL(buildVerificationUrl(`${VERIFY}?token=abc123`));

    expect(url.searchParams.get("callbackURL")).toBe(VERIFIED_SIGN_IN_PATH);
    expect(url.searchParams.get("token")).toBe("abc123");
  });

  test("replaces existing callbackURL instead of duplicating", () => {
    const url = new URL(buildVerificationUrl(`${VERIFY}?token=abc123&callbackURL=/evil`));

    // Only one callbackURL param.
    expect(url.searchParams.getAll("callbackURL")).toEqual([VERIFIED_SIGN_IN_PATH]);
    expect(url.searchParams.get("token")).toBe("abc123");
  });

  test("preserves all other query parameters", () => {
    const url = new URL(buildVerificationUrl(`${VERIFY}?token=xyz&foo=bar&baz=qux`));

    expect(url.searchParams.get("token")).toBe("xyz");
    expect(url.searchParams.get("foo")).toBe("bar");
    expect(url.searchParams.get("baz")).toBe("qux");
    expect(url.searchParams.get("callbackURL")).toBe(VERIFIED_SIGN_IN_PATH);
  });
});
