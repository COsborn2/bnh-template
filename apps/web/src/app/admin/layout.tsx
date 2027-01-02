"use client";

import Link from "next/link";
import { useSession } from "@/lib/auth-client";
import { sessionState } from "@/lib/session-state";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const navItems = [
  { label: "Users", href: "/admin/users" },
  { label: "App Admin", href: "/admin/app" },
];

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = useSession();
  const state = sessionState(session);

  if (state === "loading") {
    return (
      <div className="flex min-h-screen flex-col md:flex-row">
        <div className="w-full border-b border-border bg-bg-raised p-4 md:w-60 md:border-r md:border-b-0">
          <Skeleton className="h-6 w-24 mb-4" />
          <Skeleton className="h-8 w-full mb-2" />
          <Skeleton className="h-8 w-full mb-2" />
          <Skeleton className="h-8 w-full" />
        </div>
        <div className="flex-1 p-4 sm:p-8">
          <Skeleton className="h-8 w-48 mb-4" />
          <Skeleton className="h-4 w-96 max-w-full mb-6" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (state === "unknown") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="font-display text-4xl text-text">Something went wrong</h1>
        <p className="text-sm text-text-muted">We couldn&apos;t check your account just now.</p>
        <Button type="button" variant="secondary" size="sm" onClick={() => void session.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if ((session.data?.user as Record<string, unknown> | undefined)?.role !== "admin") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center">
        <h1 className="font-display text-4xl text-text">
          404 — Page not found
        </h1>
        <Link href="/" className="mt-4 text-sm link-underline">
          Go home
        </Link>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <AdminSidebar items={navItems} />
      <main className="min-w-0 flex-1 p-4 sm:p-8">{children}</main>
    </div>
  );
}
