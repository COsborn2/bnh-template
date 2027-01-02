import { afterAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionUser } from "@/lib/session-user";
import { mockNextNavigation } from "@/test/page-mocks";

const ada: SessionUser = { id: "user-1", name: "Ada", email: "ada@example.com", username: "ada", emailVerified: true };

interface LiveSession {
  data: { user: SessionUser } | null;
  isPending: boolean;
  error: { status?: number } | null;
}
const loading: LiveSession = { data: null, isPending: true, error: null };
const settled: LiveSession = { data: null, isPending: false, error: null };
let session = loading;

mockNextNavigation("/settings");
// mockAuthClient's export list, with the session each test sets. Module mocks
// are process-wide, so later files get its still-loading session back.
mock.module("@/lib/auth-client", () => ({ authClient: {}, useSession: () => session }));
afterAll(() => {
  session = loading;
});

const { SettingsClient } = await import("./settings-client");

function render(live: LiveSession): string {
  session = live;
  return renderToStaticMarkup(
    <SettingsClient initialUser={ada} initialAccounts={null} initialAvatar={null} initialPasskeys={null} section="profile" />,
  );
}

test("a failed session fetch isn't a sign-out: the settings stay", () => {
  // Rate limited, the API mid-deploy, a dropped connection (no status).
  for (const error of [{ status: 429 }, { status: 502 }, {}]) {
    const html = render({ ...settled, error });
    expect(html).toContain('value="Ada"');
    expect(html).not.toContain("page-loading");
  }
});

test("an ended session (settled empty, or a 401) shows the pulse while the login redirect lands", () => {
  for (const ended of [settled, { ...settled, error: { status: 401 } }]) {
    const html = render(ended);
    expect(html).toContain('class="page-loading"');
    expect(html).not.toContain('value="Ada"');
  }
});

test("the server's user until the browser's session loads, then the live one", () => {
  expect(render(loading)).toContain('value="Ada"');
  expect(render({ ...settled, data: { user: { ...ada, name: "Ada L." } } })).toContain('value="Ada L."');
});
