import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
  type SpanStatus,
  type TracerProvider,
} from "@opentelemetry/api";
import { Hono } from "hono";
import { defineMiddleware } from "hono/handler";
import { traceHttp } from "./trace-http.js";

/** What the middleware wrote to one span. */
interface RecordedSpan {
  name: string;
  attributes: Attributes;
  status?: SpanStatus;
  ended: boolean;
}

const spans: RecordedSpan[] = [];

/** Just enough of the OTel API for traceHttp: it only starts, annotates and
 *  ends spans. Registered globally so @app/otel's getTracer() picks it
 *  up, the same path production takes through the SDK's provider. */
const recordingProvider: TracerProvider = {
  getTracer: () => ({
    startSpan(name, options) {
      const recorded: RecordedSpan = {
        name,
        attributes: { ...options?.attributes },
        ended: false,
      };
      spans.push(recorded);
      const span = {
        setAttribute(key: string, value: Attributes[string]) {
          recorded.attributes[key] = value;
          return span;
        },
        updateName(next: string) {
          recorded.name = next;
          return span;
        },
        setStatus(status: SpanStatus) {
          recorded.status = status;
          return span;
        },
        recordException() {},
        end() {
          recorded.ended = true;
        },
        isRecording: () => true,
        spanContext: () => ({
          traceId: "0".repeat(31) + "1",
          spanId: "0".repeat(15) + "1",
          traceFlags: 1,
        }),
      };
      return span as unknown as Span;
    },
    startActiveSpan() {
      throw new Error("traceHttp should not use startActiveSpan");
    },
  }),
};

beforeAll(() => {
  trace.setGlobalTracerProvider(recordingProvider);
});

afterAll(() => {
  trace.disable();
});

beforeEach(() => {
  spans.length = 0;
});

/** The app's shape in miniature: a basePath app with traceHttp first, routes
 *  mounted from sub-apps, path middleware via `use`, and middleware inline in
 *  a route's chain. */
function buildApp() {
  const denyUnlessAllowed = defineMiddleware(async (c, next) => {
    if (!c.req.header("x-allow")) return c.json({ error: "Unauthorized" }, 401);
    await next();
  });

  const items = new Hono();
  // A static route registered before the parameterised one: a request to
  // /summary matches both.
  items.get("/summary", (c) => c.json({ summary: true }));
  items.get("/:id", (c) => c.json({ id: c.req.param("id") }));

  const projects = new Hono();
  projects.use("*", denyUnlessAllowed);
  projects.get("/:projectId", denyUnlessAllowed, (c) =>
    c.json({ id: c.req.param("projectId") }),
  );
  projects.post("/:projectId/explode", () => {
    throw new Error("boom");
  });

  const app = new Hono().basePath("/api");
  app.use("*", traceHttp());
  app.use("*", async (_c, next) => next());
  app.route("/items", items);
  app.route("/projects", projects);
  app.onError((_err, c) => c.json({ error: "Internal server error" }, 500));
  return app;
}

async function tracedRequest(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; span: RecordedSpan }> {
  const res = await buildApp().request(path, init);
  expect(spans).toHaveLength(1);
  return { status: res.status, span: spans[0]! };
}

describe("traceHttp", () => {
  test("names the span after the handler's route template, not the request path", async () => {
    const { status, span } = await tracedRequest("/api/projects/p-123", {
      headers: { "x-allow": "1" },
    });
    expect(status).toBe(200);
    expect(span.name).toBe("GET /api/projects/:projectId");
    expect(span.attributes["http.route"]).toBe("/api/projects/:projectId");
    expect(span.attributes["url.path"]).toBe("/api/projects/p-123");
    expect(span.attributes["http.response.status_code"]).toBe(200);
    expect(span.status?.code).toBe(SpanStatusCode.OK);
    expect(span.ended).toBe(true);
  });

  // Regression guard for hono 5: `next()` restores `c.req.routeIndex`, so the
  // old `c.req.routePath` read after `await next()` would report traceHttp's
  // own `/api/*` for every request.
  test("does not report its own wildcard for a matched route", async () => {
    const { span } = await tracedRequest("/api/items/i-1");
    expect(span.attributes["http.route"]).toBe("/api/items/:id");
  });

  test("picks the route that answered, not the last one that matched", async () => {
    const { status, span } = await tracedRequest("/api/items/summary");
    expect(status).toBe(200);
    expect(span.name).toBe("GET /api/items/summary");
    expect(span.attributes["http.route"]).toBe("/api/items/summary");
  });

  test("reports the matched route when middleware short-circuits", async () => {
    const { status, span } = await tracedRequest("/api/projects/p-123");
    expect(status).toBe(401);
    expect(span.attributes["http.route"]).toBe("/api/projects/:projectId");
    expect(span.status?.code).toBe(SpanStatusCode.OK);
  });

  test("falls back to the deepest middleware pattern for an unmatched path", async () => {
    const { status, span } = await tracedRequest("/api/nowhere/x");
    expect(status).toBe(404);
    expect(span.name).toBe("GET /api/*");
    expect(span.attributes["http.route"]).toBe("/api/*");
  });

  test("marks a 500 from onError as an error span", async () => {
    const { status, span } = await tracedRequest("/api/projects/p-1/explode", {
      method: "POST",
      headers: { "x-allow": "1" },
    });
    expect(status).toBe(500);
    expect(span.name).toBe("POST /api/projects/:projectId/explode");
    expect(span.attributes["http.response.status_code"]).toBe(500);
    expect(span.attributes.error).toBe(true);
    expect(span.status?.code).toBe(SpanStatusCode.ERROR);
  });
});
