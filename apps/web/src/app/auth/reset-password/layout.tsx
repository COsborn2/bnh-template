import type { Metadata } from "next";

// The page is a client component, which can't export its own title.
export const metadata: Metadata = { title: "Reset password" };

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
