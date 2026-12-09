"use client";

import { Section } from "@/components/sales/ui/section";
import { ScopeSwitch } from "@/components/sales/ui/scope-switch";
import { useThemeMode } from "@/components/sales/ui/account-menu";

/** תצוגה (spec §4.12): לפי המכשיר / בהיר / כהה. Same store as the account menu, so the choice holds on every page. */

type ThemeMode = "system" | "light" | "dark";

const MODES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "לפי המכשיר" },
  { value: "light", label: "בהיר" },
  { value: "dark", label: "כהה" },
];

export function ThemeSection() {
  const { mode, choose } = useThemeMode();
  return (
    <Section title="תצוגה">
      <ScopeSwitch ariaLabel="ערכת צבע" options={MODES} value={mode} onChange={choose} className="w-full sm:w-auto [&>button]:flex-1 sm:[&>button]:flex-none" />
    </Section>
  );
}
