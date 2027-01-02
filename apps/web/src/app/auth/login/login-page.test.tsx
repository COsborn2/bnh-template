import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockAuthClient, mockNextNavigation } from "@/test/page-mocks";

let options: { google: boolean } | Error = { google: false };

// Without a site key the Turnstile widget isn't rendered (no Cloudflare script).
const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
beforeAll(() => {
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});
afterAll(() => {
  if (originalSiteKey === undefined) delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
});

mock.module("@/lib/server-api", () => ({
  serverApiOrNull: async (path: string) => {
    if (path !== "/sign-in-options") throw new Error(`unexpected server fetch ${path}`);
    if (options instanceof Error) throw options;
    return options;
  },
}));
mockNextNavigation("/auth/login");
mockAuthClient();

const { default: LoginPage } = await import("./page");
const render = async (params: Record<string, string> = {}) =>
  renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(params) })).replaceAll("<!-- -->", "");

test("a verification link that worked lands on sign-in, which says the address is verified", async () => {
  const html = await render({ verified: "1" });
  expect(html).toContain("Your email is verified. Sign in.");
  expect(html).toContain("Welcome back");
});

test("one that didn't work (better-auth adds ?error=) says so instead", async () => {
  const html = await render({ verified: "1", error: "TOKEN_EXPIRED" });
  expect(html).toContain("That verification link didn&#x27;t work (it may have expired).");
  expect(html).not.toContain("Your email is verified");
});

test("plain sign-in, or a stray ?verified, shows neither", async () => {
  const cases: Record<string, string>[] = [{}, { verified: "yes" }, { error: "state_mismatch" }];
  for (const params of cases) {
    const html = await render(params);
    expect(html).toContain("Welcome back");
    expect(html).not.toContain("Your email is verified");
    expect(html).not.toContain("verification link");
  }
});

test("the Google button follows the API's configuration, and an API that can't say doesn't break the page", async () => {
  options = { google: true };
  expect(await render()).toContain("Sign in with Google");
  options = new Error("API unavailable");
  const html = await render();
  expect(html).toContain("Welcome back");
  expect(html).not.toContain("Sign in with Google");
});
