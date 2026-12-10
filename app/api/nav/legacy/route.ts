import { NextResponse } from "next/server";
import { isLegacyPath, legacyTarget } from "@/lib/nav/redirects";

export const dynamic = "force-dynamic";

/**
 * Finishes an old-URL redirect that matched on ?tab= or a renamed param (lib/nav/redirects.ts nextRedirects()).
 * Next passes the old query through to here; legacyTarget() drops the tab, renames params and applies the new
 * filter, so /admin/bina?tab=finance lands on /purchasing/finance (not ?tab=finance). Only known old paths are
 * redirected, always to a same-origin relative path. Temporary (307), like the rest of the legacy list.
 */
export function GET(request: Request) {
  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "";
  if (!isLegacyPath(from)) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const params = new URLSearchParams(url.searchParams);
  params.delete("from");
  const target = legacyTarget(from, params.toString());
  if (!target) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // A relative Location: behind the host's proxy request.url may carry an internal origin.
  return new NextResponse(null, { status: 307, headers: { Location: target, "Cache-Control": "no-store" } });
}
