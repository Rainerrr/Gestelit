import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[12px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  {
    variants: {
      variant: {
        /** Neutral tint (no longer filled purple, spec §1.6). */
        default: "border-transparent bg-sunken text-muted-foreground",
        secondary: "border-transparent bg-sunken text-muted-foreground",
        /** Red text on a red tint: never a filled red surface. */
        destructive: "border-transparent bg-late-tint text-late",
        outline: "border-border text-foreground",
        late: "border-transparent bg-late-tint text-late",
        due: "border-transparent bg-due-tint text-due",
        ok: "border-transparent bg-ok-tint text-ok",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
