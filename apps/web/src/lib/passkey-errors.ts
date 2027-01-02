/**
 * Friendly copy for a failed passkey step. Kept apart from lib/passkeys.ts
 * (which loads the WebAuthn client) so pages can import the copy — and tests
 * can exercise it — without pulling that code in.
 *
 * Codes come from three places: better-auth's API errors (`SESSION_NOT_FRESH`,
 * `PASSKEY_NOT_FOUND`), the passkey client (`AUTH_CANCELLED`), and
 * @simplewebauthn/browser's `WebAuthnError` codes (`ERROR_*`).
 */

const appName = process.env.NEXT_PUBLIC_APP_NAME || "MyApp";

export type PasskeyAction = "add" | "sign-in";

export type PasskeyFailureReason =
  | "unsupported"
  | "cancelled"
  | "stale-session"
  | "already-registered"
  | "unknown-passkey"
  | "rate-limited"
  | "failed";

export interface PasskeyFailure {
  reason: PasskeyFailureReason;
  message: string;
}

export interface PasskeyErrorInput {
  code?: string | null;
  status?: number | null;
  message?: string | null;
}

export const PASSKEYS_UNSUPPORTED: PasskeyFailure = {
  reason: "unsupported",
  message: "This browser doesn't support passkeys.",
};

// The browser reports a dismissed prompt, a timeout and "no passkey for this
// site on this device" identically (NotAllowedError), on purpose — so the
// sign-in copy has to cover all three.
const CANCELLED_CODES = new Set([
  "AUTH_CANCELLED",
  "ERROR_CEREMONY_ABORTED",
  "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
]);

export function describePasskeyError(
  action: PasskeyAction,
  error: PasskeyErrorInput,
): PasskeyFailure {
  if (error.status === 429) {
    return {
      reason: "rate-limited",
      message: "Too many attempts. Please wait a minute and try again.",
    };
  }
  if (error.code === "SESSION_NOT_FRESH") {
    return {
      reason: "stale-session",
      message: "For your security, sign in again before adding a passkey.",
    };
  }
  if (error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return {
      reason: "already-registered",
      message: "This device already has a passkey for your account.",
    };
  }
  if (error.code === "PASSKEY_NOT_FOUND") {
    return {
      reason: "unknown-passkey",
      message: `That passkey isn't linked to a ${appName} account any more. Sign in another way.`,
    };
  }
  if (error.code && CANCELLED_CODES.has(error.code)) {
    return {
      reason: "cancelled",
      message:
        action === "add"
          ? "Passkey setup was cancelled."
          : "Passkey sign-in didn't finish. If you haven't added a passkey yet, sign in another way first.",
    };
  }
  // The API's own refusals say why (a banned account at sign-in, "Not
  // available while impersonating" when adding), so pass those through
  // rather than a generic failure.
  if (error.status === 403 && error.message) {
    return { reason: "failed", message: error.message };
  }
  return {
    reason: "failed",
    message:
      action === "add"
        ? "Couldn't add the passkey. Please try again."
        : "Passkey sign-in failed. Please try again or sign in another way.",
  };
}
