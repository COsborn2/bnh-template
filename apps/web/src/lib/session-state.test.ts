import { describe, expect, test } from "bun:test";
import { sessionState } from "./session-state";

const user = { id: "u-1", name: "Ada" };
const settled = { data: null, isPending: false, error: null };

describe("sessionState", () => {
  test("an empty session or a 401 is signed out", () => {
    expect(sessionState(settled)).toBe("signed-out");
    expect(sessionState({ ...settled, error: { status: 401 } })).toBe("signed-out");
  });

  test("a fetch that failed any other way isn't", () => {
    // Rate limited, the API mid-deploy, a dropped connection (no status).
    for (const error of [{ status: 429 }, { status: 502 }, {}]) {
      expect(sessionState({ ...settled, error })).toBe("unknown");
    }
  });

  test("a session that's there wins over a refetch that failed or is running", () => {
    expect(sessionState({ data: { user }, isPending: false, error: { status: 502 } })).toBe("signed-in");
    expect(sessionState({ data: { user }, isPending: true, error: null })).toBe("signed-in");
    expect(sessionState({ ...settled, isPending: true })).toBe("loading");
  });
});
