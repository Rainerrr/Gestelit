"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { freshness, time } from "@/lib/format/display";
import { tokens } from "@/components/kit/tokens";
import { getJsonShared } from "@/lib/client-cache/fetch-json";
import { onClientCacheClear } from "@/lib/client-cache/store";

/**
 * FreshnessChip (admin spec §1.7 / §5.1): "BINA · 20:52". Amber "BINA לפני 3 שע׳" after 2h, red after 6h,
 * linking to סנכרון BINA. Reads GET /api/admin/bina/sync-status (summary.latest) every 5 minutes.
 */

type SyncPayload = { summary?: { latest?: string | null } };

/** Last answer (module scope): every chip, board and bell shows it at once; one shared GET refreshes it. */
let lastLatest: string | null | undefined = undefined;
onClientCacheClear(() => {
  lastLatest = undefined;
});

export function useBinaFreshness(enabled = true) {
  const [latest, setLatest] = useState<string | null | undefined>(() => (enabled ? lastLatest : undefined));
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      try {
        // Shared (lib/client-cache): the top bar, the page and the bell asking together make one request.
        const data = await getJsonShared<SyncPayload>("/api/admin/bina/sync-status", { maxAgeMs: 60_000 });
        lastLatest = data.summary?.latest ?? null;
        if (!cancelled) setLatest(lastLatest);
      } catch {
        // The chip just stays hidden.
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled]);
  return latest;
}

export function FreshnessChip({ latest, href, className }: { latest: string | null | undefined; href?: string | null; className?: string }) {
  if (latest === undefined) return null;
  const result = freshness(latest);
  const hours = result.minutes === null ? null : Math.floor(result.minutes / 60);
  // Stale: "BINA לפני 4 שע׳" (never "מאחר", which reads as "since"); the exact time is in the title.
  const ago = hours === null ? "" : hours < 48 ? `לפני ${hours} שע׳` : `לפני ${Math.floor(hours / 24)} ימים`;
  const text = latest === null ? "BINA לא מסונכרן" : result.tone === "neutral" ? `BINA · ${time(latest)}` : `BINA ${ago}`;
  const cls = cn(
    "inline-flex h-8 shrink-0 items-center rounded-md px-2 text-[12px] num",
    result.tone === "late" ? "text-late" : result.tone === "due" ? "text-due" : "text-muted-foreground",
    tokens.focusRing,
  );
  return href ? (
    <Link data-sync-tone={result.tone} href={href} title={result.text} className={cn(cls, "hover:bg-sunken", className)}>{text}</Link>
  ) : (
    <span data-sync-tone={result.tone} title={result.text} className={cn(cls, className)}>{text}</span>
  );
}
