import { mock } from "bun:test";

/**
 * Module mocks for page tests; call them before the file's dynamic
 * `await import("./page")`. bun's `mock.module` is process-global and a mocked
 * module keeps the export names it was first given, so every file mocks the
 * same complete export list through here.
 */

/** A no-op router at `pathname`; `redirect()` and `notFound()` throw so a test can assert them. */
export function mockNextNavigation(pathname: string): void {
  mock.module("next/navigation", () => ({
    useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
    usePathname: () => pathname,
    redirect: (path: string) => {
      throw new Error(`redirect:${path}`);
    },
    notFound: () => {
      throw new Error("not-found");
    },
  }));
}

/** The browser session still loading, as on a server render. */
export function mockAuthClient(): void {
  mock.module("@/lib/auth-client", () => ({
    authClient: {},
    useSession: () => ({ data: null, isPending: true }),
  }));
}
