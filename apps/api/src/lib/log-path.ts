/**
 * A request path as logs and traces record it. A password-reset link's token
 * is a credential (it sets a new password), so better-auth's GET
 * /api/auth/reset-password/:token is recorded without it. So is a link that
 * arrives mangled: in another case, with a doubled slash or a line break (Hono
 * decodes those), or with its `/` or `?` encoded, which puts the whole query in
 * the path. Add any route of yours that carries a credential in its path here.
 */
export function loggablePath(path: string): string {
  return path
    .replace(/(\/reset-password(?:\/|%2f)).+/is, "$1:token")
    .replace(/%3f.*/is, "");
}
