import { Resend, type ErrorResponse } from "resend";
import { createElement } from "react";
import { VerificationEmail } from "./templates/verification.js";
import { PasswordResetEmail } from "./templates/password-reset.js";
import { PasswordChangedEmail } from "./templates/password-changed.js";
import { EmailChangedEmail } from "./templates/email-changed.js";
import { EmailChangeApprovalEmail } from "./templates/email-change-approval.js";
import { DeleteAccountVerificationEmail } from "./templates/delete-account-verification.js";

const APP_NAME = process.env.APP_NAME || "MyApp";
const EMAIL_FROM =
  process.env.EMAIL_FROM || `${APP_NAME} <onboarding@resend.dev>`;

let resend: Resend | null = null;

function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  resend ??= new Resend(apiKey);
  return resend;
}

interface SendEmailOptions {
  to: string;
  /** Which email it is, for the line logged when it isn't sent ("password reset"). */
  kind: string;
  subject: string;
  react: React.ReactElement;
  /**
   * Action URL (verification link, reset link). It's a
   * credential, so it's printed only in dev mode (no RESEND_API_KEY, outside
   * production), and never logged when a send fails.
   */
  url?: string;
}

/** What a send returns: Resend's id ("dev-mode" when only printed), or why it didn't go out. */
export interface SendEmailResult {
  id: string | null;
  error: ErrorResponse | null;
}

const NO_API_KEY: ErrorResponse = {
  name: "missing_api_key",
  statusCode: null,
  message: "RESEND_API_KEY isn't set",
};

/** The start of the line logged for an email that wasn't sent ("The verification email wasn't sent"). */
function notSent(kind: string): string {
  return `The ${kind} email wasn't sent`;
}

// Anything address-shaped in the provider's message: the recipient is
// personal data, and the API never logs addresses.
const ADDRESS = /[^\s<>()[\]"',;:]+@[^\s<>()[\]"',;:]+/g;

/** The provider's error as a log line: its name, status and message, any address in it masked. */
function describeSendError(error: ErrorResponse): string {
  const status = error.statusCode ? ` ${error.statusCode}` : "";
  const message = String(error.message ?? "").replace(ADDRESS, "[address]").slice(0, 500);
  return `${error.name}${status}: ${message}`;
}

/** Dev mode only: the email on the console, link and all, for whoever runs the app. */
function printEmail(to: string, subject: string, url?: string) {
  console.log("[email] (dev mode) No RESEND_API_KEY set");
  console.log(`[email] To: ${to}`);
  console.log(`[email] Subject: ${subject}`);
  if (url) {
    console.log(`[email] Action URL: ${url}`);
  }
}

async function sendEmail({ to, kind, subject, react, url }: SendEmailOptions): Promise<SendEmailResult> {
  const client = getResendClient();

  if (!client) {
    if (process.env.NODE_ENV === "production") {
      // Nothing of the email is printed: its link would be a credential in
      // the logs. The caller hears it wasn't sent.
      console.error(`[email] ${notSent(kind)}: RESEND_API_KEY isn't set`);
      return { id: null, error: NO_API_KEY };
    }
    printEmail(to, subject, url);
    return { id: "dev-mode", error: null };
  }

  const { data, error } = await client.emails.send({
    from: EMAIL_FROM,
    to,
    subject,
    react,
  });

  if (error) {
    // Only what went wrong: never the link (a credential) or the recipient.
    console.error(`[email] ${notSent(kind)}: ${describeSendError(error)}`);
    return { id: null, error };
  }

  return { id: data?.id ?? null, error: null };
}

export async function sendVerificationEmail(to: string, url: string) {
  return sendEmail({
    to,
    kind: "verification",
    subject: `Verify your email — ${APP_NAME}`,
    react: createElement(VerificationEmail, { url }),
    url,
  });
}

export async function sendPasswordResetEmail(to: string, url: string) {
  return sendEmail({
    to,
    kind: "password reset",
    subject: `Reset your password — ${APP_NAME}`,
    react: createElement(PasswordResetEmail, { url }),
    url,
  });
}

export async function sendPasswordChangedEmail(to: string) {
  return sendEmail({
    to,
    kind: "password changed",
    subject: `Your password has been changed — ${APP_NAME}`,
    react: createElement(PasswordChangedEmail),
  });
}

export async function sendEmailChangedEmail(to: string, newEmail: string) {
  return sendEmail({
    to,
    kind: "email changed",
    subject: `Your email address has been changed — ${APP_NAME}`,
    react: createElement(EmailChangedEmail, { newEmail }),
  });
}

/**
 * Step 1 of the change-email flow: sent to the CURRENT address. Clicking the
 * link approves the change; Better Auth then sends the standard verification
 * email to the new address, and only that second click updates the account.
 */
export async function sendEmailChangeApprovalEmail(
  to: string,
  newEmail: string,
  url: string,
) {
  return sendEmail({
    to,
    kind: "email change approval",
    subject: `Approve your email change — ${APP_NAME}`,
    react: createElement(EmailChangeApprovalEmail, { url, newEmail }),
    url,
  });
}

export async function sendDeleteAccountVerificationEmail(to: string, url: string) {
  return sendEmail({
    to,
    kind: "account deletion",
    subject: `Confirm account deletion — ${APP_NAME}`,
    react: createElement(DeleteAccountVerificationEmail, { url }),
    url,
  });
}
