"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/kit/page/page-header";

/**
 * @deprecated Adapter so un-migrated admin pages compile and render the kit PageHeader (admin spec §7 F0):
 * capsules become underline PageTabs (controlled), statusElement becomes the context line, the icon is dropped
 * (no icons next to h1, §1.5). Deleted by the sweep (S) once every page uses kit PageHeader directly.
 */

type CapsuleOption = {
  id: string;
  label: string;
  icon?: LucideIcon;
  badge?: ReactNode;
};

type CapsuleConfig = {
  options: CapsuleOption[];
  activeId: string;
  onChange: (id: string) => void;
};

type AdminPageHeaderProps = {
  /** Ignored (kept for compatibility). */
  icon?: LucideIcon;
  title: string;
  /** Rendered as the context line under the h1. */
  statusElement?: ReactNode;
  /** Rendered as controlled underline tabs. */
  capsules?: CapsuleConfig;
  actions?: ReactNode;
};

/** @deprecated The tabs now scroll on phone inside PageHeader; this renders nothing. */
export const MobileBottomBar = (props: { capsules: CapsuleConfig }) => {
  void props;
  return null;
};

export const AdminPageHeader = ({ title, statusElement, capsules, actions }: AdminPageHeaderProps) => (
  <PageHeader
    title={title}
    context={statusElement}
    actions={actions ? [actions] : []}
    showTitleOnPhone={false}
    tabs={capsules ? {
      tabs: capsules.options.map((option) => ({ id: option.id, label: option.label, badge: option.badge })),
      value: capsules.activeId,
      onChange: capsules.onChange,
    } : undefined}
  />
);
