"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useNavigate } from "@/components/navigation-progress";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { describeAuthCallbackError } from "@/lib/auth-errors";
import { useConsumedErrorParam } from "@/hooks/use-consumed-error-param";
import { TURNSTILE_ACTIONS } from "@app/shared";
import { getTurnstileTokenResetValue } from "@/lib/turnstile";
import { Button } from "@/components/ui/button";
import { GoogleSignInButton } from "@/components/ui/google-sign-in-button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { TurnstileSubmitButton } from "@/components/ui/turnstile-submit-button";
import { AuthDivider } from "./auth-divider";

interface LoginFormProps {
  /** Google sign-in is configured on the API; without it the button is hidden. */
  google: boolean;
  /**
   * A new address's verification link landed here: it verified the address
   * (verifying signs nobody in, so the password comes next), or it didn't
   * work (expired, say).
   */
  verification?: "verified" | "failed";
}

/** No notice from the `?error=` param: the verification notice says it instead. */
const NO_CALLBACK_ERROR = () => "";

export function LoginForm({ google, verification }: LoginFormProps) {
  const router = useRouter();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isPasskeyBusy, setIsPasskeyBusy] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState(() =>
    getTurnstileTokenResetValue(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
  );

  // The API's onAPIError.errorURL lands OAuth callback failures here with
  // ?error=<code>. (Any authClient.linkSocial call must pass its own
  // errorCallbackURL — connected-accounts-section.tsx does — otherwise its
  // failures land here too.) A verification link that didn't work brings
  // one as well: the notice below says so instead, and the param stays, so
  // a reload says it again rather than that the address is verified.
  const callbackError = useConsumedErrorParam(
    verification === "failed" ? NO_CALLBACK_ERROR : describeAuthCallbackError,
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setIsLoading(true);
    try {
      const isEmail = identifier.includes("@");
      const fetchOptions = {
        headers: { "x-captcha-response": turnstileToken },
      };

      const { error: signInError } = isEmail
        ? await authClient.signIn.email({
            email: identifier,
            password,
            fetchOptions,
          })
        : await authClient.signIn.username({
            username: identifier,
            password,
            fetchOptions,
          });

      if (signInError) {
        // Not every 403: a refused captcha and a banned account are 403s too.
        if (signInError.code === "EMAIL_NOT_VERIFIED") {
          router.push(
            "/auth/verify-email?email=" + encodeURIComponent(identifier),
          );
          return;
        }
        setError(signInError.message || "Login failed");
        return;
      }

      navigate("/dashboard");
    } catch {
      setError("Login failed");
    } finally {
      setIsLoading(false);
    }
  }

  async function handlePasskeySignIn() {
    setError("");
    setIsPasskeyBusy(true);
    try {
      // Loaded on demand: nobody signing in another way needs the WebAuthn
      // client.
      const { signInWithPasskey } = await import("@/lib/passkeys");
      const result = await signInWithPasskey();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      navigate("/dashboard");
    } catch {
      setError("Passkey sign-in failed. Please try again or sign in another way.");
    } finally {
      setIsPasskeyBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="text-center">
        <h2 className="font-display text-2xl">Welcome back</h2>
        <p className="mt-1 text-sm text-text-muted">Sign in to your account</p>
      </div>

      {verification === "verified" && (
        <Notice tone="success" role="status">
          Your email is verified. Sign in.
        </Notice>
      )}
      {verification === "failed" && (
        <Notice tone="danger" role="alert">
          That verification link didn&apos;t work (it may have expired). Sign in and we&apos;ll email you a new one.
        </Notice>
      )}

      <Input
        label="Email or username"
        type="text"
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        placeholder="you@example.com or janedoe"
        required
        autoComplete="username"
      />
      <Input
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="••••••••"
        required
        autoComplete="current-password"
      />

      <div className="-mt-1 flex justify-end">
        <Link
          href="/auth/forgot-password"
          className="text-xs text-text-muted transition-colors hover:text-text"
        >
          Forgot password?
        </Link>
      </div>

      <TurnstileSubmitButton
        action={TURNSTILE_ACTIONS.login}
        isLoading={isLoading}
        loadingText="Signing in..."
        token={turnstileToken}
        onTokenChange={setTurnstileToken}
        error={error || callbackError}
        className="mt-1"
      >
        Sign in
      </TurnstileSubmitButton>

      <AuthDivider label="or" />

      {google && (
        <GoogleSignInButton
          text="Sign in with Google"
          onClick={() => {
            authClient.signIn.social({
              provider: "google",
              callbackURL: "/dashboard",
            });
          }}
        />
      )}
      <Button type="button" variant="secondary" onClick={() => void handlePasskeySignIn()} disabled={isPasskeyBusy}>
        <KeyRound size={16} aria-hidden="true" />
        {isPasskeyBusy ? "Waiting for your passkey..." : "Sign in with a passkey"}
      </Button>

      <p className="text-center text-sm text-text-muted">
        Don&apos;t have an account?{" "}
        <Link
          href="/auth/register"
          className="link-underline"
        >
          Sign up
        </Link>
      </p>
    </form>
  );
}
