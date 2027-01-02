"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { MAX_NAME_LENGTH, TURNSTILE_ACTIONS } from "@app/shared";
import { authClient } from "@/lib/auth-client";
import { getTurnstileTokenResetValue } from "@/lib/turnstile";
import { GoogleSignInButton } from "@/components/ui/google-sign-in-button";
import { Input } from "@/components/ui/input";
import { TurnstileSubmitButton } from "@/components/ui/turnstile-submit-button";
import { UsernameInput } from "@/components/ui/username-input";
import {
  PasswordRequirements,
  passwordMeetsRequirements,
} from "@/components/ui/password-strength-bar";
import { AuthDivider } from "./auth-divider";

interface RegisterFormProps {
  /** Google sign-in is configured on the API; without it the button is hidden. */
  google: boolean;
}

export function RegisterForm({ google }: RegisterFormProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState(() =>
    getTurnstileTokenResetValue(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
  );
  const [usernameStatus, setUsernameStatus] = useState<
    "idle" | "checking" | "available" | "taken"
  >("idle");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");

    if (usernameStatus === "taken") {
      setError("That username is already taken");
      return;
    }

    if (!passwordMeetsRequirements(password)) {
      setError("Password does not meet the requirements");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setIsLoading(true);
    try {
      const { error: signUpError } = await authClient.signUp.email({
        name,
        username,
        email,
        password,
        fetchOptions: {
          headers: { "x-captcha-response": turnstileToken },
        },
      });

      if (signUpError) {
        setError(signUpError.message || "Registration failed");
        return;
      }

      router.push("/auth/verify-email?email=" + encodeURIComponent(email));
    } catch {
      setError("Registration failed");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="text-center">
        <h2 className="font-display text-2xl">
          Create an account
        </h2>
        <p className="mt-1 text-sm text-text-muted">
          Get started in just a few steps
        </p>
      </div>

      <Input
        label="Name"
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Jane Doe"
        required
        maxLength={MAX_NAME_LENGTH}
        autoComplete="name"
      />
      <UsernameInput
        value={username}
        onChange={setUsername}
        required
        onAvailabilityChange={setUsernameStatus}
      />
      <Input
        label="Email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        required
        autoComplete="email"
      />
      <Input
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="••••••••"
        required
        autoComplete="new-password"
      />
      <PasswordRequirements password={password} />
      <Input
        label="Confirm password"
        type="password"
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
        placeholder="••••••••"
        required
        autoComplete="new-password"
        error={confirmPassword && password !== confirmPassword ? "Passwords do not match" : undefined}
      />

      <TurnstileSubmitButton
        action={TURNSTILE_ACTIONS.signUp}
        isLoading={isLoading}
        loadingText="Creating account..."
        token={turnstileToken}
        onTokenChange={setTurnstileToken}
        error={error}
        className="mt-1"
      >
        Create account
      </TurnstileSubmitButton>

      {google && (
        <>
          <AuthDivider label="or" />
          <GoogleSignInButton
            text="Sign up with Google"
            onClick={() => {
              authClient.signIn.social({
                provider: "google",
                callbackURL: "/dashboard",
              });
            }}
          />
        </>
      )}

      <p className="text-center text-sm text-text-muted">
        Already have an account?{" "}
        <Link
          href="/auth/login"
          className="link-underline"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
