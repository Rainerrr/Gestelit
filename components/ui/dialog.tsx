"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** Hide the close button (X) when true */
    hideCloseButton?: boolean;
    /** Screen-reader name of the X button (the UI is Hebrew-first). */
    closeLabel?: string;
    /** Keep the mobile bottom-sheet layout active through tablet widths. */
    desktopBreakpoint?: "sm" | "lg";
  }
>(({ className, children, hideCloseButton, closeLabel = "סגירה", desktopBreakpoint = "sm", ...props }, ref) => {
  const contentChildren = React.Children.toArray(children);
  const useWideMobileLayout = desktopBreakpoint === "lg";
  const headerChild = contentChildren.find(
    (child) =>
      React.isValidElement(child) &&
      (child.type === DialogHeader ||
        // @ts-expect-error displayName is not typed
        child.type?.displayName === "DialogHeader")
  );
  const footerChild = contentChildren.find(
    (child) =>
      React.isValidElement(child) &&
      (child.type === DialogFooter ||
        // @ts-expect-error displayName is not typed
        child.type?.displayName === "DialogFooter")
  );
  const bodyChildren = contentChildren.filter(
    (child) => child !== headerChild && child !== footerChild
  );

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          // Base positioning and sizing - mobile first
          "fixed z-50 flex flex-col gap-4 border bg-card shadow-float duration-200 overscroll-contain",
          // Mobile: full-screen drawer from bottom with safe area
          "inset-x-0 bottom-0 top-auto max-h-[85dvh] w-full rounded-t-[10px] p-4 pb-[max(env(safe-area-inset-bottom,0px),1rem)]",
          // Desktop: centered modal with max widths
          useWideMobileLayout
            ? "lg:inset-auto lg:left-[50%] lg:top-[50%] lg:max-h-[85vh] lg:w-[calc(100vw-2rem)] lg:max-w-lg lg:translate-x-[-50%] lg:translate-y-[-50%] lg:rounded-[10px] lg:p-6 lg:pb-6"
            : "sm:inset-auto sm:left-[50%] sm:top-[50%] sm:max-h-[85vh] sm:w-[calc(100vw-2rem)] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-[10px] sm:p-6 sm:pb-6",
          // Animations
          "data-[state=open]:animate-in data-[state=closed]:animate-out",
          "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          // Mobile: slide up from bottom
          "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
          // Desktop: zoom and center
          useWideMobileLayout
            ? "lg:data-[state=closed]:slide-out-to-bottom-0 lg:data-[state=open]:slide-in-from-bottom-0 lg:data-[state=closed]:zoom-out-95 lg:data-[state=open]:zoom-in-95"
            : "sm:data-[state=closed]:slide-out-to-bottom-0 sm:data-[state=open]:slide-in-from-bottom-0 sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95",
          className
        )}
        {...props}
      >
        {headerChild ? <div className="flex-shrink-0">{headerChild}</div> : null}
        <div
          className={cn(
            "flex-1 overflow-y-auto overflow-x-hidden -mx-4 px-4 overscroll-contain touch-pan-y",
            useWideMobileLayout ? "lg:-mx-6 lg:px-6" : "sm:-mx-6 sm:px-6"
          )}
        >
          {bodyChildren}
        </div>
        {footerChild ? <div className="flex-shrink-0">{footerChild}</div> : null}
        {!hideCloseButton && (
          <DialogPrimitive.Close
            className={cn(
              "absolute left-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground active:opacity-100 touch-manipulation min-h-[44px] min-w-[44px] flex items-center justify-center -m-2",
              useWideMobileLayout ? "lg:left-auto lg:right-4" : "sm:left-auto sm:right-4"
            )}
          >
            <X className="h-4 w-4" />
            <span className="sr-only">{closeLabel}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "relative flex flex-col space-y-1.5 pr-10 text-right",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse gap-2 sm:flex-row-reverse sm:justify-start sm:gap-3",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-right text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-right text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
