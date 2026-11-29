import { NextResponse } from "next/server";
import { getSalesSessionUser } from "@/lib/auth/sales-session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getSalesSessionUser();
    if (!user) {
      return NextResponse.json({ user: null, error: "SALES_UNAUTHORIZED" }, { status: 401 });
    }
    return NextResponse.json({ user });
  } catch (error) {
    if (error instanceof Error && error.message === "SALES_FORBIDDEN") {
      return NextResponse.json({ error: "SALES_FORBIDDEN" }, { status: 403 });
    }
    console.error("SALES_SESSION_UNAVAILABLE", error);
    return NextResponse.json({ error: "SALES_AUTHORIZATION_UNAVAILABLE" }, { status: 503 });
  }
}
