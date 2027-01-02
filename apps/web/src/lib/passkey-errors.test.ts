import { describe, expect, test } from "bun:test";
import { describePasskeyError } from "./passkey-errors";

describe("describePasskeyError", () => {
  test("a session older than a day asks for a fresh sign-in", () => {
    const failure = describePasskeyError("add", {
      code: "SESSION_NOT_FRESH",
      status: 403,
      message: "Session is not fresh",
    });
    expect(failure.reason).toBe("stale-session");
    expect(failure.message).toBe(
      "For your security, sign in again before adding a passkey.",
    );
  });

  test("a dismissed prompt reads as cancelled, not as an error", () => {
    for (const code of [
      "ERROR_CEREMONY_ABORTED",
      "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
    ]) {
      const failure = describePasskeyError("add", { code, status: 400 });
      expect(failure.reason).toBe("cancelled");
      expect(failure.message).toBe("Passkey setup was cancelled.");
    }
  });

  test("a sign-in that didn't finish also points at having no passkey yet", () => {
    // The browser doesn't say whether the prompt was dismissed or the device
    // simply holds no passkey for this site.
    const failure = describePasskeyError("sign-in", {
      code: "AUTH_CANCELLED",
      status: 400,
      message: "auth cancelled",
    });
    expect(failure.reason).toBe("cancelled");
    expect(failure.message).toContain("haven't added a passkey yet");
  });

  test("adding the same authenticator twice says it is already there", () => {
    const failure = describePasskeyError("add", {
      code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED",
      status: 400,
    });
    expect(failure.reason).toBe("already-registered");
    expect(failure.message).toContain("already has a passkey");
  });

  test("a passkey removed from the account is named as such", () => {
    const failure = describePasskeyError("sign-in", {
      code: "PASSKEY_NOT_FOUND",
      status: 401,
      message: "Passkey not found",
    });
    expect(failure.reason).toBe("unknown-passkey");
    expect(failure.message).toContain("isn't linked");
  });

  test("rate limiting wins over whatever code came with it", () => {
    const failure = describePasskeyError("sign-in", {
      code: "AUTH_CANCELLED",
      status: 429,
    });
    expect(failure.reason).toBe("rate-limited");
  });

  test("a refused sign-in keeps the server's reason", () => {
    const failure = describePasskeyError("sign-in", {
      code: "BANNED_USER",
      status: 403,
      message: "You have been banned from this application.",
    });
    expect(failure.reason).toBe("failed");
    expect(failure.message).toBe("You have been banned from this application.");
  });

  test("an impersonating admin is told why adding is refused", () => {
    const failure = describePasskeyError("add", {
      status: 403,
      message: "Not available while impersonating",
    });
    expect(failure.message).toBe("Not available while impersonating");
  });

  test("anything else falls back to generic copy, never the raw message", () => {
    expect(
      describePasskeyError("add", {
        code: "UNKNOWN_ERROR",
        status: 500,
        message: "TypeError: undefined is not a function",
      }).message,
    ).toBe("Couldn't add the passkey. Please try again.");
    expect(
      describePasskeyError("sign-in", { code: "AUTHENTICATION_FAILED", status: 400 })
        .message,
    ).toBe("Passkey sign-in failed. Please try again or sign in another way.");
  });
});
