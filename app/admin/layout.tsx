import type { Metadata } from "next";
import { AppShell } from "@/components/kit/shell/app-shell";

export const metadata: Metadata = {
  title: "Gestelit",
  description: "ניהול העסק: ייצור, מכירות, רכש ואנשים",
};

/** Every /admin page renders inside the one portal shell (admin spec §5.1). */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
