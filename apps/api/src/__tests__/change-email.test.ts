/**
 * End-to-end test for the two-step change-email flow, driven through the
 * PRODUCTION auth instance (lib/auth.ts) so the real wiring is exercised:
 *
 *   1. POST /change-email            → approval email to the CURRENT address
 *   2. GET approval link (old email) → verification email to the NEW address
 *   3. GET verification link         → user row updated + "email changed"
 *                                      notice to the OLD address
 *
 * and, through the same instance, where a new address's verification link
 * lands (sign-in: verifying signs nobody in).
 *
 * @app/email is mocked so each outbound email (recipient + action URL) can be
 * captured and its link "clicked". Requires a real DATABASE_URL (the suite
 * runs against the migrated test database, as in CI).
 */

import { beforeEach, describe, expect, mock, test } from "bun:test";
// Stop with directions when there is no usable database.
import "./require-database.js";
import { db } from "@app/db";
import { session as sessionTable, user as userTable } from "@app/db/schema";
import { eq } from "drizzle-orm";
import { createEmailVerificationToken } from "better-auth/api";
import { emailStub } from "../test-support/mocks.js";

// ---------------------------------------------------------------------------
// 1. Email capture (must be in place before lib/auth.js loads)
// ---------------------------------------------------------------------------

interface CapturedEmail {
  kind:
    | "verification"
    | "password-reset"
    | "password-changed"
    | "email-changed"
    | "change-approval"
    | "delete-account";
  to: string;
  url?: string;
  newEmail?: string;
}

const captured: CapturedEmail[] = [];

const sent = { id: "test", error: null };

// Every export, through emailStub (a mocked module keeps the export names it
// was first given, so a partial stub breaks whichever suite loads next).
mock.module("@app/email", () =>
  emailStub({
    sendVerificationEmail: async (to: string, url: string) => {
      captured.push({ kind: "verification", to, url });
      return sent;
    },
    sendPasswordResetEmail: async (to: string, url: string) => {
      captured.push({ kind: "password-reset", to, url });
      return sent;
    },
    sendPasswordChangedEmail: async (to: string) => {
      captured.push({ kind: "password-changed", to });
      return sent;
    },
    sendEmailChangedEmail: async (to: string, newEmail: string) => {
      captured.push({ kind: "email-changed", to, newEmail });
      return sent;
    },
    sendEmailChangeApprovalEmail: async (
      to: string,
      newEmail: string,
      url: string,
    ) => {
      captured.push({ kind: "change-approval", to, newEmail, url });
      return sent;
    },
    sendDeleteAccountVerificationEmail: async (to: string, url: string) => {
      captured.push({ kind: "delete-account", to, url });
      return sent;
    },
  }),
);

const { auth, VERIFIED_SIGN_IN_PATH } = await import("../lib/auth.js");
const { betterAuthBaseUrl } = await import("../lib/config.js");

// ---------------------------------------------------------------------------
// 2. Helpers
// ---------------------------------------------------------------------------

let counter = 0;
function uniqueEmail(prefix: string): string {
  counter++;
  return `${prefix}-${Date.now()}-${counter}@example.com`;
}

/** Create a user directly via the testUtils plugin and log them in. */
async function createLoggedInUser(overrides: { emailVerified: boolean }) {
  const ctx = await auth.$context;
  const testHelpers = (
    ctx as unknown as {
      test: {
        createUser: (data: Record<string, unknown>) => Record<string, unknown>;
        saveUser: (
          user: Record<string, unknown>,
        ) => Promise<Record<string, unknown> & { id: string; email: string }>;
        login: (params: { userId: string }) => Promise<{ headers: Headers }>;
      };
    }
  ).test;

  const user = testHelpers.createUser({
    email: uniqueEmail("change-email"),
    name: "Change Email User",
    emailVerified: overrides.emailVerified,
  });
  const savedUser = await testHelpers.saveUser(user);
  const loginResult = await testHelpers.login({ userId: savedUser.id });

  return {
    user: savedUser,
    cookieHeader: loginResult.headers.get("cookie") || "",
  };
}

