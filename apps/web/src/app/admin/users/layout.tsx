import type { Metadata } from "next";

// For the list and the user pages under it: they are client components, which
// can't export their own title.
export const metadata: Metadata = { title: "Users" };

export default function UsersLayout({ children }: { children: React.ReactNode }) {
  return children;
}
