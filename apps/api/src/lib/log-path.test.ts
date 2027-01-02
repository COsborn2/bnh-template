import { describe, expect, test } from "bun:test";
import { loggablePath } from "./log-path.js";

describe("loggablePath", () => {
  test("leaves a password-reset link's token out", () => {
    expect(loggablePath("/api/auth/reset-password/FAKE-RESET-TOKEN-123")).toBe("/api/auth/reset-password/:token");
  });

  test("leaves every other path alone", () => {
    for (const path of [
      "/api/health",
      "/api/admin/users",
      "/api/auth/reset-password",
      "/api/auth/request-password-reset",
    ]) {
      expect(loggablePath(path)).toBe(path);
    }
  });
});
