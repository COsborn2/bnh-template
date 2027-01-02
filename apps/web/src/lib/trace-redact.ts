// Keeps credentials and addresses in URLs out of the web's traces. Next's
// request span records the page URL as http.target and the fetch
// instrumentation records the API URL it calls; an emailed link's token, an
// email address, an admin's search or an OAuth code sits in the query. The API
// and the proxy leave the same parts out of theirs
// (apps/api/src/lib/log-path.ts, and the proxy's log format).
import type { Span, SpanProcessor } from "@opentelemetry/sdk-trace-base";

/**
 * `value` without any URL's query string or a password-reset link's token,
 * also when a mail client encoded the link's `?` or `/`.
 */
export function redactUrls(value: string): string {
  return value
    .replace(/(\/reset-password(?:\/|%2f))[^?#\s]+/gi, "$1:token")
    .replace(/(?:\?|%3f)\S*/gi, "");
}

/**
 * Rewrites a span's name and string attributes as it starts (http.target,
 * http.url, resource.name and the like are all set then), before anything
 * can export them.
 */
export class RedactUrlsSpanProcessor implements SpanProcessor {
  onStart(span: Span): void {
    for (const [key, value] of Object.entries(span.attributes)) {
      if (typeof value !== "string") continue;
      const redacted = redactUrls(value);
      if (redacted !== value) span.setAttribute(key, redacted);
    }
    const name = redactUrls(span.name);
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
