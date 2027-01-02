"use client";

import { PendingLink } from "@/components/navigation-progress";
import { ActionsMenu } from "@/components/ui/actions-menu";
import { DataTable } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { Tag } from "@/components/ui/tag";
import { LoadFailed } from "../load-failed";

/** Row shape of GET /api/admin/users; dates are ISO strings. */
export interface AdminUser {
  id: string;
  name: string | null;
  email: string;
  emailVerified: boolean;
  username: string | null;
  role: string;
  banned: boolean;
  banReason: string | null;
  banExpires: string | null;
  createdAt: string;
}

interface UsersTableProps {
  users: readonly AdminUser[];
  total: number;
  loading: boolean;
  /** This filter's or page's request failed: `users` and `total` are another's, so they aren't shown. */
  failed: boolean;
  onRetry: () => void;
  page: number;
  onPageChange: (page: number) => void;
  /** The signed-in admin, who can't ban or unban themself. */
  currentUserId: string | undefined;
  /** A row hovered or focused: warms its detail page. */
  onRowIntent: (user: AdminUser) => void;
  onView: (user: AdminUser) => void;
  onBan: (user: AdminUser) => void;
  onUnban: (user: AdminUser) => void;
}

/** The users matching the filters, a page at a time, each with its actions. */
export function UsersTable({
  users,
  total,
  loading,
  failed,
  onRetry,
  page,
  onPageChange,
  currentUserId,
  onRowIntent,
  onView,
  onBan,
  onUnban,
}: UsersTableProps) {
  const columns = [
    {
      key: "name",
      header: "Name",
      render: (user: AdminUser) => (
        <PendingLink href={`/admin/users/${user.id}`} className="link-underline">
          {user.name ?? "Unnamed User"}
        </PendingLink>
      ),
    },
    {
      key: "email",
      header: "Email",
      render: (user: AdminUser) => (
        <span>
          {user.email}
          {user.emailVerified ? (
            <Tag tone="green" className="ml-2">
              verified
            </Tag>
          ) : (
            <Tag className="ml-2">unverified</Tag>
          )}
        </span>
      ),
    },
    {
      key: "username",
      header: "Username",
      render: (user: AdminUser) =>
        user.username ? <span>@{user.username}</span> : <span className="text-text-muted">&mdash;</span>,
    },
    {
      key: "role",
      header: "Role",
      render: (user: AdminUser) => {
        const role = user.role ?? "user";
        return <span>{role.charAt(0).toUpperCase() + role.slice(1)}</span>;
      },
    },
    {
      key: "status",
      header: "Status",
      render: (user: AdminUser) => (user.banned ? <Tag tone="red">Banned</Tag> : <Tag tone="green">Active</Tag>),
    },
    {
      key: "created",
      header: "Created",
      render: (user: AdminUser) => new Date(user.createdAt).toLocaleDateString(),
    },
    {
      key: "actions",
      header: "Actions",
      render: (user: AdminUser) => {
        const isSelf = user.id === currentUserId;
        const items = [
          { label: "View details", onClick: () => onView(user) },
          user.banned
            ? { label: "Unban user", onClick: () => onUnban(user), disabled: isSelf }
            : { label: "Ban user", onClick: () => onBan(user), variant: "danger" as const, disabled: isSelf },
        ];
        return <ActionsMenu ariaLabel={`Actions for ${user.name || user.email}`} items={items} />;
      },
    },
  ];

  return (
    <>
      <DataTable
        columns={columns}
        data={failed ? [] : users}
        getRowKey={(user) => user.id}
        loading={loading}
        emptyMessage={failed ? <LoadFailed what="the users" onRetry={onRetry} /> : undefined}
        onRowIntent={onRowIntent}
      />
      {!failed && <Pagination page={page} total={total} itemLabel="user" onPageChange={onPageChange} />}
    </>
  );
}
