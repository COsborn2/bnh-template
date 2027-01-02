import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from "@opentelemetry/sdk-trace-base";
import { redactedProcessors } from "./redact-spans.js";

export type { ReadableSpan };

/**
 * For tests: registers a global tracer provider that keeps every finished
 * span in memory, through the same processors startTelemetry exports with
 * (the redaction first). `spans()` lists them as an exporter got them;
 * `stop()` unregisters the provider.
 */
export function recordSpansForTests(): {
  spans: () => ReadableSpan[];
  reset: () => void;
  stop: () => Promise<void>;
} {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: redactedProcessors(new SimpleSpanProcessor(exporter)),
  });
  trace.disable();
  trace.setGlobalTracerProvider(provider);
  return {
    spans: () => exporter.getFinishedSpans(),
    reset: () => exporter.reset(),
    stop: async () => {
      trace.disable();
      await provider.shutdown();
    },
  };
}
