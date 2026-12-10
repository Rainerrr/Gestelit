import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { kit, tokens } from "@/components/kit/tokens";

/**
 * Page wrapper: max-width 1120, padding, section gap. Every page wraps in it.
 * The phone bottom-tab clearance (88px incl. this page's bottom padding) is applied once by the shell's <main>,
 * so pages that are not yet on AppPage also clear the tabs.
 */
export function AppPage({ children, className, narrow, variant }: {
  children: ReactNode;
  className?: string;
  narrow?: boolean;
  /**
   * Admin pages (spec §1.4): `fluid` = table screens, no max width; `reading` = forms and reading pages
   * (max 1120). Omitted = the sales page wrapper (unchanged).
   */
  variant?: "fluid" | "reading";
}) {
  const base = variant === "fluid" ? kit.pageFluid : variant === "reading" ? kit.pageReading : tokens.page;
  return <div className={cn(base, narrow && "max-w-[760px]", className)}>{children}</div>;
}
