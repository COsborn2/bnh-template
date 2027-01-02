import type { Metadata, Viewport } from "next";
import { Space_Grotesk, Space_Mono } from "next/font/google";
import "./globals.css";
import { SITE_URL, SITE_URL_IS_CONFIGURED } from "@/lib/site";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toaster";
import { ImpersonationBanner } from "@/components/admin/impersonation-banner";
import { NavigationProgressProvider } from "@/components/navigation-progress";

// Self-hosted via next/font: the files are downloaded at build time and served
// from /_next/static, so no runtime request goes to Google Fonts. The CSS
// variables are mapped onto the shared UI and Tailwind font tokens in theme.css.
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-space-grotesk", display: "swap" });
const spaceMono = Space_Mono({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-space-mono", display: "swap" });

const appName = process.env.NEXT_PUBLIC_APP_NAME || "MyApp";
const description = "A modern full-stack web application";

// Browser and installed-app chrome (Android's status bar, a desktop app's
// title bar) takes the raised surface's colour, --bnh-bg-2 in theme.css; keep
// these in step with it. It follows the device's light/dark setting, not the
// in-app theme choice. manifest.json's theme_color is the light value, and
// its background_color (the install splash) is the page's, --bnh-bg.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#36333e" },
  ],
};

export const metadata: Metadata = {
  // Canonical production origin — resolves every relative canonical/OG URL
  // below and in per-page metadata, and lets an opengraph-image file
  // convention emit absolute og:image URLs. Only set once NEXT_PUBLIC_APP_URL
  // is configured so a localhost fallback never leaks into deployed metadata.
  ...(SITE_URL_IS_CONFIGURED ? { metadataBase: new URL(SITE_URL) } : {}),
  applicationName: appName,
  // The name under the icon when the site is added to an iOS home screen.
  // `capable` is on by default and adds mobile-web-app-capable, which this
  // doesn't ask for: how the app opens is left to manifest.json.
  appleWebApp: { title: appName, capable: false },
  title: {
    default: appName,
    template: `%s | ${appName}`,
  },
  description,
  // og:/twitter: title and description are left out on purpose: Next fills
  // them from each page's own title and description, so a shared link is
  // headed by its page, not the home page's line.
  // If you add app/opengraph-image.(png|tsx) and a page exports its own
  // openGraph/twitter, list the image there explicitly
  // (images: [{ url, width, height, alt }]) — Next merges those objects
  // wholesale and silently drops the file-convention image.
  openGraph: {
    siteName: appName,
    type: "website",
    locale: "en_US",
    // "./" resolves to each page's own path, so og:url names the page that
    // was shared (query string dropped). Only with metadataBase: without it
    // the URL would be relative, which the protocol doesn't allow.
    ...(SITE_URL_IS_CONFIGURED ? { url: "./" } : {}),
  },
  twitter: {
    card: "summary",
  },
};

const themeScript = `(function(){try{var p=localStorage.getItem('theme-preference');var t=p==='light'?'light':p==='dark'?'dark':window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';document.documentElement.classList.add(t)}catch(e){document.documentElement.classList.add('dark')}})()`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${spaceMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen bg-bg text-text antialiased">
        <ImpersonationBanner />
        <ThemeProvider>
          <NavigationProgressProvider>{children}</NavigationProgressProvider>
        </ThemeProvider>
        <Toaster />
      </body>
    </html>
  );
}
