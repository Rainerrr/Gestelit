"use client";

import { cn } from "@/lib/utils";
import { count as formatCount } from "@/lib/sales/format";
import { CLIENT_VIEWS, DORMANCY, type ClientView } from "@/lib/sales/labels";
import type { ClientIndexCounts } from "@/lib/sales/data/clients";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * View chips of the customer list (spec §4.6): הלקוחות שלי · לחידוש קשר ({n}) · כל הלקוחות, start → end.
 * The dormancy sub-chips (3–6 חודשים · מעל 6 חודשים · אף פעם) render only in לחידוש קשר.
 * Counts come from the client-index response; null counts hide the numbers.
 */

export type DormantBucketChip = "attention" | "dormant" | "unknown";

const VIEW_ORDER: ClientView[] = ["mine", "dormant", "all"];
const BUCKET_ORDER: DormantBucketChip[] = ["attention", "dormant", "unknown"];

function Chip({ selected, label, countValue, onClick, small }: { selected: boolean; label: string; countValue?: number | null; onClick: () => void; small?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(tokens.chip, tokens.focusRing, selected ? tokens.chipSelected : tokens.chipIdle, small && "lg:h-8")}
    >
      <span>{label}</span>
      {countValue !== undefined && countValue !== null ? (
        <span className={cn("tabular-nums", selected ? "text-primary" : "text-muted-foreground")}>({formatCount(countValue)})</span>
      ) : null}
    </button>
  );
}

export function ClientViewChips({ view, onViewChange, counts }: {
  view: ClientView;
  onViewChange: (view: ClientView) => void;
  counts: ClientIndexCounts | null;
}) {
  const countFor = (key: ClientView) => (key === "mine" ? counts?.mine : key === "dormant" ? counts?.needs_contact : undefined);
  return (
    <div role="radiogroup" aria-label="תצוגת לקוחות" className="flex flex-wrap items-center gap-2">
      {VIEW_ORDER.map((key) => (
        <Chip key={key} selected={view === key} label={CLIENT_VIEWS[key]} countValue={countFor(key)} onClick={() => view !== key && onViewChange(key)} />
      ))}
    </div>
  );
}

export function DormantBucketChips({ bucket, onBucketChange, counts }: {
  bucket: DormantBucketChip | null;
  /** null = all three buckets. Tapping the selected chip clears it. */
  onBucketChange: (bucket: DormantBucketChip | null) => void;
  counts: ClientIndexCounts["buckets"] | null;
}) {
  return (
    <div role="radiogroup" aria-label="זמן בלי קשר" className="flex flex-wrap items-center gap-2">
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
