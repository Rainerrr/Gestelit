import { paperImports } from "@/lib/data/paper-imports";
import {purchaseRange,importRegister,purchasingAlerts} from "@/lib/data/purchase-advisor";
import { NextResponse } from "next/server";
import { invalidateProcurementReads } from "@/lib/server/bina-cache";
import {
  requireAdminPassword,
  createErrorResponse,
} from "@/lib/auth/permissions";
import { createServiceSupabase } from "@/lib/supabase/client";
import {
  fetchProcurementDataCheck,
  fetchProcurementScreen,
  PROCUREMENT_LINES_EXPORT_LIMIT,
  validateOperationTask,
  validateSupplierCapability,
} from "@/lib/data/operations";
import { buildProcurementWorkbook, type ProcurementExportData } from "@/lib/procurement/export";
import { xlsxResponse } from "@/lib/export/xlsx-response";
import { xlsxFilename } from "@/lib/export/xlsx-filename";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request);
  } catch (e) {
    return createErrorResponse(e);
  }
  try {
    const p = new URL(request.url).searchParams,
      db = createServiceSupabase();
    if (p.get("view") === "paper-imports") {
      const range = purchaseRange({from:p.get("from")||undefined,to:p.get("to")||undefined});
      return NextResponse.json(await paperImports(range.from,range.to),{headers:{"Cache-Control":"private, no-store"}});
    }
    if(p.get("view")==="purchase-alerts"||p.get("view")==="import-register"){
      const o = { from: p.get("from") || undefined, to: p.get("to") || undefined };
      return NextResponse.json(p.get("view")==="purchase-alerts"?await purchasingAlerts(o):await importRegister(o),{headers:{"Cache-Control":"private, no-store"}})
    }
    if (p.get("view") === "procurement-check")
      return NextResponse.json(
        await fetchProcurementDataCheck({
          from: p.get("from") ?? undefined,
          to: p.get("to") ?? undefined,
          search: p.get("search") ?? undefined,
        }),
      );
    // Supplier capabilities and agreed prices only (the suppliers drawer, spec §5.15); purchasing may read this view.
    if (p.get("view") === "capabilities") {
      const { data, error } = await db
        .from("supplier_capabilities")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(500);
      if (error) throw Error("OPERATIONS_UNAVAILABLE");
      return NextResponse.json({ capabilities: data });
    }
    if (p.get("view") === "procurement") {
      const isExport = p.get("export") === "xlsx";
      const data = await fetchProcurementScreen(
        {
          from: p.get("from") ?? undefined,
          to: p.get("to") ?? undefined,
          search: p.get("search") ?? undefined,
        },
        isExport
          ? { includeLines: "always", rowLimit: PROCUREMENT_LINES_EXPORT_LIMIT }
          : // lines=1: the ledger shows lines on landing too (spec §5.12), same 2,000-line screen cap.
            { includeLines: p.get("lines") === "1" ? "always" : "when_searching" },
      );
      if (isExport) {
        // The RPC payload is untyped JSON; the workbook reads only the documented fields.
        const book = await buildProcurementWorkbook(data as unknown as ProcurementExportData);
        const applied = (data as { appliedFilters?: { search?: string; keyboardLayoutSearch?: string }; from?: string; to?: string });
        return xlsxResponse(
          new Uint8Array(await book.xlsx.writeBuffer()),
          xlsxFilename("רכש", { search: applied.appliedFilters?.keyboardLayoutSearch || applied.appliedFilters?.search, from: applied.from, to: applied.to }),
        );
      }
      return NextResponse.json(data);
    }
    const [tasks, capabilities, suppliers, workers] = await Promise.all([
      db
        .from("operations_tasks")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500),
      db
        .from("supplier_capabilities")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(500),
      db
        .from("operations_supplier_directory")
        .select("*")
        .order("supplier_name")
        .limit(2000),
      db
        .from("workers")
        .select("full_name")
        .eq("is_active", true)
        .order("full_name"),
    ]);
    if (tasks.error || capabilities.error || suppliers.error || workers.error)
      throw Error("OPERATIONS_UNAVAILABLE");
    return NextResponse.json({
      tasks: tasks.data,
      capabilities: capabilities.data,
      suppliers: suppliers.data,
      workers: workers.data,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "OPERATIONS_FAILED" },
      {
        status:
          e instanceof Error && e.message === "INVALID_DATE_RANGE" ? 400 : 500,
      },
    );
  }
}
export async function POST(request: Request) {
  try {
    await requireAdminPassword(request);
  } catch (e) {
    return createErrorResponse(e);
  }
  try {
    const body = await request.json();
    const db = createServiceSupabase();
    if (!body || !["task", "capability"].includes(body.kind))
      throw Error("INVALID_KIND");
    const table =
      body.kind === "task" ? "operations_tasks" : "supplier_capabilities";
    const patch =
      body.kind === "task"
        ? validateOperationTask(body)
        : validateSupplierCapability(body);
    if (body.kind === "capability") {
      const { data, error } = await db
        .from("operations_supplier_directory")
        .select("supplier_code")
        .eq("supplier_code", Number(body.supplier_code))
        .maybeSingle();
      if (error || !data) throw Error("UNKNOWN_SUPPLIER");
    }
    if (body.id) {
      if (
        !/^[0-9a-f-]{36}$/i.test(body.id) ||
        typeof body.updated_at !== "string"
      )
        throw Error("INVALID_VERSION");
      const { data, error } = await db
        .from(table)
        .update(patch)
        .eq("id", body.id)
        .eq("updated_at", body.updated_at)
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data)
        return NextResponse.json({ error: "STALE_RECORD" }, { status: 409 });
      if (table === "supplier_capabilities") invalidateProcurementReads();
      return NextResponse.json(data);
    }
    const { data, error } = await db
      .from(table)
      .insert(patch)
      .select()
      .single();
    if (error) throw error;
    if (table === "supplier_capabilities") invalidateProcurementReads();
    return NextResponse.json(data, { status: 201 });
  } catch (e) {
    const code = e instanceof Error ? e.message : "OPERATIONS_FAILED";
    return NextResponse.json(
      { error: /^(INVALID_|UNKNOWN_)/.test(code) ? code : "OPERATIONS_FAILED" },
      { status: /^(INVALID_|UNKNOWN_)/.test(code) ? 400 : 500 },
    );
  }
}
