import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { KeyRound, Link2, LockKeyhole, Monitor, Trash2, UserRound } from "lucide-react";
import { SettingsLayout, SettingsNavigation, SettingsPageHeader, type RailSection, type SettingsNavigationItem } from "@cosborn2/ui/settings";
import { HeaderShell } from "@cosborn2/ui/header-shell";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { PendingLink } from "@/components/navigation-progress";
import { serverApiOrNull } from "@/lib/server-api";
import { getSignInOptions } from "@/lib/sign-in-options";
import { SettingsClient } from "./settings-client";
import { sectionNeedsAccounts, settingsSection } from "./settings-user";
import { toLinkedAccounts, type LinkedAccount } from "./_components/linked-accounts";
import { toPasskeys, type PasskeyRow } from "./_components/passkeys";
import type { SessionUser } from "@/lib/session-user";
import type { Avatar } from "@/stores/avatar";
import "@cosborn2/ui/settings.css";
import "@cosborn2/ui/header-shell.css";

export const metadata: Metadata = { title: "Account settings" };

// "Connected accounts" is Google link/unlink, so it's there only when the API
// has Google configured.
const settingsSections = (google: boolean): RailSection<SettingsNavigationItem>[] => [
  { group: "Account", items: [
    { id: "profile", label: "Profile", href: "/settings", icon: <UserRound size={13} /> },
    ...(google ? [{ id: "connections", label: "Connected accounts", href: "/settings?section=connections", icon: <Link2 size={13} /> }] : []),
    { id: "password", label: "Password", href: "/settings?section=password", icon: <LockKeyhole size={13} /> },
    { id: "passkeys", label: "Passkeys", href: "/settings?section=passkeys", icon: <KeyRound size={13} /> },
  ] },
  { group: "Preferences", items: [
    { id: "appearance", label: "Appearance", href: "/settings?section=appearance", icon: <Monitor size={13} /> },
  ] },
  { group: "Danger zone", items: [
    { id: "delete", label: "Delete account", href: "/settings?section=delete", icon: <Trash2 size={13} /> },
  ] },
];

// Prefetched alongside the session so the open section renders settled
// instead of popping in after a browser round trip. All are best-effort:
// null means the client fetches them itself, as it did before.
const getLinkedAccounts = () =>
  serverApiOrNull<LinkedAccount[]>("/auth/list-accounts")
    .then((rows) => (rows ? toLinkedAccounts(rows) : null))
    .catch(() => null);

const getAvatar = () =>
  serverApiOrNull<Avatar>("/account/avatar").catch(() => null);

const getPasskeys = () =>
  serverApiOrNull<PasskeyRow[]>("/auth/passkey/list-user-passkeys")
    .then((rows) => (rows ? toPasskeys(rows) : null))
    .catch(() => null);

export default async function SettingsPage({ searchParams }: {
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const requested = settingsSection((await searchParams).section);
  // Only what the open section shows. Every section switch is a server
  // render (SettingsClient is keyed by section), so each fetches its own.
  const [result, { google }, initialAccounts, initialAvatar, initialPasskeys] = await Promise.all([
    serverApiOrNull<{ user: SessionUser } | null>("/auth/get-session"),
    getSignInOptions(),
    sectionNeedsAccounts(requested) ? getLinkedAccounts() : null,
    requested === "profile" ? getAvatar() : null,
    requested === "passkeys" ? getPasskeys() : null,
  ]);
  if (!result?.user) redirect("/auth/login");
  // Without Google, ?section=connections is the profile.
  const section = requested === "connections" && !google ? "profile" : requested;

  return (
    <SettingsLayout
      header={
        <HeaderShell
          minWidth="min(520px, calc(100vw - 28px))"
          left={
            <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto text-[13px] text-text-muted [scrollbar-width:none]">
              <PendingLink href="/dashboard" className="whitespace-nowrap">Home</PendingLink>
              <span aria-hidden="true" className="opacity-35">/</span>
              <span className="whitespace-nowrap font-medium text-text">Account settings</span>
            </nav>
          }
          right={<ThemeToggle />}
        />
      }
      navigation={<SettingsNavigation sections={settingsSections(google)} active={section} />}
    >
      <SettingsPageHeader eyebrow="Account" title="Settings" description="Manage your account and preferences." animate />
      <SettingsClient
        key={section}
        initialUser={result.user}
        initialAccounts={initialAccounts}
        initialAvatar={initialAvatar}
        initialPasskeys={initialPasskeys}
        section={section}
      />
    </SettingsLayout>
  );
}
