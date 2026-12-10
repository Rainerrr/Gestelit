import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/lib/auth/portal-session";
import { validateComplaintSubmission } from "@/lib/complaints/rules";
import { COMPLAINT_IMAGE_MAX_BYTES } from "@/lib/complaints/image-metadata";
import { consumeComplaintRateLimit } from "@/lib/complaints/rate-limit";
import { createComplaint, notifyNewComplaint } from "@/lib/data/complaints";

// Public, no login. The request body is never logged: complaints may be
// anonymous and sensitive. Errors are reported by code only.
export const dynamic = "force-dynamic";

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
  } catch {
    return json({ error: "ORIGIN_FORBIDDEN" }, 403);
  }
  // The body is buffered by formData()/json() below, so its size must be known first:
  // a chunked request without Content-Length is refused (browsers always send it).
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader === null || !/^\d+$/.test(lengthHeader.trim()))
    return json({ error: "LENGTH_REQUIRED" }, 411);
  if (Number(lengthHeader) > COMPLAINT_IMAGE_MAX_BYTES + 64 * 1024)
    return json({ error: "FILE_TOO_LARGE" }, 413);

  let fields: Record<string, unknown> = {};
  let photo: Uint8Array | null = null;
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return json({ error: "INVALID_REQUEST" }, 400);
    for (const key of ["category", "description", "mode", "name", "phone", "workerCode"])
      fields[key] = form.get(key);
    const file = form.get("photo");
    if (file && typeof file === "object" && "arrayBuffer" in file && file.size > 0) {
      if (file.size > COMPLAINT_IMAGE_MAX_BYTES) return json({ error: "FILE_TOO_LARGE" }, 413);
      photo = new Uint8Array(await file.arrayBuffer());
    }
  } else {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return json({ error: "INVALID_REQUEST" }, 400);
    fields = body as Record<string, unknown>;
  }

  const result = validateComplaintSubmission(fields);
  if (!result.ok) return json({ error: "INVALID_COMPLAINT", fields: result.errors }, 400);

  try {
    const rate = await consumeComplaintRateLimit(request, { hasPhoto: photo !== null });
    if (!rate.allowed)
      return json({ error: "RATE_LIMITED" }, 429, {
        "Retry-After": String(rate.retryAfterSeconds),
      });
    const saved = await createComplaint(result.value, photo);
    await notifyNewComplaint({
      id: saved.id,
      publicRef: saved.publicRef,
      category: result.value.category,
    });
    return json({ publicRef: saved.publicRef }, 201);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "FILE_TOO_LARGE") return json({ error: code }, 413);
    if (code === "INVALID_FILE_TYPE" || code === "INVALID_IMAGE")
      return json({ error: "INVALID_FILE_TYPE" }, 415);
    console.error("[complaints] submit failed", /^[A-Z_]+$/.test(code) ? code : "UNEXPECTED");
    return json({ error: "COMPLAINT_SAVE_FAILED" }, 500);
  }
}