function postChangeEmail(cookieHeader: string, body: Record<string, unknown>) {
  return auth.handler(
    new Request(`${betterAuthBaseUrl}/api/auth/change-email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: betterAuthBaseUrl,
        "x-real-ip": "127.0.0.1",
        cookie: cookieHeader,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** Simulate the user clicking an emailed link. */
function clickLink(url: string, cookieHeader: string) {
  return auth.handler(
    new Request(url, {
      headers: {
        "x-real-ip": "127.0.0.1",
        cookie: cookieHeader,
      },
    }),
  );
}

async function getUserRow(userId: string) {
  const rows = await db
    .select({ email: userTable.email, emailVerified: userTable.emailVerified })
    .from(userTable)
    .where(eq(userTable.id, userId));
  return rows[0];
}

function capturedOfKind(kind: CapturedEmail["kind"]): CapturedEmail[] {
  return captured.filter((email) => email.kind === kind);
}

beforeEach(() => {
  captured.length = 0;
});

// ---------------------------------------------------------------------------
// 3. Tests
// ---------------------------------------------------------------------------

describe("Change email flow", () => {
  test("completes end-to-end: approval to old address, verification to new address, then the changed email row", async () => {
    const { user, cookieHeader } = await createLoggedInUser({
      emailVerified: true,
    });
    const oldEmail = user.email;
    const newEmail = uniqueEmail("changed-to");

    // Step 1: request the change.
    const changeRes = await postChangeEmail(cookieHeader, {
      newEmail,
      callbackURL: "/account",
    });
    expect(changeRes.status).toBe(200);
    expect(await changeRes.json()).toEqual({ status: true });

    // The approval email goes to the CURRENT address and carries a link.
    const approvals = capturedOfKind("change-approval");
    expect(approvals).toHaveLength(1);
    expect(approvals[0].to).toBe(oldEmail);
    expect(approvals[0].newEmail).toBe(newEmail);
    expect(approvals[0].url).toContain("/api/auth/verify-email?token=");

    // Nothing has changed yet, and no "changed" notice has been sent.
    expect(capturedOfKind("email-changed")).toHaveLength(0);
    expect(capturedOfKind("verification")).toHaveLength(0);
    expect((await getUserRow(user.id)).email).toBe(oldEmail);

    // Step 2: the old address approves the change.
    const approvalClick = await clickLink(approvals[0].url!, cookieHeader);
    expect(approvalClick.status).toBe(302);
    expect(approvalClick.headers.get("location") ?? "").not.toContain(
      "error=",
    );

    // The standard verification email goes to the NEW address, with the
    // dashboard callback buildVerificationUrl gives a changed address (the
    // session that asked for the change is still there).
    const verifications = capturedOfKind("verification");
    expect(verifications).toHaveLength(1);
    expect(verifications[0].to).toBe(newEmail);
    expect(verifications[0].url).toContain("/api/auth/verify-email?token=");
    expect(new URL(verifications[0].url!).searchParams.get("callbackURL")).toBe("/dashboard");

    // Still nothing changed until the new address verifies.
    expect(capturedOfKind("email-changed")).toHaveLength(0);
    expect((await getUserRow(user.id)).email).toBe(oldEmail);

    // Step 3: the new address verifies.
    const verifyClick = await clickLink(verifications[0].url!, cookieHeader);
    expect(verifyClick.status).toBe(302);
    expect(verifyClick.headers.get("location") ?? "").not.toContain("error=");

    // The user row is updated…
    const row = await getUserRow(user.id);
    expect(row.email).toBe(newEmail);
    expect(row.emailVerified).toBe(true);

    // …and only now does the "your email was changed" notice go to the OLD
    // address, naming the new one.
    const notices = capturedOfKind("email-changed");
    expect(notices).toHaveLength(1);
    expect(notices[0].to).toBe(oldEmail);
    expect(notices[0].newEmail).toBe(newEmail);
  });

  test("plain email verification does not send the email-changed notice", async () => {
    const { user, cookieHeader } = await createLoggedInUser({
      emailVerified: false,
    });

    // Build a first-time verification token exactly like better-auth does
    // for sign-up verification (no updateTo/requestType claims).
    const token = await createEmailVerificationToken(
      process.env.BETTER_AUTH_SECRET!,
      user.email,
    );
    const verifyRes = await clickLink(
      `${betterAuthBaseUrl}/api/auth/verify-email?token=${token}&callbackURL=%2Fdashboard`,
      cookieHeader,
    );
    expect(verifyRes.status).toBe(302);
    expect(verifyRes.headers.get("location") ?? "").not.toContain("error=");

    const row = await getUserRow(user.id);
    expect(row.email).toBe(user.email);
    expect(row.emailVerified).toBe(true);

    expect(capturedOfKind("email-changed")).toHaveLength(0);
  });
});

describe("A new address's verification link", () => {
  const PASSWORD = "Str0ng!Pass#2025";

  async function accountOf(email: string) {
    const [row] = await db
      .select({ id: userTable.id, emailVerified: userTable.emailVerified })
      .from(userTable)
      .where(eq(userTable.email, email));
    return row!;
  }

  async function sessionsOf(userId: string): Promise<number> {
    const rows = await db.select({ id: sessionTable.id }).from(sessionTable).where(eq(sessionTable.userId, userId));
    return rows.length;
  }

  /** The session cookie a response sets, if any. */
  function sessionCookie(res: Response): string | undefined {
    return res.headers.getSetCookie().find((cookie) => cookie.startsWith("better-auth.session_token="));
  }

  function signInStatus(email: string, password: string): Promise<number | undefined> {
    return auth.api.signInEmail({ body: { email, password } }).then(
      () => 200,
      (err: { statusCode?: number }) => err.statusCode,
    );
  }

  test("verifies the address and signs nobody in: it lands on sign-in, which says so", async () => {
    const email = uniqueEmail("verify-landing");
    await auth.api.signUpEmail({ body: { name: "New Person", email, password: PASSWORD } });
    const [verification] = capturedOfKind("verification");
    expect(verification?.to).toBe(email);
    expect(new URL(verification!.url!).searchParams.get("callbackURL")).toBe(VERIFIED_SIGN_IN_PATH);

    // Opened from the email, in a browser with no session.
    const click = await clickLink(verification!.url!, "");
    expect(click.status).toBe(302);
    expect(click.headers.get("location")).toBe("/auth/login?verified=1");
    expect(sessionCookie(click)).toBeUndefined();
    const account = await accountOf(email);
    expect(account.emailVerified).toBe(true);
    expect(await sessionsOf(account.id)).toBe(0);

    // Signing in takes the password.
    expect(await signInStatus(email, PASSWORD)).toBe(200);
  });

  test("the link a sign-in before verifying sends lands there too", async () => {
    const email = uniqueEmail("verify-on-sign-in");
    await auth.api.signUpEmail({ body: { name: "New Person", email, password: PASSWORD } });
    captured.length = 0;

    // Refused until verified (better-auth's own 403, the login form's
    // "verify your email"), and the link goes out again.
    expect(await signInStatus(email, PASSWORD)).toBe(403);
    const [resent] = capturedOfKind("verification");
    expect(resent?.to).toBe(email);
    const click = await clickLink(resent!.url!, "");
    expect(click.headers.get("location")).toBe(VERIFIED_SIGN_IN_PATH);
    expect(sessionCookie(click)).toBeUndefined();
    expect(await sessionsOf((await accountOf(email)).id)).toBe(0);
  });

  test("a link that didn't work lands on sign-in with better-auth's error", async () => {
    const res = await clickLink(
      `${betterAuthBaseUrl}/api/auth/verify-email?token=not-a-token&callbackURL=${encodeURIComponent(VERIFIED_SIGN_IN_PATH)}`,
      "",
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/auth/login?verified=1&error=INVALID_TOKEN");
  });

  test("an address someone else registered: its owner's click gives nobody a session, and their reset ends the other password", async () => {
    const email = uniqueEmail("pre-registered");
    const theirs = `${PASSWORD}-not-the-owner`;
    await auth.api.signUpEmail({ body: { name: "Not The Owner", email, password: theirs } });

    // The owner gets "Verify your email" and clicks it.
    const [verification] = capturedOfKind("verification");
    const click = await clickLink(verification!.url!, "");
    expect(sessionCookie(click)).toBeUndefined();
    const account = await accountOf(email);
    expect(await sessionsOf(account.id)).toBe(0);

    // Not knowing the password, they reset it: the registrant's stops working.
    expect(await signInStatus(email, theirs)).toBe(200);
    await auth.api.requestPasswordReset({ body: { email } });
    const [reset] = capturedOfKind("password-reset");
    const token = new URL(reset!.url!).pathname.split("/").pop()!;
    await auth.api.resetPassword({ body: { newPassword: `${PASSWORD}-the-owner`, token } });
    expect(await signInStatus(email, theirs)).toBe(401);
    expect(await sessionsOf(account.id)).toBe(0);
    expect(await signInStatus(email, `${PASSWORD}-the-owner`)).toBe(200);
  });
});
