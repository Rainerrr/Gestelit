"use client";

import Link from "next/link";
import { tokens } from "@/components/sales/ui/tokens";
import { cn } from "@/lib/utils";
import { count } from "@/lib/sales/format";
import { dormantHref, type TeamData } from "./use-team-data";

/**
 * "לקוחות בלי קשר החודש: רוני 4 › · שרה 7 ›" (spec §4.8, M4). One link per owner into the clients list
 * (view=dormant&bucket=month&owner=…, the same count). Not rendered when the API has no per-owner counts.
 */

export function DormantByRepRow({ data }: { data: TeamData | undefined }) {
  if (!data?.columns.contact) return null;
  const owners = data.reps
    .filter((rep) => rep.id && rep.notContactedThisMonth !== null && (rep.ownedCustomers ?? 0) > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "he"));
  if (owners.length === 0) return null;

  return (
    <p className="flex flex-wrap items-center gap-x-2 text-[14px]">
      <span className="text-muted-foreground">לקוחות בלי קשר החודש:</span>
      {owners.map((rep, index) => {
        const value = rep.notContactedThisMonth ?? 0;
        return (
          <span key={rep.id} className="inline-flex items-center gap-2">
            {index > 0 ? <span aria-hidden className="text-muted-foreground">·</span> : null}
            {value > 0 ? (
              <Link
                href={dormantHref(rep.id as string)}
                aria-label={`${rep.name}: ${count(value)} לקוחות בלי קשר החודש`}
                className={cn("inline-flex min-h-11 items-center gap-1 hover:underline lg:min-h-8", tokens.focusRing)}
              >
                {rep.name} <span className="font-medium tabular-nums">{count(value)}</span> ›
              </Link>
            ) : (
              <span className="inline-flex min-h-11 items-center gap-1 text-muted-foreground lg:min-h-8">
                {rep.name} <span className="tabular-nums">0</span>
              </span>
            )}
          </span>
        );
      })}
    </p>
  );
}
