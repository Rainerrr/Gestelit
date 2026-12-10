import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 touch-manipulation select-none",
  {
    variants: {
      variant: {
        /** The one filled button per screen (spec R2). */
        default:
          "bg-primary-fill text-primary-fill-foreground can-hover:hover:bg-primary-fill/90",
        /** Red text, no fill (spec §1.6). Destructive actions live in ⋯ menus and confirm dialogs. */
        destructive:
          "text-late can-hover:hover:bg-late-tint",
        "quiet-danger":
          "text-late can-hover:hover:bg-late-tint",
        /** The secondary button: rule border, ink text. */
        outline:
          "border border-input bg-card text-foreground can-hover:hover:bg-sunken",
        /** Alias of outline (no grey pills). */
        secondary:
          "border border-input bg-card text-foreground can-hover:hover:bg-sunken",
        ghost: "can-hover:hover:bg-sunken can-hover:hover:text-foreground",
        link: "text-primary underline-offset-4 can-hover:hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-[13px]",
        lg: "h-11 rounded-md px-6 text-[15px]",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
