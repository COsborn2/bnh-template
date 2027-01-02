import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderWithRouter } from "@/test/router-stub";
import { LoginForm } from "./login-form";

// Rendered once — every assertion reads the same server-side HTML, which is
// what the /auth/login page's server render ships.
let html = "";
const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

beforeAll(() => {
  // Without a site key the Turnstile widget is not rendered, so the form
  // server-renders without touching the Cloudflare script.
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  html = renderWithRouter(<LoginForm google />).replaceAll("<!-- -->", "");
});

// bun runs every test file in one process: put the key back so later files
// that render the widget are not affected by file ordering.
afterAll(() => {
  if (originalSiteKey === undefined) {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  } else {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
  }
});

describe("LoginForm server rendering", () => {
  test("the whole form is in the server HTML", () => {
    expect(html).toContain("Welcome back");
    expect(html).toContain("Email or username");
    expect(html).toContain("Sign in with Google");
    expect(html).toContain("Sign in with a passkey");
    expect(html).toContain('href="/auth/register"');
    expect(html).toContain('href="/auth/forgot-password"');
  });

  test("without Google configured, no Google button; passkeys are always offered", () => {
    const withoutGoogle = renderWithRouter(<LoginForm google={false} />).replaceAll("<!-- -->", "");
    expect(withoutGoogle).toContain("Welcome back");
    expect(withoutGoogle).not.toContain("Sign in with Google");
    expect(withoutGoogle).toContain("Sign in with a passkey");
  });

  test("submit is enabled without a site key (dev-bypass token)", () => {
    const submit = html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? "";
    expect(submit).not.toBe("");
    // The class list contains `disabled:` variants; only the attribute matters.
    expect(submit).not.toContain('disabled=""');
  });

  test("no verification notice unless a verification link landed here", () => {
    expect(html).not.toContain("Your email is verified");
    expect(html).not.toContain("verification link");
  });
});

describe("LoginForm after a verification link", () => {
  const render = (verification: "verified" | "failed") =>
    renderWithRouter(<LoginForm google={false} verification={verification} />).replaceAll("<!-- -->", "");

  test("one that worked says so, above the form it still takes a password in (verifying signs nobody in)", () => {
    const verified = render("verified");
    expect(verified).toMatch(/role="status"[^>]*>[\s\S]*Your email is verified\. Sign in\./);
    expect(verified.indexOf("Your email is verified")).toBeLessThan(verified.indexOf("Email or username"));
    expect(verified).toContain('type="password"');
    expect(verified).not.toContain("didn&#x27;t work");
  });

  test("one that didn't work says so, and never that the address is verified", () => {
    const failed = render("failed");
    expect(failed).toMatch(/role="alert"[^>]*>[\s\S]*That verification link didn&#x27;t work \(it may have expired\)\./);
    expect(failed).toContain("Sign in and we&#x27;ll email you a new one.");
    expect(failed).not.toContain("Your email is verified");
  });
});
