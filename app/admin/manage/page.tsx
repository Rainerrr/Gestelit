import { legacyRedirect, type LegacySearchParams } from "@/app/admin/stations/_components/legacy-redirect";

/**
 * Old URL (admin spec §2.4): ניהול split into תחנות (/admin/stations), עובדים (/admin/workers, ?tab=workers) and
 * מסלולים (/admin/workflows, ?tab=presets). Removed by the sweep.
 */
export default async function LegacyManagePage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  return legacyRedirect("/admin/manage", await searchParams, "/admin/stations");
}
