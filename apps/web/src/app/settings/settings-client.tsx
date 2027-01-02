"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { sessionState } from "@/lib/session-state";
import type { SessionUser } from "@/lib/session-user";
import { SettingsCard, SettingsCardHeader } from "@cosborn2/ui/settings";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { sectionNeedsAccounts, type SettingsSectionId } from "./settings-user";
import type { LinkedAccount } from "./_components/linked-accounts";
import type { PasskeyInfo } from "./_components/passkeys";
import type { Avatar } from "@/stores/avatar";
import { PageLoading } from "@/components/ui/page-loading";
import { ProfileSection } from "./_components/profile-section";
import { EmailSection } from "./_components/email-section";
import { PasswordSection } from "./_components/password-section";
import { PasskeysSection } from "./_components/passkeys-section";
import { ConnectedAccountsSection } from "./_components/connected-accounts-section";
import { DeleteAccountSection } from "./_components/delete-account-section";
import { useAccounts } from "./_components/use-accounts";

interface SettingsClientProps {
  /** The signed-in user, fetched during SSR — first paint renders settled.
   *  Sections fall back to this only until `useSession` finishes its own
   *  load, then follow the live session (profile edits, email changes). */
  initialUser: SessionUser;
  /** The viewer's sign-in methods, prefetched by the server page for the
   *  sections that show them; null when not needed or the prefetch failed. */
  initialAccounts: LinkedAccount[] | null;
  /** The viewer's avatar, prefetched for the profile section; null otherwise. */
  initialAvatar: Avatar | null;
  /** The viewer's passkeys, prefetched for their section; null otherwise. */
  initialPasskeys: PasskeyInfo[] | null;
  section: SettingsSectionId;
}

export function SettingsClient({
  initialUser,
  initialAccounts,
  initialAvatar,
  initialPasskeys,
  section,
}: SettingsClientProps) {
  const router = useRouter();
  const session = useSession();
  // Shared by the password, connected-accounts and delete sections — all
  // need to know whether a credential account exists.
  const accounts = useAccounts(initialAccounts, sectionNeedsAccounts(section));

  // If the session ends (or the user signs out) after the server render,
  // bounce to login. A failed session fetch keeps the server's user.
  const signedOut = sessionState(session) === "signed-out";
  useEffect(() => {
    if (signedOut) router.replace("/auth/login");
  }, [signedOut, router]);

  // Signed out after SSR: show the (CSS-delayed) pulse while the redirect
  // above lands rather than stale settings.
  if (signedOut) {
    return <PageLoading />;
  }

  const user: SessionUser = session.data?.user ?? initialUser;

  return (
    <div className="flex flex-col gap-4 animate-fade-up">
      {section === "profile" && <><ProfileSection user={user} initialAvatar={initialAvatar} /><EmailSection user={user} /></>}
      {section === "password" && <PasswordSection hasPassword={accounts.hasPassword} onPasswordSet={accounts.refetch} />}
      {section === "passkeys" && <PasskeysSection initialPasskeys={initialPasskeys} />}
      {section === "connections" && <ConnectedAccountsSection accounts={accounts.list} loadError={accounts.error || undefined} onAccountsChange={accounts.refetch} />}
      {section === "appearance" && (
        <SettingsCard>
          <SettingsCardHeader title="Appearance" subtitle="Choose a light, dark, or system theme." />
          <ThemeToggle />
        </SettingsCard>
      )}
      {section === "delete" && <DeleteAccountSection email={user.email} hasPassword={accounts.hasPassword} />}
    </div>
  );
}
