import { afterAll, expect, mock, test } from "bun:test";
import { renderWithRouter } from "@/test/router-stub";
import { mockNextNavigation } from "@/test/page-mocks";

interface LiveSession {
  data: { user: { id: string; name: string; role: string } } | null;
  isPending: boolean;
  error: { status?: number } | null;
}
const loading: LiveSession = { data: null, isPending: true, error: null };
const settled: LiveSession = { data: null, isPending: false, error: null };
let session = loading;

mockNextNavigation("/admin/users");
// mockAuthClient's export list, with the session each test sets. Module mocks
// are process-wide, so later files get its still-loading session back.
mock.module("@/lib/auth-client", () => ({ authClient: {}, useSession: () => session }));
afterAll(() => {
  session = loading;
});

const { default: AdminLayout } = await import("./layout");

function render(live: LiveSession): string {
  session = live;
  return renderWithRouter(
    <AdminLayout>
      <p>The admin page</p>
    </AdminLayout>,
  ).replaceAll("<!-- -->", "");
}

const as = (role: string): LiveSession => ({ ...settled, data: { user: { id: "u-1", name: "Dana K.", role } } });

test("a failed session fetch isn't a sign-out: no 404, and a way to try again", () => {
  // Rate limited, the API mid-deploy, a dropped connection (no status).
  for (const error of [{ status: 429 }, { status: 502 }, {}]) {
    const html = render({ ...settled, error });
    expect(html).toContain("We couldn&#x27;t check your account just now.");
    expect(html).toContain(">Try again</button>");
    expect(html).not.toContain("Page not found");
    expect(html).not.toContain("The admin page");
  }
});

test("signed out (settled empty, or a 401) or not an admin: the 404", () => {
  for (const live of [settled, { ...settled, error: { status: 401 } }, as("user")]) {
    const html = render(live);
    expect(html).toContain("404 — Page not found");
    expect(html).not.toContain("The admin page");
    expect(html).not.toContain("Try again");
  }
});

test("an admin gets the page, also when a later refetch failed (the session it had stays)", () => {
  expect(render(as("admin"))).toContain("The admin page");
  expect(render({ ...as("admin"), error: { status: 502 } })).toContain("The admin page");
  expect(render(loading)).not.toContain("The admin page");
});
