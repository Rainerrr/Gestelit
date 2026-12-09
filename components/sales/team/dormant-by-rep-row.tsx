"use client";

import Link from "next/link";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count } from "@/lib/sales/format";
import { dormantHref, type TeamData } from "./use-team-data";

/**
 * "לקוחות בלי קשר החודש: רוני 4 › · שרה 7 ›" (spec §4.8, M4). One link per owner with at least one such customer
 * into the clients list (view=dormant&bucket=month&owner=…, the same count); owners at 0 are left out. Not rendered
 * when the API has no per-owner counts or nobody has such customers.
 */

export function DormantByRepRow({ data }: { data: TeamData | undefined }) {
  if (!data?.columns.contact) return null;
  const owners = data.reps
    .filter((rep) => rep.id && (rep.notContactedThisMonth ?? 0) > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "he"));
  if (owners.length === 0) return null;

  return (
    <p className="flex flex-wrap items-center gap-x-4 text-[14px] lg:gap-x-2">
      <span className="text-muted-foreground">לקוחות בלי קשר החודש:</span>
      {owners.map((rep, index) => {
        const value = rep.notContactedThisMonth ?? 0;
        return (
          // The separator trails the previous owner (never leads a wrapped line) and is dropped on phone (gap only).
          <span key={rep.id} className="inline-flex items-center gap-2">
            <Link
              href={dormantHref(rep.id as string)}
              aria-label={`${rep.name}: ${count(value)} לקוחות בלי קשר החודש`}
              className={cn("inline-flex min-h-11 items-center gap-1 hover:underline lg:min-h-8", tokens.focusRing)}
            >
              {rep.name} <span className="font-medium tabular-nums">{count(value)}</span> ›
            </Link>
            {index < owners.length - 1 ? <span aria-hidden className="text-muted-foreground max-lg:hidden">·</span> : null}
          </span>
        );
      })}
    </p>
  );
}
