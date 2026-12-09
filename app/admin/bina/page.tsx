import { redirect } from "next/navigation";
import { legacyTarget } from "@/lib/nav/redirects";

/**
 * The 9-tab BINA screen is retired (admin spec §2.4, package P4). Every old URL lands on its new home with its
 * search params kept: release (default, ?binaId= / ?preset= from the workflow studio), ?tab=finance →
 * /purchasing/finance, ?tab=sync → /admin/settings/sync, and the rest per lib/nav/redirects.ts.
 * The sweep (S) moves this into next.config.ts redirects().
 */
export default async function BinaRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else if (value !== undefined) query.set(key, value);
  }
  redirect(legacyTarget("/admin/bina", query.toString()) ?? "/admin/release");
}
