"use client";

import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { CodeChip } from "@/components/sales/ui/cells";
import { CustomerCombobox } from "@/components/sales/ui/customer-combobox";
import { OwnerBadge } from "@/components/sales/ui/pills";
import { RecentCustomerChips } from "@/components/sales/ui/recent-customer-chips";
import { tokens } from "@/components/sales/ui/tokens";
import type { Hit } from "@/lib/sales/data/search";

/**
 * לקוח (spec §4.4, §0.13): empty → CustomerCombobox (own first + "שלי", others with "מנהל/ת: X" + lock) and the recent
 * chips; picked → name, code, [החלפה], the owner line "מנהל/ת לקוח: X · זו תהיה שיחה 3", and for someone else's
 * customer the muted notice "הלקוח של X. הדיווח יישמר על שמך." (never amber).
 */
export function ReportCustomerField({ value, onChange, touchLabel, loading, allowCreate, onCreate, autoFocus, disabled, labelId }: {
  value: Hit | null;
  onChange: (hit: Hit | null) => void;
  /** "שיחה 3" for the next entry of the chosen type, when known. */
  touchLabel: string | null;
  /** Resolving ?client= from the URL. */
  loading?: boolean;
  allowCreate?: boolean;
  onCreate?: (name: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  labelId?: string;
}) {
  if (loading) {
    return <div aria-hidden className="h-[68px] animate-pulse rounded-md border bg-muted/60" />;
  }

  if (!value) {
    return (
      <div className="space-y-3">
        <CustomerCombobox
          mode="pick"
          value={null}
          onChange={(hit) => hit && onChange(hit)}
          placeholder="על מי מדווחים?"
          allowCreate={allowCreate}
          onCreate={onCreate}
          autoFocus={autoFocus}
          id={labelId ? `${labelId}-input` : undefined}
        />
        <RecentCustomerChips onPick={onChange} max={6} />
      </div>
    );
  }

  const ownerParts = [value.owner_name ? `מנהל/ת לקוח: ${value.owner_name}` : null, touchLabel ? `זו תהיה ${touchLabel}` : null].filter(Boolean);
  const showNotice = !value.is_mine && Boolean(value.owner_name);

  return (
    <div className="space-y-2">
      <div className={cn("flex items-start gap-2 rounded-md border border-input bg-background px-3 py-2.5")}>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[16px] font-medium lg:text-[15px]">{value.name}</span>
            <CodeChip code={value.code} />
            {value.is_mine ? <OwnerBadge mine /> : null}
          </div>
          {ownerParts.length ? <p className={tokens.meta}>{ownerParts.join(" · ")}</p> : null}
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(null)}
          aria-label="החלפת לקוח"
          className={cn("flex min-h-11 shrink-0 items-center rounded px-2 text-[14px] text-primary hover:bg-accent lg:min-h-9", tokens.focusRing)}
        >
          החלפה
        </button>
      </div>
      {showNotice ? (
        <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>הלקוח של {value.owner_name}. הדיווח יישמר על שמך.</span>
        </p>
      ) : null}
    </div>
  );
}
