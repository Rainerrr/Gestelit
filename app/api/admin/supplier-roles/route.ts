import { NextResponse } from "next/server";
import { invalidateBinaCache } from "@/lib/server/bina-cache";
import { requireAdminPassword, createErrorResponse } from "@/lib/auth/permissions";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { deleteSupplierRole, fetchSupplierRoles, saveSupplierRole } from "@/lib/data/supplier-roles";

export const dynamic = "force-dynamic";

// Admin only: canUseAdminApi does not allowlist this path for purchasing.
function failure(error: unknown) {
  const code = error instanceof Error ? error.message : "SUPPLIER_ROLES_FAILED";
  const clientError = /^(INVALID_|UNKNOWN_)/.test(code);
  return NextResponse.json({ error: clientError ? code : "SUPPLIER_ROLES_FAILED" }, { status: clientError ? 400 : 500 });
}

export async function GET(request: Request) {
  try { await requireAdminPassword(request); } catch (e) { return createErrorResponse(e); }
  try { return NextResponse.json({ roles: await fetchSupplierRoles() }); } catch (e) { return failure(e); }
}

export async function POST(request: Request) {
  let identity = "";
  try { assertSameOrigin(request); identity = (await requireAdminPassword(request)).user.email ?? ""; } catch (e) { return createErrorResponse(e); }
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") throw Error("INVALID_SUPPLIER_ROLE");
    const saved = await saveSupplierRole(body as Record<string, unknown>, identity);
    // Supplier roles feed the procurement analysis and its coverage counts (cached in lib/data/operations.ts).
    invalidateBinaCache("bina:procurement");
    return NextResponse.json(saved);
  } catch (e) { return failure(e); }
}

export async function DELETE(request: Request) {
  try { assertSameOrigin(request); await requireAdminPassword(request); } catch (e) { return createErrorResponse(e); }
  try {
    await deleteSupplierRole(Number(new URL(request.url).searchParams.get("supplier_code")));
    invalidateBinaCache("bina:procurement");
    return NextResponse.json({ ok: true });
  } catch (e) { return failure(e); }
}
