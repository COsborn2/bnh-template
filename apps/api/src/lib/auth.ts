import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "@app/db";
import * as schema from "@app/db/schema";
import {
  admin,
  username,
  openAPI,
  captcha,
  haveIBeenPwned,
  testUtils,
} from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { createAuthMiddleware, getSessionFromCtx, APIError, isAPIError } from "better-auth/api";
import { MAX_NAME_LENGTH } from "@app/shared";
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendEmailChangedEmail,
  sendEmailChangeApprovalEmail,
  sendDeleteAccountVerificationEmail,
} from "@app/email";
import { validateEmailDomain } from "../services/email-validation.js";
import { deleteAccountData } from "../services/account.js";
import { assignRandomAvatar } from "./avatar.js";
import { eq } from "drizzle-orm";
import { user as userTable } from "@app/db/schema";
import { betterAuthBaseUrl } from "./config.js";
import { googleCredentials } from "./google.js";
import { betterAuthLog, errorLogValue, logger } from "./logger.js";
import {
  betterAuthRateLimitStorage,
  consumeEmailSendLimit,
  isRateLimitError,
} from "./rate-limits.js";

const isTest = process.env.NODE_ENV === "test";
const isDev = process.env.NODE_ENV !== "production";

// Passkey changes go through better-auth's own endpoints, so the route-level
// guardImpersonation (lib/impersonation.ts) never sees them.
const PASSKEY_WRITE_PATHS = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/update-passkey",
  "/passkey/delete-passkey",
]);

/**
 * Gate every outbound auth email behind the per-recipient rate limit
 * (lib/rate-limits.ts). On a limit hit we log and silently skip the send —
 * returning success so the endpoint doesn't leak whether the recipient
 * exists — instead of erroring. This bounds mail-bombing by who is being
 * mailed, regardless of who is mailing (better-auth's own limiter is only
 * per-IP per-route).
 */
async function sendRateLimitedAuthEmail(
  input: { type: string; to: string },
  send: () => Promise<unknown>,
): Promise<void> {
  try {
    await consumeEmailSendLimit(input.to);
  } catch (err) {
    if (isRateLimitError(err)) {
      console.warn(
        `[auth] Skipping ${input.type} email to rate-limited target (${err.policy.id})`,
      );
      return;
    }
    throw err;
  }

  await send();
}

/**
 * A name past MAX_NAME_LENGTH is refused: better-auth's sign-up, update-user
 * and passkey endpoints take any length, and the name is shown wherever the
 * user (or the passkey) is.
 */
function refuseLongName(name: unknown): void {
  if (typeof name === "string" && name.length > MAX_NAME_LENGTH) {
    throw new APIError("BAD_REQUEST", { message: "That name is too long" });
  }
}

/**
 * Where a new address's verification link lands: sign-in, which says the
 * address is verified (verifying signs nobody in: see emailVerification
 * below). A link that didn't work lands there too, with better-auth's
 * ?error= added.
 */
export const VERIFIED_SIGN_IN_PATH = "/auth/login?verified=1";

/**
 * Every verification link's landing, whatever callbackURL it came with: a
 * new address's (a sign-up's, or a resend's) is VERIFIED_SIGN_IN_PATH; a
 * changed address's (its token carries `updateTo`) is the dashboard, as the
 * change is asked for signed in.
 */
export function buildVerificationUrl(url: string): string {
  const verifyUrl = new URL(url);
  const changing = readVerificationToken(verifyUrl.searchParams.get("token"))?.updateTo !== undefined;
  verifyUrl.searchParams.set("callbackURL", changing ? "/dashboard" : VERIFIED_SIGN_IN_PATH);
  return verifyUrl.toString();
}

interface VerificationTokenPayload {
  email: string;
  updateTo?: string;
  requestType?: string;
}

/**
 * Decodes the payload of the `token` query param on a /verify-email request.
 * Better Auth has already verified the JWT signature by the time our
 * `afterEmailVerification` hook runs, so a plain base64url decode is safe
 * here — we only need to read which flow the token belongs to.
 */
function parseVerificationTokenPayload(
  request: Request | undefined,
): VerificationTokenPayload | null {
  if (!request) return null;
  try {
    return readVerificationToken(new URL(request.url).searchParams.get("token"));
  } catch {
    return null;
  }
}

