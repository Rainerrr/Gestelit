import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { tokens } from "./tokens";

/**
 * Page wrapper: max-width 1120, padding, section gap. Every page wraps in it.
 * The phone bottom-tab clearance (88px incl. this page's bottom padding) is applied once by the shell's <main>,
 * so pages that are not yet on AppPage also clear the tabs.
 */
export function AppPage({ children, className, narrow }: { children: ReactNode; className?: string; narrow?: boolean }) {
  return <div className={cn(tokens.page, narrow && "max-w-[760px]", className)}>{children}</div>;
}
