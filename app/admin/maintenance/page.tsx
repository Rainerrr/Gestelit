import { legacyRedirect, type LegacySearchParams } from "@/app/admin/stations/_components/legacy-redirect";

/** Old URL (admin spec §2.4): maintenance is the "טיפולים" tab of תחנות (/admin/stations?view=maintenance). */
export default async function LegacyMaintenancePage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  return legacyRedirect("/admin/maintenance", await searchParams, "/admin/stations?view=maintenance");
}
