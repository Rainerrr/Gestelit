"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Routes that render their own full-bleed chrome: every portal area under AppShell (admin, purchasing, sales,
 * alerts, account) and the bare auth pages. Prefix match, so every sub-route (/purchasing/finance, /alerts/…) is
 * edge to edge too. Everything else (the worker flow, /complaints, /status) keeps the centred container.
 */
const FULL_BLEED_PREFIXES = ["/admin", "/sales", "/purchasing", "/alerts", "/account", "/sign-in", "/activate"];

const isFullBleed = (pathname: string) =>
  FULL_BLEED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

export function RootShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";

  if (pathname === "/" || pathname === "/login" || isFullBleed(pathname)) {
    return <>{children}</>;
  }

  return (
    <main className="min-h-screen">
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-10 sm:gap-10 sm:px-6 lg:px-10">
        {children}
      </div>
    </main>
  );
}
