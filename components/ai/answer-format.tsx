"use client";

import { useState } from "react";
import { AlignRight, ChartColumn, Table2 } from "lucide-react";
import { tokens } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";

const formats = [
  { label: "בקצרה", instruction: "ענו בקצרה.", icon: AlignRight },
  { label: "טבלה", instruction: "הציגו את התוצאה בטבלה.", icon: Table2 },
  { label: "גרף", instruction: "הציגו את התוצאה בגרף.", icon: ChartColumn },
];

/** A presentation preference travels in the user's question, including on retry. It never changes data scope. */
export function useAnswerFormat(draft: string) {
  const [format, setFormat] = useState<string | null>(null);
  const suffix = format ? "\n" + format : "";
  const maxLength = 3000 - suffix.length;
  const tooLong = draft.trim().length > maxLength;
  const controls = (
    <div role="group" aria-label="צורת התשובה" className="flex items-center gap-0.5">
      {formats.map(({ label, instruction, icon: Icon }) => (
        <button
          key={label}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={format === instruction}
          disabled={draft.trim().length + instruction.length + 1 > 3000 && format !== instruction}
          onClick={() => setFormat(format === instruction ? null : instruction)}
          className={cn("inline-flex h-10 min-w-9 items-center justify-center gap-1 rounded-lg px-1.5 text-[12px] font-medium transition-colors hover:bg-sunken disabled:opacity-50 lg:h-9",
            format === instruction ? "bg-primary-tint text-primary" : "text-muted-foreground", tokens.focusRing)}
        >
          <Icon aria-hidden className="h-4 w-4" />
          <span className={format === instruction ? "" : "hidden xl:inline"}>{label}</span>
        </button>
      ))}
    </div>
  );
  return { controls, maxLength, tooLong, question: (text: string) => text.trim() + suffix, reset: () => setFormat(null) };
}
