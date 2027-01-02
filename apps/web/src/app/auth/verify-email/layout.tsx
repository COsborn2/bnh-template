import type { Metadata } from "next";

// The page is a client component, which can't export its own title.
export const metadata: Metadata = { title: "Verify your email" };

export default function VerifyEmailLayout({ children }: { children: React.ReactNode }) {
  return children;
}
