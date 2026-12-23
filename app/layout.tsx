import type { Metadata, Viewport } from "next";
import "@fontsource-variable/heebo";
import "@fontsource-variable/frank-ruhl-libre";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./globals.css";
import { AppProviders } from "@/components/providers/app-providers";
import { RootShell } from "@/components/layout/root-shell";

export const metadata: Metadata = {
  // Never the English "Work Monitor" in the tab: the shell sets "{nav label} · Gestelit" on the client (R12).
  title: "Gestelit",
  description: "מערכת ניטור ובקרה לרצפת הייצור",
  icons: {
    icon: "/brand/gestelit-logo.png",
    apple: "/brand/gestelit-logo.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="he" dir="rtl" suppressHydrationWarning>
      <body>
        <AppProviders>
          <RootShell>{children}</RootShell>
        </AppProviders>
      </body>
    </html>
  );
}
