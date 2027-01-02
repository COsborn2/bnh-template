import { LoginForm } from "@/components/auth/login-form";
import { getSignInOptions } from "@/lib/sign-in-options";

/**
 * Sign in. A new address's verification link lands here (the API's
 * buildVerificationUrl) with ?verified=1, and with better-auth's ?error= as
 * well when the link didn't work: verifying signs nobody in.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ verified?: string | string[]; error?: string | string[] }>;
}) {
  const [{ google }, { verified, error }] = await Promise.all([getSignInOptions(), searchParams]);
  const verification = verified === "1" ? (error ? "failed" : "verified") : undefined;
  return <LoginForm google={google} verification={verification} />;
}
