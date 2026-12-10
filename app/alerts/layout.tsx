import type { ReactNode } from "react";
import { AppShell } from "@/components/kit/shell/app-shell";

/** Rendered inside the one portal shell (admin spec §5.1). */
export default function Layout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
