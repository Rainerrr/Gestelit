import { NextResponse } from "next/server";
import { invalidateBinaCache } from "@/lib/server/bina-cache";
import { requireAdminPassword, createErrorResponse } from "@/lib/auth/permissions";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { createServiceSupabase } from "@/lib/supabase/client";
import {
  addLandedCostDefault,
  fetchLandedCosts,
  saveImportFile,
  validateCostLines,
  validateImportFile,
  validateLandedDefault,
} from "@/lib/data/landed-cost";

export const dynamic = "force-dynamic";

// Import files and landed cost (plan 3.3). Purchasing may read AND write here
// (explicit allowlist in canUseAdminApi); every write is audited in the database.
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request);
  } catch (e) {
    return createErrorResponse(e);
  }
  try {
    const p = new URL(request.url).searchParams;
    const id = p.get("id");
    const data = await fetchLandedCosts({ fileId: id, search: p.get("search") ?? "" });
    if (id) return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
    const suppliers = await createServiceSupabase()
      .from("operations_supplier_directory")
      .select("supplier_code,supplier_name")
      .order("supplier_name")
      .limit(2000);
    return NextResponse.json(
      { ...data, suppliers: suppliers.error ? [] : suppliers.data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const code = e instanceof Error ? e.message : "LANDED_COST_FAILED";
    return NextResponse.json(
      { error: code.startsWith("INVALID_") ? code : "LANDED_COST_FAILED" },
      { status: code.startsWith("INVALID_") ? 400 : 500 },
    );
  }
}

export async function POST(request: Request) {
  let actor: { id: string; role: string };
  try {
    assertSameOrigin(request);
    const { user } = await requireAdminPassword(request);
    actor = { id: user.id, role: user.portal_role };
  } catch (e) {
    if (e instanceof Error && e.message === "ORIGIN_FORBIDDEN")
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return createErrorResponse(e);
  }
  try {
    const body = (await request.json()) as Record<string, unknown> | null;
    if (!body || !["file", "default"].includes(String(body.kind))) throw Error("INVALID_KIND");
    if (body.kind === "default") {
      const result = await addLandedCostDefault(actor, validateLandedDefault(body));
      invalidateBinaCache("bina:procurement");
      return NextResponse.json(result, { status: 201 });
    }
    const file = validateImportFile((body.file ?? {}) as Record<string, unknown>);
    const lines = validateCostLines(body.lines ?? []);
    const expected = file.id ? String(body.updated_at ?? "") : null;
    if (file.id && !expected) throw Error("INVALID_VERSION");
    const id = await saveImportFile(actor, file, lines, expected);
    // Landed costs may show next to procurement lines: drop the cached procurement reads.
    invalidateBinaCache("bina:procurement");
    return NextResponse.json({ id }, { status: file.id ? 200 : 201 });
  } catch (e) {
    const code = e instanceof Error ? e.message : "IMPORT_SAVE_FAILED";
    if (code === "STALE_RECORD") return NextResponse.json({ error: code }, { status: 409 });
    if (code === "IMPORT_FILE_NOT_FOUND") return NextResponse.json({ error: code }, { status: 404 });
    return NextResponse.json(
      { error: code.startsWith("INVALID_") ? code : "IMPORT_SAVE_FAILED" },
      { status: code.startsWith("INVALID_") ? 400 : 500 },
    );
  }
}
