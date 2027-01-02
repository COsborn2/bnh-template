import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionUser } from "@/lib/session-user";
import { svgToDataUri } from "@/lib/svg-uri";
import { mockAuthClient, mockNextNavigation } from "@/test/page-mocks";

const exampleUser: SessionUser = { id: "user-1", name: "Ada", email: "ada@example.com", username: "ada", emailVerified: true };
const passwordAccount = { id: "acc-1", providerId: "credential", accountId: "user-1", scopes: [], createdAt: "2026-01-01T00:00:00.000Z" };
const googleAccount = { id: "acc-2", providerId: "google", accountId: "g-1", scopes: ["email"], createdAt: "2026-01-01T00:00:00.000Z" };
const serverPasskey = { id: "pk-1", name: "Work laptop", createdAt: "2026-01-02T00:00:00.000Z", backedUp: true, publicKey: "secret-looking", userId: "user-1" };
const serverAvatar = { options: {}, svg: '<svg xmlns="http://www.w3.org/2000/svg" data-from="server"></svg>' };
let user: SessionUser | null = exampleUser;
let accounts: unknown[] = [passwordAccount];
let google = true;
let prefetchFails = false;
const paths: string[] = [];
beforeEach(() => { user = exampleUser; accounts = [passwordAccount]; google = true; prefetchFails = false; paths.length = 0; });

mock.module("@/lib/server-api", () => ({
  serverApiOrNull: async (path: string) => {
    paths.push(path);
    if (path === "/auth/get-session") return user ? { user } : null;
    if (path === "/sign-in-options") return { google };
    if (!user) return null;
    if (prefetchFails) throw new Error("API unavailable");
    if (path === "/auth/list-accounts") return accounts;
    if (path === "/account/avatar") return serverAvatar;
    if (path === "/auth/passkey/list-user-passkeys") return [serverPasskey];
    throw new Error(`unexpected server fetch ${path}`);
  },
}));

const render = async (section?: string) =>
  renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve(section ? { section } : {}) }));
mockNextNavigation("/settings");
mockAuthClient();

const { default: SettingsPage } = await import("./page");

test("settings renders the server profile while the browser session is still loading", async () => {
  const html = renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve({}) }));
  expect(paths).toContain("/auth/get-session");
  expect(html).toContain('value="Ada"');
  expect(html).toContain('value="ada"');
  expect(html).toContain('class="bnh-settings-title">Settings</h1>');
  expect(html).toContain('aria-current="page"');
  expect(html).not.toContain("Loading...");
});

test("section query selects native link navigation and rejects unknown or repeated values", async () => {
  const password = renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve({ section: "password" }) }));
  expect(password).toContain('href="/settings?section=password" aria-current="page"');
  expect(password).toContain("Current password");
  expect(password).not.toContain('value="Ada"');
  for (const section of ["unknown", ["password", "delete"]]) {
    const html = renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve({ section }) }));
    expect(html).toContain('href="/settings" aria-current="page"');
    expect(html).toContain('value="Ada"');
  }
});

test("anonymous requests redirect before rendering account settings", async () => {
  user = null;
  await expect(SettingsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect:/auth/login");
});

test("connected accounts and deletion retain their account-security views", async () => {
  const connections = renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve({ section: "connections" }) }));
  expect(connections).toContain('href="/settings?section=connections" aria-current="page"');
  expect(connections).toContain("Other ways to sign in");
  const deletion = renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve({ section: "delete" }) }));
  expect(deletion).toContain("confirmation link before anything is deleted");
});

test("each section prefetches only what it shows, alongside the session", async () => {
  const fetched = async (section?: string) => {
    paths.length = 0;
    await render(section);
    return [...paths].sort();
  };
  expect(await fetched()).toEqual(["/account/avatar", "/auth/get-session", "/sign-in-options"]);
  for (const section of ["password", "connections", "delete"]) {
    expect(await fetched(section)).toEqual(["/auth/get-session", "/auth/list-accounts", "/sign-in-options"]);
  }
  expect(await fetched("passkeys")).toEqual(["/auth/get-session", "/auth/passkey/list-user-passkeys", "/sign-in-options"]);
  expect(await fetched("appearance")).toEqual(["/auth/get-session", "/sign-in-options"]);
});

test("the profile's avatar is on the first paint", async () => {
  expect(await render()).toContain(svgToDataUri(serverAvatar.svg).replaceAll("&", "&amp;"));
});

test("sign-in methods are settled on the first paint", async () => {
  accounts = [googleAccount];
  expect(await render("password")).toContain("Set a password");
  accounts = [passwordAccount, googleAccount];
  expect(await render("password")).toContain("Change password");
  const connections = await render("connections");
  expect(connections).not.toContain("bnh-skeleton");
});

test("passkeys are listed on the first paint", async () => {
  const html = await render("passkeys");
  expect(html).toContain('href="/settings?section=passkeys" aria-current="page"');
  expect(html).toContain("Work laptop");
  expect(html).toContain("Added Jan 2, 2026 · Synced");
  expect(html).not.toContain("bnh-skeleton");
});

test("a failed prefetch still renders the section and leaves the fetch to the browser", async () => {
  prefetchFails = true;
  const profile = await render();
  expect(profile).toContain('value="Ada"');
  expect(profile).not.toContain("data-from");
  expect(await render("password")).toContain("Change password");
  expect(await render("connections")).toContain("bnh-skeleton");
  expect(await render("passkeys")).toContain("bnh-skeleton");
});

test("without Google on the API there's no Connected accounts: its address is the profile", async () => {
  google = false;
  const html = await render("connections");
  expect(html).not.toContain("Connected accounts");
  expect(html).toContain('href="/settings" aria-current="page"');
  expect(html).toContain('value="Ada"');
});
