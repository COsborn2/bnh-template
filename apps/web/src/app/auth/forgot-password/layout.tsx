import type { Metadata } from "next";

// The page is a client component, which can't export its own title.
export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
