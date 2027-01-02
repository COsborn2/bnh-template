// Set a dummy DATABASE_URL so @app/db can load without throwing when pure
// unit tests import modules that transitively pull it in. `??=` means a real
// DATABASE_URL (local dev, CI integration tests) always wins — this only
// fills the gap for tests that never touch the database.
import { PLACEHOLDER_DATABASE_URL } from "./test-support/placeholder-database-url.js";

process.env.DATABASE_URL ??= PLACEHOLDER_DATABASE_URL;

// DNS MX lookups, Have I Been Pwned and Turnstile's siteverify are faked for
// every test file (__tests__/network-fakes.ts). Any other outbound request
// fails its test (packages/test-support): the suites need Postgres and Redis,
// never the network.
import { TURNSTILE_TEST_SECRETS, installNetworkFakes } from "./__tests__/network-fakes.js";

installNetworkFakes();

// What lib/auth.ts needs, unless the environment has real values: a signing
// secret, the web app's origin, and Cloudflare's always-passing Turnstile
// secret (siteverify is faked above).
process.env.BETTER_AUTH_SECRET ??= "test-secret-that-is-long-enough-for-validation";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.TURNSTILE_SECRET_KEY ??= TURNSTILE_TEST_SECRETS.passes;
