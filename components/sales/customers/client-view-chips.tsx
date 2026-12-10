"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { count as formatCount } from "@/lib/sales/format";
import { CLIENT_VIEWS, DORMANCY, type ClientView } from "@/lib/sales/labels";
import type { ClientIndexCounts } from "@/lib/sales/data/clients";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * View chips of the customer list (spec §4.6): הלקוחות שלי · לחידוש קשר ({n}) · כל הלקוחות, start → end, and for
 * viewers who may assign owners (admin spec §5.22) a fourth chip "ממתינים לשיוך ({n})".
 * The dormancy sub-chips (3–6 חודשים · מעל 6 חודשים · אף פעם) render only in לחידוש קשר.
 * Counts come from the client-index response; null counts hide the numbers.
 * Phone: one nowrap row that scrolls sideways (spec §4.6 phone wireframe); desktop wraps as before.
 */

const ROW = "flex items-center gap-2 overflow-x-auto max-lg:gap-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-lg:flex-nowrap max-lg:-my-1 max-lg:py-1 lg:flex-wrap lg:overflow-visible";
// (the 4px vertical padding keeps the focus ring inside the scroll box.)

export type DormantBucketChip = "attention" | "dormant" | "unknown";
/** The page's views: the sales views plus the admin "ממתינים לשיוך" (served by /api/admin/sales-customers). */
export type ClientsPageView = ClientView | "unassigned";
export const UNASSIGNED_LABEL = "ממתינים לשיוך";

const VIEW_ORDER: ClientView[] = ["mine", "dormant", "all"];
const BUCKET_ORDER: DormantBucketChip[] = ["attention", "dormant", "unknown"];

/**
 * Keeps the selected chip visible inside the sideways-scrolling phone row: on landing (manager default "כל הלקוחות"
 * is the last chip) and whenever the selection changes (a search switches to כל הלקוחות). Only the row scrolls;
 * the page never moves.
 */
function useSelectedInView(selectedKey: string) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const chip = row.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!chip) return;
    const rowBox = row.getBoundingClientRect();
    const chipBox = chip.getBoundingClientRect();
    const PAD = 16;
    if (chipBox.left < rowBox.left) row.scrollBy({ left: chipBox.left - rowBox.left - PAD });
    else if (chipBox.right > rowBox.right) row.scrollBy({ left: chipBox.right - rowBox.right + PAD });
  }, [selectedKey]);
  return ref;
}

function Chip({ selected, label, countValue, onClick, small }: { selected: boolean; label: string; countValue?: number | null; onClick: () => void; small?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        tokens.chip,
        tokens.focusRing,
        selected ? tokens.chipSelected : tokens.chipIdle,
        // Sub-chips are visibly secondary at every width (smaller, tighter); the phone view chips are a touch
        // tighter so all three usually fit at 390. The ::before keeps a ~44px touch target on phone (H8).
        small
          ? "relative h-8 gap-1 px-2.5 text-[13px] lg:h-8 lg:text-[12px] max-lg:before:absolute max-lg:before:inset-x-0 max-lg:before:-inset-y-1.5 max-lg:before:content-['']" : "max-lg:px-2.5",
      )}
    >
      <span>{label}</span>
      {countValue !== undefined && countValue !== null ? (
        <span className={cn("tabular-nums", selected ? "text-primary" : "text-muted-foreground")}>({formatCount(countValue)})</span>
      ) : null}
    </button>
  );
}

export function ClientViewChips({ view, onViewChange, counts, unassigned, className }: {
  view: ClientsPageView;
  className?: string;
  onViewChange: (view: ClientsPageView) => void;
  counts: ClientIndexCounts | null;
  /** Shown only to viewers who may assign owners; count null = unknown (no number). */
  unassigned?: { count: number | null } | null;
}) {
  const countFor = (key: ClientView) => (key === "mine" ? counts?.mine : key === "dormant" ? counts?.needs_contact : undefined);
  // Counts arrive after the first paint and widen the chips before the selected one, so they re-run it too.
  const ref = useSelectedInView(`${view}|${counts?.mine ?? ""}|${counts?.needs_contact ?? ""}|${unassigned?.count ?? ""}`);
  return (
    <div ref={ref} role="radiogroup" aria-label="תצוגת לקוחות" className={cn(ROW, className)}>
      {VIEW_ORDER.map((key) => (
        <Chip key={key} selected={view === key} label={CLIENT_VIEWS[key]} countValue={countFor(key)} onClick={() => view !== key && onViewChange(key)} />
      ))}
      {unassigned ? (
        <Chip selected={view === "unassigned"} label={UNASSIGNED_LABEL} countValue={unassigned.count} onClick={() => view !== "unassigned" && onViewChange("unassigned")} />
      ) : null}
    </div>
  );
}

export function DormantBucketChips({ bucket, onBucketChange, counts, className }: {
  bucket: DormantBucketChip | null;
  className?: string;
  /** null = all three buckets. Tapping the selected chip clears it. */
  onBucketChange: (bucket: DormantBucketChip | null) => void;
  counts: ClientIndexCounts["buckets"] | null;
}) {
  const ref = useSelectedInView(`${bucket ?? ""}|${counts ? BUCKET_ORDER.map((key) => counts[key]).join(",") : ""}`);
  return (
    <div ref={ref} role="radiogroup" aria-label="זמן בלי קשר" className={cn(ROW, className)}>
      {BUCKET_ORDER.map((key) => (
        <Chip
          key={key}
          small
          selected={bucket === key}
          label={DORMANCY[key].label}
          countValue={counts ? counts[key] : undefined}
          onClick={() => onBucketChange(bucket === key ? null : key)}
        />
      ))}
    </div>
  );
}
