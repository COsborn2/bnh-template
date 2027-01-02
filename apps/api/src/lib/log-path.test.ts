import { describe, expect, test } from "bun:test";
import { loggablePath } from "./log-path.js";

describe("loggablePath", () => {
  test("leaves a password-reset link's token out", () => {
    expect(loggablePath("/api/auth/reset-password/FAKE-RESET-TOKEN-123")).toBe("/api/auth/reset-password/:token");
  });

  test("also when the link arrives mangled", () => {
    for (const [path, logged] of [
      ["/api/auth/reset-password//TOKEN", "/api/auth/reset-password/:token"],
      ["/api/auth//reset-password/TOKEN", "/api/auth//reset-password/:token"],
      ["/api/auth/Reset-Password/TOKEN", "/api/auth/Reset-Password/:token"],
      ["/api/auth/reset-password/\nTOKEN", "/api/auth/reset-password/:token"],
      ["/api/auth/reset-password/TOK\r\nEN", "/api/auth/reset-password/:token"],
      ["/api/auth/verify-email%3Ftoken=TOK\nEN", "/api/auth/verify-email"],
      ["/api/auth/reset-password%2FTOKEN", "/api/auth/reset-password%2F:token"],
      ["/api/auth/reset-password/TOKEN%3FcallbackURL=x", "/api/auth/reset-password/:token"],
      ["/api/auth/verify-email%3Ftoken=TOKEN", "/api/auth/verify-email"],
    ] as const) {
      expect(loggablePath(path)).toBe(logged);
    }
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
