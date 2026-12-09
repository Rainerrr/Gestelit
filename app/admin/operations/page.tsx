import { redirect } from "next/navigation";
import { legacyTarget } from "@/lib/nav/redirects";

/**
 * Old URL (admin spec §2.4): "רכש ומשימות הנהלה" moved to /purchasing (רכש), /purchasing/paper, /purchasing/imports
 * and /purchasing/suppliers. Keeps the search params; ?tab= picks the sub-route. Becomes a next.config redirect in S.
 */
export default async function OperationsRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach((entry) => params.append(key, entry));
    else if (value !== undefined) params.set(key, value);
  }
  redirect(legacyTarget("/admin/operations", params.toString()) ?? "/purchasing");
}
