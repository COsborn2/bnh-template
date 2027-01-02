import { afterAll, beforeAll, expect, test } from "bun:test";
import { MAX_NAME_LENGTH } from "@app/shared";
import { renderWithRouter } from "@/test/router-stub";
import { RegisterForm } from "./register-form";

// Without a site key the Turnstile widget isn't rendered (no Cloudflare script).
const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
beforeAll(() => {
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});
afterAll(() => {
  if (originalSiteKey === undefined) delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
});

test("the name field stops at the length the API accepts", () => {
  const html = renderWithRouter(<RegisterForm google={false} />);
  const name = html.match(/<input[^>]*autoComplete="name"[^>]*>/)?.[0] ?? "";
  expect(name).not.toBe("");
  expect(name).toContain(`maxLength="${MAX_NAME_LENGTH}"`);
});

test("the Google button is there only when the API has Google configured", () => {
  const withGoogle = renderWithRouter(<RegisterForm google />).replaceAll("<!-- -->", "");
  expect(withGoogle).toContain("Sign up with Google");
  const without = renderWithRouter(<RegisterForm google={false} />).replaceAll("<!-- -->", "");
  expect(without).toContain("Create an account");
  expect(without).not.toContain("Sign up with Google");
  expect(without).not.toContain(">or<");
});
