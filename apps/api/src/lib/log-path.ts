/**
 * A request path as logs and traces record it. A password-reset link's token
 * is a credential (it sets a new password), so better-auth's GET
 * /api/auth/reset-password/:token is recorded without it. Add any route of
 * yours that carries a credential in its path here.
 */
export function loggablePath(path: string): string {
  return path.replace(/^(\/api\/auth\/reset-password\/)[^/]+/, "$1:token");
}
