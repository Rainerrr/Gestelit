"use client";

import { cn } from "@/lib/utils";
import { money, pct } from "@/lib/format/display";

/**
 * AgingStrip (admin spec §3.3): one 12px 100% stacked bar in bucket order שוטף · 1–30 · 31–60 · 61–90 · 90+,
 * right → left. Tone ramps from ink-2 to late. Under each segment: its exact ₪ and share.
 */
export type AgingBucket = { key: string; label: string; amount: number; href?: string };

export const AGING_LABELS = ["שוטף", "1–30", "31–60", "61–90", "90+"] as const;

const RAMP = [
  "bg-muted-foreground/50",
  "bg-muted-foreground/75",
  "bg-muted-foreground",
  "bg-late/70",
  "bg-late",
];

export function AgingStrip({ buckets, currency = "ILS", className }: { buckets: AgingBucket[]; currency?: string; className?: string }) {
  const total = buckets.reduce((sum, bucket) => sum + Math.max(0, bucket.amount), 0);
  if (total <= 0) return <p className="text-[13px] text-ink-3">אין חוב פתוח בטווח.</p>;
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex h-3 w-full overflow-hidden rounded-[2px] bg-sunken" role="img" aria-label={buckets.map((bucket) => `${bucket.label}: ${money(bucket.amount, currency)}`).join(", ")}>
        {buckets.map((bucket, index) => (
          <span key={bucket.key} className={cn("h-full", RAMP[Math.min(index, RAMP.length - 1)])} style={{ width: `${(Math.max(0, bucket.amount) / total) * 100}%` }} />
        ))}
      </div>
      {/* Label, amount and share stack start-aligned in one column per bucket, in bucket order. Phone: 3 + 2. */}
      <div className="grid w-full grid-cols-3 gap-x-2 gap-y-2 sm:grid-cols-5">
        {buckets.map((bucket) => {
          const share = (Math.max(0, bucket.amount) / total) * 100;
          const body = (
            <>
              {/* Isolated: "90+" and "1–30" keep their order in the RTL row (never "+90" / "30–1"). */}
              <span className="block text-[12px] text-muted-foreground"><bdi>{bucket.label}</bdi></span>
              <span className="block whitespace-nowrap text-start num text-[13px] font-medium"><bdi dir="ltr">{money(bucket.amount, currency)}</bdi></span>
              <span className="block text-start num text-[11px] text-ink-3"><bdi dir="ltr">{pct(share)}</bdi></span>
            </>
          );
          return (
            <div key={bucket.key} className="min-w-0 text-start">
              {bucket.href ? <a href={bucket.href} className="block rounded hover:bg-sunken">{body}</a> : body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