/**
 * A verification token's payload, decoded without checking its signature:
 * only ever to tell which flow a token belongs to (one better-auth just
 * signed, or one it has already checked). Null for anything else.
 */
function readVerificationToken(
  token: string | null,
): VerificationTokenPayload | null {
  try {
    const payloadSegment = token?.split(".")[1];
    if (!payloadSegment) return null;
    const parsed: unknown = JSON.parse(
      Buffer.from(payloadSegment, "base64url").toString("utf8"),
    );
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.email !== "string") return null;
    return {
      email: record.email,
      updateTo:
        typeof record.updateTo === "string" ? record.updateTo : undefined,
      requestType:
        typeof record.requestType === "string" ? record.requestType : undefined,
    };
  } catch {
    return null;
  }
}

const google = googleCredentials();

export const auth = betterAuth({
  appName: process.env.APP_NAME || "MyApp",
  baseURL: betterAuthBaseUrl,
  basePath: "/api/auth",

  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),

  secret: process.env.BETTER_AUTH_SECRET!,

  // Its own log lines through ours: by default it console.errors the raw
  // error of a query that failed in a route, the query's values (a password
  // hash, a session token) and all.
  logger: { log: betterAuthLog },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    // A reset signs out every session, so whoever had the old password keeps
    // no session from it.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendRateLimitedAuthEmail(
        {
          type: "password-reset",
          to: user.email,
        },
        () => sendPasswordResetEmail(user.email, url),
      );
    },
    // With requireEmailVerification, never half-create sessions on sign-up;
    // unverified sign-in attempts re-send the verification mail instead
    // (emailVerification.sendOnSignIn below).
    autoSignIn: false,
    customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
      ...coreFields,
      role: "user",
      banned: false,
      banReason: null,
      banExpires: null,
      username: null,
      displayUsername: null,
      ...additionalFields,
      id,
    }),
  },

  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    // Verifying signs nobody in. Anyone can register someone else's address
    // with a password of their own: a click that signed the address's owner
    // in would have them use that account, the registrant's password still
    // working. Instead the link lands on sign-in (buildVerificationUrl),
    // which takes the password; an owner who never chose one uses "Forgot
    // password?", which replaces it and ends every session
    // (revokeSessionsOnPasswordReset).
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url }, request?: Request) => {
      const path = request ? new URL(request.url).pathname : "";
      const type = path.endsWith("/change-email")
        ? "change-email"
        : "verification";
      await sendRateLimitedAuthEmail(
        {
          type,
          to: user.email,
        },
        () => sendVerificationEmail(user.email, buildVerificationUrl(url)),
      );
    },
    // Runs after ANY successful email verification — both first-time
    // verification and the final step of the change-email flow. Only the
    // latter should trigger the "your email address has been changed" notice,
    // and only AFTER the change has actually been applied, so we detect it
    // from the token's requestType and notify the OLD address (the token's
    // `email` claim) — that's the owner who needs to know if the change was
    // not theirs.
    afterEmailVerification: async (user, request) => {
      const payload = parseVerificationTokenPayload(request);
      if (payload?.requestType !== "change-email-verification") return;
      await sendRateLimitedAuthEmail(
        {
          type: "email-changed-notice",
          to: payload.email,
        },
        () => sendEmailChangedEmail(payload.email, user.email),
      );
    },
  },

  socialProviders: {
    ...(google ? { google } : {}),
  },

  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["google"],
      allowDifferentEmails: false,
    },
  },

  user: {
    // Two-step change-email flow (all our users are verified, because
    // requireEmailVerification is on and sign-up never creates a session):
    //   1. POST /change-email → Better Auth calls sendChangeEmailConfirmation
    //      with an approval link, which we email to the CURRENT address.
    //   2. Clicking it → Better Auth sends the standard verification email to
    //      the NEW address via emailVerification.sendVerificationEmail above.
    //   3. Clicking that updates the email; the "your email was changed"
    //      notice then goes out from emailVerification.afterEmailVerification.
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await sendRateLimitedAuthEmail(
          {
            type: "change-email-approval",
            to: user.email,
          },
          () => sendEmailChangeApprovalEmail(user.email, newEmail, url),
        );
      },
    },
    // Self-service account deletion via Better Auth's built-in /delete-user
    // endpoint. Because account deletion is terminal and destructive, we require
    // an emailed confirmation link for everyone (a deliberate second factor):
    // calling /delete-user never deletes inline — it emails a one-time link, and
    // deletion only happens when the user opens `/delete-user/callback?token=…`.
    // Credential users must also pass their password (verified before the email
    // is sent). Better Auth handles token issuance/verification, deletes the
    // user row, revokes all sessions, removes accounts and clears the cookie.
    // The app-specific cascade cleanup runs in `databaseHooks.user.delete.before`
    // (below) so it covers both this flow and admin-initiated removal.
    deleteUser: {
      enabled: true,
      sendDeleteAccountVerification: async ({ user, url }) => {
        await sendRateLimitedAuthEmail(
          {
            type: "delete-account",
            to: user.email,
          },
          () => sendDeleteAccountVerificationEmail(user.email, url),
        );
      },
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day
    // Opt into better-auth's deferred-refresh protocol: GET /get-session is a
    // pure read (no session-table write on the hot path); the client rolls the
    // session via an explicit POST when the response says needsRefresh.
    // Upstream defaults this OFF only for backward compatibility with clients
    // that never POST — ours is better-auth's own client, which handles it.
    // Keep this on; removing it reverts to a DB write on every session read
    // past updateAge.
    deferSessionRefresh: true,
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // 5 minutes
      strategy: "jwe",
    },
  },

  advanced: {
    ipAddress: {
      // The edge proxy (the template's published proxy image — see the proxy
      // section of DEPLOYMENT.md) overwrites X-Real-IP and X-Forwarded-For
      // with the resolved client IP, so these are trustworthy.
      ipAddressHeaders: ["x-real-ip", "x-forwarded-for"],
      // Without this list better-auth only accepts a SINGLE-value forwarded
      // header, so any multi-hop x-forwarded-for chain (a client that sends
      // its own spoofed value, traffic that reaches a service's own Railway
      // domain instead of the proxy, an extra appending hop) resolved to no
      // IP at all and every such request shared one rate-limit bucket.
      // Mirrors the proxy Caddyfile's `trusted_proxies static private_ranges
      // 100.64.0.0/10` (infra/proxy/Caddyfile in the template repo): chains
      // are stripped right-to-left through these ranges and the first
      // untrusted hop is the client.
      trustedProxies: [
        "127.0.0.0/8",
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
        "fd00::/8",
        "::1/128",
      ],
    },
  },

  // Where OAuth callback failures land the user (with ?error=<code>). The
  // common one is state_mismatch: a Google callback finished more than 10
  // minutes after it started, or was replayed/bookmarked. Without this,
  // better-auth dead-ends the user on its bare /api/auth/error page; the
  // login page renders a friendly notice for the code instead.
  onAPIError: {
    errorURL: `${betterAuthBaseUrl}/auth/login`,
    // Anything that isn't an APIError (a failed query) comes out of
    // auth.handler to app.onError, which logs it redacted and answers 500.
    // Otherwise the router console.errors the raw error, the query's values
    // (a password hash, a session token) and all. APIErrors still answer as
    // themselves; the 5xx ones are logged by hooks.after below.
    throw: true,
  },

  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customStorage: betterAuthRateLimitStorage,
    // Better Auth uses `window` as seconds and `max` as the request count
    // allowed within that window for the matched auth route.
    customRules: {
      "/sign-in/email": { window: 10, max: 3 },
      "/sign-in/username": { window: 10, max: 3 },
      "/sign-up/email": { window: 60 * 60, max: 10 },
      "/request-password-reset": { window: 10 * 60, max: 3 },
      "/send-verification-email": { window: 10 * 60, max: 3 },
      "/delete-user": { window: 60 * 60, max: 5 },
      // Both run before anyone is signed in, and every options request
      // writes a challenge row. A real sign-in is one of each.
      "/passkey/generate-authenticate-options": { window: 60, max: 20 },
      "/passkey/verify-authentication": { window: 60, max: 20 },
    },
  },

  databaseHooks: {
    user: {
      create: {
        // Every new account (email sign-up, OAuth, admin-created, the seed)
        // starts with a random bot; the user can customize it in settings.
        async after(user) {
          await assignRandomAvatar(user.id);
        },
      },
      delete: {
        // Runs immediately before any user row deleted through Better Auth —
        // covers BOTH the self-service /delete-user (callback) flow and admin
        // removal. The cron unverified-account sweep (apps/cron/src/cleanup.ts
        // Step 3) and the seed's reset (apps/api/src/db/seed.ts) delete user
        // rows directly and BYPASS this hook (the seed calls the cleanup
        // itself). Throwing
        // aborts the deletion. Handles the cleanup the FK cascade can't (see
        // the service).
        async before(user) {
          await deleteAccountData(user.id);
        },
      },
    },
  },

  plugins: [
    captcha({
      provider: "cloudflare-turnstile",
      secretKey: process.env.TURNSTILE_SECRET_KEY!,
      // Setting `endpoints` replaces Better Auth's defaults, so list every
      // credential endpoint explicitly: the plugin matches paths exactly, and
      // the username plugin's /sign-in/username is a separate route that the
      // login form also submits (with the Turnstile header) for identifiers
      // without an "@". Verification resends are direct calls from the app.
      endpoints: [
        "/sign-up/email",
        "/sign-in/email",
        "/sign-in/username",
        "/request-password-reset",
        "/send-verification-email",
      ],
    }),
    haveIBeenPwned(),
    admin(),
    username(),
    passkey({
      // A passkey is bound to this host for good: the browser only offers it
      // on the rpID it was created for, so changing BETTER_AUTH_URL's host
      // strands every registered passkey (DEPLOYMENT.md "Passkeys").
      rpID: new URL(betterAuthBaseUrl).hostname,
      origin: betterAuthBaseUrl,
      authenticatorSelection: {
        // The login page offers "Sign in with a passkey" without asking for
        // an email first, which only a discoverable credential can answer.
        residentKey: "required",
        // A passkey replaces the password outright, so the device must check
        // the person (biometric or screen lock), not just that one is there.
        userVerification: "required",
      },
    }),
    ...(isDev ? [openAPI()] : []),
    ...(isTest ? [testUtils({ captureOTP: true })] : []),
  ],

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (PASSKEY_WRITE_PATHS.has(ctx.path)) {
        // An admin impersonating a user must not be able to add a passkey to
        // that account (a way in that outlives the impersonation) or remove
        // the owner's. Read from the database: the cookie cache is not the
        // place to trust for this.
        const current = await getSessionFromCtx(ctx, { disableCookieCache: true });
        if ((current?.session as { impersonatedBy?: string | null } | undefined)?.impersonatedBy) {
          throw new APIError("FORBIDDEN", { message: "Not available while impersonating" });
        }
        refuseLongName((ctx.body as Record<string, unknown> | undefined)?.name);
      }
      if (ctx.path === "/sign-up/email") {
        const body = ctx.body as Record<string, unknown> | undefined;
        refuseLongName(body?.name);

        // Validate email domain (disposable email blocking + MX check). This
        // hook runs before the endpoint's own body validation, so anything
        // that isn't a string is left for better-auth to reject with a 400.
        const email = body?.email;
        if (typeof email === "string") {
          const result = await validateEmailDomain(email);
          if (!result.valid) {
            throw new APIError("BAD_REQUEST", {
              message: result.reason || "Invalid email address",
            });
          }
        }

        // Check username availability (prevent DB constraint error)
        const username = body?.username;
        if (username && typeof username === "string") {
          const normalized = username.toLowerCase();
          const existing = await db
            .select({ id: userTable.id })
            .from(userTable)
            .where(eq(userTable.username, normalized))
            .limit(1);
          if (existing.length > 0) {
            throw new APIError("UNPROCESSABLE_ENTITY", {
              // The username plugin's own code for the same refusal.
              code: "USERNAME_IS_ALREADY_TAKEN",
              message: "Username is already taken",
            });
          }
        }
      }
      if (ctx.path === "/update-user") {
        refuseLongName((ctx.body as Record<string, unknown> | undefined)?.name);
      }
    }),
    // A 5xx APIError (one wrapping a failed query, say) is logged here,
    // redacted: with onAPIError.throw the router no longer logs it.
    after: createAuthMiddleware(async (ctx) => {
      const returned = ctx.context.returned;
      if (isAPIError(returned) && returned.statusCode >= 500) {
        logger.error("auth.server_error", {
          path: ctx.path,
          error: errorLogValue(returned),
        });
      }
    }),
  },
});
