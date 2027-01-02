import { expect, test } from "bun:test";
import { renderWithRouter } from "@/test/router-stub";
import { mockNextNavigation } from "@/test/page-mocks";

mockNextNavigation("/admin/users");

const { AdminSidebar } = await import("./admin-sidebar");

test("beside the page the sidebar stays put, and the way back is under the links, not one of them", () => {
  const html = renderWithRouter(
    <AdminSidebar items={[{ label: "Users", href: "/admin/users" }, { label: "App Admin", href: "/admin/app" }]} />,
  );
  // The open page is the highlighted one.
  expect(html).toMatch(/class="[^"]*bg-primary[^"]*" href="\/admin\/users"/);
  // As tall as the screen and stuck to it from md up; a block above the page on a phone.
  const aside = html.match(/<aside class="([^"]*)"/)?.[1]?.split(" ") ?? [];
  expect(aside).toContain("app-admin-sidebar");
  expect(aside).toContain("md:sticky");
  expect(aside).toContain("md:h-[calc(var(--admin-screen)-var(--app-banner-offset))]");
  expect(aside).not.toContain("sticky");
  expect(aside).not.toContain("md:min-h-screen");
  // On a short screen the links scroll; in a column they must not wrap into a second one.
  const nav = html.match(/<nav class="([^"]*)"/)?.[1]?.split(" ") ?? [];
  expect(nav).toEqual(expect.arrayContaining(["md:flex-1", "md:min-h-0", "md:overflow-y-auto", "md:flex-nowrap"]));
  // Last in the sidebar and outside what scrolls, so it's always at the bottom of the screen.
  expect(html).toMatch(/<\/nav><a class="[^"]*shrink-0[^"]*" href="\/dashboard">.*Back to dashboard<\/a><\/aside>/);
});
