/**
 * The Cloudflare Turnstile action of each form that asks for a token. The form
 * names its action on the widget, Cloudflare signs it into the token, and the
 * API refuses a token solved for another form (apps/api/src/lib/turnstile.ts).
 * At most 32 characters: letters, digits, "_" and "-".
 */
export const TURNSTILE_ACTIONS = {
  signUp: "signup",
  login: "login",
  passwordReset: "password-reset",
  verifyEmail: "verify-email",
} as const;

export type TurnstileAction =
  (typeof TURNSTILE_ACTIONS)[keyof typeof TURNSTILE_ACTIONS];
