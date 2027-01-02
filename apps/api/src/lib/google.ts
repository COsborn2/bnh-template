/**
 * Google sign-in's credentials, or null when it isn't configured: it needs
 * both, and without them the web app hides every Google button
 * (GET /api/sign-in-options).
 */
export function googleCredentials(
  env: Record<string, string | undefined> = process.env,
): { clientId: string; clientSecret: string } | null {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
