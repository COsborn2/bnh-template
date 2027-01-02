"use client";

import { PendingLink } from "@/components/navigation-progress";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Users, Settings, ArrowLeft, type LucideIcon } from "lucide-react";

const navIcons: Record<string, LucideIcon> = {
  Users: Users,
  "App Admin": Settings,
};

interface NavItem {
  label: string;
  href: string;
}

interface AdminSidebarProps {
  items: NavItem[];
}

export function AdminSidebar({ items }: AdminSidebarProps) {
  const pathname = usePathname();

  return (
    // Beside the page (md and up) the sidebar is as tall as the screen and
    // stays put while the page scrolls, so the way back is always at the
    // bottom of the screen. `--admin-screen` is the screen's height
    // (globals.css). Phones keep it as a block above the page.
    <aside className="app-admin-sidebar flex w-full flex-col border-b border-border bg-bg-raised p-4 md:sticky md:top-[var(--app-banner-offset)] md:h-[calc(var(--admin-screen)-var(--app-banner-offset))] md:w-60 md:shrink-0 md:self-start md:border-r md:border-b-0">
      <h2 className="mb-4 inline-block md:mb-5 self-start -rotate-2 rounded-[var(--radius-sm)] border border-border bg-fill-violet px-2.5 py-0.5 font-display text-lg text-on-fill shadow-control">
        Admin
      </h2>
      {/* On a screen too short for every link the links scroll, never the way
          back. The margin and padding keep the chosen link's shadow and a
          focus ring inside the scrolling box, which would cut them off. */}
      <nav className="flex flex-row flex-wrap gap-1.5 md:-m-1 md:min-h-0 md:flex-1 md:flex-col md:flex-nowrap md:overflow-y-auto md:p-1">
        {items.map((item) => {
          const isActive = pathname.startsWith(item.href);
          const Icon = navIcons[item.label];
          return (
            <PendingLink
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-sm font-semibold transition-colors",
                isActive
                  ? "border-border bg-primary text-primary-text shadow-control"
                  : "border-transparent text-text hover:border-border hover:bg-bg-hover"
              )}
            >
              {Icon && (
                <Icon aria-hidden="true" className="h-4 w-4" />
              )}
              {item.label}
            </PendingLink>
          );
        })}
      </nav>
      <PendingLink
        href="/dashboard"
        className="mt-2 flex shrink-0 items-center gap-2 self-start md:mt-3 md:self-stretch rounded-[var(--radius-md)] border border-transparent px-3 py-2 text-sm font-semibold text-text-muted transition-colors hover:border-border hover:bg-bg-hover hover:text-text"
      >
        <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
        Back to dashboard
      </PendingLink>
    </aside>
  );
}
