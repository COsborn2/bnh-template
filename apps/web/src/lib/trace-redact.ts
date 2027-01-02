// Keeps credentials in URLs out of the web's traces. An emailed link's token
// (a password reset's, say) is a credential: the API leaves it out of its own
// spans (apps/api/src/lib/log-path.ts), and this does the same for the web's,
// where Next's request span records the page URL as http.target and the fetch
// instrumentation records the API URL it calls.
import type { Span, SpanProcessor } from "@opentelemetry/sdk-trace-base";

/** `value` with the `token` query value and a reset link's token segment replaced. */
export function redactUrlTokens(value: string): string {
  return value
    .replace(/([?&]token=)[^&#\s]*/g, "$1[redacted]")
    .replace(/(\/api\/auth\/reset-password\/)[^/?#\s]+/g, "$1[redacted]");
}

/**
 * Rewrites a span's name and string attributes as it starts (http.target,
 * http.url, resource.name and the like are all set then), before anything
 * can export them.
 */
export class RedactUrlTokensSpanProcessor implements SpanProcessor {
  onStart(span: Span): void {
    for (const [key, value] of Object.entries(span.attributes)) {
      if (typeof value !== "string") continue;
      const redacted = redactUrlTokens(value);
      if (redacted !== value) span.setAttribute(key, redacted);
    }
    const name = redactUrlTokens(span.name);
    if (name !== span.name) span.updateName(name);
  }

  onEnd(): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
