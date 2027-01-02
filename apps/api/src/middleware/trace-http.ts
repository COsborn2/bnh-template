import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import type { Context } from "hono";
import { defineMiddleware } from "hono/handler";
import { matchedRoutes, routePath } from "hono/route";
import { findTargetHandler, isMiddleware } from "hono/utils/handler";
import { getTracer, recordSpanError } from "@app/otel";
import { loggablePath } from "../lib/log-path.js";

/**
 * The route template that answered the request, for `http.route` and the span
 * name: the first matched route whose handler is a handler rather than a
 * middleware (Hono's own test, as `hono/dev`'s `inspectRoutes` applies it).
 * Middleware that short-circuits (a 401 from `requireAuth`) still reports the
 * route the request matched. With no handler matched (a 404, a CORS
 * preflight) it falls back to the deepest middleware pattern, e.g. `/api/*`,
 * keeping the span name low-cardinality.
 *
 * Not `routePath(c)`: since hono 5, `next()` restores `c.req.routeIndex`, so
 * after `await next()` that is this middleware's own `/api/*`. Not
 * `routePath(c, -1)` either: that is the last matched route, and a static
 * route registered before a parameterised one (`/items/summary` before
 * `/items/:id`) matches both.
 */
export function respondingRoutePath(c: Context): string {
  const route = matchedRoutes(c).find(
    ({ handler }) => !isMiddleware(findTargetHandler(handler)),
  );
  return route?.path ?? routePath(c, -1);
}

/**
 * Hono middleware that opens a SERVER span per request, continuing any
 * upstream trace from W3C `traceparent` headers. Bun.serve isn't covered by
 * OTel HTTP auto-instrumentation, so this is the trace root for the API.
 *
 * Lives here (not in @app/otel) so the shared package stays
 * framework-agnostic — the WS service consumes @app/otel without Hono.
 */
export function traceHttp() {
  return defineMiddleware(async (c, next) => {
    const tracer = getTracer();
    const parentCtx = propagation.extract(context.active(), c.req.raw.headers, {
      keys: (carrier) => Array.from(carrier.keys()),
      get: (carrier, key) => carrier.get(key) ?? undefined,
    });

    const method = c.req.method;
    const path = loggablePath(c.req.path);

    await context.with(parentCtx, async () => {
      const span = tracer.startSpan(
        `${method} ${path}`,
        {
          kind: SpanKind.SERVER,
          attributes: {
            "http.request.method": method,
            "url.path": path,
          },
        },
        context.active(),
      );

      await context.with(
        trace.setSpan(context.active(), span),
        async () => {
          try {
            await next();
            const matched = respondingRoutePath(c);
            if (matched) {
              span.setAttribute("http.route", matched);
              span.updateName(`${method} ${matched}`);
            }
            span.setAttribute("http.response.status_code", c.res.status);
            if (c.res.status >= 500) {
              span.setAttribute("error", true);
              span.setStatus({
                code: SpanStatusCode.ERROR,
                message: `HTTP ${c.res.status}`,
              });
            } else {
              span.setStatus({ code: SpanStatusCode.OK });
            }
          } catch (err) {
            recordSpanError(span, err);
            throw err;
          } finally {
            span.end();
          }
        },
      );
    });
  });
}
