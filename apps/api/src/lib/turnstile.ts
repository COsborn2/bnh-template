import { captcha } from "better-auth/plugins";
import { TURNSTILE_ACTIONS, type TurnstileAction } from "@app/shared";
import { betterAuthBaseUrl } from "./config.js";

// Every credential endpoint, under the action its form's widget sends. Setting
// `endpoints` replaces Better Auth's defaults, and the plugin matches paths
// exactly, so list each one: the username plugin's /sign-in/username is a
// separate route that the login form also submits (with the Turnstile header)
// for identifiers without an "@". Verification resends are direct calls from
// the app.
const PROTECTED_ENDPOINTS: Record<TurnstileAction, string[]> = {
  [TURNSTILE_ACTIONS.signUp]: ["/sign-up/email"],
  [TURNSTILE_ACTIONS.login]: ["/sign-in/email", "/sign-in/username"],
  [TURNSTILE_ACTIONS.passwordReset]: ["/request-password-reset"],
  [TURNSTILE_ACTIONS.verifyEmail]: ["/send-verification-email"],
};

/** Whether this is one of Cloudflare's published always-pass, always-fail or already-spent secrets. */
export function isTurnstileTestSecret(secretKey: string): boolean {
  return /^[123]x0+AA$/.test(secretKey);
}

/**
 * The frontend hostnames a token may come from: `TURNSTILE_HOSTNAMES` (comma
 * separated), or the app's own origin. Never list localhost in production.
 */
export function turnstileHostnames(
  configured = process.env.TURNSTILE_HOSTNAMES,
): string[] {
  const hostnames = (configured ?? "")
    .split(",")
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean);
  return hostnames.length > 0 ? hostnames : [new URL(betterAuthBaseUrl).hostname];
}

/**
 * Better Auth's captcha plugin, once per action because it takes a single
 * `expectedAction`. It calls siteverify before the endpoint runs and requires
 * success, the form's action and one of our hostnames.
 *
 * Test secrets answer for "example.com" with no action, so outside production
 * they are only checked for success. In production they get no such exception:
 * the always-pass one accepts any token at all, so every form would look
 * protected while nothing is.
 */
export function turnstilePlugins({
  secretKey = process.env.TURNSTILE_SECRET_KEY ?? "",
  hostnames = turnstileHostnames(),
  isProduction = process.env.NODE_ENV === "production",
} = {}) {
  const successOnly = !isProduction && isTurnstileTestSecret(secretKey);

  return Object.entries(PROTECTED_ENDPOINTS).map(([action, endpoints]) => ({
    ...captcha({
      provider: "cloudflare-turnstile",
      secretKey,
      endpoints,
      ...(successOnly
        ? {}
        : { expectedAction: action, allowedHostnames: hostnames }),
    }),
    id: `captcha-${action}`,
  }));
}
