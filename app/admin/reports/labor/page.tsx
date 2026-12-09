import { redirect } from "next/navigation";

/**
 * Old URL (admin spec §2.4): /admin/reports/labor → /admin/hr/labor (עלות עבודה), keeping the search params.
 * Its "יום עובד" tab moved to נוכחות ושעות: ?tab=day lands on /admin/hr/attendance?tab=log.
 * The sweep (S) turns this stub into a next.config.ts redirect.
 */
export default async function LegacyLaborReport({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
    else if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
  }
  const tab = params.get("tab");
  if (tab === "day") {
    params.set("tab", "log");
    redirect(`/admin/hr/attendance?${params.toString()}`);
  }
  if (tab === "compare") params.set("tab", "workers");
  else if (tab === "jobs") params.delete("tab");
  const query = params.toString();
  redirect(query ? `/admin/hr/labor?${query}` : "/admin/hr/labor");
}
