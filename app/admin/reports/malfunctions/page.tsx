import { legacyRedirect, type LegacySearchParams } from "@/app/admin/stations/_components/legacy-redirect";

/** Old URL (admin spec §2.4): lands on דיווחי רצפה with its type, keeping the search params. Removed by the sweep. */
export default async function LegacyReportsPage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  return legacyRedirect("/admin/reports/malfunctions", await searchParams);
}
