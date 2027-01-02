"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { UserRound } from "lucide-react";
import { authClient, useSession } from "@/lib/auth-client";
import { sessionState } from "@/lib/session-state";
import type { SessionUser } from "@/lib/session-user";
import { Button } from "@/components/ui/button";
import { PageLoading } from "@/components/ui/page-loading";
import { SectionHeading } from "@/components/ui/section-heading";
import { Surface } from "@/components/ui/surface";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { useAvatarStore, type Avatar } from "@/stores/avatar";
import { PendingLink } from "@/components/navigation-progress";

interface DashboardClientProps {
  /** The signed-in user, fetched during SSR — first paint renders settled.
   *  Used only until `useSession` finishes its own load. */
  initialUser: SessionUser;
  /** `initialUser`'s avatar, fetched during SSR; null if that failed. */
  initialAvatar?: Avatar | null;
}

export function DashboardClient({
  initialUser,
  initialAvatar = null,
}: DashboardClientProps) {
  const router = useRouter();
  const session = useSession();
  const storedAvatar = useAvatarStore((s) => s.avatar);
  const loadAvatar = useAvatarStore((s) => s.load);
  const primeAvatar = useAvatarStore((s) => s.prime);
  const viewerId = session.data?.user.id;
  // The server's avatar belongs to initialUser: never show it for anyone else.
  const avatar =
    storedAvatar ??
    (!viewerId || viewerId === initialUser.id ? initialAvatar : null);

  // Seeds the store with the server's avatar instead of fetching it again.
  // Re-runs when the account changes under this page (starting or stopping
  // an impersonation lands here): the avatar store has already dropped the
  // previous account's avatar by then (stores/viewer-scope.ts), and prime()
  // ignores an avatar that isn't the signed-in account's.
  useEffect(() => {
    if (initialAvatar) primeAvatar(initialAvatar, initialUser.id);
    loadAvatar().catch(() => {});
  }, [loadAvatar, primeAvatar, initialAvatar, initialUser.id, viewerId]);

  // If the session ends (or the user signs out) after the server render,
  // bounce to login. A failed session fetch keeps the server's user.
  const signedOut = sessionState(session) === "signed-out";
  useEffect(() => {
    if (signedOut) router.replace("/auth/login");
  }, [signedOut, router]);

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/auth/login");
  }

  // Signed out after SSR: show the (CSS-delayed) pulse while the redirect
  // above lands rather than a stale dashboard.
  if (signedOut) {
    return <PageLoading />;
  }

  const user: SessionUser = session.data?.user ?? initialUser;

  return (
    <div className="mx-auto max-w-2xl px-4 py-16">
      <div className="mb-12 flex flex-col gap-5">
        <h1 className="font-display text-[clamp(40px,8vw,56px)] leading-[0.95] tracking-[-0.035em] text-text">
          Your <span className="app-mark">dashboard</span>
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          <ThemeToggle />
          {user.role === "admin" && (
            <PendingLink href="/admin">
              <Button variant="secondary" size="sm">
                Admin
              </Button>
            </PendingLink>
          )}
          <PendingLink href="/settings">
            <Button variant="secondary" size="sm">
              Settings
            </Button>
          </PendingLink>
          <PendingLink href="/">
            <Button variant="secondary" size="sm">
              Chat
            </Button>
          </PendingLink>
          <Button variant="ghost" size="sm" onClick={handleSignOut}>
            Sign out
          </Button>
        </div>
      </div>

      <SectionHeading title="Your profile" icon={UserRound} fill="var(--app-fill-pink)" />

      <Surface className="p-8">
        <div className="flex items-center gap-4">
          <UserAvatar svg={avatar?.svg} name={user.name} size={56} />
          <p className="text-sm text-text-muted">
            Auth is working. Start building your app from here. Change your
            avatar in <PendingLink href="/settings" className="font-semibold underline">Settings</PendingLink>.
          </p>
        </div>

        <div className="mt-6 space-y-4">
          <InfoRow label="Name" value={user.name} />
          <InfoRow label="Email" value={user.email} />
          {user.username && (
            <InfoRow label="Username" value={`@${user.username}`} />
          )}
          <InfoRow
            label="Email verified"
            value={user.emailVerified ? "Yes" : "No"}
          />
        </div>
      </Surface>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-dashed border-border pb-3 last:border-0 last:pb-0">
      <span className="font-mono text-xs font-bold uppercase tracking-wide text-text-muted">{label}</span>
      <span className="min-w-0 truncate text-sm font-semibold text-text">{value}</span>
    </div>
  );
}
