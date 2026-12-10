import { NextResponse } from "next/server";
import {
  requireAdminPassword,
  createErrorResponse,
} from "@/lib/auth/permissions";
import {
  fetchStatusEventsBySessionIds as fetchStatusEventsData,
} from "@/lib/data/admin-dashboard";

const MAX_SESSION_IDS = 200;

/** Read-only (R14): GET ?sessionIds=a,b. POST stays for older callers. */
export async function GET(request: Request) {
  try {
    await requireAdminPassword(request);
    const raw = new URL(request.url).searchParams.get("sessionIds") ?? "";
    const sessionIds = raw.split(",").map((id) => id.trim()).filter(Boolean);
    if (sessionIds.length === 0) {
      return NextResponse.json({ error: "SESSION_IDS_REQUIRED" }, { status: 400 });
    }
    if (sessionIds.length > MAX_SESSION_IDS) {
      return NextResponse.json({ error: "TOO_MANY_SESSION_IDS" }, { status: 400 });
    }
    const events = await fetchStatusEventsData(sessionIds);
    return NextResponse.json({ events });
  } catch (error) {
    return createErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireAdminPassword(request);

    const body = await request.json().catch(() => null);
    const sessionIds = body?.sessionIds as string[] | undefined;

    if (!sessionIds || !Array.isArray(sessionIds)) {
      return NextResponse.json(
        { error: "SESSION_IDS_REQUIRED" },
        { status: 400 },
      );
    }

    const events = await fetchStatusEventsData(sessionIds);
    return NextResponse.json({ events });
  } catch (error) {
    return createErrorResponse(error);
  }
}

