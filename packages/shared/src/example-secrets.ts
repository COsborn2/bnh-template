// Values this repository publishes (.env.example, DEPLOYMENT.md), so anyone can
// read them.
const EXAMPLE_SECRETS = new Set([
  "dev-secret-change-in-production",
  "dev-ws-secret-change-in-production",
  "replace-with-a-long-random-secret",
  "replace-with-another-long-random-secret",
]);

/**
 * Stops a production service from starting on a secret copied from the docs:
 * with BETTER_AUTH_SECRET anyone could forge a session, with WS_API_SECRET
 * call the internal WebSocket routes. Built bundles, which every image runs,
 * always refuse: `bun build --production` fixes NODE_ENV to production.
 */
export function refuseExampleSecrets(secrets: Record<string, string | undefined>) {
  if (process.env.NODE_ENV !== "production") return;
  for (const [name, value] of Object.entries(secrets)) {
    if (value && EXAMPLE_SECRETS.has(value)) {
      throw new Error(`${name} is an example value from the docs. Set it to a long random secret, e.g. from: openssl rand -hex 32`);
    }
  }
}
