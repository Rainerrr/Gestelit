import { NextResponse } from "next/server";
import { assertSameOrigin, getPortalSessionUser } from "@/lib/auth/portal-session";
import type { MemoryActor } from "@/lib/ai/memory/service";

/** The signed-in portal user's memory actor. The id comes from the session cookie only, never from the request. */
export const memoryActor = async (request: Request, mutating: boolean): Promise<MemoryActor> => {
  if (mutating) assertSameOrigin(request);
  const user = await getPortalSessionUser();
  if (!user) throw new Error("UNAUTHORIZED");
  return { userId: user.id, source: "ui" };
};

const STATUS: Record<string, number> = {
  UNAUTHORIZED: 401,
  ORIGIN_FORBIDDEN: 403,
  MEMORY_NOT_FOUND: 404,
  MEMORY_TITLE_REQUIRED: 400,
  MEMORY_SECRET_REFUSED: 400,
  MEMORY_CONFIRM_REQUIRED: 400,
  MEMORY_INVALID_REQUEST: 400,
  MEMORY_TITLE_TAKEN: 409,
  MEMORY_FULL: 409,
};

export const memoryJson = <T>(body: T, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const memoryError = (error: unknown) => {
  const code = error instanceof Error ? error.message : "";
  const status = STATUS[code];
  if (!status) {
    console.error("AI_MEMORY_ROUTE_FAILED", { code: code.slice(0, 80) });
    return memoryJson({ error: "MEMORY_UNAVAILABLE" }, 503);
  }
  return memoryJson({ error: code }, status);
};

export const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("MEMORY_INVALID_REQUEST");
  return body as Record<string, unknown>;
};
