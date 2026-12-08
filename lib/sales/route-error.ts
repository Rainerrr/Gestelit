import { NextResponse } from "next/server";

const BAD_REQUEST = /^SALES_[A-Z_]+_(INVALID|REQUIRED)$|^SALES_CLIENT_(SELECTION_REQUIRED|IDENTITY_INVALID)$/;

/** Maps thrown sales error codes to HTTP responses without leaking internals. */
export function salesErrorResponse(error: unknown, fallback: string) {
  const code = error instanceof Error ? error.message : fallback;
  if (code === "SALES_UNAUTHORIZED") return NextResponse.json({ error: code }, { status: 401 });
  if (code === "SALES_FORBIDDEN" || code === "SALES_CLIENT_FORBIDDEN") return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
  if (code.endsWith("_NOT_FOUND")) return NextResponse.json({ error: code }, { status: 404 });
  if (BAD_REQUEST.test(code)) return NextResponse.json({ error: code }, { status: 400 });
  console.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
