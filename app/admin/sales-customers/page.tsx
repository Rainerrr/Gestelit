import { redirect } from "next/navigation";
import { legacyTarget } from "@/lib/nav/redirects";

/**
 * Moved (admin spec §2.4, §5.22): לקוחות ושיוך לצוות is now /sales/clients?view=unassigned, a table with bulk
 * "שיוך ל…". The old card grid is gone; this stub keeps old links and their search params working until the
 * sweep (S) turns it into a next.config.ts redirect.
 */
export default async function SalesCustomersRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  // The old page searched with ?search=; the customer list reads ?q=.
  const search = params.get("search");
  if (search && !params.has("q")) params.set("q", search);
  params.delete("search");
  params.delete("offset");
  redirect(legacyTarget("/admin/sales-customers", params.toString()) ?? "/sales/clients?view=unassigned");
}
