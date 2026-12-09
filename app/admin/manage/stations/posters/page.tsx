import { legacyRedirect, type LegacySearchParams } from "@/app/admin/stations/_components/legacy-redirect";

/** Old URL (admin spec §2.4): the posters moved to /admin/stations/posters. Removed by the sweep. */
export default async function LegacyStationPostersPage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  return legacyRedirect("/admin/manage/stations/posters", await searchParams, "/admin/stations/posters");
}
