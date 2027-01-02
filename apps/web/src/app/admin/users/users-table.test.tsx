import { describe, expect, test } from "bun:test";
import { renderWithRouter } from "@/test/router-stub";
import { mockAuthClient, mockNextNavigation } from "@/test/page-mocks";
import type { AdminUser } from "./users-table";

mockNextNavigation("/admin/users");
mockAuthClient();

const { UsersTable } = await import("./users-table");
const { default: AdminUsersPage } = await import("./page");

const noop = () => {};
const render = (node: React.ReactNode) => renderWithRouter(node).replaceAll("<!-- -->", "");

const user = (overrides: Partial<AdminUser>): AdminUser => ({
  id: "u-ana",
  name: "Ana Diaz",
  email: "ana@example.com",
  emailVerified: true,
  username: "ana",
  role: "user",
  banned: false,
  banReason: null,
  banExpires: null,
  createdAt: "2026-11-08T12:00:00.000Z",
  ...overrides,
});

describe("the page", () => {
  test("the filters, and the table while loading", () => {
    const html = render(<AdminUsersPage />);
    expect(html).toContain(">Users</h1>");
    for (const filter of ["Role", "Status", "Email verification"]) expect(html).toContain(`aria-label="${filter}"`);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("bnh-skeleton");
    expect(html).not.toContain("No data found.");
  });
});

describe("UsersTable", () => {
  const users = [
    user({}),
    user({ id: "u-ben", name: null, email: "ben@example.com", emailVerified: false, username: null, role: "admin", banned: true }),
  ];
  const props = {
    users,
    total: 2,
    loading: false,
    failed: false,
    onRetry: noop,
    page: 0,
    onPageChange: noop,
    currentUserId: "u-admin",
    onRowIntent: noop,
    onView: noop,
    onBan: noop,
    onUnban: noop,
  };

  test("each user: a link to their page, whether they're verified, their role and status, and their actions", () => {
    const html = render(<UsersTable {...props} />);
    for (const header of ["Name", "Email", "Username", "Role", "Status", "Created", "Actions"]) expect(html).toContain(`>${header}</th>`);
    expect(html).toMatch(/<a [^>]*href="\/admin\/users\/u-ana"[^>]*>Ana Diaz<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/admin\/users\/u-ben"[^>]*>Unnamed User<\/a>/);
    expect(html).toContain('ana@example.com<span data-tone="green" class="app-tag ml-2">verified</span>');
    expect(html).toContain('ben@example.com<span class="app-tag ml-2">unverified</span>');
    expect(html).toContain("<span>@ana</span>");
    expect(html).toContain("<span>Admin</span>");
    expect(html).toContain('<span data-tone="green" class="app-tag">Active</span>');
    expect(html).toContain('<span data-tone="red" class="app-tag">Banned</span>');
    expect(html).toContain('aria-label="Actions for Ana Diaz"');
    expect(html).toContain('aria-label="Actions for ben@example.com"');
    expect(html).toContain("Showing 1-2 of 2 users");
  });

  test("while a page loads: skeleton rows, not the last answer's", () => {
    const html = render(<UsersTable {...props} loading />);
    expect(html).toContain("bnh-skeleton");
    expect(html).not.toContain("ana@example.com");
  });

  test("a failed request says so, with Try again: not another filter's rows, nor nobody", () => {
    // The users and total are the previous filter's (All Statuses), now under Banned.
    const html = render(<UsersTable {...props} failed />);
    expect(html).toContain("We couldn&#x27;t load the users.");
    expect(html).toContain(">Try again</button>");
    expect(html).not.toContain("ana@example.com");
    expect(html).not.toContain("No data found.");
    expect(html).not.toContain("Showing");
    // A first load that failed has no rows at all: still not "nobody".
    const first = render(<UsersTable {...props} users={[]} total={0} failed />);
    expect(first).toContain("We couldn&#x27;t load the users.");
    expect(first).not.toContain("No data found.");
    expect(first).not.toContain("Showing 0-0 of 0 users");
  });

  test("nobody matching says so", () => {
    const html = render(<UsersTable {...props} users={[]} total={0} />);
    expect(html).toContain("No data found.");
    expect(html).toContain("Showing 0-0 of 0 users");
    expect(html).not.toContain("Try again");
  });
});
