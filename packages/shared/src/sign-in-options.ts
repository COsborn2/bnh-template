/** `GET /api/sign-in-options`: the ways to sign in that depend on the API's configuration. */
export interface SignInOptions {
  /** Google OAuth is configured (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET). */
  google: boolean;
}
