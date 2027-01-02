"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useNavigate } from "@/components/navigation-progress";
import { authClient, useSession } from "@/lib/auth-client";
import { PAGE_SIZE } from "@/lib/pagination";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toaster";
import { keepPageInRange, useAdminQuery, useDebounced } from "../use-admin-query";
import { UsersTable, type AdminUser } from "./users-table";

interface AdminUsersResponse {
  users: AdminUser[];
  total: number;
  limit: number;
  offset: number;
}

export default function AdminUsersPage() {
  const router = useRouter();
  const navigate = useNavigate();
  const { data: session } = useSession();

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [verifiedFilter, setVerifiedFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [banTarget, setBanTarget] = useState<AdminUser | null>(null);
  const [banReason, setBanReason] = useState("");
  const [banDuration, setBanDuration] = useState<string>("");
  const debouncedSearch = useDebounced(search, 300, () => setPage(0));

  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
  if (debouncedSearch) params.set("search", debouncedSearch);
  if (roleFilter !== "all") params.set("role", roleFilter);
  if (statusFilter !== "all") params.set("status", statusFilter);
  if (verifiedFilter !== "all") params.set("verified", verifiedFilter);
  const list = useAdminQuery<AdminUsersResponse>(`/admin/users?${params}`, "Failed to load users");
  // A ban or unban with a status picked can empty the last page.
  keepPageInRange(list, page, setPage);

  // Rows navigate to the detail page via router.push from the actions menu,
  // which Next never prefetches (only <Link> targets are): warm the route on
  // hover/focus, once per row.
  const prefetchedIds = useRef(new Set<string>());
  const handleRowIntent = useCallback(
    (user: AdminUser) => {
      if (prefetchedIds.current.has(user.id)) return;
      prefetchedIds.current.add(user.id);
      router.prefetch(`/admin/users/${user.id}`);
    },
    [router],
  );

  function closeBanDialog() {
    setBanTarget(null);
    setBanReason("");
    setBanDuration("");
  }

  async function handleUnban(userId: string) {
    try {
      const res = await authClient.admin.unbanUser({ userId });
      if (res.error) {
        toast(res.error.message ?? "Failed to unban user", "error");
        return;
      }
      toast("User unbanned", "success");
      list.reload();
    } catch (err: unknown) {
      toast(
        err instanceof Error ? err.message : "Failed to unban user",
        "error",
      );
    }
  }

  async function handleBan() {
    if (!banTarget) return;
    try {
      const banParams: {
        userId: string;
        banReason?: string;
        banExpiresIn?: number;
      } = { userId: banTarget.id };
      if (banReason) banParams.banReason = banReason;
      if (banDuration) banParams.banExpiresIn = Number(banDuration);
      const res = await authClient.admin.banUser(
        banParams as Parameters<typeof authClient.admin.banUser>[0],
      );
      if (res.error) {
        toast(res.error.message ?? "Failed to ban user", "error");
        return;
      }
      toast(`${banTarget.name ?? "User"} banned`, "success");
      closeBanDialog();
      list.reload();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Failed to ban user", "error");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl text-text">Users</h1>
        <p className="mt-1 text-sm text-text-muted">
          Manage users, roles, and access
        </p>
      </div>

      {/* Top bar controls. Every filter resets to the first page: the server
          combines them, so a page index from another result set is stale. */}
      <div className="flex flex-wrap items-center gap-3">
        <Input
          aria-label="Filter users by name or email"
          placeholder="Filter users..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          wrapperClassName="w-64"
        />
        <Select
          aria-label="Role"
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">All Roles</option>
          <option value="admin">Admin</option>
          <option value="user">User</option>
        </Select>
        <Select
          aria-label="Status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="banned">Banned</option>
        </Select>
        <Select
          aria-label="Email verification"
          value={verifiedFilter}
          onChange={(e) => {
            setVerifiedFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">All Verification</option>
          <option value="verified">Verified</option>
          <option value="unverified">Unverified</option>
        </Select>
      </div>

      <UsersTable
        users={list.data?.users ?? []}
        total={list.data?.total ?? 0}
        loading={list.loading}
        failed={list.failed}
        onRetry={list.reload}
        page={page}
        onPageChange={setPage}
        currentUserId={session?.user?.id}
        onRowIntent={handleRowIntent}
        onView={(user) => navigate(`/admin/users/${user.id}`)}
        onBan={(user) => {
          setBanTarget(user);
          setBanReason("");
          setBanDuration("");
        }}
        onUnban={(user) => handleUnban(user.id)}
      />

      {/* Ban dialog */}
      {banTarget && (
        <Modal
          onClose={closeBanDialog}
          title={`Ban ${banTarget.name ?? "user"}`}
          subtitle="Restrict this user's access."
          maxWidth="max-w-md"
          footer={
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={closeBanDialog}>
                Cancel
              </Button>
              <Button variant="danger" onClick={handleBan}>
                Ban
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <Input
              label="Reason (optional)"
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
            />
            <Select
              label="Duration"
              value={banDuration}
              onChange={(e) => setBanDuration(e.target.value)}
            >
              <option value="">Permanent</option>
              <option value="3600">1 hour</option>
              <option value="86400">24 hours</option>
              <option value="604800">7 days</option>
              <option value="2592000">30 days</option>
            </Select>
          </div>
        </Modal>
      )}
    </div>
  );
}
