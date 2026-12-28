import type { Metadata, Viewport } from "next";
import { SiteShell, loadShell } from "@/components/SiteShell";
import { display, sans } from "@/styles/fonts";
import { Plus_Jakarta_Sans } from "next/font/google";
import { canonical } from "@/lib/seo";
import { RTA_LABEL_VALUE } from "@/server/settings/rta-label";
import { siteUrl } from "@/lib/utils";
import { getSite } from "@/lib/queries";
import "./globals.css";
import "../styles/motion.css";
import { PHOTO_FALLBACK_SCRIPT } from "@/lib/ui/photo-fallback";

export const revalidate = 60;

/** H7.1: the New design font. Only the New design uses it (.tkn scope). */
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  themeColor: "#FFFDFB",
  colorScheme: "light",
};

const baseMetadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: "Tharkoo, premium classifieds in India", template: "%s" },
  description: "Premium classifieds across India. Verified people and trusted listings in your city.",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  other: { "color-scheme": "light" },
  openGraph: {
    siteName: "Tharkoo",
    locale: "en_IN",
    images: [{ url: canonical("/brand/og-default.png"), width: 1200, height: 630, alt: "Tharkoo" }],
    type: "website",
  },
  twitter: { card: "summary_large_image", images: [canonical("/brand/og-default.png")] },
};

/** H17.13 / H25.9: the RTA label is a RATING meta tag, unless an admin turned it off in Settings. Sections that hold no ads (guides, help, legal) clear it in their own layout. */
export async function generateMetadata(): Promise<Metadata> {
  if (!process.env.MONGODB_URI) {
    const { connection } = await import("next/server");
    await connection();
  }
  const site = (await getSite().catch(() => null)) as { rtaLabel?: boolean } | null;
  const rtaOn = site?.rtaLabel !== false;
  return { ...baseMetadata, other: { ...baseMetadata.other, ...(rtaOn ? { RATING: RTA_LABEL_VALUE } : {}) } };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!process.env.MONGODB_URI) {
    const { connection } = await import("next/server");
    await connection();
  }
  const shell = await loadShell();
  return (
    <html lang="en-IN" className={`${display.variable} ${sans.variable} ${jakarta.variable}`}>
      <body className="bg-bg text-text font-sans antialiased">
        <script dangerouslySetInnerHTML={{ __html: PHOTO_FALLBACK_SCRIPT }} />
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <SiteShell shell={shell}>{children}</SiteShell>
      </body>
    </html>
  );
}
