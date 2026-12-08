import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/auth/permissions";
import { ComplaintActionError } from "@/lib/data/complaints";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const hrRouteError = (error: unknown) => {
  if (error instanceof ComplaintActionError)
    return NextResponse.json(
      { error: error.code },
      { status: error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : 409 },
    );
  const response = createErrorResponse(error, "COMPLAINTS_UNAVAILABLE");
  if (response.status === 500) {
    // Never echo internal messages for HR data.
    console.error("[hr-complaints]", error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "UNEXPECTED");
    return NextResponse.json({ error: "COMPLAINTS_UNAVAILABLE" }, { status: 500 });
  }
  return response;
};
