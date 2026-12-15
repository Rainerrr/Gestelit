"use client";

import { useEffect } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { freshness, time } from "@/lib/format/display";
import { tokens } from "@/components/kit/tokens";
import { getJsonShared } from "@/lib/client-cache/fetch-json";
import { useCached } from "@/lib/client-cache/use-cached";

/**
 * FreshnessChip (admin spec §1.7 / §5.1): "BINA · 20:52". Amber "BINA לפני 3 שע׳" after 2h, red after 6h,
 * linking to סנכרון BINA. Reads GET /api/admin/bina/sync-status (summary.latest) every 5 minutes.
 */

type SyncPayload = { summary?: { latest?: string | null } };

export const BINA_FRESHNESS_URL = "/api/admin/bina/sync-status?view=summary";
const POLL_MS = 5 * 60_000;

export function useBinaFreshness(enabled = true) {
  const { data, revalidate } = useCached(
    enabled ? "bina:freshness" : null,
    (signal) => getJsonShared<SyncPayload>(BINA_FRESHNESS_URL, { signal, maxAgeMs: 60_000 }),
    { freshMs: 60_000 },
  );
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      if (!document.hidden) void revalidate();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, revalidate]);
  return data === undefined ? undefined : data.summary?.latest ?? null;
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
    <Link href={href} title={result.text} className={cn(cls, "hover:bg-sunken", className)}>{text}</Link>
  ) : (
    <span title={result.text} className={cn(cls, className)}>{text}</span>
  );
}
