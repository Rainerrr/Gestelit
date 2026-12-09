import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Limited mode (spec §4.7, H13): one muted line under the header, never a banner. Rendered instead of every
 * money, jobs, quotes and contact block, which are not rendered at all.
 */
export function LimitedNotice({ ownerName, className }: { ownerName: string | null; className?: string }) {
  return (
    <p className={cn("flex items-start gap-1.5 text-[13px] leading-5 text-muted-foreground", className)}>
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        הלקוח של {ownerName ?? "מנהל/ת לקוח אחר/ת"}. אפשר לצפות בהיסטוריה ולדווח; עבודות וסכומים מוצגים למנהל/ת הלקוח.
      </span>
    </p>
  );
}
