import "./instrumentation.js";
import { refuseExampleSecrets } from "@app/shared";
import { app } from "./app.js";
import { logger } from "./lib/logger.js";
import { isTurnstileTestSecret } from "./lib/turnstile.js";
import { initDisposableEmailBlocklist } from "./services/email-validation.js";

refuseExampleSecrets({
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  WS_API_SECRET: process.env.WS_API_SECRET,
});
// Logged, not a failed start: lib/turnstile.ts refuses every token under a test
// secret, but other ways to sign in and existing sessions still work.
if (process.env.NODE_ENV === "production" && isTurnstileTestSecret(process.env.TURNSTILE_SECRET_KEY ?? "")) {
  logger.error("api.turnstile_test_key", {
    message: "TURNSTILE_SECRET_KEY is one of Cloudflare's test keys, which accept anyone, so password sign-in, sign-up and email forms refuse everyone. Set the real one.",
  });
}

await initDisposableEmailBlocklist();

const port = parseInt(process.env.PORT || "3001");

// Hard ceiling on request body size at the Bun layer. Anything larger is
// rejected before we ever allocate it, which keeps a flood of giant bodies
// from inflating the JSC heap to a high-water mark that won't shrink back.
const MAX_REQUEST_BODY_BYTES = 1 * 1024 * 1024;

const server = Bun.serve({
  port,
  fetch: app.fetch,
  maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
});

logger.info("api.server_started", {
  port: server.port,
  url: `http://localhost:${server.port}`,
});
