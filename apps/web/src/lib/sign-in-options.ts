import type { SignInOptions } from "@app/shared";
import { serverApiOrNull } from "./server-api";

/**
 * Which optional ways to sign in the API has configured, for server
 * components. Best-effort: when the API can't say, the page still renders,
 * without the optional buttons.
 */
export async function getSignInOptions(): Promise<SignInOptions> {
  const options = await serverApiOrNull<SignInOptions>("/sign-in-options").catch(() => null);
  return options ?? { google: false };
}
