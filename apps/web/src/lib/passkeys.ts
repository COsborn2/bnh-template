/**
 * The two passkey ceremonies that need the browser's WebAuthn API: adding a
 * passkey (Settings) and signing in with one (the login form). Listing and
 * removing are plain requests, made where they're used.
 *
 * Load this with `await import("@/lib/passkeys")` from the click handler:
 * it carries the WebAuthn client, which nobody needs until they press the
 * button, so it stays out of the login and settings bundles.
 */
import { createAuthClient } from "better-auth/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { authClient } from "@/lib/auth-client";
import {
  PASSKEYS_UNSUPPORTED,
  describePasskeyError,
  type PasskeyFailure,
} from "@/lib/passkey-errors";

export type PasskeyResult = { ok: true } | ({ ok: false } & PasskeyFailure);

// A client of its own, not a plugin of the shared authClient, which every page
// loads.
const passkeyAuthClient = createAuthClient({
  baseURL: "",
  plugins: [passkeyClient()],
});

function browserSupportsPasskeys(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function"
  );
}

/** Create a passkey for the signed-in user. `name` labels it in Settings. */
export async function addPasskey(name?: string): Promise<PasskeyResult> {
  if (!browserSupportsPasskeys()) return { ok: false, ...PASSKEYS_UNSUPPORTED };
  const trimmed = name?.trim();
  const { error } = await passkeyAuthClient.passkey.addPasskey(
    trimmed ? { name: trimmed } : undefined,
  );
  if (error) return { ok: false, ...describePasskeyError("add", error) };
  return { ok: true };
}

/** Sign in with whichever passkey the person picks; sets the session cookie. */
export async function signInWithPasskey(): Promise<PasskeyResult> {
  if (!browserSupportsPasskeys()) return { ok: false, ...PASSKEYS_UNSUPPORTED };
  const { error } = await passkeyAuthClient.signIn.passkey();
  if (error) return { ok: false, ...describePasskeyError("sign-in", error) };
  // The session belongs to the shared client, which didn't make this request:
  // have it look again, as its own sign-ins do.
  authClient.$store.notify("$sessionSignal");
  return { ok: true };
}
