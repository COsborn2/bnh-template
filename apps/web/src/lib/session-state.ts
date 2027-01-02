/** What `useSession()` returns, as far as sessionState needs it. */
export interface LiveSession {
  data: object | null;
  isPending: boolean;
  error: { status?: number } | null;
}

/**
 * What the browser's session says about the viewer. Only an empty session or
 * a 401 means signed out: a session fetch that failed any other way (rate
 * limited, the API mid-deploy, offline) says nothing about who this is, so
 * it's "unknown" and nobody is sent to sign in over it.
 */
export function sessionState({
  data,
  isPending,
  error,
}: LiveSession): "loading" | "signed-in" | "signed-out" | "unknown" {
  if (data) return "signed-in";
  if (isPending) return "loading";
  return error && error.status !== 401 ? "unknown" : "signed-out";
}
