"use client";

import type { ReactNode } from "react";
import { AdminAiAssistant, type AdminAiScreenContext } from "./admin-ai-assistant";

/**
 * Thin page frame for admin pages that are not yet on the kit (admin spec §7 F0). The chrome (sidebar, top bar,
 * bell, ✦ dock, phone tabs) belongs to the portal AppShell mounted by app/admin/layout.tsx: no nav list, no
 * hamburger, no floating pill and no POSTs on view here. Old pages keep their `header` (now rendered by the kit
 * PageHeader through AdminPageHeader) and `mobileBottomBar`; `aiContext` publishes the ✦ screen context.
 * Migrated pages use AppPage + PageHeader directly instead.
 */
type AdminLayoutProps = {
  children: ReactNode;
  header: ReactNode;
  /** Legacy phone tab bar (rendered above the content). */
  mobileBottomBar?: ReactNode;
  /** Optional context for the ✦ dock. */
  aiContext?: AdminAiScreenContext;
};

export const AdminLayout = ({ children, header, mobileBottomBar, aiContext }: AdminLayoutProps) => (
  <section dir="rtl" className="w-full px-4 py-3 lg:px-5 lg:py-4">
    {aiContext ? <AdminAiAssistant context={aiContext} /> : null}
    <div className="pb-4">{header}</div>
    {mobileBottomBar}
    <div className="min-w-0">{children}</div>
  </section>
);
