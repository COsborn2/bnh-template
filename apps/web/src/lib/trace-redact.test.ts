import { describe, expect, test } from "bun:test";
import type { Span } from "@opentelemetry/sdk-trace-base";
import { RedactUrlsSpanProcessor, redactUrls } from "./trace-redact";

describe("redactUrls", () => {
  test("drops query strings and a reset link's token", () => {
    expect(redactUrls("/auth/reset-password?token=abc.c2ln")).toBe("/auth/reset-password");
    expect(redactUrls("/auth/verify-email?email=ana%40example.com")).toBe("/auth/verify-email");
    expect(redactUrls("/admin/users?search=ana&page=2")).toBe("/admin/users");
    expect(redactUrls("fetch GET http://api:3001/api/auth/reset-password/abc?callbackURL=%2F")).toBe(
      "fetch GET http://api:3001/api/auth/reset-password/:token",
    );
  });

  test("also when the link arrives with its ? or / encoded", () => {
    expect(redactUrls("/auth/reset-password%3Ftoken=abc")).toBe("/auth/reset-password");
    expect(redactUrls("/auth/verify-email%3femail=ana%40example.com")).toBe("/auth/verify-email");
    expect(redactUrls("GET /api/auth/reset-password%2Fabc%3FcallbackURL=x")).toBe(
      "GET /api/auth/reset-password%2F:token",
    );
  });

  test("leaves everything else alone", () => {
    for (const value of ["/auth/reset-password", "/api/auth/get-session", "GET /admin/users/[id]", "/files/a%20b"]) {
      expect(redactUrls(value)).toBe(value);
    }
  });
});

describe("RedactUrlsSpanProcessor", () => {
  test("rewrites the span's attributes and name as it starts", () => {
    const attributes: Record<string, unknown> = {
      "http.method": "GET",
      "http.target": "/auth/reset-password?token=abc.c2ln",
      "resource.name": "http://api:3001/api/auth/reset-password/abc.c2ln",
      "http.status_code": 200,
    };
    let name = "GET /auth/reset-password?token=abc.c2ln";
    const span = {
      get attributes() {
        return attributes;
      },
      get name() {
        return name;
      },
      setAttribute(key: string, value: unknown) {
        attributes[key] = value;
        return span;
      },
      updateName(next: string) {
        name = next;
        return span;
      },
    } as unknown as Span;

    new RedactUrlsSpanProcessor().onStart(span);
    expect(attributes).toEqual({
      "http.method": "GET",
      "http.target": "/auth/reset-password",
      "resource.name": "http://api:3001/api/auth/reset-password/:token",
      "http.status_code": 200,
    });
    expect(name).toBe("GET /auth/reset-password");
  });
});
