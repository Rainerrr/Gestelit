"use client";

import { ScopeSwitch } from "@/components/kit/page/scope-switch";

/**
 * GroupBySwitch (admin spec §3.3): a segmented control, h-8: "שורות · ספק · פריט · רבעון". The caller keeps the
 * value in the URL (`?group=`).
 */
export function GroupBySwitch<V extends string>({ options, value, onChange, className }: {
  options: { value: V; label: string }[];
  value: V;
  onChange: (value: V) => void;
  className?: string;
}) {
  return <ScopeSwitch options={options} value={value} onChange={onChange} ariaLabel="קיבוץ" className={className} size="sm" />;
}
