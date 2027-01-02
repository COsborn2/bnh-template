import { describe, expect, test } from "bun:test";
import { PAGE_SIZE } from "@/lib/pagination";
import {
  adminQueryReducer,
  adminQueryView,
  keepPageInRange,
  lastPage,
  type AdminQueryEvent,
  type AdminQueryState,
} from "./use-admin-query";

/** The list's own answer, with `total` rows across its pages. */
const loaded = (total: number) => ({ data: { total }, loading: false, failed: false });

/** The page `keepPageInRange` moves to, or null when it leaves it. */
function movedTo(list: Parameters<typeof keepPageInRange>[0], page: number): number | null {
  let moved: number | null = null;
  keepPageInRange(list, page, (next) => {
    moved = next;
  });
  return moved;
}

describe("lastPage", () => {
  test("the last page with rows, or the first when there are none", () => {
    expect(lastPage(0)).toBe(0);
    expect(lastPage(1)).toBe(0);
    expect(lastPage(PAGE_SIZE)).toBe(0);
    expect(lastPage(PAGE_SIZE + 1)).toBe(1);
  });
});

describe("keepPageInRange", () => {
  test("steps back once an action empties the last page", () => {
    // 25 active and page 2 open: banning its 5 leaves 20 active, all on page 1.
    expect(movedTo(loaded(20), 1)).toBe(0);
    // Everyone gone: the first page, which says there's nobody.
    expect(movedTo(loaded(0), 2)).toBe(0);
    expect(movedTo(loaded(2 * PAGE_SIZE + 1), 5)).toBe(2);
  });

  test("leaves a page in range, and waits for this page's own answer", () => {
    expect(movedTo(loaded(PAGE_SIZE + 1), 1)).toBeNull();
    expect(movedTo(loaded(0), 0)).toBeNull();
    // The total on screen is another page's or filter's until this one answers.
    expect(movedTo({ data: { total: 20 }, loading: true, failed: false }, 1)).toBeNull();
    expect(movedTo({ data: { total: 20 }, loading: false, failed: true }, 1)).toBeNull();
    expect(movedTo({ data: null, loading: false, failed: false }, 1)).toBeNull();
  });
});

describe("adminQueryReducer", () => {
  // The hook's keys: the path, then the reload count.
  const ANY = "/admin/users?limit=20#0";
  const BANNED = "/admin/users?limit=20&status=banned#0";
  const visit = (key: string): AdminQueryEvent<string> => ({ type: "visit", key });
  const answer = (key: string): AdminQueryEvent<string> => ({ type: "loaded", key, data: `rows for ${key}` });
  const fail = (key: string): AdminQueryEvent<string> => ({ type: "failed", key });

  /** What the page shows after its first visit, to `first`, and then `events`. */
  function shown(first: string, ...events: AdminQueryEvent<string>[]) {
    const start: AdminQueryState<string> = { key: first, loaded: null, failed: false };
    return adminQueryView(events.reduce(adminQueryReducer<string>, start));
  }

  test("a filter that failed shows its rows once it's asked again and answers", () => {
    // Any status loads; Banned fails (a 502 during a deploy); back to Any; Banned again, which answers.
    expect(shown(ANY, answer(ANY), visit(BANNED), fail(BANNED), visit(ANY), answer(ANY), visit(BANNED), answer(BANNED))).toEqual({
      data: `rows for ${BANNED}`,
      loading: false,
      failed: false,
    });
  });

  test("going back to a filter that failed shows it loading, not last time's failure", () => {
    expect(shown(ANY, answer(ANY), visit(BANNED), fail(BANNED), visit(ANY), visit(BANNED))).toEqual({
      data: `rows for ${ANY}`,
      loading: true,
      failed: false,
    });
  });

  test("a failure stays until Try again or another filter, which asks again", () => {
    const failed = [answer(ANY), visit(BANNED), fail(BANNED)];
    expect(shown(ANY, ...failed)).toEqual({ data: `rows for ${ANY}`, loading: false, failed: true });
    // Try again: the same path, the next reload count.
    expect(shown(ANY, ...failed, visit("/admin/users?limit=20&status=banned#1"))).toEqual({
      data: `rows for ${ANY}`,
      loading: true,
      failed: false,
    });
  });

  test("an answer for a filter the page has left doesn't land", () => {
    expect(shown(ANY, visit(BANNED), answer(ANY))).toEqual({ data: null, loading: true, failed: false });
    expect(shown(ANY, answer(ANY), visit(BANNED), fail(ANY))).toEqual({ data: `rows for ${ANY}`, loading: true, failed: false });
  });
});
