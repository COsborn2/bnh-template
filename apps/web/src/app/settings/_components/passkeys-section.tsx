"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { SettingsCard, SettingsCardHeader } from "@cosborn2/ui/settings";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { describePasskey, toPasskeys, type PasskeyInfo, type PasskeyRow } from "./passkeys";

const LOAD_ERROR = "Couldn't load your passkeys.";

type FetchResult = { list: PasskeyInfo[] } | { error: string };

async function fetchPasskeys(): Promise<FetchResult> {
  try {
    const { data, error } = await authClient.$fetch<PasskeyRow[]>("/passkey/list-user-passkeys");
    if (error) return { error: error.message || LOAD_ERROR };
    return { list: toPasskeys(data ?? []) };
  } catch {
    return { error: LOAD_ERROR };
  }
}

interface PasskeysSectionProps {
  /** The viewer's passkeys, prefetched by the server page; null when that
   *  failed, which leaves the fetch to the browser. */
  initialPasskeys: PasskeyInfo[] | null;
}

export function PasskeysSection({ initialPasskeys }: PasskeysSectionProps) {
  const [passkeys, setPasskeys] = useState(initialPasskeys);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState("");
  // Adding a passkey needs a sign-in from the last day (better-auth's fresh
  // session rule); an older session gets a "Sign in again" prompt instead.
  const [needsFreshSignIn, setNeedsFreshSignIn] = useState(false);
  const [removing, setRemoving] = useState<PasskeyInfo | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const apply = useCallback((result: FetchResult) => {
    if ("error" in result) {
      setLoadError(result.error);
      return;
    }
    setPasskeys(result.list);
    setLoadError("");
  }, []);

  const hasInitial = initialPasskeys !== null;
  useEffect(() => {
    if (!hasInitial) void fetchPasskeys().then(apply);
  }, [hasInitial, apply]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNeedsFreshSignIn(false);
    setIsAdding(true);
    try {
      // Loaded on demand: the WebAuthn client is only needed once someone
      // actually adds a passkey.
      const { addPasskey } = await import("@/lib/passkeys");
      const result = await addPasskey(name);
      if (result.ok) {
        setName("");
        toast("Passkey added", "success");
        apply(await fetchPasskeys());
      } else if (result.reason === "stale-session") {
        setNeedsFreshSignIn(true);
      } else {
        setError(result.message);
      }
    } catch {
      setError("Couldn't add the passkey. Please try again.");
    } finally {
      setIsAdding(false);
    }
  }

  async function handleRemove(passkey: PasskeyInfo) {
    setError("");
    setIsRemoving(true);
    try {
      const { error: removeError } = await authClient.$fetch("/passkey/delete-passkey", {
        method: "POST",
        body: { id: passkey.id },
      });
      if (removeError) {
        setError(removeError.message || "Couldn't remove the passkey. Please try again.");
        return;
      }
      setPasskeys((current) => current?.filter((p) => p.id !== passkey.id) ?? current);
      toast("Passkey removed", "success");
    } catch {
      setError("Couldn't remove the passkey. Please try again.");
    } finally {
      setIsRemoving(false);
      setRemoving(null);
    }
  }

  return (
    <>
      <SettingsCard>
        <SettingsCardHeader
          title="Passkeys"
          subtitle="Sign in with your fingerprint, face or screen lock instead of typing a password."
        />

        <div className="mt-6">
          {loadError ? (
            <Notice tone="danger" role="alert">{loadError}</Notice>
          ) : passkeys === null ? (
            <div className="flex items-center gap-4">
              <Skeleton className="h-10 w-10" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3 w-48" />
              </div>
              <Skeleton className="h-8 w-20" />
            </div>
          ) : passkeys.length === 0 ? (
            <p className="text-sm text-text-muted">
              No passkeys yet. Add one to sign in without your password.
            </p>
          ) : (
            <ul>
              {passkeys.map((passkey) => (
                <li
                  key={passkey.id}
                  className="flex flex-wrap items-center gap-4 border-b border-border py-4 first:pt-0 last:border-0 last:pb-0"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-border bg-white text-on-fill shadow-control">
                    <KeyRound size={16} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-text">{passkey.name ?? "Passkey"}</p>
                    <p className="mt-0.5 text-sm text-text-muted">{describePasskey(passkey)}</p>
                  </div>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setRemoving(passkey)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form onSubmit={handleAdd} className="mt-6 space-y-4 border-t border-border pt-6">
          <Input
            label="Passkey name (optional)"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Work laptop"
            maxLength={60}
            autoComplete="off"
          />
          {needsFreshSignIn && (
            <Notice
              role="alert"
              actions={
                // Signing out ends the live session, and the settings page
                // sends a signed-out viewer to sign-in on its own.
                <Button type="button" variant="secondary" size="sm" onClick={() => void authClient.signOut()}>
                  Sign in again
                </Button>
              }
            >
              For your security, sign in again before adding a passkey.
            </Notice>
          )}
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={isAdding}>
              {isAdding ? "Waiting for your device..." : "Add a passkey"}
            </Button>
          </div>
        </form>
      </SettingsCard>

      <ConfirmDialog
        open={removing !== null}
        title="Remove this passkey?"
        message={`${removing?.name ? `“${removing.name}”` : "It"} will stop signing you in here. Delete it from your device or password manager separately.`}
        confirmLabel="Remove passkey"
        confirmVariant="danger"
        loading={isRemoving}
        onConfirm={() => {
          if (removing) void handleRemove(removing);
        }}
        onCancel={() => {
          if (!isRemoving) setRemoving(null);
        }}
      />
    </>
  );
}
