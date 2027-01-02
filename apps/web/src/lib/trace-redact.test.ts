import { describe, expect, test } from "bun:test";
import type { Span } from "@opentelemetry/sdk-trace-base";
import { RedactUrlTokensSpanProcessor, redactUrlTokens } from "./trace-redact";

describe("redactUrlTokens", () => {
  test("a link's token, as a parameter or in the reset link's path", () => {
    expect(redactUrlTokens("/auth/reset-password?token=abc.c2ln")).toBe("/auth/reset-password?token=[redacted]");
    expect(redactUrlTokens("/auth/reset-password?error=x&token=abc#top")).toBe(
      "/auth/reset-password?error=x&token=[redacted]#top",
    );
    expect(redactUrlTokens("fetch GET http://api:3001/api/auth/reset-password/abc?callbackURL=%2F")).toBe(
      "fetch GET http://api:3001/api/auth/reset-password/[redacted]?callbackURL=%2F",
    );
  });

  test("leaves everything else alone", () => {
    for (const url of ["/admin/users?q=ana&page=2", "/auth/reset-password", "/api/auth/get-session", "/docs?tokens=3"]) {
      expect(redactUrlTokens(url)).toBe(url);
    }
  });
});

describe("RedactUrlTokensSpanProcessor", () => {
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

    new RedactUrlTokensSpanProcessor().onStart(span);
    expect(attributes).toEqual({
      "http.method": "GET",
      "http.target": "/auth/reset-password?token=[redacted]",
      "resource.name": "http://api:3001/api/auth/reset-password/[redacted]",
      "http.status_code": 200,
    });
    expect(name).toBe("GET /auth/reset-password?token=[redacted]");
  });
});
