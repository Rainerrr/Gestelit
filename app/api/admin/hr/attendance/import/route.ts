import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { requireHrUser } from "@/lib/auth/hr-route";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { importAttendancePunches } from "@/lib/data/attendance";
import { parseAttendanceCsv } from "@/lib/labor/attendance-csv";

export const dynamic = "force-dynamic";
const MAX_CSV_CHARS = 1_000_000;

/**
 * HR only: import a clock in/out file (pilot path until Connecteam API access exists).
 * dryRun=true parses and reports without writing. Re-importing the same file is idempotent.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireHrUser(request);
    const body = (await request.json().catch(() => null)) as { csv?: unknown; dryRun?: unknown } | null;
    if (typeof body?.csv !== "string" || body.csv.length === 0)
      return NextResponse.json({ error: "CSV_REQUIRED" }, { status: 400 });
    if (body.csv.length > MAX_CSV_CHARS) return NextResponse.json({ error: "CSV_TOO_LARGE" }, { status: 413 });

    const { punches, errors } = parseAttendanceCsv(body.csv);
    if (body.dryRun === true) {
      return NextResponse.json({ dryRun: true, valid: punches.length, errors: errors.slice(0, 200) });
    }
    const result = await importAttendancePunches(punches, user.id);
    return NextResponse.json({
      dryRun: false,
      written: result.written,
      workDates: result.workDates,
      errors: [
        ...errors,
        ...result.unknownWorkers.map((u) => ({ line: u.line, error: "UNKNOWN_WORKER", worker: u.worker })),
      ].slice(0, 200),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN")
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    return createErrorResponse(error);
  }
}
