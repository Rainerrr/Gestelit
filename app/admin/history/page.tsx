import { redirect } from "next/navigation";
import { legacyTarget } from "@/lib/nav/redirects";

/** /admin/history merged into the floor board (admin spec §2.4): /admin/jobs?status=done, search params kept. */
export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach((entry) => params.append(key, entry));
    else if (value !== undefined) params.set(key, value);
  }
  redirect(legacyTarget("/admin/history", params.toString()) ?? "/admin/jobs?status=done");
}
