/** One row of better-auth's GET /passkey/list-user-passkeys, reduced to what
 *  the section shows. Kept out of the "use client" section so the server page
 *  can shape the rows it prefetches too. */
export interface PasskeyInfo {
  id: string;
  /** What the owner called it when adding it. */
  name: string | null;
  createdAt: string | null;
  /** True when a password manager syncs the passkey (iCloud Keychain, Google
   *  Password Manager, …) rather than it living on one device. */
  backedUp: boolean;
}

/** The row as JSON: a server prefetch keeps the date a string, better-auth's
 *  browser client parses it. */
export interface PasskeyRow {
  id: string;
  name?: string | null;
  createdAt?: string | Date | null;
  backedUp?: boolean;
}

export function toPasskeys(rows: readonly PasskeyRow[]): PasskeyInfo[] {
  return rows.map(({ id, name, createdAt, backedUp }) => ({
    id,
    name: name?.trim() || null,
    createdAt: createdAt instanceof Date ? createdAt.toISOString() : (createdAt ?? null),
    backedUp: backedUp === true,
  }));
}

// In UTC so the server render and the browser agree.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Added Nov 22, 2026 · Synced": the line under a passkey's name. */
export function describePasskey({ createdAt, backedUp }: Pick<PasskeyInfo, "createdAt" | "backedUp">): string {
  const parts: string[] = [];
  const created = createdAt ? new Date(createdAt) : null;
  if (created && !Number.isNaN(created.getTime())) {
    parts.push(`Added ${dateFormat.format(created)}`);
  }
  parts.push(backedUp ? "Synced" : "One device");
  return parts.join(" · ");
}
