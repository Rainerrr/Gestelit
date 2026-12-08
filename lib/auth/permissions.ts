import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getWorkerFromRequest as getWorkerFromRequestContext } from "@/lib/auth/request-context";
import { getPortalSessionUser } from "./portal-session";
import { canUseAdminApi } from "./portal-policy";
import { createServiceSupabase } from "@/lib/supabase/client";
import type { Worker } from "@/lib/types";

const ADMIN_SESSION_COOKIE = "admin_session";
const ADMIN_SESSION_MAX_AGE = 60 * 60; // 60 minutes

export class UnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

/**
 * Require a worker to be authenticated
 * Throws UnauthorizedError if no worker found
 */
export async function requireWorker(
  request: Request,
  expectedWorkerId?: string,
): Promise<Worker> {
  const worker = await getWorkerFromRequestContext(request);

  if (!worker) {
    throw new UnauthorizedError("Worker authentication required");
  }

  if (!worker.is_active) {
    throw new ForbiddenError("Worker account is inactive");
  }

  // If expectedWorkerId is provided, verify it matches
  if (expectedWorkerId && worker.id !== expectedWorkerId) {
    throw new ForbiddenError("Worker ID mismatch");
  }

  return worker;
}

/**
 * Enforce named-account permissions on existing admin API routes.
 * The legacy function name remains for callers; no shared password is accepted.
 */
export async function requireAdminPassword(
  request: Request,
  options?: { refreshSession?: boolean; allowQueryPassword?: boolean },
): Promise<{
  sessionToken?: string;
  user: NonNullable<Awaited<ReturnType<typeof getPortalSessionUser>>>;
}> {
  void options; // Retained for existing callers; shared passwords are no longer accepted.
  const user = await getPortalSessionUser();
  if (!user) throw new UnauthorizedError("Sign in required");
  if (!canUseAdminApi(user.portal_role, request))
    throw new ForbiddenError("Module access denied");
  return { user };
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/**
 * Helper to refresh admin session cookie in response
 */
export function refreshAdminSessionCookie(
  response: NextResponse,
  sessionToken: string,
): NextResponse {
  response.cookies.set(ADMIN_SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ADMIN_SESSION_MAX_AGE,
    path: "/",
  });
  return response;
}

/**
 * Verify that a session belongs to the authenticated worker
 */
export async function requireSessionOwnership(
  request: Request,
  sessionId: string,
): Promise<void> {
  const worker = await requireWorker(request);

  const supabase = createServiceSupabase();
  const { data: session, error } = await supabase
    .from("sessions")
    .select("worker_id")
    .eq("id", sessionId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch session: ${error.message}`);
  }

  if (!session) {
    throw new NotFoundError("Session not found");
  }

  if (session.worker_id !== worker.id) {
    throw new ForbiddenError("Session does not belong to authenticated worker");
  }
}

/**
 * Verify that a workerId in the request matches the authenticated worker
 */
export async function requireWorkerOwnership(
  request: Request,
  workerId: string,
): Promise<void> {
  const worker = await requireWorker(request);

  if (worker.id !== workerId) {
    throw new ForbiddenError("Worker ID does not match authenticated worker");
  }
}

/**
 * Helper to create error responses
 */
export function createErrorResponse(
  error: unknown,
  defaultMessage = "An error occurred",
): NextResponse {
  if (error instanceof UnauthorizedError) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: error.message },
      { status: 401 },
    );
  }

  if (error instanceof ForbiddenError) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: error.message },
      { status: 403 },
    );
  }

  if (error instanceof NotFoundError) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: error.message },
      { status: 404 },
    );
  }

  // assertSameOrigin (lib/auth/portal-session.ts) throws a plain Error with this code.
  if (error instanceof Error && error.message === "ORIGIN_FORBIDDEN") {
    return NextResponse.json({ error: "FORBIDDEN", message: "ORIGIN_FORBIDDEN" }, { status: 403 });
  }

  if (error instanceof Error) {
    return NextResponse.json(
      { error: "ERROR", message: error.message },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { error: "ERROR", message: defaultMessage },
    { status: 500 },
  );
}
