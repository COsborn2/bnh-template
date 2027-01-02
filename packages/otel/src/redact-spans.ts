import type { Context } from "@opentelemetry/api";
import type {
  ReadableSpan,
  Span,
  SpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { redactQueryParams } from "./errors.js";

/**
 * Takes failed queries' parameter values off every span before it's
 * exported. Our own spans record loggable errors (recordSpanError), but a
 * library's instrumentation records the raw error (better-auth's spans do),
 * whose message, stack and the span's status carry drizzle's
 * "params: <values>". What's left is the SQL text.
 */
export class RedactingSpanProcessor implements SpanProcessor {
  onStart(_span: Span, _parentContext: Context): void {}

  onEnd(span: ReadableSpan): void {
    for (const event of span.events) {
      const attributes = event.attributes;
      if (event.name !== "exception" || !attributes) continue;
      const message = attributes["exception.message"];
      const stack = attributes["exception.stacktrace"];
      const safeMessage =
        typeof message === "string" ? redactQueryParams(message) : undefined;
      if (safeMessage !== undefined) attributes["exception.message"] = safeMessage;
      if (typeof stack === "string") {
        // Keep the frames: swap the message where the stack repeats it.
        attributes["exception.stacktrace"] =
          typeof message === "string" && safeMessage !== undefined && stack.includes(message)
            ? stack.replace(message, () => safeMessage)
            : redactQueryParams(stack);
      }
    }
    if (span.status.message) span.status.message = redactQueryParams(span.status.message);
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * The processors a tracer provider gets: the redaction, then the one that
 * exports. First, so a span is redacted before anything can send it.
 */
export function redactedProcessors(exporting: SpanProcessor): SpanProcessor[] {
  return [new RedactingSpanProcessor(), exporting];
}
