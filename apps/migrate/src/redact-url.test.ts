import { describe, expect, test } from "bun:test";
import { withoutPassword } from "./redact-url";

describe("withoutPassword", () => {
  test("masks the password and keeps the rest", () => {
    expect(withoutPassword("postgresql://postgres:s3cr%40t@db.internal:5433/myapp")).toBe(
      "postgresql://postgres:***@db.internal:5433/myapp",
    );
  });

  test("masks a password given as a parameter", () => {
    expect(withoutPassword("postgresql://db.internal/myapp?sslmode=require&password=hunter2")).toBe(
      "postgresql://db.internal/myapp?sslmode=require&password=***",
    );
  });

  test("leaves a URL without a password alone", () => {
    expect(withoutPassword("postgres://app@localhost/myapp")).toBe("postgres://app@localhost/myapp");
  });

  test("shows nothing of a string that isn't a URL", () => {
    const shown = withoutPassword("host=db user=app password=hunter2");
    expect(shown).not.toContain("hunter2");
  });
});
