import { redirect } from "next/navigation";
import { legacyTarget } from "@/lib/nav/redirects";

/**
 * Redirect stubs of package P2b (admin spec §2.4, §7.0 "old URLs"): the old page.tsx forwards to the new route with
 * the search params kept, using the shared LEGACY_REDIRECTS list. The sweep (S) moves these into next.config.ts.
 */
export type LegacySearchParams = Record<string, string | string[] | undefined>;

export function legacyRedirect(from: string, searchParams: LegacySearchParams, fallback = "/admin"): never {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  // The old malfunctions page used ?highlight=<id>; the new inbox opens the drawer with ?id=.
  const highlight = params.get("highlight");
  if (highlight && !params.has("id")) {
    params.delete("highlight");
    params.set("id", highlight);
  }
  redirect(legacyTarget(from, params.toString()) ?? fallback);
}
